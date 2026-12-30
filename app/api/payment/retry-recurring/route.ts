import { recurringPrice } from '@/lib/recurring-price'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceRoleClient } from '@/lib/supabase/server'
import type { MipsEnvironment } from '@/lib/mips'
import { claimRenewal, UNKNOWN_OUTCOME_MESSAGE } from '@/lib/renewal-claim'
import { getMonthDateRange } from '@/lib/subscription-billing'
import { sendMetaPurchase } from '@/lib/meta-capi'

// POST /api/payment/retry-recurring
// Lets a student manually re-attempt a recurring live charge that previously failed
// (e.g. insufficient funds at the time). Runs the same claim-via-MIPS flow the billing
// cron uses, against the student's stored ODRP token. Body: { orderId } — the failed order.
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

    const { orderId } = await req.json() as { orderId: string }
    if (!orderId) return NextResponse.json({ error: 'Missing orderId' }, { status: 400 })

    const admin = createServiceRoleClient()

    // Load the failed order and verify it belongs to the caller.
    const { data: order } = await (admin as any)
      .from('mips_orders')
      .select('*')
      .eq('id', orderId)
      .single()

    if (!order || order.student_id !== user.id) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }
    if (order.status === 'paid') return NextResponse.json({ ok: true }) // nothing to retry

    if (order.renewal_for) return NextResponse.json({ error: 'Complete the price change through MIPS from Orders and Subscriptions.' }, { status: 409 })

    // Identify the recurring live_month package this order was for.
    const { data: pkgs } = await (admin as any)
      .from('subscription_packages')
      .select('id, month, year, grade_id, package_type')
      .in('id', order.package_ids ?? [])
    const livePkg = (pkgs ?? []).find((p: any) => p.package_type === 'live_month')
    if (!livePkg) {
      return NextResponse.json({ error: 'This order is not a recurring live subscription.' }, { status: 400 })
    }

    const { validUntil } = getMonthDateRange(livePkg.month, livePkg.year)
    const muToday = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString().split('T')[0] // Mauritius (UTC+4)
    if (validUntil && validUntil < muToday) {
      return NextResponse.json(
        { error: 'This billing period has already passed. Please subscribe again from your grade page.' },
        { status: 400 }
      )
    }

    // Idempotency: if the subscription is already active, don't charge again.
    const { data: existingSub } = await (admin as any)
      .from('student_subscriptions')
      .select('id')
      .eq('student_id', user.id)
      .eq('package_id', livePkg.id)
      .eq('status', 'active')
      .maybeSingle()
    if (existingSub) {
      await (admin as any)
        .from('mips_orders')
        .update({ metadata: { ...(order.metadata ?? {}), resolved: true }, updated_at: new Date().toISOString() })
        .eq('id', order.id)
      return NextResponse.json({ ok: true, alreadyActive: true })
    }

    const { data: pending, error: pendingError } = await (admin as any).from('mips_orders')
      .select('id').eq('student_id', user.id).eq('status', 'pending')
      .contains('package_ids', [livePkg.id]).limit(1)
    if (pendingError || pending?.length) {
      return NextResponse.json({ error: 'Check the pending payment before retrying.' }, { status: 409 })
    }

    // Stored ODRP token (admin-only under RLS). Reactivate it — a failed charge may
    // have deactivated it — so the claim can go through.
    const { data: token } = await (admin as any)
      .from('student_payment_tokens')
      .select('id, id_token, max_amount, currency')
      .eq('student_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!token?.id_token) {
      return NextResponse.json(
        { error: 'No payment method on file. Please subscribe again from your grade page.' },
        { status: 400 }
      )
    }

    const { data: gradeRow } = await (admin as any)
      .from('grades')
      .select('live_subscription_price')
      .eq('id', livePkg.grade_id)
      .single()
    const { amount, issue } = recurringPrice(gradeRow?.live_subscription_price, token.max_amount)
    if (issue) return NextResponse.json({ error: issue }, { status: 400 })

    await (admin as any)
      .from('student_payment_tokens')
      .update({ is_active: true, updated_at: new Date().toISOString() })
      .eq('id', token.id)

    const { data: settings } = await (admin as any)
      .from('site_settings').select('mips_environment').eq('id', 1).single()
    const env: MipsEnvironment = (settings?.mips_environment as MipsEnvironment) ?? 'test'

    // Reuses the previous MIPS order id unless MIPS clearly refused it, so a payment that went
    // through but was never recorded is recognised instead of being charged again.
    const result = await claimRenewal({
      admin,
      env,
      studentId: user.id,
      pkg: { id: livePkg.id, month: livePkg.month, year: livePkg.year },
      order: { id: order.id, metadata: order.metadata },
      idToken: token.id_token,
      amount,
      currency: token.currency ?? order.currency ?? 'MUR',
      description: `Live classes (retry) — ${livePkg.month}/${livePkg.year}`,
      source: 'retry',
    })

    if (result.outcome === 'paid' || result.outcome === 'already_paid') {
      // A successful retry is its own Purchase — the month wasn't recorded as paid until now.
      await sendMetaPurchase(admin, result.paidOrderId).catch((err) =>
        console.error('[payment/retry-recurring] sendMetaPurchase failed:', err)
      )
      return NextResponse.json({ ok: true })
    }

    if (result.outcome === 'previously_settled') {
      return NextResponse.json(
        { error: 'This month was already paid for earlier. Please contact us so we can check your access.' },
        { status: 409 }
      )
    }

    if (result.outcome === 'unknown') {
      return NextResponse.json({ error: `${UNKNOWN_OUTCOME_MESSAGE} Please try again in a few minutes.` }, { status: 502 })
    }

    return NextResponse.json(
      { error: `Payment could not be completed${result.reason ? ` (${result.reason})` : ''}. Please check with your bank and try again.` },
      { status: 400 }
    )
  } catch (err) {
    console.error('[payment/retry-recurring]', err)
    return NextResponse.json({ error: 'Could not retry the payment. Please try again.' }, { status: 500 })
  }
}
