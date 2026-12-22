# Decisions

## Stellar Private Payments

Stellar Private Payments are out of scope for this sprint. The team has not decided to include them. Do not build them as part of the SEP-24 deposit, the escrow release, or the optional metrics dashboard.

## Deliverable 3

The metrics dashboard is optional. It depends on an event log that this sprint has not built yet. The sprint can finish without it. Deliverables 1 and 2 do not depend on it.

## Root redirect (`/` → `/empresas`)

The root route is implemented as a Next.js config redirect in `apps/web/next.config.ts`
(`source: "/"`, `destination: "/empresas"`, `statusCode: 307`) instead of calling
`redirect()` from an App Router page. With `cacheComponents: true`, rendering a root
page only to throw `NEXT_REDIRECT` caused Next.js 16 to log `Could not validate instant`
during prerendering. Config redirects are resolved by the Next server before any route
is rendered, so `/` returns a clean 307 for direct access, client prefetch, and reload
without invoking React rendering or throwing an uncontrolled exception. The page-level
redirect at `apps/web/src/app/page.tsx` was removed so no prerendered root page remains.

Automated coverage lives in `apps/web/src/lib/root-redirect.test.ts`. To also exercise
a running server for direct, prefetch, and reload requests, set
`ROOT_REDIRECT_BASE_URL` (for example `http://localhost:3000`).
