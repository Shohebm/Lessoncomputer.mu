'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2, Mail, Lock, User, CheckCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from 'sonner'
import { track } from '@/lib/track'
import { GoogleSignInButton } from '@/components/lc/google-signin-button'
import { REFERRAL_SOURCES } from '@/lib/referral-sources'
import { COUNTRIES } from '@/lib/countries'

const schema = z.object({
  fullName: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Please enter a valid email'),
  grade_id: z.string().trim().min(1, 'Please select a course.'),
  country: z.string().min(1, 'Please select your country'),
  country_other: z.string().optional(),
  referral_source: z.string().min(1, 'Please tell us how you heard about us'),
  referral_other: z.string().optional(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  ageConfirmed: z.boolean().refine((v) => v, 'You must be at least 11 years old to create an account'),
  confirmPassword: z.string(),
}).refine((d) => d.password === d.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword'],
}).refine((d) => d.referral_source !== 'other' || !!d.referral_other?.trim(), {
  message: 'Please tell us where you heard about us',
  path: ['referral_other'],
}).refine((d) => d.country !== 'Other' || !!d.country_other?.trim(), {
  message: 'Please tell us your country',
  path: ['country_other'],
})

type FormData = z.infer<typeof schema>

interface RegisterFormProps {
  grades: { id: string; name: string }[]
}

