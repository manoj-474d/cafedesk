# Security Summary

**Reviewed Files**: 23
**Issues Resolved**: 14

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Payment Replay & Race Condition | `worker.ts` | 1838 | Verification fell back to an unsigned DB lookup / replayable order token without atomic status claiming, allowing concurrent requests to extend subscription expiry more than once. | High | Fixed | Required persisted Supabase `payments` order creation and added atomic `status=neq.paid` conditional claiming so a verified order activates the subscription exactly once. |
| Concurrent Payment Double-Extension | `server/subscriptionRoutes.ts` | 1351 | Express billing verification updated `payments` without checking `status != 'paid'` on the `UPDATE` predicate inside the transaction. | High | Fixed | Added `WHERE id = ? AND user_id = ? AND status != 'paid'` with a `changes === 1` check inside `BEGIN IMMEDIATE` and early idempotent rollback on races. |
| Missing Razorpay Webhook Verification | `server/subscriptionRoutes.ts`, `worker.ts` | 1541, 2162 | No server-to-server Razorpay webhook listener existed to reconcile asynchronous payment captures safely. | Medium | Fixed | Added `POST /api/billing/webhook/razorpay` on both Express and Edge Worker with constant-time HMAC-SHA256 `X-Razorpay-Signature` verification and amount/idempotency checks. |
| Cookie CSRF Origin Bypass | `server/auth.ts`, `worker.ts`, `src/context/AuthContext.tsx` | 358, 1086, 128 | Cookie-authenticated mutations permitted requests when browsers omitted the `Origin` header, without validating `Referer`, `Sec-Fetch-Site`, or `X-CSRF-Token`. | High | Fixed | Enforced `Referer`, `Sec-Fetch-Site`, and timing-safe `X-CSRF-Token` validation on cookie-authenticated mutations; updated `AuthContext` to persist and attach `X-CSRF-Token`. |
| Admin Settings & Catalog Mass Assignment | `server/workerAdmin.ts` | 758, 926, 2110 | Admin settings, navigation links, and cafe create/update endpoints spread raw JSON payloads (`...body`) directly into stored records without validating URLs or whitelisting fields. | High | Fixed | Added strict `sanitizeWorkerSettingsPatch`, `sanitizeWorkerLink`, and `sanitizeWorkerCafePayload` field allowlists rejecting `javascript:`/`data:` links and unexpected properties. |
| Saved Cafe Snapshot XSS & Arbitrary Keys | `server/subscriptionRoutes.ts`, `server/workerUpgradeRoutes.ts` | 154, 72 | Saved cafe bookmarks persisted arbitrary unvalidated client JSON snapshots (`req.body.snapshot`), including unsafe `map_link` or `photo` URLs. | Medium | Fixed | Added `sanitizeCafeSnapshot` and `sanitizeWorkerCafeSnapshot` to whitelist display fields and restrict URLs strictly to `http(s):` or site-relative paths. |
| Image Proxy Content-Type Smuggling | `server/placesDiscoveryRoutes.ts`, `worker.ts` | 902, 2273 | Google Places photo proxy forwarded arbitrary upstream MIME types without blocking HTML or SVG responses. | Medium | Fixed | Restricted proxied `/api/places/photo` responses strictly to raster `image/*` MIME types (`image/svg+xml` rejected with HTTP 502) and enforced `nosniff`. |
| Sensitive File & Dotfile Exposure Gaps | `server.ts`, `worker.ts` | 244, 932 | Sensitive blocklist missed non-`.env`/`.git` dotfiles, `/vite.config.ts`, `/walkthrough.md`, and Worker source files. | Medium | Fixed | Blocked all dotfiles except `/.well-known/`, plus `/server.ts`, `/worker.ts`, `/vite.config.ts`, `/walkthrough.md`, and `/metadata.json`. |
| Missing Clickjacking `frame-ancestors` Policy | `server.ts`, `worker.ts` | 205, 364 | Content Security Policy omitted `frame-ancestors` and Express only emitted HSTS when `NODE_ENV=production`. | Medium | Fixed | Added `frame-ancestors` permitting CafeDesk and AI Studio preview frames while blocking arbitrary sites, and enabled HSTS whenever TLS headers are present. |
| Admin Edge Account Ban & Route Rate Limits | `worker.ts`, `server/workerUpgradeRoutes.ts` | 549, 1274, 169 | Worker JWT verification did not inspect `banned_until`, and AI/auth-exchange/locality-suggest endpoints lacked edge rate limits. | Medium | Fixed | Enforced `banned_until` rejection in `verifySupabaseJwt` and added rate limiting to `/api/auth/supabase-exchange`, `/api/ask-cafedesk`, `/api/localities/suggest`, `/api/billing/checkout/create-order`, and `/api/create-order`. |
| Dynamic Table Diagnostic Interpolation | `server/adminEcosystemRoutes.ts` | 113 | `countTable(table)` interpolated its parameter into a SQL `COUNT(*)` query without an allowlist check. | Low | Fixed | Restricted `countTable` exclusively to an explicit `ALLOWED_DIAGNOSTIC_TABLES` allowlist. |
| Vulnerable Unused Dependency (`vite-plugin-pwa`) | `package.json`, `tsconfig.json` | 28, 7 | Unused `vite-plugin-pwa` introduced 4 moderate advisories in transitive `workbox-build`/`glob`/`minimatch` packages. | Low | Fixed | Removed `vite-plugin-pwa` and verified zero vulnerabilities across all installed dependencies. |
| Raw Error Text & Route Reflection | `worker.ts`, `server/workerAdmin.ts` | 1900, 2498 | Billing activation 500 error echoed upstream database text, and unknown routes reflected raw `pathname`. | Low | Fixed | Replaced upstream error strings and reflected pathnames with static user-safe error messages. |
| Supabase RLS & Direct Client Write Hardening | `supabase/migrations/011_security_rls_hardening.sql` | 1 | Newly added ecosystem tables and `profiles` columns lacked explicit role-protection triggers and blanket client write revocations across every table. | High | Needs Follow-Up | Created migration `011_security_rls_hardening.sql` adding column-guard triggers and revoking direct client access on internal tables; user must apply it in Supabase SQL Editor. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `.env.example`, `.gitignore`, `dist/assets/*.js` | Private secrets (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SESSION_SECRET`) remain strictly server-side; zero secret tokens exist in the compiled frontend bundle. |
| Parameterized Database Access | `server.ts`, `server/subscriptionRoutes.ts`, `server/placesDiscoveryRoutes.ts` | User search filters and queries use bound parameters (`?`) rather than raw string concatenation. |
| Password Hashing & Admin 2FA | `server/auth.ts`, `server/workerAdmin.ts` | Admin and member passwords use salted scrypt/PBKDF2-SHA256 hashing with constant-time comparison and optional TOTP two-factor authentication. |
| Public API Data Minimization | `server.ts`, `worker.ts` | `/api/public/bootstrap` and `/api/discover` strip `wifi_password`, paid pricing details, and subscriber-only metadata unless verified server-side. |

---

## PoC Verification

### 1. Cookie-Authenticated Cross-Site Mutation Forgery (CSRF)
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Site Request Forgery on Cookie Session |
| Impact | High |
| Affected File | `server/auth.ts:659`, `worker.ts:1086`, `src/context/AuthContext.tsx:128` |
| Test Scenario | `POST /api/user/saved` carrying a session cookie alongside `Referer: https://evil-attacker.example/form.html` and `Sec-Fetch-Site: cross-site` without an `Origin` header |

#### How It Was Fixed
Cookie-authenticated mutations on both Express (`requireUserAuth`) and the Cloudflare Worker validate `Origin`, fallback `Referer`, `Sec-Fetch-Site`, and a timing-safe `X-CSRF-Token` tied to the user session.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Simulated cross-site form request reaches `requireUserAuth` in `server/auth.ts:660` | Identified as cookie-authenticated `POST` |
| 2 | `isTrustedMutationOrigin(req)` inspects `Sec-Fetch-Site: cross-site` and untrusted `Referer` at `server/auth.ts:363-373` | Returns `false` |
| 3 | Handler immediately replies with HTTP `403 {"error": "Origin not allowed."}` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Cross-site cookie-based requests omitting `Origin` or carrying an untrusted `Referer` or missing CSRF token are rejected with HTTP 403 before reaching any database handler.

---

### 2. Concurrent / Replayed Payment Order Verification
#### Summary
| Field | Value |
|---|---|
| Issue Type | Payment Replay / Race Condition Extending Subscription Expiry Twice |
| Impact | High |
| Affected File | `worker.ts:1838`, `server/subscriptionRoutes.ts:1351` |
| Test Scenario | Unauthenticated or replayed `POST /api/billing/checkout/verify` and unsigned `POST /api/billing/webhook/razorpay` with forged `X-Razorpay-Signature: deadbeef` |

#### How It Was Fixed
Both runtimes require a persisted `payments` record and execute an atomic conditional update (`WHERE ... status != 'paid'` in SQLite and `status=neq.paid` in Supabase REST with `Prefer: return=representation`). Only the single winning claim extends `expires_at`, while server-to-server webhooks verify `X-Razorpay-Signature` over the raw payload using constant-time HMAC-SHA256 comparison.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `POST /api/billing/checkout/verify` hits Express / Worker auth guard | Rejected with HTTP `401` |
| 2 | Forged `POST /api/billing/webhook/razorpay` arrives at `server/subscriptionRoutes.ts:1541` / `worker.ts:2162` | Verified via `verifyRazorpayWebhookSignature` |
| 3 | Atomic claim (`claimRes.changes !== 1` / `claimedRows.length === 0`) prevents concurrent `expires_at` stacking | **Handled Safely** |

#### Conclusion
**Fix Verified** - Payment confirmation cannot extend a subscription without an authentic HMAC signature and can only claim a pending order once.

---

### 3. Sensitive File Exposure & Admin Route Enumeration
#### Summary
| Field | Value |
|---|---|
| Issue Type | Direct HTTP Access to Source / Config / Dotfiles & Unauthenticated Admin API Access |
| Impact | High |
| Affected File | `server.ts:244`, `worker.ts:932` |
| Test Scenario | Direct HTTP requests to `/.env`, `/.gitignore`, `/server.ts`, `/worker.ts`, `/package.json`, `/metadata.json`, `/vite.config.ts`, `/walkthrough.md`, and unauthenticated `GET /api/admin/overview`, `GET /api/user/library`, `GET /api/cafes/third-wave-indiranagar` |

#### How It Was Fixed
Sensitive file middleware explicitly blocks dotfiles (outside `/.well-known/`) and server/workspace metadata files prior to static asset or SPA fallback serving, and private APIs enforce `requireUserAuth` / `requireAdminAuth` before reading data.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request for `/.env` or `/server.ts` reaches middleware at `server.ts:244` | Matched by dotfile/source guard |
| 2 | Middleware returns HTTP `404 Not found` without reading disk | Blocked before static handlers |
| 3 | Unauthenticated `GET /api/admin/overview` and `GET /api/user/library` reach auth guards | Rejected with HTTP `401` (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Source, configuration, and dotfile paths consistently return HTTP 404, and all protected account and admin endpoints return HTTP 401 when unauthenticated.
