import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { DEFAULT_OG_IMAGE, absoluteUrl, breadcrumbJsonLd, organizationRef } from '@/lib/seo'
import { JsonLd } from '@/components/lc/json-ld'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { StreamablePlayer } from '@/components/lc/streamable-player'
import { VideoDescription } from '@/components/lc/video-description'
import { VideoPlaylist, type PlaylistPackage } from '@/components/lc/video-playlist'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Clock, ArrowLeft, Lock, BookOpen, Package } from 'lucide-react'

interface PageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ live?: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params
  const supabase = await createClient()
  const { data } = await supabase
    .from('videos_catalogue')
    .select('title, description, grade_id, thumbnail_url, is_published')
    .eq('id', id)
    .maybeSingle()

  if (!data) return { title: 'Video Lesson' }
  const image = (data as any).thumbnail_url
    ? { url: (data as any).thumbnail_url as string, alt: (data as any).title as string }
    : DEFAULT_OG_IMAGE

  const { data: gradeRow } = await supabase
    .from('grades').select('name').eq('id', (data as any).grade_id).maybeSingle()
  const grade = gradeRow as { name: string } | null
  // The root layout's title template appends "| LessonComputer.mu".
  const title = `${data.title}${grade ? ` — ${grade.name}` : ''}`
  const socialTitle = `${title} | LessonComputer.mu`
  const description =
    data.description ??
    `Watch "${data.title}" on LessonComputer.mu — Cambridge Computer Science video lessons for students in Mauritius and worldwide.`

  return {
    title,
    description,
    alternates: { canonical: `/videos/${id}` },
    // Live-only videos are reachable only with ?live=1, so the canonical URL would 404.
    ...((data as any).is_published ? {} : { robots: { index: false, follow: false } }),
    openGraph: { title: socialTitle, description, type: 'video.other', siteName: 'LessonComputer.mu', url: `/videos/${id}`, images: [image] },
    twitter: { card: 'summary_large_image', title: socialTitle, description, images: [image.url] },
  }
}