export function RegisterForm({ grades }: RegisterFormProps) {
  const searchParams = useSearchParams()
  const redirectTo = searchParams.get('redirectTo') ?? undefined
  const [loading, setLoading] = useState(false)
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null)

  const { register, handleSubmit, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { grade_id: '' },
  })

  async function onSubmit(data: FormData) {
    setLoading(true)
    const supabase = createClient()
    // Self-reported country is more accurate than IP-based geolocation (which the auth
    // callback falls back to for Google sign-ups) — take whichever the student actually chose.
    const country = data.country === 'Other' ? (data.country_other?.trim() || 'Other') : data.country

    const { data: authData, error } = await supabase.auth.signUp({
      email: data.email,
      password: data.password,
      options: {
        data: {
          full_name: data.fullName,
          grade_id: data.grade_id,
          referral_source: data.referral_source,
          referral_other: data.referral_source === 'other' ? (data.referral_other?.trim() || null) : null,
          age_confirmed_at: new Date().toISOString(),
        },
        emailRedirectTo: `${window.location.origin}/api/auth/callback${redirectTo ? `?next=${encodeURIComponent(redirectTo)}` : ''}`,
      },
    })

    if (error) {
      toast.error(error.message)
      setLoading(false)
      return
    }

    // Also save grade_id/country to profiles immediately (trigger creates the profile)
    if (authData.user) {
      await supabase
        .from('profiles')
        .update({
          grade_id: data.grade_id,
          full_name: data.fullName,
          referral_source: data.referral_source,
          referral_other: data.referral_source === 'other' ? (data.referral_other?.trim() || null) : null,
          signup_country: country,
          age_confirmed_at: new Date().toISOString(),
        } as any)
        .eq('id', authData.user.id)
    }

    // Account created (first time only — this form only ever runs once per account).
    // The student's own phone isn't collected here (only a parent's, added later), so
    // user_data carries name/email only.
    if (authData.user) {
      const [firstName, ...rest] = data.fullName.split(' ').filter(Boolean)
      track('sign_up', {
        method: 'email',
        user_id: authData.user.id,
        user_data: { email: data.email, first_name: firstName, last_name: rest.join(' ') || undefined },
      })
    }

    setConfirmedEmail(data.email)
    setLoading(false)
  }

  // ── Email confirmation screen ─────────────────────────────────────────────
  if (confirmedEmail) {
    return (
      <Card className="w-full max-w-md border-border/60 bg-card shadow-xl text-center">
        <CardContent className="pt-10 pb-8 px-8">
          <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-5">
            <CheckCircle className="w-8 h-8 text-primary" />
          </div>
          <h2 className="font-serif text-2xl font-bold mb-2">Check your inbox</h2>
          <p className="text-muted-foreground text-sm leading-relaxed mb-6">
            We&apos;ve sent a confirmation link to{' '}
            <span className="font-semibold text-foreground">{confirmedEmail}</span>.
            <br />Click the link to activate your account.
          </p>
          <p className="text-xs text-muted-foreground">
            Didn&apos;t receive it? Check your spam folder, or{' '}
            <button className="text-primary hover:underline" onClick={() => setConfirmedEmail(null)}>
              try again
            </button>
            .
          </p>
        </CardContent>
        <CardFooter className="justify-center border-t border-border/40 pt-4 pb-5">
          <p className="text-sm text-muted-foreground">
            Already confirmed?{' '}
            <Link
              href={redirectTo ? `/login?redirectTo=${encodeURIComponent(redirectTo)}` : '/login'}
              className="text-primary font-medium hover:underline"
            >
              Sign in
            </Link>
          </p>
        </CardFooter>
      </Card>
    )
  }

  // ── Registration form ─────────────────────────────────────────────────────
  return (
    <Card className="w-full max-w-md border-border/60 bg-card shadow-xl">
      <CardHeader className="text-center">
        <CardTitle className="font-serif text-2xl font-bold">Create your account</CardTitle>
        <CardDescription>Create your account to enrol, watch lessons and join live classes.</CardDescription>
      </CardHeader>

      <CardContent>
        <GoogleSignInButton label="Sign up with Google" redirectTo={redirectTo} />
        <p className="text-xs text-muted-foreground text-center mt-2">
          You&apos;ll tell us what you&apos;re studying right after — takes a second.
        </p>
        <div className="flex items-center gap-3 my-4">
          <div className="flex-1 border-t border-border/60" />
          <span className="text-xs text-muted-foreground">or sign up with email</span>
          <div className="flex-1 border-t border-border/60" />
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="fullName">Full name</Label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input id="fullName" type="text" placeholder="John Smith" className="pl-9" {...register('fullName')} />
            </div>
            {errors.fullName && <p className="text-xs text-destructive">{errors.fullName.message}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="email">Email address</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input id="email" type="email" placeholder="you@example.com" autoComplete="email" className="pl-9" {...register('email')} />
            </div>
            {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="signup-course">Which course you want to study? <span aria-hidden="true" className="text-destructive">*</span></Label>
            <Select onValueChange={(v) => setValue('grade_id', v, { shouldValidate: true })}>
              <SelectTrigger id="signup-course" aria-required="true" aria-invalid={!!errors.grade_id}
                aria-describedby={errors.grade_id ? 'signup-course-error' : undefined}>
                <SelectValue placeholder="Select your course" />
              </SelectTrigger>
              <SelectContent>
                {grades.map((g) => (
                  <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.grade_id && <p id="signup-course-error" role="alert" className="text-xs text-destructive">{errors.grade_id.message}</p>}
          </div>

          <div className="space-y-2">
            <Label>Country</Label>
            <Select onValueChange={(v) => setValue('country', v)}>
              <SelectTrigger>
                <SelectValue placeholder="Select your country" />
              </SelectTrigger>
              <SelectContent>
                {COUNTRIES.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.country && <p className="text-xs text-destructive">{errors.country.message}</p>}
            {watch('country') === 'Other' && (
              <div className="pt-1">
                <Input placeholder="Please tell us your country" {...register('country_other')} />
                {errors.country_other && <p className="text-xs text-destructive mt-1">{errors.country_other.message}</p>}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label>How did you hear about us?</Label>
            <Select onValueChange={(v) => setValue('referral_source', v)}>
              <SelectTrigger>
                <SelectValue placeholder="Select an option" />
              </SelectTrigger>
              <SelectContent>
                {REFERRAL_SOURCES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.referral_source && <p className="text-xs text-destructive">{errors.referral_source.message}</p>}
            {watch('referral_source') === 'other' && (
              <div className="pt-1">
                <Input placeholder="Please tell us where" {...register('referral_other')} />
                {errors.referral_other && <p className="text-xs text-destructive mt-1">{errors.referral_other.message}</p>}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input id="password" type="password" placeholder="At least 8 characters" autoComplete="new-password" className="pl-9" {...register('password')} />
            </div>
            {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword">Confirm password</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input id="confirmPassword" type="password" placeholder="Repeat your password" autoComplete="new-password" className="pl-9" {...register('confirmPassword')} />
            </div>
            {errors.confirmPassword && <p className="text-xs text-destructive">{errors.confirmPassword.message}</p>}
          </div>

          <div className="space-y-1">
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" {...register('ageConfirmed')} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
              <span className="text-xs text-muted-foreground">I confirm the student is at least 11 years old.</span>
            </label>
            {errors.ageConfirmed && <p className="text-xs text-destructive">{errors.ageConfirmed.message}</p>}
          </div>

          <Button type="submit" className="w-full bg-primary text-primary-foreground hover:bg-primary/90 font-semibold rounded-full h-11" disabled={loading}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            Create Account
          </Button>
        </form>

        <p className="text-xs text-muted-foreground text-center mt-4">
          By signing up you agree to our{' '}
          <Link href="/terms" className="text-primary hover:underline">Terms</Link>{' '}
          and{' '}
          <Link href="/privacy" className="text-primary hover:underline">Privacy Policy</Link>.
        </p>
      </CardContent>

      <CardFooter className="justify-center border-t border-border/40 pt-4">
        <p className="text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link
            href={redirectTo ? `/login?redirectTo=${encodeURIComponent(redirectTo)}` : '/login'}
            className="text-primary font-medium hover:underline"
          >
            Sign in
          </Link>
        </p>
      </CardFooter>
    </Card>
  )
}
