import type { Metadata } from 'next'
import { requireAdminForMfa } from '../guard'
import { MfaSetupForm } from './setup-form'

export const metadata: Metadata = { title: 'Set up two-factor sign-in', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function MfaSetupPage() {
  await requireAdminForMfa('needs_setup')
  return <MfaSetupForm />
}
