import { mauritiusToday, playableChapterIds } from '@/lib/video-access'
import { tuitionOrder } from '@/lib/tuition-order'
import type { Grade } from '@/lib/types/database'
import { notFound } from 'next/navigation'
import { JsonLd } from '@/components/lc/json-ld'
import { absoluteUrl, breadcrumbJsonLd, organizationRef } from '@/lib/seo'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getCurrencyInfo } from '@/lib/currency'
import { formatMoney } from '@/lib/currency-format'
import { GradePageContent } from '@/components/lc/grade-page-content'
import { DemoVideosButton } from '@/components/lc/demo-videos-button'
import { BuySubscribeDialog } from '@/components/lc/buy-subscribe-dialog'
import { RestoreRecurringButton } from '@/components/lc/restore-recurring-button'
import { TrackedBuyLink } from '@/components/lc/tracked-buy-link'
import { GradePageViewTracker } from '@/components/lc/grade-page-view-tracker'
import type { Product } from '@/lib/track'
import { LiveClassSchedule } from '@/components/lc/live-class-schedule'
import { Badge } from '@/components/ui/badge'
import { BookOpen, Users, Package, Clock, Radio, AlertCircle, RefreshCw } from 'lucide-react'
import { getBillingSettings, getTargetMonth } from '@/lib/subscription-billing'

interface PageProps {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ buy?: string; pkg?: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const supabase = await createClient()
  const { data: grade }: { data: Pick<Grade, 'name' | 'description'> | null } = await supabase
    .from('grades')
    .select('name, description')
    .eq('slug', slug)
    .eq('is_active', true)
    .single()

  if (!grade) return { title: 'Course Not Found' }

  const title = `${grade.name} — Cambridge Computer Science Tuition`
  const description =
    grade.description ??
    `${grade.name} video lessons and live classes on LessonComputer.mu — expert Cambridge Computer Science tuition for Mauritius and worldwide.`

  return {
    title,
    description,
    alternates: { canonical: `/grades/${slug}` },
    openGraph: {
      title,
      description,
      type: 'website',
      siteName: 'LessonComputer.mu',
      url: `/grades/${slug}`,
    },
    twitter: { card: 'summary_large_image', title, description },
  }
}

