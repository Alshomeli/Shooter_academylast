import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { OFFICIAL_ORIGIN, officialRedirect } from './lib/official-site.ts';
import { applyPublicJoinDocument, isPublicHome, isPublicJoin, isUnknownAppPath } from './lib/public-entry.ts';
import { NotFound } from './components/NotFound.tsx';
import { RootErrorBoundary } from './components/RootErrorBoundary.tsx';
import { prefs } from './lib/preferences.ts';
import './index.css';

// Keep fonts non-blocking while avoiding an inline HTML load handler.
const cairoStylesheet = document.querySelector<HTMLLinkElement>('#cairo-async-stylesheet');
if (cairoStylesheet) {
  const activateCairo = () => { cairoStylesheet.media = 'all'; };
  if (cairoStylesheet.sheet) activateCairo();
  else cairoStylesheet.addEventListener('load', activateCairo, { once: true });
}

const PublicJoin = lazy(() => import('./views/PublicJoin.tsx'));
const App = lazy(() => import('./App.tsx'));
const AcademyHome = lazy(() => import('./views/AcademyHome.tsx'));
const OAuthConsent = lazy(() => import('./views/OAuthConsent.tsx').then(module => ({ default: module.OAuthConsent })));
const LegalPage = lazy(() => import('./views/LegalPage.tsx').then(module => ({ default: module.LegalPage })));
const legalPath = window.location.pathname.replace(/\/+$/, '') || '/';
const join = isPublicJoin(window.location.pathname, window.location.search, window.location.hash);
const legal = legalPath === '/privacy' || legalPath === '/terms';
const oauthConsent = legalPath === '/oauth/consent';
const notFound = isUnknownAppPath(window.location.pathname, window.location.search, window.location.hash);
const home = isPublicHome(window.location.pathname, window.location.search, window.location.hash);

// Keep authenticated areas out of search results. Public legal text stays
// accessible without login but is not indexed until the academy approves it.
const robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]') ?? document.createElement('meta');
robots.name = 'robots';
robots.content = home && !legal && !oauthConsent ? 'index,follow' : 'noindex,nofollow';
if (!robots.parentNode) document.head.appendChild(robots);

if (home && !legal && !oauthConsent) {
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]') ?? document.createElement('link');
  canonical.rel = 'canonical';
  canonical.href = new URL('/', OFFICIAL_ORIGIN).toString();
  if (!canonical.parentNode) document.head.appendChild(canonical);
} else {
  // The same HTML template serves the member portal and legal pages.
  // Remove public-home search identity tags from restricted/non-home routes.
  document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.remove();
  document.querySelectorAll<HTMLLinkElement>('link[rel="alternate"][hreflang]').forEach(link => link.remove());
  // Organization/WebSite data describes the public academy, not a private account view.
  document.getElementById('academy-organization-schema')?.remove();
}
if (notFound) document.title = 'الصفحة غير موجودة | Shooter Academy';
if (legal) {
  document.title = legalPath === '/privacy' ? 'سياسة الخصوصية | أكاديمية شوتر' : 'الشروط والأحكام | أكاديمية شوتر';
  document.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute(
    'content',
    legalPath === '/privacy'
      ? 'سياسة الخصوصية وحماية البيانات في أكاديمية شوتر لكرة القدم.'
      : 'الشروط والأحكام والتسجيل والاشتراكات في أكاديمية شوتر لكرة القدم.'
  );
}

// Resolve the initial locale without eagerly loading the public translation dictionary.
const requestedLang = new URLSearchParams(window.location.search).get('lang');
const initialLang = requestedLang === 'ar' || requestedLang === 'en' ? requestedLang : prefs.getLang();
if (join) applyPublicJoinDocument(document, initialLang);

// Do not mount Supabase on the old origin or consume a sign-in callback twice.
const destination = officialRedirect(window.location);
if (destination) {
  window.location.replace(destination);
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <RootErrorBoundary lang={initialLang}>
        <Suspense fallback={<p role="status" dir={initialLang === 'ar' ? 'rtl' : 'ltr'} lang={initialLang} className="p-8 text-center">{initialLang === 'ar' ? 'جارٍ التحميل…' : 'Loading…'}</p>}>
          {legal ? <LegalPage page={legalPath === '/privacy' ? 'privacy' : 'terms'}/> : oauthConsent ? <OAuthConsent /> : join ? <PublicJoin lang={initialLang} /> : home ? <AcademyHome /> : notFound ? <NotFound lang={initialLang} /> : <App />}
        </Suspense>
      </RootErrorBoundary>
    </StrictMode>
  );
}
