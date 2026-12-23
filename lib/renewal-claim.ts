import crypto from 'crypto'
import { claimMipsPayment, toMipsOrderId, type ClaimPaymentResult, type MipsEnvironment } from '@/lib/mips'
import { getMonthDateRange } from '@/lib/subscription-billing'

// Shared by the billing cron and the student's "Retry payment" button.
//
// The rule that prevents double charges: a new MIPS order id is only used once MIPS has
// clearly refused the previous one. If we don't know what happened (timeout, crash, or our
// own database write failed after the charge), the SAME id is sent again. MIPS then either
// charges it for the first time or answers "Order already paid", and both mean "paid".

// Deterministic order id for one student + package + month + attempt. Always derive it here,
// never take it from a mips_orders row: students can insert their own rows, and trusting a
// stored id would let one replay another paid order's id to unlock a month for free.
// Attempt 0 keeps the format the cron has always used.
export function renewalOrderId(studentId: string, packageId: string, year: number, month: number, attempt = 0): string {
  const key = `${studentId}:${packageId}:${year}-${month}${attempt > 0 ? `:retry-${attempt}` : ''}`
  const h = crypto.createHash('sha256').update(key).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

export function renewalAttempt(metadata: unknown): number {
  const n = Number((metadata as { retryAttempt?: unknown } | null)?.retryAttempt ?? 0)
  return Number.isInteger(n) && n > 0 ? n : 0
}

const REFUSED = ['FAIL', 'FAILED', 'ERROR', 'REJECTED', 'DECLINED', 'BLOCKED']

export type ClaimOutcome = 'paid' | 'already_paid' | 'refused' | 'unknown'

export function classifyClaim(result: ClaimPaymentResult): ClaimOutcome {
  const status = String(result.status).toUpperCase()
  if (status === 'SUCCESS') return 'paid'
  if (/\border already paid\b/i.test(result.reason)) return 'already_paid'
  return REFUSED.includes(status) ? 'refused' : 'unknown'
}

// Longer than the cron's 5-minute limit: a row still pending after this belongs to a dead run.
const STALE_PENDING_MS = 10 * 60 * 1000

// Should a later cron run look at this unpaid renewal again?
export function needsRecheck(order: { status: string; updated_at: string | null; metadata: any }, now = Date.now()): boolean {
  if (order.metadata?.resolved) return false
  if (order.status === 'failed') return order.metadata?.outcomeUnknown === true
  if (order.status === 'pending') return !order.updated_at || now - new Date(order.updated_at).getTime() > STALE_PENDING_MS
  return false
}

export const UNKNOWN_OUTCOME_MESSAGE = 'We could not confirm this payment. It will be checked before any new charge is made.'

export interface RenewalClaimParams {
  admin: any
  env: MipsEnvironment
  studentId: string
  pkg: { id: string; month: number; year: number }
  // The renewal order being processed; it tracks the attempt number and failure reason.
  order: { id: string; metadata: any }
  idToken: string
  amount: number
  currency: string
  description: string
  source: 'cron' | 'retry'
  claim?: typeof claimMipsPayment
}

export type RenewalClaimResult =
  | { outcome: 'paid'; paidOrderId: string }
  | { outcome: 'already_paid'; paidOrderId: string }
  | { outcome: 'refused'; reason: string }
  | { outcome: 'unknown'; reason: string }
  // Paid and recorded earlier, but access has since been removed (e.g. refunded by an admin).
  | { outcome: 'previously_settled' }

function check(what: string, res: { error?: { message?: string } | null }) {
  if (res?.error) throw new Error(`${what}: ${res.error.message ?? 'database error'}`)
}

export async function claimRenewal(p: RenewalClaimParams): Promise<RenewalClaimResult> {
  const { admin, env, studentId, pkg, order, source } = p
  const claim = p.claim ?? claimMipsPayment
  const attempt = renewalAttempt(order.metadata)
  const claimId = renewalOrderId(studentId, pkg.id, pkg.year, pkg.month, attempt)
  const now = () => new Date().toISOString()

  const saveFailure = async (fields: Record<string, unknown>) => {
    const { error } = await admin
      .from('mips_orders')
      .update({ status: 'failed', metadata: { ...(order.metadata ?? {}), ...fields }, updated_at: now() })
      .eq('id', order.id)
    if (error) console.error('[renewal-claim] could not record failure for order', order.id, error)
  }

  try {
    const prior = await admin.from('mips_orders').select('status').eq('id', claimId).maybeSingle()
    check('Could not read renewal order', prior)
    if (prior.data?.status === 'paid') return { outcome: 'previously_settled' }

    const result = await claim({ env, orderId: claimId, amount: p.amount, currency: p.currency, idToken: p.idToken })
    const outcome = classifyClaim(result)

    if (outcome === 'refused') {
      // Definitely not charged, so the next try may use a fresh id.
      await saveFailure({ failureReason: result.reason, outcomeUnknown: false, retryAttempt: attempt + 1 })
      return { outcome, reason: result.reason }
    }
    if (outcome === 'unknown') {
      await saveFailure({ failureReason: UNKNOWN_OUTCOME_MESSAGE, errorDetail: result.reason, outcomeUnknown: true, retryAttempt: attempt })
      return { outcome, reason: result.reason }
    }

    // Paid. Give access first, and only then mark the order paid: if anything here fails we
    // fall into the catch below and the same id is checked again later.
    const { validFrom, validUntil } = getMonthDateRange(pkg.month, pkg.year)
    check('Could not activate subscription', await admin.from('student_subscriptions').upsert({
      student_id:        studentId,
      package_id:        pkg.id,
      subscription_type: 'live',
      is_recurring:      true,
      status:            'active',
      valid_from:        validFrom,
      valid_until:       validUntil,
    }, { onConflict: 'student_id,package_id' }))

    // Only the latest paid month drives future renewals.
    check('Could not update earlier months', await admin
      .from('student_subscriptions')
      .update({ is_recurring: false, updated_at: now() })
      .eq('student_id', studentId)
      .eq('is_recurring', true)
      .neq('package_id', pkg.id))

    check('Could not record payment', await admin.from('mips_orders').upsert({
      id:                  claimId,
      student_id:          studentId,
      order_type:          'live',
      package_ids:         [pkg.id],
      is_recurring:        true,
      amount:              p.amount,
      currency:            p.currency,
      description:         p.description,
      status:              'paid',
      mips_transaction_id: toMipsOrderId(claimId),
      metadata:            { env, claim: true, [source]: true, ...(outcome === 'already_paid' && { alreadyPaid: true }) },
      updated_at:          now(),
    }, { onConflict: 'id' }))

    if (claimId !== order.id) {
      check('Could not close the failed order', await admin
        .from('mips_orders')
        .update({ metadata: { ...(order.metadata ?? {}), resolved: true, retriedOrderId: claimId }, updated_at: now() })
        .eq('id', order.id))
    }
    return { outcome, paidOrderId: claimId }
  } catch (err) {
    console.error('[renewal-claim] outcome unknown for order', order.id, err)
    await saveFailure({ failureReason: UNKNOWN_OUTCOME_MESSAGE, errorDetail: String(err), outcomeUnknown: true, retryAttempt: attempt })
    return { outcome: 'unknown', reason: String(err) }
  }
}
