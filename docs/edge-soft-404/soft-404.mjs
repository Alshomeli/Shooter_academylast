// Draft adapter for the existing production Worker, not a standalone deployment.
const APP_PATHS = new Set(['/', '/join', '/login', '/parent', '/coach', '/privacy', '/terms', '/oauth/consent']);
const AUTH_KEYS = ['code', 'error', 'error_code', 'error_description', 'token_hash',
  'access_token', 'refresh_token', 'type', 'authorization_id', 'oauth_return'];
const PAGE = '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>الصفحة غير موجودة | Shooter Academy</title><main><h1>الصفحة غير موجودة</h1><p lang="en" dir="ltr">Page not found.</p><a href="/">الصفحة الرئيسية / Home</a></main></html>';

export function normalizeShooterSoft404(request, response) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (url.hostname !== 'shooter.academy' || !['GET', 'HEAD'].includes(request.method) ||
      response.status !== 200 || !/^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      APP_PATHS.has(path) || AUTH_KEYS.some(key => url.searchParams.has(key)) ||
      /^\/(?:auth|oauth|api|assets|images|home|\.well-known)(?:\/|$)/.test(path) ||
      /\.[^/]+$/.test(path)) return response;
  const headers = new Headers(response.headers);
  for (const key of ['content-length', 'content-encoding', 'content-language', 'content-location', 'content-digest', 'etag', 'last-modified', 'link', 'expires', 'age']) {
    headers.delete(key);
  }
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'no-store');
  headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(request.method === 'HEAD' ? null : PAGE, { status: 404, headers });
}
