type Subscription = {
  package_id: string | null
  subscription_type?: string
  valid_from: string | null
  valid_until: string | null
  package?: { package_type: string | null } | null
}

export function mauritiusToday(now = Date.now()) {
  return new Date(now + 4 * 3600000).toISOString().slice(0, 10)
}

// Callers select only active subscriptions. Current live membership keeps
// the student's previously purchased live months available in the player.
export function playablePackageIds(subs: Subscription[], today = mauritiusToday()) {
  const live = (s: Subscription) => s.subscription_type === 'live' || s.package?.package_type === 'live_month'
  const current = (s: Subscription) =>
    (!s.valid_from || s.valid_from <= today) && (!s.valid_until || s.valid_until >= today)
  const activeLive = subs.some(s => s.package_id && live(s) && current(s))
  return subs.flatMap(s => s.package_id && (live(s) ? activeLive : current(s)) ? [s.package_id] : [])
}

export async function playableChapterIds(client: any, subs: Subscription[], active: boolean) {
  if (!active) return []
  const ids = playablePackageIds(subs)
  if (!ids.length) return []
  const { data, error } = await client.from('subscription_package_chapters')
    .select('chapter_id').in('package_id', ids)
  if (error) {
    console.error('Could not load playable chapters', error.code)
    return []
  }
  return [...new Set<string>(data.map((link: { chapter_id: string }) => link.chapter_id))]
}