export default async function GradePage({ params, searchParams }: PageProps) {
  const { slug } = await params
  // A guest who clicked Subscribe/Buy is sent to /login?redirectTo=<this page>?buy=... —
  // once they're back here signed in, these tell us which purchase dialog to auto-open so
  // they can continue straight away instead of landing on a bare grade page (or dashboard).
  const { buy: buyIntent, pkg: buyPackageId } = await searchParams
  const supabase = await createClient()

  const now = new Date()

  const { data: grade }: { data: Grade | null } = await supabase
    .from('grades')
    .select('*')
    .eq('slug', slug)
    .eq('is_active', true)
    .single()

  if (!grade) notFound()

  const { data: { user } } = await supabase.auth.getUser()

  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()

  // Determine which month to sell based on enrollment cutoff
  const billing = await getBillingSettings(supabase)
  const target = getTargetMonth(now, billing.cutoffDay)
  const afterCutoff = !target.isCurrentMonth

  // The live class schedule shown on this page is for the TARGET month (the one being sold —
  // October once enrolment for September has closed), not always the current calendar month.
  const targetMonthStart = new Date(target.year, target.month - 1, 1).toISOString()
  const targetMonthEnd = new Date(target.year, target.month, 1).toISOString()

  // Next calendar month (used to offer re-subscribe when current month is already subscribed)
  const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  const nextMonthNum = nextMonthDate.getMonth() + 1
  const nextMonthYear = nextMonthDate.getFullYear()

  const [
    { data: videos },
    { data: liveClasses },
    { data: chapters },
    { data: rawPackages },
    { data: documents },
    { data: notes },
    { data: counts, error: countError },
    { data: currentLivePackage },
    { data: pastLivePackages },
    { data: nextMonthLivePackage },
  ] = await Promise.all([
    // Catalogue view: lists every published video WITHOUT streamable_url (paid stream
    // URLs must never reach the browser). Demo URLs are fetched separately below.
    tuitionOrder(() => (supabase as any)
      .from('videos_catalogue')
      .select('*')
      .eq('grade_id', grade.id)
      .eq('is_published', true), true),
    // Catalogue view: schedule/title only, no meet_url / streamable_replay_url.
    supabase
      .from('live_classes_catalogue')
      .select('*')
      .eq('grade_id', grade.id)
      .gte('scheduled_at', targetMonthStart)
      .lt('scheduled_at', targetMonthEnd)
      .order('scheduled_at', { ascending: true }),
    supabase
      .from('chapters')
      .select('*')
      .eq('grade_id', grade.id)
      .order('order_index'),
    supabase
      .from('subscription_packages')
      .select('id, name, description, price, expires_days, subscription_package_chapters(chapter_id)')
      .eq('grade_id', grade.id)
      .eq('is_active', true)
      .or('package_type.eq.video,package_type.is.null')
      .order('name', { ascending: true }),
    tuitionOrder(() => (supabase as any)
      .from('documents')
      .select('id, title, description, chapter_id, file_url, file_name')
      .eq('grade_id', grade.id)
      .eq('is_published', true)),
    tuitionOrder(() => (supabase as any).from('revision_notes').select('id, title, chapter_id')
      .eq('grade_id', grade.id).eq('is_published', true)),
    (supabase as any).from('tuition_counts').select('chapter_id, videos, documents, notes')
      .eq('grade_id', grade.id).eq('grade_total', false).not('chapter_id', 'is', null),
    supabase
      .from('subscription_packages')
      .select('id, name, price, month, year, subscription_package_chapters(chapter_id)')
      .eq('grade_id', grade.id)
      .eq('package_type', 'live_month')
      .eq('month', target.month)
      .eq('year', target.year)
      .eq('is_active', true)
      .eq('is_archived', false)
      .maybeSingle(),
    supabase
      .from('subscription_packages')
      .select('id, name, month, year')
      .eq('grade_id', grade.id)
      .eq('package_type', 'live_month')
      .eq('is_active', true)
      .eq('is_archived', false)
      .or(`year.lt.${target.year},and(year.eq.${target.year},month.lt.${target.month})`)
      .order('year', { ascending: false })
      .order('month', { ascending: false }),
    supabase
      .from('subscription_packages')
      .select('id, name, month, year')
      .eq('grade_id', grade.id)
      .eq('package_type', 'live_month')
      .eq('month', nextMonthNum)
      .eq('year', nextMonthYear)
      .eq('is_active', true)
      .eq('is_archived', false)
      .maybeSingle(),
  ])

  let unlockedChapters: string[] = []
  let subscribedVideoPackageIds: string[] = []
  let subscribedLivePackageIds: string[] = []
  let isLiveSubscribed = false
  let isNextMonthSubscribed = false
  let hasRecurringLive = false
  let restorableSubscriptionId: string | null = null

  if (user) {
    const today = mauritiusToday()
    // No date filter — we need all active subs including upcoming ones for the recurring check
    const [{ data: subs }, { data: profile }] = await Promise.all([
      (supabase as any).from('student_subscriptions')
        .select('id, package_id, is_recurring, valid_from, valid_until, subscription_type, package:subscription_packages(package_type)')
        .eq('student_id', user.id).eq('status', 'active').not('package_id', 'is', null),
      (supabase as any).from('profiles').select('is_active').eq('id', user.id).single(),
    ])
    unlockedChapters = await playableChapterIds(supabase, subs ?? [], profile?.is_active === true)

    const videoPackageIds = new Set((rawPackages ?? []).map((p: any) => p.id))
    const pastLiveIds = new Set((pastLivePackages ?? []).map((p: any) => p.id))
    // All live package IDs for this grade (past + current/next target month + next calendar month)
    const allGradeLiveIds = new Set([
      ...Array.from(pastLiveIds),
      ...((currentLivePackage as any)?.id ? [(currentLivePackage as any).id] : []),
      ...((nextMonthLivePackage as any)?.id ? [(nextMonthLivePackage as any).id] : []),
    ])

    for (const s of subs ?? []) {
      if (!s.package_id) continue

      // Apply date gate in JS for video/content access
      const accessible = (!s.valid_from || s.valid_from <= today) && (!s.valid_until || s.valid_until >= today)

      if (accessible) {
        if (videoPackageIds.has(s.package_id)) subscribedVideoPackageIds.push(s.package_id)
        if (currentLivePackage && s.package_id === (currentLivePackage as any).id) {
          isLiveSubscribed = true
          subscribedLivePackageIds.push(s.package_id)
        }
      }

      // A past live month the student already PAID for must not be offered for
      // re-purchase in "Also add past months" — this is independent of the date gate
      // (a past month's access window has closed, so it is not "accessible" today).
      if (pastLiveIds.has(s.package_id)) subscribedLivePackageIds.push(s.package_id)

      // Track next month subscription (accessible or upcoming)
      if (nextMonthLivePackage && s.package_id === (nextMonthLivePackage as any).id) {
        isNextMonthSubscribed = true
        subscribedLivePackageIds.push(s.package_id)
      }

      // Recurring check has no date gate — an upcoming recurring sub still blocks a new purchase
      if ((s as any).is_recurring && allGradeLiveIds.has(s.package_id)) {
        hasRecurringLive = true
      }

      // Already paid for the current/next sellable month but auto-renewal was cancelled
      // (is_recurring=false) — offer "Restore recurring" instead of a fresh purchase.
      // No date gate: a future paid month (valid_from > today) still counts.
      const isTargetMonth =
        (currentLivePackage && s.package_id === (currentLivePackage as any).id) ||
        (nextMonthLivePackage && s.package_id === (nextMonthLivePackage as any).id)
      const notExpired = !s.valid_until || s.valid_until >= today
      if (isTargetMonth && !(s as any).is_recurring && notExpired) {
        restorableSubscriptionId = s.id
      }
    }
  }

  // Demo videos are publicly previewable, so we DO need their stream URL — but only theirs.
  // RLS allows anon to read streamable_url for is_demo rows; paid rows return nothing.
  const demoUrlById = new Map<string, string>()
  const demoIds = (videos ?? []).filter((v: any) => v.is_demo).map((v: any) => v.id)
  if (demoIds.length > 0) {
    const { data: demoRows } = await supabase
      .from('videos')
      .select('id, streamable_url')
      .in('id', demoIds)
    for (const d of (demoRows ?? []) as any[]) if (d.streamable_url) demoUrlById.set(d.id, d.streamable_url)
  }

  // All playable demo videos for this grade — surfaced up top so any student (live or
  // video-package) can preview lessons before subscribing to anything.
  const demoVideosForButton = (videos ?? [])
    .filter((v: any) => v.is_demo && demoUrlById.has(v.id))
    .map((v: any) => ({ id: v.id, title: v.title, streamable_url: demoUrlById.get(v.id)! }))

  const gradeRef = { name: (grade as any).name, color: (grade as any).color, slug: (grade as any).slug }
  const videosByChapter: Record<string, any[]> = {}
  const unchapteredVideos: any[] = []

  for (const raw of videos ?? []) {
    // Attach the grade (VideoCard renders video.grade.name) and the demo URL where allowed.
    const v = { ...raw, grade: gradeRef, streamable_url: demoUrlById.get(raw.id) ?? null }
    if (v.chapter_id) {
      videosByChapter[v.chapter_id] ??= []
      videosByChapter[v.chapter_id]!.push(v)
    } else {
      unchapteredVideos.push(v)
    }
  }

  const packages = (rawPackages ?? []).map((p: any) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    price: p.price,
    expires_days: p.expires_days ?? null,
    chapterIds: (p.subscription_package_chapters ?? []).map((c: any) => c.chapter_id),
  }))

  const documentsByChapter: Record<string, any[]> = {}
  for (const d of documents ?? []) {
    if (d.chapter_id) {
      documentsByChapter[d.chapter_id] ??= []
      documentsByChapter[d.chapter_id]!.push(d)
    }
  }

  const notesByChapter: Record<string, { id: string; title: string }[]> = {}
  for (const note of notes ?? []) {
    if (note.chapter_id) (notesByChapter[note.chapter_id] ??= []).push(note)
  }
  if (countError) console.error('Could not load chapter totals', countError.message)
  const countsByChapter = Object.fromEntries((counts ?? []).map((row: any) => [row.chapter_id, row]))

  const hasPackages = packages.length > 0
  const liveSubscriptionEnabled = (grade as any).live_subscription_enabled ?? false
  const liveSubscriptionPrice = (grade as any).live_subscription_price ?? 0
  const currency = await getCurrencyInfo()

  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
  const liveMonthLabel = currentLivePackage
    ? `${MONTHS[(currentLivePackage as any).month - 1]} ${(currentLivePackage as any).year}`
    : `${MONTHS[target.month - 1]} ${target.year}`
  const closedMonthLabel = afterCutoff ? `${MONTHS[currentMonth - 1]} ${currentYear}` : null

  const liveMonthChapterIds: string[] = isLiveSubscribed && currentLivePackage
    ? ((currentLivePackage as any).subscription_package_chapters ?? []).map((c: any) => c.chapter_id)
    : []

  // Next automatic charge for a recurring purchase of a given month: the billing cron charges
  // on the billing day of the paid month (capped to month length) for the following month.
  const renewalDateLabel = (month: number, year: number) => {
    const day = Math.min(billing.billingDay, new Date(year, month, 0).getDate())
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const d = new Date(Math.max(new Date(year, month - 1, day).getTime(), tomorrow.getTime()))
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  }

  // Every paid product shown on this page, for the view_item tracking event.
  const viewItemProducts: Product[] = [
    ...(liveSubscriptionEnabled ? [{
      item_id: (currentLivePackage as any)?.id ?? `live-${grade.slug}`,
      item_name: `${liveMonthLabel} Live Classes`,
      item_category: 'live_class' as const,
      item_category2: grade.slug,
      price: liveSubscriptionPrice,
      quantity: 1 as const,
    }] : []),
    ...packages.map((p) => ({
      item_id: p.id,
      item_name: p.name,
      item_category: 'video_package' as const,
      item_category2: grade.slug,
      price: p.price,
      quantity: 1 as const,
    })),
  ]

  const dialogPackageList = packages.map((p) => ({
    id: p.id,
    name: p.name,
    price: p.price,
    chapterCount: p.chapterIds.length,
    expiresDays: p.expires_days,
  }))

  const g = grade as any
  const courseDescription =
    g.description ??
    `${g.name} Cambridge Computer Science tuition — video lessons and live online classes, taught from Mauritius, open to students worldwide.`
  const courseJsonLd = {
    '@type': 'Course',
    '@id': absoluteUrl(`/grades/${g.slug}#course`),
    name: `${g.name} — Cambridge Computer Science`,
    description: courseDescription,
    url: absoluteUrl(`/grades/${g.slug}`),
    inLanguage: 'en',
    provider: organizationRef(),
    hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'online' },
    ...(liveSubscriptionEnabled && liveSubscriptionPrice > 0
      ? {
          offers: {
            '@type': 'Offer',
            category: 'Subscription',
            price: liveSubscriptionPrice,
            priceCurrency: 'MUR',
            url: absoluteUrl(`/grades/${g.slug}`),
          },
        }
      : {}),
  }
  const breadcrumbs = breadcrumbJsonLd([
    { name: 'Home', path: '/' },
    { name: 'Courses', path: '/grades' },
    { name: g.name, path: `/grades/${g.slug}` },
  ])

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
      <JsonLd data={[courseJsonLd, breadcrumbs]} />
      <header className="mb-8">
        <div className="flex items-center gap-3 mb-3">
          <div
            className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center font-bold text-lg shrink-0"
            style={{ backgroundColor: `${grade.color}20`, color: grade.color }}
          >
            {(() => {
              // Compact badge that always fits the icon: leading digits for numeric
              // grades (7, 10, 11) or the first letter for text names (O level → O).
              const stripped = grade.name.replace(/^Grade\s+/i, '').trim() || grade.name
              const digits = stripped.match(/^\d+/)
              return digits ? digits[0] : stripped.charAt(0).toUpperCase()
            })()}
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold leading-tight">{grade.name}</h1>
            {grade.description && (
              <p className="text-sm text-muted-foreground mt-0.5">{grade.description}</p>
            )}
          </div>
        </div>
      </header>

      {(slug === 'o-level-paper1-0478-2210' || slug === 'grade-11') && (
        <div className="mb-8 p-4 rounded-xl border border-border/60 bg-card">
          <p className="text-sm font-semibold text-foreground mb-1">0478 or 2210 — which am I on?</p>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Cambridge IGCSE Computer Science 0478 and Cambridge O Level Computer Science 2210 share the
            same subject content and the same two papers. Your syllabus code is printed at the top of
            your past papers and on your statement of entry. Students on either syllabus are taught
            together in the same class, and your past-paper practice is matched to your code.
          </p>
        </div>
      )}

      <GradePageViewTracker grade={grade.slug} products={viewItemProducts} />
      <DemoVideosButton videos={demoVideosForButton} grade={grade.slug} />

      {/* Live class subscription banner */}
      {liveSubscriptionEnabled && (
        <div className="mb-8 space-y-3">
          {/* Enrollment closed notice */}
          {afterCutoff && closedMonthLabel && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-300">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>
                Enrolment for <strong>{closedMonthLabel}</strong> is now closed.
                Subscribe below for <strong>{liveMonthLabel}</strong> — access begins 1&nbsp;{liveMonthLabel}.
              </span>
            </div>
          )}

          <div className="p-5 rounded-xl border border-primary/20 bg-primary/5 flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <Radio className="w-4 h-4 text-primary shrink-0" />
                <span className="text-xs font-semibold text-primary uppercase tracking-wide">
                  Live Classes — {liveMonthLabel}
                  {afterCutoff && <span className="ml-2 normal-case font-normal text-muted-foreground">(upcoming)</span>}
                </span>
              </div>
              {liveClasses && liveClasses.length > 0 ? (
                <>
                  <h3 className="font-semibold text-sm mb-1 leading-snug">{liveClasses[0].title}</h3>
                  <div className="flex items-start gap-1.5 text-sm text-muted-foreground">
                    <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <LiveClassSchedule
                      scheduledAt={liveClasses[0].scheduled_at}
                      isRecurring={liveClasses[0].is_recurring ?? false}
                      recurrenceDayOfWeek={liveClasses[0].recurrence_day_of_week ?? null}
                      endTime={liveClasses[0].end_time ?? null}
                    />
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Live classes for {liveMonthLabel}</p>
              )}
              <p className="text-xs font-medium text-primary mt-2">
                1 month access · Video recordings available after each class
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <span className="text-lg font-bold text-primary">
                {formatMoney(liveSubscriptionPrice, currency)}<span className="text-sm font-normal text-muted-foreground">/mo</span>
              </span>
              {isLiveSubscribed ? (
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2">
                  <Badge className="gap-1 bg-primary/10 text-primary border-primary/20" variant="outline">
                    <Radio className="w-3 h-3" /> {afterCutoff ? 'Enrolled for ' + liveMonthLabel : 'Subscribed'}
                  </Badge>
                  {/* Allow subscribing for next month when not on recurring billing */}
                  {!hasRecurringLive && nextMonthLivePackage && !isNextMonthSubscribed && user && (
                    <BuySubscribeDialog
                      videoPackages={dialogPackageList}
                      subscribedPackageIds={subscribedVideoPackageIds}
                      gradeName={grade.name}
                      gradeSlug={grade.slug}
                      liveSubscriptionPrice={liveSubscriptionPrice}
                      liveSubscriptionEnabled={liveSubscriptionEnabled}
                      liveMonthPackageId={(nextMonthLivePackage as any).id}
                      liveMonthLabel={`${MONTHS[(nextMonthLivePackage as any).month - 1]} ${(nextMonthLivePackage as any).year}`}
                      renewalDateLabel={renewalDateLabel((nextMonthLivePackage as any).month, (nextMonthLivePackage as any).year)}
                      pastLivePackages={(pastLivePackages ?? []) as any}
                      subscribedLivePackageIds={subscribedLivePackageIds}
                      defaultMode="live"
                      triggerLabel={`Subscribe for ${MONTHS[(nextMonthLivePackage as any).month - 1]}`}
                      triggerSize="sm"
                      isNextMonthMode={true}
                      isLoggedIn={!!user}
                    />
                  )}
                  {/* Next month already paid for but auto-renewal was cancelled */}
                  {!hasRecurringLive && isNextMonthSubscribed && restorableSubscriptionId && user && (
                    <RestoreRecurringButton subscriptionId={restorableSubscriptionId} />
                  )}
                </div>
              ) : hasRecurringLive ? (
                <div className="flex flex-col items-end gap-1">
                  <Badge className="gap-1 bg-green-100 text-green-700 border-green-300 dark:bg-green-950/30 dark:text-green-400 dark:border-green-800" variant="outline">
                    <RefreshCw className="w-3 h-3" /> Auto-renewal active
                  </Badge>
                  <span className="text-xs text-muted-foreground">Next month charged on day {billing.billingDay}</span>
                </div>
              ) : restorableSubscriptionId && user ? (
                <div className="flex flex-col items-end gap-1">
                  <RestoreRecurringButton subscriptionId={restorableSubscriptionId} />
                  <span className="text-xs text-muted-foreground">Already paid for {liveMonthLabel} — just resume auto-renewal</span>
                </div>
              ) : user ? (
                <BuySubscribeDialog
                  videoPackages={dialogPackageList}
                  subscribedPackageIds={subscribedVideoPackageIds}
                  gradeName={grade.name}
                  gradeSlug={grade.slug}
                  liveSubscriptionPrice={liveSubscriptionPrice}
                  liveSubscriptionEnabled={liveSubscriptionEnabled}
                  liveMonthPackageId={(currentLivePackage as any)?.id}
                  liveMonthLabel={liveMonthLabel}
                  renewalDateLabel={currentLivePackage ? renewalDateLabel((currentLivePackage as any).month, (currentLivePackage as any).year) : undefined}
                  pastLivePackages={(pastLivePackages ?? []) as any}
                  subscribedLivePackageIds={subscribedLivePackageIds}
                  defaultMode="live"
                  triggerLabel={afterCutoff ? `Subscribe for ${liveMonthLabel}` : 'Subscribe'}
                  isNextMonthMode={afterCutoff}
                  isLoggedIn={!!user}
                  autoOpen={buyIntent === 'live'}
                />
              ) : (
                <TrackedBuyLink
                  href={`/login?redirectTo=${encodeURIComponent(`/grades/${grade.slug}?buy=live`)}`}
                  grade={grade.slug}
                  product={{
                    item_id: (currentLivePackage as any)?.id ?? `live-${grade.slug}`,
                    item_name: `${liveMonthLabel} Live Classes`,
                    item_category: 'live_class',
                    item_category2: grade.slug,
                    price: liveSubscriptionPrice,
                    quantity: 1,
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground hover:bg-accent text-sm font-medium transition-colors"
                >
                  <Radio className="w-4 h-4" />
                  Subscribe
                </TrackedBuyLink>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Video content is only shown when at least one video package exists — without a
          package the per-chapter lessons aren't offered to students. */}
      {hasPackages && (
        <section className="mb-12">
          {/* "Or" separator — only shown when live subscription banner is visible */}
          {liveSubscriptionEnabled && (
            <div className="flex items-center gap-4 mb-8">
              <div className="flex-1 border-t border-border/60" />
              <span className="text-sm font-semibold text-muted-foreground uppercase tracking-widest px-2">Or</span>
              <div className="flex-1 border-t border-border/60" />
            </div>
          )}

          <h2 className="text-lg sm:text-xl font-semibold mb-5 flex items-center gap-2">
            <Package className="w-5 h-5 text-primary" /> Video Packages
          </h2>
          <GradePageContent
            packages={packages}
            chapters={chapters ?? []}
            unlockedChapters={unlockedChapters}
            videosByChapter={videosByChapter}
            documentsByChapter={documentsByChapter}
            notesByChapter={notesByChapter}
            countsByChapter={countsByChapter}
            unchapteredVideos={unchapteredVideos}
            gradeColor={grade.color}
            gradeSlug={grade.slug}
            subscribedVideoPackageIds={subscribedVideoPackageIds}
            subscribedLivePackageIds={subscribedLivePackageIds}
            isLoggedIn={!!user}
            gradeName={grade.name}
            liveSubscriptionEnabled={liveSubscriptionEnabled}
            liveSubscriptionPrice={liveSubscriptionPrice}
            liveMonthChapterIds={liveMonthChapterIds}
            liveMonthLabel={liveMonthLabel}
            liveMonthPackageId={(currentLivePackage as any)?.id}
            pastLivePackages={(pastLivePackages ?? []) as any}
            autoOpenPackageId={buyIntent === 'video' ? buyPackageId : undefined}
          />
        </section>
      )}

      {!hasPackages && !liveSubscriptionEnabled && (
        <div className="py-24 text-center">
          <BookOpen className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground">
            This course opens for the [MONTH YEAR] cohort. Join the waitlist and we will email you
            the moment enrolment opens.
          </p>
        </div>
      )}
    </div>
  )
}
