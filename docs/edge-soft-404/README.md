# Shooter soft 404: draft Cloudflare adapter

Observed on 2026-12-25: a missing public page at shooter.academy is served by the SPA with HTTP 200. The rendered app already applies noindex to the missing page and leaves the public home indexable. This package is **not wired to production**. It contains a tested edge adapter; it does not change Bolt, DNS, database, or the production receipt release.

- Run: `node --test docs/edge-soft-404/soft-404.test.mjs` (25 local cases passed).
- Inspect the authorized live Worker source, routes and current version. Reconcile its existing rules and the list of live routes/assets before adopting the adapter. Preserve current auth callback, alias, robots and other response behavior. Restrict integration to the SPA HTML fallback; do not use it for a new hosting configuration.
- Exercise an isolated preview using GET/HEAD: unknown page returns 404 and noindex; Arabic and English homepage respond and remain indexable; login, join, recovery, OAuth callbacks, legal pages, robots, sitemap and assets remain accessible. Verify stylesheet/JS asset references and retention of the live #205 subscription receipt before any unrelated UI deployment. Do not submit forms to production.
- After separate production approval, preserve the current version for rollback, then publish the Worker change only. Verify status and robots directives on the live URL. If a valid route changes status, revert to the prior Worker version. Google Search Console will reflect changes after recrawling; do not block the missing paths in robots.txt.
