import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AdminSidebar } from '@/components/lc/admin-sidebar'
import { getAdminMfaStatus } from '@/lib/admin-mfa'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, can_access_finance')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') redirect('/dashboard')

  // Admins must complete two-factor (TOTP) for this session before seeing the admin area.
  const mfa = await getAdminMfaStatus(supabase)
  if (mfa === 'needs_setup') redirect('/mfa/setup')
  if (mfa === 'needs_verify') redirect('/mfa/verify')

  const canAccessFinance = (profile as any)?.can_access_finance === true

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <AdminSidebar canAccessFinance={canAccessFinance} />
      <main className="flex-1 overflow-y-auto pt-14 md:pt-0 md:pl-64">
        <div className="max-w-6xl mx-auto p-4 sm:p-6 lg:p-8">
          {children}
        </div>
      </main>
    </div>
  )
}
