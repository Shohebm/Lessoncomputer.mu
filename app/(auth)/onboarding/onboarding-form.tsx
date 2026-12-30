'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { REFERRAL_SOURCES } from '@/lib/referral-sources'
import { COUNTRIES } from '@/lib/countries'

export function OnboardingForm({ grades, initialName }: { grades: { id: string; name: string }[]; initialName: string }) {
  const router = useRouter()
  const [fullName, setFullName] = useState(initialName)
  const [gradeId, setGradeId] = useState('')
  const [country, setCountry] = useState('')
  const [countryOther, setCountryOther] = useState('')
  const [referralSource, setReferralSource] = useState('')
  const [referralOther, setReferralOther] = useState('')
  const [ageConfirmed, setAgeConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)

  async function save() {
    if (saving) return
    if (!gradeId) { toast.error('Please select a course.'); return }
    if (!country) { toast.error('Please select your country'); return }
    if (country === 'Other' && !countryOther.trim()) { toast.error('Please tell us your country'); return }
    if (!referralSource) { toast.error('Please tell us how you heard about us'); return }
    if (referralSource === 'other' && !referralOther.trim()) { toast.error('Please tell us where you heard about us'); return }
    if (!ageConfirmed) { toast.error('You must be at least 11 years old to use LessonComputer.mu'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gradeId,
          fullName: fullName.trim() || undefined,
          country,
          countryOther: country === 'Other' ? countryOther.trim() : undefined,
          referralSource,
          referralOther: referralSource === 'other' ? referralOther.trim() : undefined,
          ageConfirmed,
        }),
      })
      const data = await res.json() as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) { toast.error(data.error ?? 'Could not save. Please try again.'); return }
      router.push('/dashboard')
      router.refresh()
    } catch {
      toast.error('Network error. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="ob-name">Full name</Label>
        <Input id="ob-name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your name" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="signup-course">Which course you want to study? <span aria-hidden="true" className="text-destructive">*</span></Label>
        <Select onValueChange={setGradeId}>
          <SelectTrigger id="signup-course" aria-required="true"><SelectValue placeholder="Select your course" /></SelectTrigger>
          <SelectContent>
            {grades.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label>Country</Label>
        <Select onValueChange={setCountry}>
          <SelectTrigger><SelectValue placeholder="Select your country" /></SelectTrigger>
          <SelectContent>
            {COUNTRIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        {country === 'Other' && (
          <Input
            value={countryOther}
            onChange={(e) => setCountryOther(e.target.value)}
            placeholder="Please tell us your country"
            className="mt-2"
          />
        )}
      </div>
      <div className="space-y-2">
        <Label>How did you hear about us?</Label>
        <Select onValueChange={setReferralSource}>
          <SelectTrigger><SelectValue placeholder="Select an option" /></SelectTrigger>
          <SelectContent>
            {REFERRAL_SOURCES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {referralSource === 'other' && (
          <Input
            value={referralOther}
            onChange={(e) => setReferralOther(e.target.value)}
            placeholder="Please tell us where"
            className="mt-2"
          />
        )}
      </div>
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" checked={ageConfirmed} onChange={(e) => setAgeConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
        <span className="text-xs text-muted-foreground">I confirm the student is at least 11 years old.</span>
      </label>
      <Button
        onClick={save}
        disabled={saving}
        className="w-full bg-primary text-primary-foreground hover:bg-accent font-semibold"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
        Continue to dashboard
      </Button>
    </div>
  )
}
