import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceRoleClient } from '@/lib/supabase/server'

// POST /api/onboarding  { gradeId, fullName }
// Completes a student's profile (used after Google one-click sign-up, which can't
// capture a grade). Upserts via the service role so it works even if the profile row
// wasn't created yet. A student can only complete THEIR OWN profile.
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

    const { gradeId, fullName, referralSource, referralOther, country, countryOther, ageConfirmed } = await req.json() as {
      gradeId?: string; fullName?: string; referralSource?: string; referralOther?: string; country?: string; countryOther?: string; ageConfirmed?: boolean
    }
    if (!gradeId) return NextResponse.json({ error: 'Please select a course.' }, { status: 400 })
    // Minimum age 11 (Terms §3, Privacy §6) — no account is completed without this confirmation.
    if (ageConfirmed !== true) return NextResponse.json({ error: 'You must be at least 11 years old to use LessonComputer.mu.' }, { status: 400 })

    const admin = createServiceRoleClient()

    // Validate the grade is real and active.
    const { data: grade } = await (admin as any)
      .from('grades').select('id').eq('id', gradeId).eq('is_active', true).maybeSingle()
    if (!grade) return NextResponse.json({ error: 'Please select an active course.' }, { status: 400 })

    const patch: Record<string, unknown> = { id: user.id, grade_id: gradeId, age_confirmed_at: new Date().toISOString() }
    if (fullName && fullName.trim()) patch.full_name = fullName.trim()
    if (referralSource && referralSource.trim()) patch.referral_source = referralSource.trim()
    if (referralSource === 'other' && referralOther && referralOther.trim()) patch.referral_other = referralOther.trim()
    // Self-reported country is more accurate than the IP-based fallback the auth callback
    // already set for Google sign-ups — overwrite it here if the student picked one.
    if (country && country.trim()) {
      patch.signup_country = country === 'Other' ? (countryOther?.trim() || 'Other') : country.trim()
    }

    const { error } = await (admin as any)
      .from('profiles')
      .upsert(patch, { onConflict: 'id' })

    if (error) {
      console.error('[api/onboarding] upsert failed:', error)
      return NextResponse.json({ error: 'Could not save. Please try again.' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[api/onboarding]', err)
    return NextResponse.json({ error: 'Could not save. Please try again.' }, { status: 500 })
  }
}
