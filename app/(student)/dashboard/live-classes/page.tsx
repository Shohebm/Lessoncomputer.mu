import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import {
  Radio, Calendar, ArrowRight, BookOpen,
} from 'lucide-react'
import { LiveClassCountdown } from '@/components/lc/live-class-countdown'
import { LiveMonthsList } from '@/components/lc/live-months-list'
import { JoinLiveClassButton } from '@/components/lc/join-live-class-button'
import { BuySubscribeDialog } from '@/components/lc/buy-subscribe-dialog'
import { DashboardGradeFilter } from '@/components/lc/dashboard-grade-filter'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Live Classes' }

const MONTHS = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
]

type LiveGrade = {
  id: string; name: string; color: string; slug: string
  live_subscription_enabled: boolean; live_subscription_price: number
}

export default async function StudentLiveClassesPage({ searchParams }: { searchParams: Promise<{ grade?: string }> }) {
  const { grade: gradeParam } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const [{ data: profile }, { data: allSubsRaw }] = await Promise.all([
    supabase
      .from('profiles')
      .select('grade_id, parent_phone, grade:grades(id, name, color, slug, live_subscription_enabled, live_subscription_price)')
      .eq('id', user.id)
      .single(),
    (supabase as any)
      .from('student_subscriptions')
      .select('package_id, purchased_at, is_recurring, subscription_type, valid_from, valid_until, package:subscription_packages(package_type, grade:grades(id, name, color, slug, live_subscription_enabled, live_subscription_price))')
      .eq('student_id', user.id)
      .eq('status', 'active'),
  ])

  const hasParentPhone = !!((profile as any)?.parent_phone)
  const profileGrade = (profile?.grade as LiveGrade | null) ?? null
  const allSubs = (allSubsRaw ?? []) as any[]

  // Grades the student is actively enrolled in for live classes. A student can hold live
  // subscriptions in more than one grade; the page shows one grade at a time via ?grade=<id>
  // and offers a switcher when there's more than one. Falls back to the profile grade for
  // browsing when the student isn't subscribed to any live grade yet.
  const enrolledLiveGrades: LiveGrade[] = []
  const seenGrade = new Set<string>()
  for (const s of allSubs) {
    const isLive = s.subscription_type === 'live' || s.package?.package_type === 'live_month'
    const g = s.package?.grade as LiveGrade | undefined
    if (isLive && g?.id && g.live_subscription_enabled && !seenGrade.has(g.id)) {
      seenGrade.add(g.id); enrolledLiveGrades.push(g)
    }
  }
  if (enrolledLiveGrades.length === 0 && profileGrade) enrolledLiveGrades.push(profileGrade)

  const grade =
    enrolledLiveGrades.find((g) => g.id === gradeParam) ??
    enrolledLiveGrades.find((g) => g.id === profile?.grade_id) ??
    enrolledLiveGrades[0] ??
    profileGrade

  if (!grade) {
    return (
      <div className="py-20 text-center">
        <Calendar className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
        <h2 className="font-semibold mb-2">No grade selected</h2>
        <p className="text-sm text-muted-foreground mb-5">Set your grade in account settings.</p>
        <Button asChild size="sm"><Link href="/dashboard/account">Account Settings</Link></Button>
      </div>
    )
  }

  if (!grade.live_subscription_enabled) {
    return (
      <div>
        <div className="mb-8">
          <h1 className="text-2xl font-bold">Live Classes</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Monthly live sessions for {grade.name}</p>
        </div>
        <div className="py-16 text-center rounded-xl border border-border/60">
          <Radio className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground">Live classes are not yet available for {grade.name}.</p>
        </div>
      </div>
    )
  }

  const now = new Date()
  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()

  const subs = allSubs
  const [{ data: livePackages }, { data: videoPackagesRaw }, { data: upcomingClassesRaw }] = await Promise.all([
    supabase
      .from('subscription_packages')
      .select('id, name, month, year, is_archived, subscription_package_chapters(chapter_id, chapter:chapters(id, title, description, order_index, is_visible_to_subscribers))')
      .eq('grade_id', grade.id)
      .eq('package_type', 'live_month')
      .eq('is_active', true)
      .order('year', { ascending: false })
      .order('month', { ascending: false }),
    supabase
      .from('subscription_packages')
      .select('id, name, price, expires_days, subscription_package_chapters(chapter_id)')
      .eq('grade_id', grade.id)
      .neq('package_type', 'live_month')
      .eq('is_active', true)
      .order('name', { ascending: true }),
    // Upcoming published classes from the start of the current month onward — used to show
    // the next class (current month, or a future month the student already subscribed to).
    supabase
      .from('live_classes')
      .select('id, title, meet_url, scheduled_at, is_recurring, recurrence_day_of_week, end_time')
      .eq('grade_id', grade.id)
      .eq('is_published', true)
      .eq('is_archived', false)
      .gte('scheduled_at', monthStart)
      .order('scheduled_at', { ascending: true })
      .limit(12),
  ])

  const subscribedPackageIds = new Set((subs ?? []).map((s: any) => s.package_id).filter(Boolean))

  // Load all published live_month packages for the grade (query above), but only DISPLAY past
  // and current months, plus any FUTURE month the student already subscribed to — so an
  // upcoming subscription (e.g. next month) shows up while unsubscribed future months don't.
  const allLive = (livePackages ?? []) as any[]
  const displayPackages = allLive.filter((p: any) =>
    p.year < currentYear ||
    (p.year === currentYear && p.month <= currentMonth) ||
    subscribedPackageIds.has(p.id)
  )

  const videoPackages = (videoPackagesRaw ?? []).map((p: any) => ({
    id: p.id,
    name: p.name,
    price: Number(p.price),
    chapterCount: (p.subscription_package_chapters ?? []).length,
    expiresDays: p.expires_days ?? null,
  }))
  const videoPackageIds = new Set(videoPackages.map((p) => p.id))
  const subscribedVideoPackageIds = [...subscribedPackageIds].filter((id) => videoPackageIds.has(id as string)) as string[]

  const currentMonthPkg = allLive.find(
    (p: any) => p.month === currentMonth && p.year === currentYear
  )
  // The class to feature in the banner: the next upcoming class in a month the student is
  // subscribed to (this handles a future/upcoming subscription); otherwise the current
  // month's class (so non-subscribers still see this month and a prompt to subscribe).
  const upcomingClasses = (upcomingClassesRaw ?? []) as any[]
  const classMonthKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth() + 1}` }
  const subscribedMonthKeys = new Set(
    displayPackages.filter((p: any) => subscribedPackageIds.has(p.id)).map((p: any) => `${p.year}-${p.month}`)
  )
  const bannerClass =
    upcomingClasses.find((c: any) => subscribedMonthKeys.has(classMonthKey(c.scheduled_at))) ??
    upcomingClasses.find((c: any) => { const d = new Date(c.scheduled_at); return d.getMonth() + 1 === currentMonth && d.getFullYear() === currentYear }) ??
    null
  let bannerMonth = currentMonth, bannerYear = currentYear, bannerPkg = currentMonthPkg
  if (bannerClass) {
    const d = new Date(bannerClass.scheduled_at)
    bannerMonth = d.getMonth() + 1; bannerYear = d.getFullYear()
    bannerPkg = allLive.find((p: any) => p.month === bannerMonth && p.year === bannerYear) ?? currentMonthPkg
  }
  const isSubscribedBannerMonth = bannerPkg ? subscribedPackageIds.has(bannerPkg.id) : false
  const bannerIsCurrent = bannerMonth === currentMonth && bannerYear === currentYear

  // Live access covers any active live subscription that hasn't lapsed yet — current OR
  // upcoming (a future valid_from still counts). Only a fully-expired subscription is "inactive".
  const muToday = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString().split('T')[0] // Mauritius (UTC+4)
  const hasLiveAccess = (subs ?? []).some(
    (s: any) =>
      s.subscription_type === 'live' &&
      (!s.valid_until || s.valid_until >= muToday)
  )

  if (!hasLiveAccess) {
    const livePackageIds = new Set(displayPackages.map((p: any) => p.id))
    const subscribedLivePackageIds = [...subscribedPackageIds].filter((id) => livePackageIds.has(id as string)) as string[]
    return (
      <div>
        <div className="mb-6 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold">Live Classes</h1>
            <p className="text-muted-foreground text-sm mt-0.5">
              Monthly live sessions for <span className="font-medium" style={{ color: grade.color }}>{grade.name}</span>
            </p>
          </div>
          {enrolledLiveGrades.length > 1 && (
            <DashboardGradeFilter grades={enrolledLiveGrades} selectedId={grade.id} basePath="/dashboard/live-classes" />
          )}
        </div>
        <div className="py-16 px-6 text-center rounded-xl border border-primary/20 bg-primary/5">
          <Radio className="w-12 h-12 text-primary/40 mx-auto mb-4" />
          <h2 className="font-semibold mb-2">Your recurring subscription is inactive</h2>
          <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
            Live classes and their resources are available only with an active recurring subscription.
            Subscribe again to instantly restore access to everything for {grade.name}.
          </p>
          {currentMonthPkg ? (
            <div className="flex justify-center">
              <BuySubscribeDialog
                videoPackages={videoPackages}
                subscribedPackageIds={subscribedVideoPackageIds}
                subscribedLivePackageIds={subscribedLivePackageIds}
                gradeName={grade.name}
                liveSubscriptionPrice={grade.live_subscription_price}
                liveSubscriptionEnabled={grade.live_subscription_enabled}
                liveMonthPackageId={currentMonthPkg.id}
                liveMonthLabel={`${MONTHS[currentMonth - 1]} ${currentYear}`}
                pastLivePackages={displayPackages
                  .filter((p: any) => !p.is_archived && (p.year < currentYear || (p.year === currentYear && p.month < currentMonth)))
                  .map((p: any) => ({ id: p.id, name: p.name, month: p.month, year: p.year }))}
                defaultMode="live"
                triggerLabel="Subscribe Now"
                isLoggedIn
              />
            </div>
          ) : (
            <Button asChild><Link href={`/grades/${grade.slug}`}>Browse subscriptions <ArrowRight className="ml-2 w-4 h-4" /></Link></Button>
          )}
        </div>
      </div>
    )
  }

  // Fetch content for subscribed packages only, skipping chapters an admin has hidden from
  // live subscribers (is_visible_to_subscribers = false).
  const subscribedChapterIds = displayPackages
    .filter((p: any) => subscribedPackageIds.has(p.id))
    .flatMap((p: any) => (p.subscription_package_chapters ?? [])
      .filter((c: any) => c.chapter?.is_visible_to_subscribers !== false)
      .map((c: any) => c.chapter_id))

  const videosByChapter: Record<string, any[]> = {}
  const documentsByChapter: Record<string, any[]> = {}
  const notesByChapter: Record<string, any[]> = {}

  if (subscribedChapterIds.length > 0) {
    const [{ data: videos }, { data: docs }, { data: notes }] = await Promise.all([
      supabase.from('videos').select('*').in('chapter_id', subscribedChapterIds).eq('is_published_for_live' as any, true).order('order_index', { ascending: true }).order('created_at', { ascending: true }),
      supabase.from('documents').select('*').in('chapter_id', subscribedChapterIds).eq('is_published_for_live' as any, true).order('order_index').order('created_at', { ascending: false }).order('id'),
      (supabase as any).from('revision_notes').select('id, title, content, content_live, chapter_id').in('chapter_id', subscribedChapterIds).eq('is_published_for_live', true).order('order_index').order('created_at', { ascending: false }).order('id'),
    ])
    for (const v of videos ?? []) {
      videosByChapter[v.chapter_id] ??= []
      videosByChapter[v.chapter_id].push(v)
    }
    for (const d of docs ?? []) {
      documentsByChapter[d.chapter_id] ??= []
      documentsByChapter[d.chapter_id].push(d)
    }
    for (const n of notes ?? []) {
      notesByChapter[n.chapter_id] ??= []
      notesByChapter[n.chapter_id].push(n)
    }
  }

  // Shape packages for the client component
  const monthPackages = displayPackages.map((pkg: any) => ({
    id: pkg.id,
    name: pkg.name,
    month: pkg.month,
    year: pkg.year,
    isArchived: !!pkg.is_archived,
    chapters: (pkg.subscription_package_chapters ?? [])
      .map((c: any) => c.chapter)
      .filter((ch: any) => ch && ch.is_visible_to_subscribers !== false)
      .filter(Boolean)
      .sort((a: any, b: any) => a.order_index - b.order_index),
  }))

  const hasAnyContent = monthPackages.length > 0

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold">Live Classes</h1>
          <p className="text-muted-foreground text-sm mt-0.5">
            Monthly live sessions for <span className="font-medium" style={{ color: grade.color }}>{grade.name}</span>
          </p>
        </div>
        {enrolledLiveGrades.length > 1 && (
          <DashboardGradeFilter grades={enrolledLiveGrades} selectedId={grade.id} basePath="/dashboard/live-classes" />
        )}
      </div>

      {/* Join banner — the next class (current month, or an upcoming month you subscribed to) */}
      {(bannerClass || currentMonthPkg) && (
        <div className={`mb-8 p-5 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-4 ${
          isSubscribedBannerMonth ? 'border-primary/60 ring-1 ring-primary/25 bg-primary/15' : 'border-border/60 bg-card'
        }`}>
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <Radio className="w-4 h-4 text-primary shrink-0" />
              <span className="text-xs font-semibold text-primary uppercase tracking-wide">
                {MONTHS[bannerMonth - 1]} {bannerYear}
                {isSubscribedBannerMonth ? (bannerIsCurrent ? ' — Active' : ' — Upcoming (subscribed)') : (bannerIsCurrent ? ' — Current Month' : ' — Upcoming')}
              </span>
            </div>
            {bannerClass ? (
              <>
                <h3 className="font-semibold text-sm mb-1">{bannerClass.title}</h3>
                <div className="text-sm text-muted-foreground">
                  <LiveClassCountdown
                    scheduledAt={bannerClass.scheduled_at}
                    isRecurring={bannerClass.is_recurring ?? false}
                    recurrenceDayOfWeek={bannerClass.recurrence_day_of_week ?? null}
                    endTime={bannerClass.end_time ?? null}
                  />
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Live class schedule not published yet.</p>
            )}
          </div>
          {isSubscribedBannerMonth ? (
            bannerClass?.meet_url ? (
              <JoinLiveClassButton
                liveClassId={bannerClass.id}
                meetUrl={bannerClass.meet_url}
                gradeId={grade.id}
                scheduledAt={bannerClass.scheduled_at}
                endTime={bannerClass.end_time ?? null}
                isRecurring={bannerClass.is_recurring ?? false}
                recurrenceDayOfWeek={bannerClass.recurrence_day_of_week ?? null}
                hasParentPhone={hasParentPhone}
              />
            ) : (
              <Badge variant="secondary" className="shrink-0">Link coming soon</Badge>
            )
          ) : (
            <p className="text-xs text-muted-foreground shrink-0">Subscribe below to join</p>
          )}
        </div>
      )}

      {/* All months — collapsible list */}
      {!hasAnyContent ? (
        <div className="py-16 text-center rounded-xl border border-border/60">
          <Calendar className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground">No monthly packages published yet for {grade.name}.</p>
        </div>
      ) : (
        <LiveMonthsList
          packages={monthPackages}
          subscribedPackageIds={[...subscribedPackageIds] as string[]}
          videosByChapter={videosByChapter}
          documentsByChapter={documentsByChapter}
          notesByChapter={notesByChapter}
          currentMonth={currentMonth}
          currentYear={currentYear}
          liveSubscriptionPrice={grade.live_subscription_price}
          gradeName={grade.name}
          videoPackages={videoPackages}
          subscribedVideoPackageIds={subscribedVideoPackageIds}
        />
      )}

      {/* CTA if no subscriptions at all */}
      {hasAnyContent && subscribedPackageIds.size === 0 && currentMonthPkg && (
        <div className="mt-8 p-5 rounded-xl border border-primary/20 bg-primary/5 flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="flex-1">
            <p className="font-semibold">Start with this month</p>
            <p className="text-sm text-muted-foreground mt-0.5">
              Subscribe to get access to live classes and all monthly content for {grade.name}.
            </p>
          </div>
          <BuySubscribeDialog
            videoPackages={videoPackages}
            subscribedPackageIds={[]}
            subscribedLivePackageIds={[]}
            gradeName={grade.name}
            liveSubscriptionPrice={grade.live_subscription_price}
            liveSubscriptionEnabled={grade.live_subscription_enabled}
            liveMonthPackageId={currentMonthPkg.id}
            liveMonthLabel={`${MONTHS[currentMonth - 1]} ${currentYear}`}
            pastLivePackages={displayPackages
              .filter((p: any) => !p.is_archived && (p.year < currentYear || (p.year === currentYear && p.month < currentMonth)))
              .map((p: any) => ({ id: p.id, name: p.name, month: p.month, year: p.year }))}
            defaultMode="live"
            triggerLabel="Subscribe Now"
            isLoggedIn
          />
        </div>
      )}
    </div>
  )
}