export default async function VideoPage({ params, searchParams }: PageProps) {
  const { id } = await params
  const { live } = await searchParams
  const isLiveContext = live === '1'
  const supabase = await createClient()

  // Read catalogue metadata first (never contains streamable_url). This lets the page
  // render the "Subscription required" upsell to non-subscribers instead of 404-ing.
  let meta: any = null
  if (isLiveContext) {
    const { data } = await supabase
      .from('videos_catalogue')
      .select('*')
      .eq('id', id)
      .or('is_published.eq.true,is_published_for_live.eq.true' as any)
      .maybeSingle()
    meta = data
  } else {
    const { data } = await supabase
      .from('videos_catalogue')
      .select('*')
      .eq('id', id)
      .eq('is_published', true)
      .maybeSingle()
    meta = data
  }

  if (!meta) notFound()

  const [{ data: gradeRow }, { data: chapterRow }] = await Promise.all([
    supabase.from('grades').select('name, color, slug').eq('id', meta.grade_id).maybeSingle(),
    meta.chapter_id
      ? supabase.from('chapters').select('title').eq('id', meta.chapter_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const video: any = { ...meta, grade: gradeRow, chapter: chapterRow }

  const { data: { user } } = await supabase.auth.getUser()

  // A deactivated (suspended) student loses access to paid content, even via a direct
  // link — treat them like a non-subscriber (free/demo content still shows).
  let isActiveStudent = true
  if (user) {
    const { data: prof } = await supabase.from('profiles').select('is_active').eq('id', user.id).single()
    isActiveStudent = (prof as any)?.is_active !== false
  }

  let hasAccess = video.is_free || video.is_demo
  let pkgIds: string[] = []

  if (user && isActiveStudent && video.chapter_id) {
    const { data: subs } = await supabase
      .from('student_subscriptions')
      .select('package_id, subscription_type, valid_from, valid_until, package:subscription_packages(package_type)')
      .eq('student_id', user.id)
      .eq('status', 'active')
      .not('package_id', 'is', null)

    // Access rule:
    //  - Video packages: valid within their validity window (valid_from..valid_until);
    //    NULL dates = unlimited (grade not configured / legacy purchases).
    //  - Live packages: while the student remains an ACTIVE live member (has at least
    //    one currently-valid live subscription), they can watch content from EVERY live
    //    month they've subscribed to. Once their live membership lapses, live content locks.
    const muToday = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString().split('T')[0] // Mauritius (UTC+4)
    const isLiveSub = (s: any) => s.subscription_type === 'live' || s.package?.package_type === 'live_month'
    const isCurrentlyValid = (s: any) =>
      (!s.valid_from || s.valid_from <= muToday) && (!s.valid_until || s.valid_until >= muToday)
    const activeLiveMember = ((subs ?? []) as any[]).some((s) => isLiveSub(s) && isCurrentlyValid(s))
    pkgIds = ((subs ?? []) as any[])
      .filter((s) => (isLiveSub(s) ? activeLiveMember : isCurrentlyValid(s)))
      .map((s) => s.package_id)
      .filter(Boolean)

    if (!hasAccess && pkgIds.length > 0) {
      const { data: link } = await supabase
        .from('subscription_package_chapters')
        .select('package_id')
        .eq('chapter_id', video.chapter_id)
        .in('package_id', pkgIds)
        .limit(1)
        .maybeSingle()

      hasAccess = !!link
    }
  }

  // Record that the student watched this video (open = watched) for the
  // dashboard completion %. Idempotent per (student, video).
  if (user && hasAccess) {
    await (supabase as any)
      .from('video_progress')
      .upsert({ student_id: user.id, video_id: video.id, watched_at: new Date().toISOString() }, { onConflict: 'student_id,video_id' })
  }

  // Completion ticks in the playlist sidebar — every video this student has marked done.
  let watchedVideoIds: string[] = []
  if (user) {
    const { data: watched } = await (supabase as any)
      .from('video_progress')
      .select('video_id')
      .eq('student_id', user.id)
    watchedVideoIds = ((watched ?? []) as { video_id: string }[]).map((w) => w.video_id)
  }

  // Build playlist for authenticated users with subscriptions
  let playlistData: PlaylistPackage[] = []
  if (user && pkgIds.length > 0) {
    const publishedField = isLiveContext ? 'is_published_for_live' : 'is_published'
    const pkgType = isLiveContext ? 'live_month' : 'video'

    const { data: packages } = await supabase
      .from('subscription_packages')
      .select('id, name, package_type, month, year, grade_id, grade:grades(id, name)')
      .in('id', pkgIds)
      .eq('package_type', pkgType)
      .order('year', { ascending: true })
      .order('month', { ascending: true, nullsFirst: false })

    if (packages && packages.length > 0) {
      const relevantPkgIds = packages.map((p: any) => p.id)

      const { data: pkgChaptersData } = await supabase
        .from('subscription_package_chapters')
        .select('package_id, chapter:chapters(id, title, order_index)')
        .in('package_id', relevantPkgIds)

      const pkgChapters = pkgChaptersData ?? []
      const chapterIds = pkgChapters
        .map((pc: any) => (pc.chapter as any)?.id)
        .filter(Boolean)

      let allVideos: any[] = []
      let allDocs: any[] = []
      let allNotes: any[] = []
      if (chapterIds.length > 0) {
        const [{ data: vids }, { data: docs }, { data: notes }] = await Promise.all([
          supabase
            .from('videos')
            .select('id, title, duration_minutes, chapter_id, order_index')
            .in('chapter_id', chapterIds)
            .eq(publishedField as any, true)
            .order('order_index', { ascending: true })
            .order('created_at', { ascending: true }),
          (supabase as any)
            .from('documents')
            .select('id, title, file_url, file_url_live, chapter_id')
            .in('chapter_id', chapterIds)
            .eq(isLiveContext ? 'is_published_for_live' : 'is_published', true).order('order_index').order('created_at', { ascending: false }).order('id'),
          (supabase as any)
            .from('revision_notes')
            .select('id, title, chapter_id')
            .in('chapter_id', chapterIds)
            .eq(isLiveContext ? 'is_published_for_live' : 'is_published', true).order('order_index').order('created_at', { ascending: false }).order('id'),
        ])
        allVideos = vids ?? []
        allDocs = docs ?? []
        allNotes = notes ?? []
      }

      playlistData = packages
        .map((pkg: any) => {
          const chapterLinks = pkgChapters
            .filter((pc: any) => pc.package_id === pkg.id)
            .map((pc: any) => pc.chapter as any)
            .filter(Boolean)

          const chapters = chapterLinks
            .map((ch: any) => {
              const videos = allVideos
                .filter(v => v.chapter_id === ch.id)
                .map(v => ({ id: v.id, title: v.title, duration_minutes: v.duration_minutes }))

              const documents = [
                ...allDocs
                  .filter(d => d.chapter_id === ch.id)
                  .map(d => ({
                    id: d.id,
                    title: d.title,
                    type: 'document' as const,
                    url: (isLiveContext && d.file_url_live) ? d.file_url_live : d.file_url,
                  })),
                ...allNotes
                  .filter(n => n.chapter_id === ch.id)
                  .map(n => ({
                    id: n.id,
                    title: n.title,
                    type: 'revision_note' as const,
                    url: `/api/notes/${n.id}${isLiveContext ? '?live=1' : ''}`,
                  })),
              ]

              return {
                id: ch.id,
                title: ch.title,
                order_index: ch.order_index ?? 0,
                videos,
                documents,
              }
            })
            .filter((ch: any) => ch.videos.length > 0 || ch.documents.length > 0)
            .sort((a: any, b: any) => a.order_index - b.order_index)

          return {
            id: pkg.id,
            name: pkg.name,
            package_type: pkg.package_type,
            month: pkg.month ?? null,
            year: pkg.year ?? null,
            grade_id: pkg.grade_id ?? null,
            grade_name: (pkg.grade as any)?.name ?? null,
            chapters,
          }
        })
        .filter((pkg: any) => pkg.chapters.length > 0)
    }
  }

  const grade = video.grade as { name: string; color: string; slug: string } | null
  const chapter = video.chapter as { title: string } | null
  // Only now — after access is confirmed — fetch the secret stream URL. RLS returns it
  // solely to entitled callers (free/demo or an active matching subscription), so a
  // non-subscriber never receives it even via this server component.
  let playerUrl: string | null = null
  if (hasAccess) {
    const { data: urlRow } = await supabase
      .from('videos')
      .select('streamable_url, streamable_url_live')
      .eq('id', id)
      .maybeSingle()
    playerUrl = (isLiveContext && (urlRow as any)?.streamable_url_live)
      ? (urlRow as any).streamable_url_live
      : ((urlRow as any)?.streamable_url ?? null)
  }

  // VideoObject only where anyone can watch (free or demo) and a thumbnail exists — Google
  // requires both for video results.
  const videoJsonLd = (video.is_free || video.is_demo) && video.thumbnail_url
    ? {
        '@type': 'VideoObject',
        name: video.title,
        description: video.description || `${video.title} — Cambridge Computer Science video lesson.`,
        thumbnailUrl: [video.thumbnail_url],
        ...(video.created_at ? { uploadDate: new Date(video.created_at).toISOString() } : {}),
        ...(video.duration_minutes ? { duration: `PT${video.duration_minutes}M` } : {}),
        url: absoluteUrl(`/videos/${video.id}`),
        isFamilyFriendly: true,
        publisher: organizationRef(),
      }
    : null
  const breadcrumbs = breadcrumbJsonLd([
    { name: 'Home', path: '/' },
    { name: 'Courses', path: '/grades' },
    ...(video.grade?.slug ? [{ name: video.grade.name as string, path: `/grades/${video.grade.slug}` }] : []),
    { name: video.title, path: `/videos/${video.id}` },
  ])

  return (
    <div className="min-h-screen bg-background">
      <JsonLd data={videoJsonLd ? [videoJsonLd, breadcrumbs] : breadcrumbs} />
      {/* Back nav */}
      <div className="px-4 sm:px-6 lg:px-8 pt-4 pb-2 max-w-screen-2xl mx-auto">
        <Link
          href={user ? '/dashboard' : (grade ? `/grades/${grade.slug}` : '/')}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {user ? 'Back to Dashboard' : (grade ? `Back to ${grade.name}` : 'Back')}
        </Link>
      </div>

      {/* Main YouTube-style layout */}
      <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-8 pb-10">
        <div className="flex flex-col lg:flex-row gap-6">

          {/* ── Left: player + info ── */}
          <div className="flex-1 min-w-0">

            {/* Player */}
            {hasAccess ? (
              <div className="w-full rounded-xl overflow-hidden bg-black shadow-lg">
                <StreamablePlayer url={playerUrl ?? ''} title={video.title} />
              </div>
            ) : (
              <div className="aspect-video rounded-xl bg-zinc-900 border border-border/40 flex flex-col items-center justify-center gap-4 px-6 text-center">
                <div className="w-16 h-16 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
                  <Lock className="w-8 h-8 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold text-white mb-1">Subscription required</h3>
                  <p className="text-sm text-zinc-400 mb-4">
                    {chapter
                      ? `Subscribe to a package that includes "${chapter.title}" to watch this video.`
                      : 'Subscribe to a package for this grade to watch this video.'}
                  </p>
                  {user ? (
                    grade && (
                      <Button asChild className="bg-primary text-primary-foreground hover:bg-accent">
                        <Link href={`/grades/${grade.slug}`}>
                          <Package className="w-4 h-4 mr-2" />
                          View Subscription Packages
                        </Link>
                      </Button>
                    )
                  ) : (
                    <div className="flex flex-col sm:flex-row gap-3 justify-center">
                      <Button variant="outline" asChild className="border-zinc-600 text-white hover:bg-zinc-800">
                        <Link href={`/login?redirectTo=/videos/${video.id}`}>Log in</Link>
                      </Button>
                      <Button asChild className="bg-primary text-primary-foreground hover:bg-accent">
                        <Link href="/register">Create Account</Link>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Title */}
            <div className="mt-4">
              <h1 className="text-lg sm:text-xl font-bold leading-snug">{video.title}</h1>

              {/* Meta row */}
              <div className="flex flex-wrap items-center gap-2 mt-2">
                {grade && (
                  <Badge
                    variant="outline"
                    style={{ borderColor: `${grade.color}40`, color: grade.color, backgroundColor: `${grade.color}10` }}
                  >
                    {grade.name}
                  </Badge>
                )}
                {chapter && (
                  <Badge variant="secondary" className="gap-1 text-xs">
                    <BookOpen className="w-3 h-3" />
                    {chapter.title}
                  </Badge>
                )}
                {video.duration_minutes && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="w-3.5 h-3.5" />
                    {video.duration_minutes} min
                  </span>
                )}
                {video.is_free && (
                  <Badge className="bg-primary/10 text-primary border-primary/20 text-xs" variant="outline">Free</Badge>
                )}
              </div>
            </div>

            {/* Description box */}
            {video.description && (
              <div className="mt-4 p-4 rounded-xl bg-muted/40 hover:bg-muted/60 transition-colors">
                <VideoDescription description={video.description} />
              </div>
            )}

            {/* Mobile: playlist below description */}
            {playlistData.length > 0 && (
              <div className="lg:hidden">
                <VideoPlaylist
                  playlist={playlistData}
                  currentVideoId={id}
                  isLiveContext={isLiveContext}
                  gradeColor={grade?.color}
                  currentGradeId={meta.grade_id}
                  studentId={user?.id ?? null}
                  watchedVideoIds={watchedVideoIds}
                />
              </div>
            )}
          </div>

          {/* ── Right: playlist sidebar (desktop only) ── */}
          {playlistData.length > 0 && (
            <div className="hidden lg:block">
              <VideoPlaylist
                playlist={playlistData}
                currentVideoId={id}
                isLiveContext={isLiveContext}
                gradeColor={grade?.color}
                currentGradeId={meta.grade_id}
                studentId={user?.id ?? null}
                watchedVideoIds={watchedVideoIds}
              />
            </div>
          )}

        </div>
      </div>
    </div>
  )
}
