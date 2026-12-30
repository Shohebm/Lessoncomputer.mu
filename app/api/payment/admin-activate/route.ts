import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceRoleClient } from '@/lib/supabase/server'
import { getMonthDateRange } from '@/lib/subscription-billing'
import { sendMetaPurchase } from '@/lib/meta-capi'
import { hasAdminMfa, MFA_REQUIRED_ERROR } from '@/lib/admin-mfa'

// Admin-only: manually activate subscriptions for a pending order (e.g. a bank transfer or
// cash payment reconciled outside MIPS). A failed order was never actually paid — it must be
// retried or re-purchased by the student, not activated for free.
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if ((profile as any)?.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!(await hasAdminMfa(supabase))) return NextResponse.json({ error: MFA_REQUIRED_ERROR }, { status: 403 })

  const { orderId } = await req.json() as { orderId: string }
  if (!orderId) return NextResponse.json({ error: 'orderId required' }, { status: 400 })

  const admin = createServiceRoleClient()

  const { data: orderRaw } = await (admin as any)
    .from('mips_orders')
    .select('*')
    .eq('id', orderId)
    .single()

  if (!orderRaw) return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  if (orderRaw.status === 'paid') return NextResponse.json({ ok: true, alreadyPaid: true })
  if (orderRaw.status !== 'pending') {
    return NextResponse.json({ error: `Only pending orders can be manually activated (this order is ${orderRaw.status}).` }, { status: 400 })
  }

  if (orderRaw.renewal_for) return NextResponse.json({ error: 'Complete the price change through MIPS from Orders and Subscriptions.' }, { status: 409 })

  // Resolve valid_from/valid_until for live packages
  const { data: pkgRows } = await (admin as any)
    .from('subscription_packages')
    .select('id, package_type, month, year, grade_id, expires_days')
    .in('id', orderRaw.package_ids)
  const pkgMap = new Map<string, { package_type: string; month: number | null; year: number | null; grade_id: string | null; expires_days: number | null }>(
    (pkgRows ?? []).map((p: any) => [p.id, p])
  )

  // Per-grade video validity (weeks). NULL = unlimited.
  const videoGradeIds = [...new Set((pkgRows ?? [])
    .filter((p: any) => p.package_type !== 'live_month' && p.grade_id)
    .map((p: any) => p.grade_id))]
  const videoWeeksByGrade = new Map<string, number | null>()
  if (videoGradeIds.length > 0) {
    const { data: gradeRows } = await (admin as any)
      .from('grades').select('id, video_validity_weeks').in('id', videoGradeIds)
    for (const g of (gradeRows ?? []) as any[]) videoWeeksByGrade.set(g.id, g.video_validity_weeks ?? null)
  }
  const muToday = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString().split('T')[0] // Mauritius (UTC+4)
  const addDays = (isoDate: string, days: number) => {
    const d = new Date(isoDate + 'T00:00:00Z')
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().split('T')[0]
  }

  const subscriptionRows = (orderRaw.package_ids as string[]).map((packageId) => {
    const pkg = pkgMap.get(packageId)
    const isLivePkg = pkg?.package_type === 'live_month'
    let dates: { validFrom: string | null; validUntil: string | null }
    if (isLivePkg && pkg?.month && pkg?.year) {
      dates = getMonthDateRange(pkg.month, pkg.year)
    } else {
      // Package's own access duration (expires_days) wins; else the grade default.
      const gradeWeeks = pkg?.grade_id ? videoWeeksByGrade.get(pkg.grade_id) : null
      const days = pkg?.expires_days ?? (gradeWeeks && gradeWeeks > 0 ? gradeWeeks * 7 : null)
      dates = (days && days > 0)
        ? { validFrom: muToday, validUntil: addDays(muToday, days) }
        : { validFrom: null, validUntil: null }
    }
    return {
      student_id:        orderRaw.student_id,
      package_id:        packageId,
      subscription_type: isLivePkg ? 'live' : 'video',
      is_recurring:      orderRaw.is_recurring && isLivePkg,
      status:            'active',
      valid_from:        dates.validFrom,
      valid_until:       dates.validUntil,
    }
  })

  const { error: subError } = await (admin as any)
    .from('student_subscriptions')
    .upsert(subscriptionRows, { onConflict: 'student_id,package_id' })

  if (subError) return NextResponse.json({ error: subError.message }, { status: 500 })

  await (admin as any)
    .from('mips_orders')
    .update({ status: 'paid', updated_at: new Date().toISOString() })
    .eq('id', orderId)

  // A manually-activated order is still a real sale (e.g. a bank transfer reconciled
  // outside MIPS) — no browser session exists for it, so this is the only Purchase signal.
  await sendMetaPurchase(admin, orderId).catch((err) =>
    console.error('[admin-activate] sendMetaPurchase failed:', err)
  )

  console.log('[admin-activate] Manually activated order:', orderId, 'by admin:', user.id)
  return NextResponse.json({ ok: true })
}
