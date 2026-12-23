import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getAdminMfaStatus, type AdminMfaStatus } from '@/lib/admin-mfa'

// Shared server-side gate for the two-factor pages: only signed-in admins belong here, and
// each page sends the admin on to whichever step they actually need.
export async function requireAdminForMfa(page: Exclude<AdminMfaStatus, 'verified'>) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?redirectTo=%2Fadmin')

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if ((profile as any)?.role !== 'admin') redirect('/dashboard')

  const status = await getAdminMfaStatus(supabase)
  if (status === 'verified') redirect('/admin')
  if (status !== page) redirect(status === 'needs_setup' ? '/mfa/setup' : '/mfa/verify')
}
