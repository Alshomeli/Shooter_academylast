// Preserve all existing deep links and authentication callbacks.
export function isPublicHome(pathname: string, search: string, hash: string): boolean {
  if ((pathname.replace(/\/+$/, '') || '/') !== '/') return false;
  const query = new URLSearchParams(search);
  if (query.has('view') || query.has('tab') || hasAuthReturn(query, hash)) return false;
  return !hash || ['#about', '#programs', '#coaches', '#media', '#news', '#contact', '#faq', '#top'].includes(hash);
}

function hasAuthReturn(query: URLSearchParams, hash: string): boolean {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const authKeys = ['code', 'error', 'error_code', 'error_description', 'token_hash',
    'access_token', 'refresh_token', 'type', 'authorization_id', 'oauth_return'];
  return authKeys.some(key => query.has(key) || fragment.has(key));
}

/** Recognize public campaign links without intercepting Auth redirects. */
export function isPublicJoin(pathname: string, search: string, hash: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(search);
  if (hasAuthReturn(query, hash) || query.has('tab')) return false;
  return path === '/join' || (path === '/' && query.get('view') === 'join');
}

const KNOWN_APP_PATHS = new Set(['/', '/join', '/login', '/parent', '/coach', '/privacy', '/terms', '/oauth/consent']);

export function isUnknownAppPath(pathname: string, search: string, hash: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  return !KNOWN_APP_PATHS.has(path) && !hasAuthReturn(new URLSearchParams(search), hash);
}

export function applyPublicJoinDocument(document: Pick<Document, 'documentElement' | 'title'>, lang: 'ar' | 'en'): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title = lang === 'ar' ? 'طلب الانضمام | Shooter Academy' : 'Join | Shooter Academy';
}
