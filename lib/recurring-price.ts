// MIPS sets the per-claim ceiling at checkout. It is never a substitute price.
export function recurringPrice(price: unknown, maximum: unknown) {
  const amount = Number(price)
  const limit = Number(maximum)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { amount: 0, issue: 'No recurring price configured for this grade.' }
  }
  if (!Number.isFinite(limit) || limit < amount) {
    return { amount, issue: 'Card authorisation required. Choose “Accept new price & renew” in Orders and Subscriptions.' }
  }
  return { amount, issue: null }
}

export const recurringFields =
  'student_id, package:subscription_packages(grade:grades(id, name, live_subscription_price))'

type Grade = { id: string; name: string; live_subscription_price: number }
type Subscription = { student_id: string; package: { grade: Grade | null } | null }

// Multiple paid months can refer to the same grade. With only one token per
// student, never choose arbitrarily between different subscription grades.
export function recurringGrades(rows: Subscription[]) {
  const grades = new Map<string, Grade | null>()
  for (const row of rows) {
    const grade = row.package?.grade ?? null
    const previous = grades.get(row.student_id)
    grades.set(row.student_id, previous === undefined || previous?.id === grade?.id ? grade : null)
  }
  return grades
}
