// This preview belongs exclusively to Shooter test. Reject missing or other endpoints.
export function showTestMunqidh(url: string | undefined, role: string) {
  return url?.trim().replace(/\/$/, '') === 'https://isqsnmtfdsmokbzvktkc.supabase.co'
    && ['manager', 'accountant', 'coach', 'receptionist'].includes(role);
}
