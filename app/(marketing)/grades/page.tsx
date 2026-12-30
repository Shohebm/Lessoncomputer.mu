import type { Metadata } from 'next'
import { pageMetadata } from '@/lib/seo'
import { createClient } from '@/lib/supabase/server'
import { GradesSection } from '@/components/lc/grades-section'
import { gradeCards } from '@/lib/grade-cards'

export const metadata: Metadata = pageMetadata({
  title: 'Computer Science Courses: IGCSE, O Level, A Level',
  description: 'Browse Cambridge IGCSE 0478, O Level 2210 and AS & A Level 9618 Computer Science courses on LessonComputer.mu — video lessons and live classes, taught from Mauritius, open to students worldwide.',
  path: '/grades',
  ogDescription: 'Browse Cambridge IGCSE, O Level and A Level Computer Science courses — video lessons and live classes, open to students worldwide.',
})

export default async function GradesPage() {
  const supabase = await createClient()

  const grades = await gradeCards(supabase)

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="mb-10 text-center">
        <h1 className="text-3xl sm:text-4xl font-bold mb-3">Browse Courses</h1>
        <p className="text-muted-foreground max-w-xl mx-auto">
          Select your Cambridge syllabus to access video lessons and live classes — taught from
          Mauritius, open to students worldwide.
        </p>
      </div>
      <GradesSection grades={grades ?? undefined} embedded />
    </div>
  )
}
