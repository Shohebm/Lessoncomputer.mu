// Two-factor (TOTP) enforcement for admin accounts.
//
// An admin session only counts once it has been stepped up to AAL2 — i.e. the admin has
// entered a code from their authenticator app in this session. A stolen password alone
// (AAL1) is not enough to use the admin area, the admin API routes, or — via
// public.is_admin() in the database — admin data through the Supabase API.
//
// Callers must have already validated the session with supabase.auth.getUser(): the
// assurance level is read from that same access token.

type SupabaseLike = {
  auth: {
    mfa: {
      getAuthenticatorAssuranceLevel: () => Promise<{
        data: { currentLevel: string | null; nextLevel: string | null } | null
        error: unknown
      }>
    }
  }
}

export type AdminMfaStatus =
  | 'verified'      // session is AAL2 — full admin access
  | 'needs_verify'  // an authenticator is enrolled; enter a code to continue
  | 'needs_setup'   // no authenticator yet; enrol one before using the admin area

export async function getAdminMfaStatus(supabase: SupabaseLike): Promise<AdminMfaStatus> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error || !data) return 'needs_verify' // fail closed; the verify page explains next steps
  if (data.currentLevel === 'aal2') return 'verified'
  if (data.nextLevel === 'aal2') return 'needs_verify'
  return 'needs_setup'
}

export async function hasAdminMfa(supabase: SupabaseLike): Promise<boolean> {
  return (await getAdminMfaStatus(supabase)) === 'verified'
}

export const MFA_REQUIRED_ERROR = 'Two-factor verification required. Sign in to the admin area again to enter your code.'
