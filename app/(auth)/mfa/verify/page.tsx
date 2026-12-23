import type { Metadata } from 'next'
import { requireAdminForMfa } from '../guard'
import { MfaVerifyForm } from './verify-form'

export const metadata: Metadata = { title: 'Enter your sign-in code', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function MfaVerifyPage() {
  await requireAdminForMfa('needs_verify')
  return <MfaVerifyForm />
}
