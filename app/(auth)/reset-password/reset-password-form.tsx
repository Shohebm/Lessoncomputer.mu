'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ArrowLeft, Loader2, Lock } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

const schema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters'),
  confirm: z.string(),
}).refine((d) => d.password === d.confirm, {
  message: 'Passwords do not match',
  path: ['confirm'],
})
type FormData = z.infer<typeof schema>

// How the visitor proves it's them:
//   link    — the email link carries a one-time token (#token_hash=…). It works in any browser or
//             device, and is only spent when the form is submitted, so email scanners that open
//             links in advance can't use it up.
//   session — already signed in, e.g. via /api/auth/callback from an older email.
type Status = 'checking' | 'ready' | 'invalid'

export function ResetPasswordForm() {
  const [status, setStatus] = useState<Status>('checking')
  const [needsCode, setNeedsCode] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const tokenHash = useRef<string | null>(null)
  const started = useRef(false)

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (started.current) return
    started.current = true

    const token = new URLSearchParams(window.location.hash.slice(1)).get('token_hash')
    if (token) {
      tokenHash.current = token
      // Keep the one-time token out of the address bar and browser history.
      window.history.replaceState(null, '', window.location.pathname)
      setStatus('ready')
      return
    }
    createClient().auth.getUser()
      .then(({ data }) => setStatus(data.user ? 'ready' : 'invalid'))
      .catch(() => setStatus('invalid'))
  }, [])

  async function savePassword(data: FormData) {
    const supabase = createClient()

    if (tokenHash.current) {
      const { error } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash.current })
      if (error) {
        // A dropped connection hasn't spent the token, so let them try again.
        if (error.status && error.status >= 400 && error.status < 500 && error.status !== 429) setStatus('invalid')
        else setError('Something went wrong. Please try again in a moment.')
        return
      }
      tokenHash.current = null // spent; the session it created covers any further attempts
    }

    if (needsCode) {
      const { data: factors } = await supabase.auth.mfa.listFactors()
      const factorId = factors?.totp?.[0]?.id
      const { error } = factorId
        ? await supabase.auth.mfa.challengeAndVerify({ factorId, code })
        : { error: new Error('No authenticator found') }
      if (error) {
        setError('That code did not work. Check your authenticator app and try the newest code.')
        return
      }
    }

    const { error } = await supabase.auth.updateUser({ password: data.password })
    if (error?.code === 'insufficient_aal') {
      // Accounts with two-factor sign-in must also enter a code to change the password.
      setNeedsCode(true)
      return
    }
    if (error) {
      setError(error.code === 'same_password' ? 'Your new password must be different from the old one.' : error.message)
      return
    }
    // Signed in now: the middleware sends /login on to the right dashboard.
    window.location.assign('/login')
    return true
  }

  async function onSubmit(data: FormData) {
    setLoading(true)
    setError(null)
    let done: true | undefined
    try {
      done = await savePassword(data)
    } catch {
      setError('Something went wrong. Please try again in a moment.')
    }
    if (!done) setLoading(false)
  }

  if (status === 'checking') {
    return <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" aria-label="Loading" />
  }

  if (status === 'invalid') {
    return (
      <Card className="w-full max-w-md border-border/60 bg-card shadow-xl">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl font-bold">This link no longer works</CardTitle>
          <CardDescription>
            Reset links work once and expire after an hour. Request a new one and open the latest email.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full font-semibold rounded-full h-11">
            <Link href="/forgot-password">Send a new link</Link>
          </Button>
        </CardContent>
        <CardFooter className="justify-center border-t border-border/40 pt-4">
          <Link href="/login" className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
          </Link>
        </CardFooter>
      </Card>
    )
  }

  return (
    <Card className="w-full max-w-md border-border/60 bg-card shadow-xl">
      <CardHeader className="text-center">
        <CardTitle className="text-2xl font-bold">Choose a new password</CardTitle>
        <CardDescription>Use at least 8 characters.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {([['password', 'New password'], ['confirm', 'Confirm new password']] as const).map(([name, label]) => (
            <div key={name} className="space-y-2">
              <Label htmlFor={name}>{label}</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input id={name} type="password" autoComplete="new-password" className="pl-9" {...register(name)} />
              </div>
              {errors[name] && <p className="text-xs text-destructive">{errors[name]?.message}</p>}
            </div>
          ))}

          {needsCode && (
            <div className="space-y-2">
              <Label htmlFor="code">6-digit code from your authenticator app</Label>
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                autoFocus
              />
            </div>
          )}

          {error && <p role="alert" className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}

          <Button type="submit" disabled={loading || (needsCode && code.length !== 6)} className="w-full font-semibold rounded-full h-11">
            {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            Save new password
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
