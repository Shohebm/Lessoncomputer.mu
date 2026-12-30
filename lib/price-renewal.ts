type Month = { month: number; year: number }
const key = (p: Month) => p.year * 12 + p.month - 1

export function renewalMonth(current: Month, paid: Month[], now = Date.now()) {
  const mu = new Date(now + 4 * 3600000)
  const covered = new Set(paid.map(key))
  let next = Math.max(key(current) + 1, mu.getUTCFullYear() * 12 + mu.getUTCMonth())
  while (covered.has(next)) next++
  return { month: next % 12 + 1, year: Math.floor(next / 12) }
}

export async function priceRenewal(admin: any, studentId: string) {
  const { data: token, error } = await admin.from('student_payment_tokens')
    .select('max_amount, updated_at').eq('student_id', studentId).eq('is_active', true).maybeSingle()
  if (error) throw error
  if (!token) return null
  const subs = await admin.from('student_subscriptions')
    .select('id, is_recurring, package:subscription_packages(month, year, grade_id, grade:grades(name, live_subscription_price, live_subscription_enabled))')
    .eq('student_id', studentId).eq('subscription_type', 'live').eq('status', 'active')
  if (subs.error) throw subs.error
  const recurring = subs.data.filter((s: any) => s.is_recurring)
  if (recurring.length !== 1) return null
  const current = recurring[0].package
  const grade = current?.grade
  const amount = Number(grade?.live_subscription_price)
  if (!grade?.live_subscription_enabled || !current.month || !current.year ||
      !Number.isFinite(amount) || amount <= 0 || amount <= Number(token.max_amount)) return null
  const paid = subs.data.map((s: any) => s.package).filter((p: any) => p?.grade_id === current.grade_id)
  const { month, year } = renewalMonth(current, paid)
  const pkg = await admin.from('subscription_packages').select('id')
    .eq('grade_id', current.grade_id).eq('package_type', 'live_month')
    .eq('month', month).eq('year', year).eq('is_active', true).eq('is_archived', false).maybeSingle()
  if (pkg.error) throw pkg.error
  const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  })
  return { subscriptionId: recurring[0].id, tokenVersion: token.updated_at, packageId: pkg.data?.id,
    gradeName: grade.name, amount, label, previousLimit: Number(token.max_amount) }
}
