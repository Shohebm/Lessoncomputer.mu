'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import QRCode from 'qrcode'
import { Loader2, ShieldCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

type Enrolment = { factorId: string; qrSrc: string; secret: string }

// Draw the QR code ourselves from the otpauth:// URI. The SVG Supabase returns is glued into a
// data: URL without encoding and has no viewBox, so browsers render it tiny or with seams
// that phone cameras fail to read. A PNG with a proper quiet zone scans reliably.
function toQrSrc(otpauthUri: string) {
  return QRCode.toDataURL(otpauthUri, { errorCorrectionLevel: 'M', margin: 4, width: 280, color: { dark: '#000000', light: '#ffffff' } })
}

export function MfaSetupForm() {
  const router = useRouter()
  const supabase = createClient()
  const started = useRef(false)
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    ;(async () => {
      // Clear out half-finished attempts (unverified factors) so a fresh QR code can be issued.
      const { data: factors } = await supabase.auth.mfa.listFactors()
      for (const f of factors?.all ?? []) {
        if (f.factor_type === 'totp' && f.status !== 'verified') {
          await supabase.auth.mfa.unenroll({ factorId: f.id })
        }
      }
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `Authenticator app (${new Date().toISOString().slice(0, 10)})`,
      })
      if (error || !data) {
        setError(error?.message ?? 'Could not start two-factor setup. Refresh the page to try again.')
        return
      }
      setEnrolment({ factorId: data.id, qrSrc: await toQrSrc(data.totp.uri), secret: data.totp.secret })
    })()
  }, [supabase])

  async function onVerify(e: React.FormEvent) {
    e.preventDefault()
    if (!enrolment) return
    setVerifying(true)
    setError(null)
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrolment.factorId, code: code.trim() })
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
        <CardTitle className="text-2xl font-bold">Set up two-factor sign-in</CardTitle>
        <CardDescription>
          Admin accounts need a code from an authenticator app (Google Authenticator, Microsoft
          Authenticator, 1Password…) as well as the password.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {!enrolment && !error && (
          <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        )}

        {enrolment && (
          <>
            <ol className="text-sm text-muted-foreground list-decimal pl-5 space-y-1">
              <li>Open your authenticator app and add a new account.</li>
              <li>Scan this QR code, or type the key below.</li>
              <li>Enter the 6-digit code the app shows.</li>
            </ol>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={enrolment.qrSrc} alt="QR code for your authenticator app" width={280} height={280} className="mx-auto w-56 h-56 sm:w-64 sm:h-64 rounded-lg bg-white" />
            <div className="space-y-1">
              <Label htmlFor="secret">Can&apos;t scan? Enter this setup key in the app (time-based)</Label>
              <Input id="secret" readOnly value={enrolment.secret} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            </div>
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
              <Button type="submit" className="w-full font-semibold" disabled={verifying || code.length !== 6}>
                {verifying ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                Turn on two-factor sign-in
              </Button>
            </form>
          </>
        )}

        {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}
      </CardContent>

      <CardFooter className="justify-center">
        <button type="button" onClick={onSignOut} className="text-xs text-muted-foreground hover:text-foreground">
          Sign out
        </button>
      </CardFooter>
    </Card>
  )
}
