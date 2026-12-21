# NutriTrack AI — Forgot Password Implementation Plan (5 Phases)

> **Status:** Phase 1 Completed — Phases 2–5 Pending Implementation  
> **Scope:** Add "Forgot Password" functionality directly in the Sign-In window (`/login`), verifying user identity via an email verification code before allowing a password reset.

---

## 1. Current Architecture & Key Design Decision

### Current State in the Codebase
- **Sign-In Window ([`frontend/src/app/login/[[...sign-in]]/page.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/login/%5B%5B...sign-in%5D%5D/page.tsx)):** Mounts Clerk's pre-built `<SignIn />` component (`@clerk/nextjs` `^7.9.22`) at `path="/login"` with custom `clerkAppearance` styling and a `protect-check` fallback rendering `<SignUp />`.
- **Frontend Auth & API Layer:** [`frontend/src/app/layout.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/layout.tsx) wraps the app in `<ClerkProvider>` and [`AuthProvider`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/AuthProvider.tsx). All backend requests from [`frontend/src/lib/api.ts`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/lib/api.ts) attach `Authorization: Bearer <token>` obtained via `clerk.session.getToken()`.
- **Backend Verification ([`backend/app/auth.py`](file:///c:/Github/Nutritrac/Nutritrac/backend/app/auth.py)):** `require_auth` verifies Clerk-issued RS256 JWTs locally (`CLERK_JWT_KEY` PEM or `CLERK_JWKS_URL` via `PyJWKClient`), caches tokens in a 60-second `TTLCache`, and sets `g.user_id = payload["sub"]`.
- **Database ([`backend/app/mongo_client.py`](file:///c:/Github/Nutritrac/Nutritrac/backend/app/mongo_client.py)):** MongoDB stores user-owned domain records (`user_profiles`, `food_logs`, `activities`, `user_goals`, `meal_plans`, `connected_apps`, `water_logs`, `posts`) keyed by Clerk's `user_id` (`sub`). It does **not** store passwords or manage credential tables (historically configured for Google OAuth).

### Recommended Approach: Clerk-Native Email Verification Reset Inside `/login`
Because Clerk is the identity provider and issues the RS256 session JWTs validated by Flask, password reset **must** execute through Clerk's `reset_password_email_code` strategy rather than a separate Flask/MongoDB password table or custom SMTP pipeline:

1. **Single source of truth for identity & `user_id`:** Resetting through Clerk preserves the user's exact `sub` (`user_id`), keeping all existing MongoDB nutrition, activity, goal, and Strava records intact.
2. **Built-in email verification & security:** Clerk generates single-use, time-limited email OTP codes, enforces brute-force/rate limits, checks compromised passwords, and can revoke other active sessions (`signOutOfOtherSessions`).
3. **Explicit Sign-In Window UX:** Using `@clerk/nextjs` (`^7.9.22`) Signal-based `useSignIn()` (`SignInFutureResource`) inside the `/login` window gives users an immediately visible **"Forgot password?"** entry point and a tailored, NutriTrack-styled 3-step email verification & password reset flow—without waiting on Clerk's default sub-step navigation or losing custom handling for Google-OAuth-only users.

```mermaid
sequenceDiagram
    participant U as User (Sign-In Window /login)
    participant FE as Next.js ForgotPasswordFlow
    participant CL as Clerk Auth API & Mailer
    participant BE as Flask API (/api/*)

    U->>FE: Click "Forgot password?" in Sign-In window
    U->>FE: Enter account email
    FE->>CL: signIn.create({ identifier: email })
    CL-->>FE: supportedFirstFactors (includes reset_password_email_code)
    FE->>CL: signIn.resetPasswordEmailCode.sendCode()
    CL-->>U: Send verification code email to user
    U->>FE: Enter email verification code
    FE->>CL: signIn.resetPasswordEmailCode.verifyCode({ code })
    CL-->>FE: status = "needs_new_password"
    U->>FE: Enter new password (+ signOutOfOtherSessions)
    FE->>CL: signIn.resetPasswordEmailCode.submitPassword({ password, signOutOfOtherSessions })
    CL-->>FE: status = "complete" (createdSessionId)
    FE->>CL: signIn.finalize({ navigate })
    FE->>BE: Subsequent requests with fresh Clerk Bearer JWT
```

---

## 2. 5-Phase Implementation Plan

### Phase 1: Clerk Identity & Email Delivery Configuration ✅ *(COMPLETED)*
*Enable password credentials, email-code password recovery, and verified email delivery in Clerk and environment configs.*

| Step | Task | Target / Reference | Details |
|------|------|--------------------|---------|
| **1.1** | Enable Email + Password authentication | Clerk Dashboard & [`frontend/scripts/verify-clerk-auth-config.mjs`](file:///c:/Github/Nutritrac/Nutritrac/frontend/scripts/verify-clerk-auth-config.mjs) | Verified live Clerk instance has **Email address** identifier and **Password** authentication enabled (`min_length: 15`, HIBP enabled). |
| **1.2** | Enable Email Verification Code for Password Reset | Clerk Dashboard & [`frontend/scripts/verify-clerk-auth-config.mjs`](file:///c:/Github/Nutritrac/Nutritrac/frontend/scripts/verify-clerk-auth-config.mjs) | Verified `reset_password_email_code` and `email_code` strategies are active on the Clerk instance (`phone_number` disabled). |
| **1.3** | Configure & brand verification email delivery | Clerk Dashboard → *Customization → Emails* & DNS | Dev mailer works for local testing (`enhanced_email_deliverability: false`, `claimed_at: null`); for production launch, configure a verified custom sender domain (SPF/DKIM/DMARC) or custom SMTP/Resend provider in Clerk Dashboard. |
| **1.4** | Verify environment variables & redirect origins | [`.env.example`](file:///c:/Github/Nutritrac/Nutritrac/.env.example), [`Dockerfile`](file:///c:/Github/Nutritrac/Nutritrac/Dockerfile), [`render.yaml`](file:///c:/Github/Nutritrac/Nutritrac/render.yaml), [`frontend/src/app/layout.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/layout.tsx) | Added `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/login`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`, `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/dashboard`, and `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/dashboard` across env templates, Docker build args, Render blueprint, and `<ClerkProvider>` defaults. |
| **1.5** | Define security & edge-case policies | [`frontend/src/lib/authPolicy.ts`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/lib/authPolicy.ts) | Codified `CLERK_AUTH_ROUTES`, `PASSWORD_RESET_POLICY` (`minPasswordLength: 15`, `otpLength: 6`, `resendCooldownSeconds: 60`, `signOutOfOtherSessionsDefault: true`, `hibpCheckEnabled: true`), `validatePasswordPolicy()`, and `mapClerkResetError()`. |

**Phase 1 Exit Criteria:**
- Clerk instance returns `reset_password_email_code` inside `supportedFirstFactors` when calling `signIn.create({ identifier })` for a password-enabled email account (verified via `verify-clerk-auth-config.mjs`).
- `<ClerkProvider>` and container builds default to `/login`, `/sign-up`, and `/dashboard` rather than Clerk's `*.accounts.dev` hosted routes.

---

### Phase 2: Sign-In Window Routing & Password-Reset State Machine
*Wire the Forgot Password entry point and multi-step Clerk `useSignIn()` state machine into the sign-in window.*

| Step | Task | Target / Reference | Details |
|------|------|--------------------|---------|
| **2.1** | Add view-mode & sub-route switching in `/login` | [`frontend/src/app/login/[[...sign-in]]/page.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/login/%5B%5B...sign-in%5D%5D/page.tsx) | Extend `LoginContent` to manage `authView: "sign-in" | "forgot-password"`. Sync initial state with `?mode=forgot-password` or `/login/forgot-password` (already matched by the `[[...sign-in]]` catch-all segment), while preserving `redirect`, `<SignIn />`, `<SignUp />` `protect-check` fallback, and Clerk SSO callbacks. |
| **2.2** | Expose "Forgot password?" trigger in the Sign-In window | [`frontend/src/app/login/[[...sign-in]]/page.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/login/%5B%5B...sign-in%5D%5D/page.tsx) | Render a prominent, accessible `"Forgot your password?"` action bar directly below/within the sign-in card container (`maxWidth: 420px`) when in `"sign-in"` mode so users can enter recovery immediately—even before navigating inside Clerk's multi-screen form. |
| **2.3** | Create `ForgotPasswordFlow` state machine | New [`frontend/src/components/ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx) | Use `@clerk/nextjs`'s Signal-based `useSignIn()` hook (`{ signIn, errors, fetchStatus }`) to drive four explicit UI stages: `request-email`, `verify-code`, `new-password`, and `mfa-challenge` (plus `complete`). |
| **2.4** | Implement Clerk `resetPasswordEmailCode` lifecycle calls | [`ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx) | **Step 1 (Identity Lookup & Send):** Call `signIn.create({ identifier: email.trim() })`, verify `reset_password_email_code` is supported (store `safeIdentifier` masked email), then call `signIn.resetPasswordEmailCode.sendCode()`.<br>**Step 2 (Email Verification):** Call `signIn.resetPasswordEmailCode.verifyCode({ code })` and verify `signIn.status === "needs_new_password"`.<br>**Step 3 (Password Reset):** Call `signIn.resetPasswordEmailCode.submitPassword({ password, signOutOfOtherSessions })`.<br>**Step 4 (Finalize Session):** When `signIn.status === "complete"`, call `signIn.finalize({ navigate })` to activate the session and route to `redirect` (default `/dashboard`). |
| **2.5** | Handle non-standard `SignInStatus` & reset cleanup | [`ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx) | Handle `needs_second_factor` / `needs_client_trust` (prompt for `signIn.mfa` email/phone/TOTP/backup code), `needs_protect_check` (surface Protect challenge / fallback), and call `signIn.reset()` whenever the user clicks `"Back to Sign In"` or changes email so stale Clerk sign-in state never leaks between attempts. |

```mermaid
stateDiagram-v2
    [*] --> SignInView: "/login"
    SignInView --> RequestEmail: Click "Forgot your password?"
    RequestEmail --> VerifyCode: "create() + sendCode() OK"
    RequestEmail --> SignInView: "Back to Sign In / signIn.reset()"
    VerifyCode --> RequestEmail: "Change email / signIn.reset()"
    VerifyCode --> VerifyCode: "Resend code (60s cooldown)"
    VerifyCode --> NewPassword: "verifyCode() -> needs_new_password"
    NewPassword --> MFAChallenge: "submitPassword() -> needs_second_factor or needs_client_trust"
    NewPassword --> Complete: "submitPassword() -> complete"
    MFAChallenge --> Complete: "mfa.verify*() -> complete"
    Complete --> [*]: "finalize() -> redirect (/dashboard)"
```

**Phase 2 Exit Criteria:**
- Users can toggle seamlessly between standard Sign-In and Forgot Password inside `/login` without page crashes or stale Clerk state.
- Every `SignInStatus` (`needs_first_factor`, `needs_new_password`, `needs_second_factor`, `needs_client_trust`, `needs_protect_check`, `complete`) has an explicit handler.

---

### Phase 3: Branded UI, Validation & Edge-Case UX
*Build a cohesive, accessible Forgot Password UI matching NutriTrack AI's visual tokens and handling real-world account states.*

| Step | Task | Target / Reference | Details |
|------|------|--------------------|---------|
| **3.1** | Align card & typography with NutriTrack Design System | [`ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx), [`frontend/src/app/globals.css`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/globals.css), [`login/[[...sign-in]]/page.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/login/%5B%5B...sign-in%5D%5D/page.tsx) | Match existing `clerkAppearance` card (`#ffffff`, `20px` radius, `maxWidth: 420px`, subtle border/shadow), `Host Grotesk` headings, `DM Mono` step indicators/labels, `--base-100` (`#f9f4eb`) input backgrounds, and `--accent-3` (`#ffdd94`) primary submit buttons. |
| **3.2** | Build step-by-step form UX & client validation | [`ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx) | Add: (a) 3-step progress pill (`01 Email` → `02 Verify` → `03 Reset`), (b) masked recipient confirmation (`safeIdentifier`), (c) 6-digit numeric OTP input (`inputMode="numeric"`, `autoComplete="one-time-code"`), (d) 60-second resend timer calling `resetPasswordEmailCode.sendCode()`, (e) password + confirm-password inputs with show/hide toggle and live minimum-length/match checks, and (f) `"Sign out of all other devices"` checkbox (checked by default). |
| **3.3** | Map Clerk errors & OAuth-only account guidance | [`ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx) | Surface `errors.fields.identifier`, `errors.fields.code`, `errors.fields.password`, and `errors.global` cleanly using `--accent-2` (`#f2acac`) alert styling. If an account only has Google OAuth (no `reset_password_email_code` factor), display clear guidance (`"This account signs in with Google or an email code—return to Sign In to continue with Google"`) rather than a generic crash. |
| **3.4** | Loading states, keyboard & screen-reader accessibility | [`ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx) | Disable submit buttons while `fetchStatus === "fetching"`, show clear busy labels (`Sending code...`, `Verifying...`, `Updating password...`), use `aria-live="polite"` for status/error announcements, and focus the first input on each step transition. |

**Phase 3 Exit Criteria:**
- Forgot Password view visually matches `<SignIn />` inside `/login` across desktop and mobile viewports.
- All Clerk error codes (invalid email, wrong code, expired code, weak/breached password, OAuth-only account) produce clear, actionable UI feedback.

---

### Phase 4: Session Security, Backend Token Hygiene & App Integration
*Ensure the new reset flow integrates cleanly with Flask JWT auth, token caching, and frontend post-login state.*

| Step | Task | Target / Reference | Details |
|------|------|--------------------|---------|
| **4.1** | Audit `AuthProvider` & `/auth/callback` post-reset hydration | [`frontend/src/components/AuthProvider.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/AuthProvider.tsx), [`frontend/src/app/auth/callback/route.ts`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/auth/callback/route.ts) | Confirm `useUser()` updates `AuthProvider`'s `AdaptedUser` immediately upon `signIn.finalize()`, triggering the `isLoaded && isSignedIn` redirect card in `LoginContent` cleanly to `redirect` (`/dashboard` or requested deep link) without redirect loops. |
| **4.2** | Verify `apiFetch` Bearer token pickup after reset | [`frontend/src/lib/api.ts`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/lib/api.ts) | Confirm `getHeaders()` retrieves the fresh `clerk.session.getToken()` immediately on the destination page (`/dashboard`, `/settings`, `/log`) so the first Flask API calls (`/api/profile`, `/api/analytics`) do not race ahead of session activation. |
| **4.3** | Review Flask JWT cache & cross-session revocation window | [`backend/app/auth.py`](file:///c:/Github/Nutritrac/Nutritrac/backend/app/auth.py) | Document that `_token_cache` (`TTLCache(maxsize=1000, ttl=60)`) caches verified JWTs for up to 60 seconds. When `signOutOfOtherSessions: true` is passed to `submitPassword()`, Clerk invalidates other sessions immediately while existing short-lived JWTs expire naturally within ≤60s. (Optional future hardening: add a Clerk webhook endpoint for `session.revoked` if sub-60s revocation enforcement is ever required.) |
| **4.4** | Verify Nginx & Docker build-time/runtime behavior | [`nginx.conf`](file:///c:/Github/Nutritrac/Nutritrac/nginx.conf), [`Dockerfile`](file:///c:/Github/Nutritrac/Nutritrac/Dockerfile) | Confirm Nginx's `location /` proxy passes `/login` and `/login/forgot-password` to Next.js (`:3000`) with large auth cookie buffers intact (`proxy_buffer_size 128k`), and no extra `/api/*` rate-limit rules interfere with Clerk client requests. |

**Phase 4 Exit Criteria:**
- Completing a password reset logs the user into `/dashboard` with a valid Clerk RS256 JWT accepted by `require_auth` (`g.user_id` matches existing MongoDB data).
- Other devices/sessions are signed out when `signOutOfOtherSessions` is enabled.

---

### Phase 5: Testing, Verification & Rollout Checklist
*Validate every happy path, failure state, security boundary, and production build before shipping.*

| Step | Task | Target / Reference | Details |
|------|------|--------------------|---------|
| **5.1** | Component & state-machine unit tests | Frontend test suite (mocking `useSignIn` from `@clerk/nextjs`) | Test all transitions: email validation, `create` + `resetPasswordEmailCode.sendCode`, resend cooldown timer, `verifyCode`, password mismatch/strength checks, `submitPassword`, `finalize`, `reset()` on back navigation, and error rendering for `fields` & `global`. |
| **5.2** | End-to-end verification against Clerk test instance | Local dev (`npm run dev` + `python run.py`) | Verify manually: (1) Sign in fails with forgotten password → click `"Forgot your password?"` → receive verification email → submit code → set new password → auto-redirect to `/dashboard` with existing profile/logs loaded; (2) Sign out and sign back in using the **new** password; confirm **old** password is rejected. |
| **5.3** | Failure & edge-case matrix verification | Staging / dev environment | Verify: (1) Wrong 6-digit code error & retry, (2) Expired code + Resend email flow, (3) Non-existent email handling, (4) Google-OAuth-only account guidance, (5) `signOutOfOtherSessions` invalidates a second browser session, and (6) MFA-enabled account (`needs_second_factor`) completes recovery. |
| **5.4** | Build, lint & container smoke check | [`frontend/package.json`](file:///c:/Github/Nutritrac/Nutritrac/frontend/package.json), [`Dockerfile`](file:///c:/Github/Nutritrac/Nutritrac/Dockerfile) | Run `npm run lint` and `npm run build` in `frontend/` (verifying Next.js standalone build succeeds with TypeScript strict types for `SignInFutureResource`). Smoke-test the single-container Docker build behind Nginx at `http://localhost:8080/login`. |

**Phase 5 Exit Criteria:**
- Zero TypeScript/ESLint errors, clean Next.js standalone production build, and all happy-path + edge-case checks signed off.

---

## 3. Summary of Files Planned for Creation / Modification (When Implementation Begins)

| File | Action | Purpose |
|------|--------|---------|
| [`frontend/src/lib/authPolicy.ts`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/lib/authPolicy.ts) | **Created (Phase 1)** | Centralized Clerk auth routes, 15-char / HIBP password reset policy, error mapper, and validation helper |
| [`frontend/scripts/verify-clerk-auth-config.mjs`](file:///c:/Github/Nutritrac/Nutritrac/frontend/scripts/verify-clerk-auth-config.mjs) | **Created (Phase 1)** | Automated read-only readiness check against Clerk `/v1/environment` |
| [`frontend/src/app/layout.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/layout.tsx), [`.env.example`](file:///c:/Github/Nutritrac/Nutritrac/.env.example), [`Dockerfile`](file:///c:/Github/Nutritrac/Nutritrac/Dockerfile), [`render.yaml`](file:///c:/Github/Nutritrac/Nutritrac/render.yaml) | **Modified (Phase 1)** | Explicit Clerk Next.js route & fallback redirect configuration (`/login`, `/sign-up`, `/dashboard`) |
| [`frontend/src/components/ForgotPasswordFlow.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/ForgotPasswordFlow.tsx) | **Create (Phase 2–3)** | 3-step email-verification password reset UI + Clerk `useSignIn()` state machine |
| [`frontend/src/app/login/[[...sign-in]]/page.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/app/login/%5B%5B...sign-in%5D%5D/page.tsx) | **Modify (Phase 2–3)** | Add `"Forgot your password?"` trigger, view/route toggle (`sign-in` ↔ `forgot-password`), and `ForgotPasswordFlow` mount |
| [`frontend/src/components/AuthProvider.tsx`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/components/AuthProvider.tsx) / [`frontend/src/lib/api.ts`](file:///c:/Github/Nutritrac/Nutritrac/frontend/src/lib/api.ts) | **Verify (Phase 4)** | Confirm post-reset session hydration and Bearer JWT retrieval work immediately after `finalize()` |
| [`backend/app/auth.py`](file:///c:/Github/Nutritrac/Nutritrac/backend/app/auth.py) | **Verify / Optional Hardening (Phase 4)** | Confirm 60s `_token_cache` TTL aligns with session revocation expectations |
| [`README.md`](file:///c:/Github/Nutritrac/Nutritrac/README.md) | **Modify (Phase 5 Docs)** | Document Clerk password + email verification code requirement |
