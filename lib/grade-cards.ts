import type { Grade } from '@/lib/types/database'
import type { createClient } from '@/lib/supabase/server'

export async function gradeCards(client: Awaited<ReturnType<typeof createClient>>) {
  const [grades, totals] = await Promise.all([
    client.from('grades').select('*, live_classes(count)').eq('is_active', true).order('order_index'),
    (client as any).from('tuition_counts').select('grade_id, videos').eq('grade_total', true),
  ])
  if (grades.error) throw grades.error
  const counts = new Map<string, number>()
  const rows = grades.data as (Grade & { live_classes: { count: number }[] })[]
  if (totals.error) {
    // A preview may be running before the database migration. Use exact
    // catalogue counts so the API's row limit cannot truncate larger grades.
    await Promise.all(rows.map(async grade => {
      const { count, error } = await (client as any).from('videos_catalogue')
        .select('id', { count: 'exact', head: true })
        .eq('grade_id', grade.id).eq('is_published', true)
      if (error) throw error
      counts.set(grade.id, count ?? 0)
    }))
  } else {
    for (const row of totals.data) counts.set(row.grade_id, Number(row.videos))
  }
  return rows.map((grade) => ({
    ...grade,
    videoCount: counts.get(grade.id) ?? 0,
    liveClassCount: grade.live_classes?.[0]?.count ?? 0,
  }))
}
