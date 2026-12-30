import { recurringPrice } from '@/lib/recurring-price'
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { sendStudentNotices } from '@/lib/notices'
import { getBillingSettings } from '@/lib/subscription-billing'
import { formatMoney } from '@/lib/currency-format'

// POST /api/admin/notices/price-change  { gradeId, oldPrice, newPrice }
// Admin-only. Before a changed monthly price is ever charged, every student with an active
// recurring live subscription for that grade is told (Terms §7, required by the card schemes):
// in their account, and by WhatsApp to the parent phone.
export async function POST(req: NextRequest) {
  const auth = await requireAdmin()
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const { admin, user } = auth

  const { gradeId, oldPrice, newPrice } = await req.json() as { gradeId?: string; oldPrice?: number; newPrice?: number }
  if (!gradeId || typeof oldPrice !== 'number' || typeof newPrice !== 'number') {
    return NextResponse.json({ error: 'Missing grade or prices.' }, { status: 400 })
  }
  if (oldPrice === newPrice) return NextResponse.json({ ok: true, notices: 0 })

  const [{ data: grade }, { data: subs, error: subError }, billing] = await Promise.all([
    (admin as any).from('grades').select('name').eq('id', gradeId).maybeSingle(),
    (admin as any)
      .from('student_subscriptions')
      .select('student_id, package:subscription_packages!inner(grade_id, package_type)')
      .eq('is_recurring', true)
      .eq('status', 'active')
      .eq('package.grade_id', gradeId)
      .eq('package.package_type', 'live_month'),
    getBillingSettings(admin),
  ])
  if (subError) return NextResponse.json({ error: 'Could not load subscribers.' }, { status: 500 })
  const studentIds = Array.from(new Set(((subs ?? []) as { student_id: string }[]).map((s) => s.student_id)))
  if (studentIds.length === 0) return NextResponse.json({ ok: true, notices: 0 })

  const gradeName = (grade as any)?.name ?? 'your grade'
  const title = 'Change to your monthly subscription amount'
  const intro = `The monthly price of ${gradeName} live classes is changing from ${formatMoney(oldPrice)} to ${formatMoney(newPrice)}. `
  try {
    const { data: tokens, error } = await (admin as any)
      .from('student_payment_tokens')
      .select('student_id, max_amount')
      .eq('is_active', true)
      .in('student_id', studentIds)
    if (error) throw error
    const limits = new Map<string, number>()
    for (const token of tokens) limits.set(token.student_id, token.max_amount)

    const automatic: string[] = []
    const blocked: string[] = []
    for (const id of studentIds) {
      if (recurringPrice(newPrice, limits.get(id)).issue) blocked.push(id)
      else automatic.push(id)
    }
    const results = await Promise.all([
      sendStudentNotices(admin, {
        studentIds: automatic, title, createdBy: user.id,
        body: intro + `The new amount applies from your next automatic renewal on day ${billing.billingDay} of the month. You can cancel before then from Orders and Subscriptions.`,
      }),
      sendStudentNotices(admin, {
        studentIds: blocked, title, createdBy: user.id,
        body: intro + (newPrice > 0
          ? 'Your card is not authorised for this amount. To continue, choose “Accept new price & renew” in Orders and Subscriptions when the next unpaid month is available. You will pay for that month at checkout. Your paid months are unaffected.'
          : 'There will be no automatic charge while the price is zero.'),
      }),
    ])
    return NextResponse.json({
      ok: true,
      notices: results[0].notices + results[1].notices,
      whatsappSent: results[0].whatsappSent + results[1].whatsappSent,
      whatsappFailed: results[0].whatsappFailed + results[1].whatsappFailed,
      requiresAuthorisation: newPrice > 0 ? blocked.length : 0,
    })
  } catch (err) {
    console.error('[notices/price-change]', err)
    return NextResponse.json({ error: 'Could not send the price-change notices.' }, { status: 500 })
  }
}
