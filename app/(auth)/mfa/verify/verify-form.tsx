'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2, ShieldCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

export function MfaVerifyForm() {
  const router = useRouter()
  const supabase = createClient()
  const [factorId, setFactorId] = useState<string | null>(null)
  const [noFactor, setNoFactor] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)

  useEffect(() => {
    ;(async () => {
      const { data } = await supabase.auth.mfa.listFactors()
      const totp = data?.totp?.[0]
      if (totp) setFactorId(totp.id)
      else setNoFactor(true)
    })()
  }, [supabase])

  async function onVerify(e: React.FormEvent) {
    e.preventDefault()
    if (!factorId) return
    setVerifying(true)
    setError(null)
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() })
    if (error) {
      setError('That code did not work. Check your authenticator app and try the newest code.')
      setVerifying(false)
      return
    }
    router.replace('/admin')
    router.refresh()
  }

  async function onSignOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  return (
    <Card className="w-full max-w-md border-border/60 bg-card shadow-xl">
      <CardHeader className="text-center">
        <ShieldCheck className="w-10 h-10 mx-auto text-primary" />
        <CardTitle className="text-2xl font-bold">Enter your sign-in code</CardTitle>
        <CardDescription>Open your authenticator app and enter the 6-digit code for LessonComputer.</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {noFactor ? (
          <p className="text-sm text-muted-foreground">
            No authenticator is set up on this account yet.{' '}
            <Link href="/mfa/setup" className="text-primary hover:underline">Set one up</Link>.
          </p>
        ) : (
          <form onSubmit={onVerify} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="code">6-digit code</Label>
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                autoFocus
              />
            </div>
            <Button type="submit" className="w-full font-semibold" disabled={!factorId || verifying || code.length !== 6}>
              {verifying || !factorId ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              Verify
            </Button>
          </form>
        )}
        {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}
      </CardContent>

      <CardFooter className="flex-col gap-2 text-center">
        <p className="text-xs text-muted-foreground">
          Lost your phone? The site owner can remove the old authenticator in the Supabase dashboard
          (Authentication → Users), so you can set up a new one.
        </p>
        <button type="button" onClick={onSignOut} className="text-xs text-muted-foreground hover:text-foreground">
          Sign out
        </button>
      </CardFooter>
    </Card>
  )
}
