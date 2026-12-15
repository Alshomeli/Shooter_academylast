import { MANAGER_MFA_ENABLED } from '@/lib/manager-mfa-policy';
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

// Use factors from getUser(), never profile metadata or an on-device preference.
export async function managerMfa(user: User) {
  if (!MANAGER_MFA_ENABLED) return undefined;
  const verified = (user.factors ?? []).filter(f => f.status === 'verified');
  if (!verified.length) return undefined;
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data.currentLevel) throw new Error('Cannot confirm session assurance');
  const { data: session, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || session.session?.user.id !== user.id) throw new Error('Session changed');
  return {
    required: data.currentLevel !== 'aal2',
    factorIds: verified.filter(f => f.factor_type === 'totp').map(f => f.id),
  };
}

export function normalizeOtp(input: string) {
  return input.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/\s/g, '');
}
