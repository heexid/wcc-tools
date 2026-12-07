# Plan: Organization Setup (self-serve sign-up, welcome, team invites)

| | |
|---|---|
| **Status** | **2026-12-07:** OS1 Figma ✅ · OS2–OS7 ✅ built and tested locally (mock + local Supabase) · OS8 ⬜ ship: branch + PR, then live migration 021, SMTP env and backups (SD0) — see §5.4. |
| **Goal** | A business can go from the landing page's **Start your first booking** to its own working CIR workspace in under 3 minutes, without the developer running `WORKSPACE-SETUP.md`. People it invites can set their own password. |
| **Companions** | `SHARED-DATABASE-PLAN.md` (workspaces, SD1–SD5, §9 Crew) · `PASSWORD-RESET-PLAN.md` (the Create password journey copies it) · `supabase/templates/WORKSPACE-SETUP.md` (the fields and rules this replaces) · `agents/marketings/PRICING.md` · `INTERACTIONS.md` |
| **Figma** | File "bs internal tools", page **Workspace Onboarding**: section *Get started · Organization Setup · Flow (desktop)* (OS-1a…OS-4e, W-1, W-2, EM-A, EM-C, CP1–CP3, CP-E1, CP-X) and section *… Mobile 390 (key screens)*. Mascot states: component **Mascot/Setup** on page *CIR · Design System*. |
| **Replaces** | The `/get-started` placeholder page and, for self-serve customers, the manual `WORKSPACE-SETUP.md` SQL run. That template stays for workspaces the developer sets up by hand. |

## 1. Executive summary

- **Problem.** CIR has no sign-up. Every new customer is a manual setup: the client fills in a WhatsApp form, the developer turns it into SQL and runs it, which takes about 10 minutes of developer time per customer and a day or more of waiting for the client. Invited crew get their email as their first password, which is weak and has to be changed by hand.
- **Solution.** A 3-step **Organization Setup** wizard at `/get-started` (Account → Business → Team, the last one optional) creates the workspace as a **3-month demo**. A short **Welcome** screen with the mascot follows, then Bookings. The admin gets a "workspace ready" email. Each invited person gets a one-time link, with no expiry, that opens a **Create password** screen. It works exactly like Reset password.
- **Success criteria**
  1. Time from opening `/get-started` to landing on Bookings is ≤ 3 min at the median, measured from server timestamps: the first wizard event to `workspaces.created_at`, plus the redirect.
  2. Zero developer SQL runs are needed for self-serve customers after launch.
  3. ≥ 70 % of people who submit step 1 reach the Welcome screen (wizard completion).
  4. ≥ 80 % of invites are used (password created) within 7 days.
  5. Each new screen matches its Figma frame using tokens only (`npm run g1` passes: no raw colours or px in new code) at 1440 and 390. No new visual component is added outside `components/ds`, `components/login` or the existing feature folders (see §4.2).

### 1.1 Decisions

| # | Decision | Status |
|---|---|---|
| D1 | Every new workspace starts as a 3-month demo: `subscription_months = 3`, `subscription_start` = today (WIB), `paid_until` = start + 3 months − 1 day. There is no plan picker. After `paid_until` the workspace is view only (migration 019, unchanged). | ✅ user |
| D2 | No Workspace ID field. The slug is made from the business name (`kirana-wedding`), with `-2`, `-3`… added on a clash. | ✅ user |
| D3 | The wizard is short: Account (name, email, password) · Business (name, phone, address, business email prefilled) · Team (invite by email + Admin\|Crew, skippable). Bank account and packages move to a checklist on the Ready screen and open as modals (desktop) or bottom sheets (mobile). | ✅ user |
| D4 | The progress indicator is a loader-style bar that moves as required fields become valid, with "About n min left". | ✅ user |
| D5 | The right panel (desktop) or top band (mobile) is the animated liquid background plus the live three.js mascot. The mascot reacts to typing, password, errors, a valid step, Continue hover and success. | ✅ user |
| D6 | **Open CIR** → Welcome screen: the mascot jumps happily for about 4 s (between 3 and 6 s) → Bookings. "Go to Bookings now" skips it. | ✅ user |
| D7 | An invite link **has no expiry and works once**. After the password is created, opening it again goes to Login with "This link was already used". | ✅ user |
| D8 | The Create password screens and journey copy Reset password: the same card, rules, errors, "Creating…", and Login with a snackbar. | ✅ user |
| D9 | Email verification for the new admin. **Recommended:** the workspace is created at once, the admin is signed in, and the "workspace ready" email also asks them to confirm the address. Unconfirmed admins can use CIR, but invites are only sent after confirmation. Alternatives: block until confirmed, or manual approval. | ✅ **decided 2026-12-07: no confirm step.** The login works straight away and invites go out at once. |
| D10 | Email sender for app-sent mail (invites, workspace ready). **Recommended:** the server sends with `nodemailer` through the same Gmail SMTP that Auth uses now (about 30 per hour, shared), and moves to Resend with Auth when a domain exists. | ✅ built (`src/lib/email/send.ts`, env `SMTP_*`); needs the Gmail app password in Vercel |
| D11 | The invitee's display name. **Recommended:** a "Full name" field above Password on Create password (CP1). The Team step stays email + role. | ✅ built |
| D12 | Abuse protection for open sign-up. **Recommended:** a per-IP rate limit on `createWorkspaceAction` (5 per hour) and on invites (20 per workspace per day), plus a honeypot field. No CAPTCHA in the MVP. | ✅ built as: honeypot + per-IP limits in memory per server instance (create 5/h, email check 20/10 min, invite accept 30/h). Weak on serverless; a shared store if abuse shows |
| D13 | Demo limits besides the end date. **Recommended:** none. Account fees from PRICING.md apply only at renewal. | ✅ as recommended (nothing to build) |

## 2. User experience

**Personas.**
- **Owner / admin.** A small studio or event organizer, often on a phone between jobs, who wants to try CIR now.
- **Invited crew or admin.** A photographer, videographer or studio manager who gets a link on WhatsApp or by email and just wants to get in.

### 2.1 Flow (Figma lanes)

```
Landing "Start your first booking" ─▶ /get-started
  OS-1 Account ──Continue──▶ OS-2 Business ──Continue──▶ OS-3 Team ──Create workspace / Skip──▶ (creating…) ─▶ OS-4 Ready
     ▲ mascot: idle · typing · password · error · happy (valid / Continue hover)
  OS-4 Ready ─ "Add your bank account" ─▶ modal / bottom sheet ─Save─▶ item "Added"
             ─ "Add your packages"     ─▶ New package modal / sheet ─Create─▶ item "Added"
             ─ ⓘ demo line            ─▶ tooltip "view only after the demo ends · contact the CIR admin to renew"
             ─ "Open CIR" ─▶ W-1 Welcome (mascot jumps, 4 s, "Go to Bookings now") ─▶ /bookings (empty first-use state)
Emails: EM-A "Kirana Wedding is ready on CIR" (admin) · EM-C "You're invited to Kirana Wedding on CIR" (each invitee)
  EM-C "Create password" ─▶ /invite?token=… ─▶ CP1 empty ─▶ CP2 filled ─▶ CP3 Creating… ─▶ /login + "Password created" ─▶ Bookings (read only for crew)
     ├─ rules unmet / mismatch ─▶ CP-E1 (stays, mascot shakes)
     └─ used or unknown token ─▶ /login + "This link was already used. Log in with your password"
```

### 2.2 User stories and acceptance criteria

**US-OS1. As a business owner, I want to create my account in one short step so that I can start my demo right away.**
- `/get-started` replaces the placeholder. All landing CTAs already point here (`?plan=` is ignored now that there is no plan step).
- OS-1 fields: Full name (2–50), Email (valid, not used by any CIR account), Password (the `PasswordRule` checklist: at least 8 characters · contains a letter and a number). The heading is "Create your account" and the subtitle "Start your 3-month demo. You become the admin of your workspace". "Already have an account? Log in" links to `/login`.
- Validation runs on blur and on Continue. A field error uses `FieldHelper error`, focuses the first wrong field, and sets the mascot to `error` with `react("shake")`.
- An email that is already taken shows "This email already has a CIR account. Log in instead" with a link. The check runs only on Continue, so the API isn't a free email-lookup oracle: it's rate-limited (D12).
- Continue is disabled until all three fields are valid. While it's enabled, hovering or focusing it sets the mascot to `happy`.

**US-OS2. As that owner, I want to enter my business details once so that my invoices are right from day one.**
- OS-2 fields follow `WORKSPACE-SETUP.md` §1: Business name (2–60), Business phone (8–15 digits, `+ ( ) -` and spaces), Address (1–150), Business email (prefilled from the account email, with the helper "Filled in from your account. Change it if invoices go out from another address").
- Back keeps every value. A browser refresh keeps the wizard's draft (`sessionStorage`, but never the password).

**US-OS3. As that owner, I want to invite my team now or later so that everyone has their own login.**
- OS-3 shows the two compact access cards (Admin · Full access / Crew · View only, with the `AccountTypeTag` component and the `Asset/admin-role` and `Asset/Crew` images). Then comes the people list: "you" as Admin, which can't be removed, and the invite row: Email + `SegmentedControl` Admin\|Crew + **Add**.
- An added email is checked: valid, not twice in the list, and not already in any workspace (one email = one workspace). An invitee shows "Invite ready" until the workspace is created.
- **Skip for now** and **Create workspace** both create the workspace. Skip simply sends no invites.

**US-OS4. As that owner, I want my workspace created safely in one go so that I never end up with half a setup.**
- **Create workspace** calls one server action (§4.1). The mascot is `loading` and the button reads "Creating…". On success → OS-4. On failure the wizard stays on OS-3 with an `Alert` "Couldn't create your workspace / Nothing was saved. Try again", and the button becomes **Try again**.
- All-or-nothing: the workspace, settings, admin account, profile, crew entry and invite rows are created in one transaction, or nothing is.
- After success the admin is signed in (session cookie set server-side) and EM-A is sent. Invite emails go out per D9.

**US-OS5. As a new admin, I want a short checklist for what's left so that my first invoice is complete.**
- OS-4: heading "{Business} is ready", the demo line "Your 3-month demo runs until {d MMM yyyy}" with an ⓘ `Tooltip` (popover variant): "When the demo ends, your workspace becomes view only. Everyone can still see bookings and invoices but can’t change them. Contact the CIR admin to renew your subscription".
- Checklist "Before your first invoice":
  - **Add your bank account** opens the bank modal: the `FormModal` pattern of Business information with Bank name, Account number (5–20 digits) and Account holder, plus the `PaymentInstructionCard` preview. Save writes `workspace_settings.default_payment`.
  - **Add your packages** opens the existing New package modal from the Package library, saved with `savePackageAction`.
  - A saved item shows ✓ "Added", its summary ("Bank BCA · 1234567890", "1 package · Basic Package") and **Edit**.
- On mobile (< tablet breakpoint) both open as `BottomSheet`.
- **Open CIR** → `/welcome`.

**US-OS6. As a new admin, I want a moment of delight before I start so that CIR feels friendly.**
- `/welcome`: full-screen `LiquidBackground`, the mascot at hero size in state `success`, "Welcome to CIR, {first name}", "{Business} is ready. Taking you to Bookings", a thin bar that fills linearly over 4 s, and a ghost **Go to Bookings now**.
- The mascot jumps twice (§4.4 timing). At 4 s, or on the button, it goes to `/bookings` with `router.replace`, so Back doesn't return to Welcome.
- Reduced motion: no jumps. The mascot fades in with happy eyes, the bar still fills, and the redirect happens at 3 s.
- `/welcome` shows only once per admin (flag on the profile or `localStorage`). Revisits go straight to `/bookings`.

**US-OS7. As an invited person, I want to set my own password from the email so that I can sign in without asking anyone.**
- EM-C (`app/emails/invite-crew.html`): subject "You're invited to {Business} on CIR". It has a details table, a **Create password** button, the access sentence (it switches on role), "This link works once and doesn't expire…", and a fallback link.
- `/invite?token=…` with an unused token → CP1: card title "Create password", heading "Create your password", "You sign in with {email}", **Full name** (D11), Password + Confirm with `PasswordRule`, and **Create password**.
- Errors match RP-E1: rules unmet stay ×, and the confirm field shows "Passwords don’t match.", with the mascot shaking.
- Saving reads "Creating…", then `/login?invited=1` with the email prefilled and the snackbar "Password created. Log in to {Business}".
- A used, unknown or malformed token redirects to `/login?link=used` with the snackbar "This link was already used. Log in with your password". The response is identical for used and unknown tokens.
- The admin email EM-A (`app/emails/workspace-created-admin.html`) carries: workspace, access, sign-in email, demo end, **Open CIR**, and the bank and packages reminder.

### 2.3 Non-goals
- Payment, checkout or invoices for the subscription. Renewal stays manual (contact the CIR admin).
- A plan picker, plan prices in the wizard, a Lite plan, custom domains or a Workspace ID field.
- Joining more than one workspace with one email, and moving between workspaces.
- Google or Apple sign-in, magic links, 2FA.
- A Bahasa Indonesia translation (the app is English-only. The Language selector stays decorative, as on the landing page).
- Tablet-specific layouts: tablet uses the desktop layout from the `tablet` breakpoint up, and phones use the mobile key screens.
- Resending or cancelling invites from Crew. That's a follow-up (v1.1).

## 3. AI system requirements

Not applicable: no AI features. Copy rules from `MARKETING.md` apply: no trailing full stops in marketing lines, never "spreadsheet", no "DP".

## 4. Technical specifications

### 4.1 Architecture

```
/get-started (client, React Hook Form + zod per step, draft in sessionStorage)
   └─ createWorkspaceAction(input)            server action, rate-limited (D12), honeypot
        └─ supabaseAdmin.rpc('provision_workspace', jsonb)   security definer, granted to service_role only
             one transaction: workspaces (slug from name, demo dates) → workspace_settings →
             admin auth.users + auth.identities (handle_new_user trigger → profile + crew entry) →
             workspace_invites rows (token_hash, role, email, invited_by)
        └─ supabase.auth.signInWithPassword(email, password)  → session cookies
        └─ sendMail(EM-A) · sendMail(EM-C × n) (D9, D10)
/welcome (auth) → /bookings
/invite?token (public) → acceptInviteAction(token, name, password)
        └─ supabaseAdmin.rpc('accept_invite', …)  security definer: token unused → create auth user
             (role + workspace from the invite) → mark used_at. Already used / unknown → { ok:false }
```

- **Why one RPC.** It's all-or-nothing, like the `WORKSPACE-SETUP.md` query that is already proven locally. `provision_workspace` reuses that query's body: `insert into auth.users … extensions.crypt(password, gen_salt('bf'))` and `auth.identities`. **Risk:** this direct insert into `auth.users` is not yet tried on live (`workspace-setup-form` memory). OS2 must prove it on a live-like copy first. The fallback is `auth.admin.createUser` with a compensating delete of the workspace on failure.
- **Invite tokens.** 32 random bytes (base64url) go in the email. Only `sha256(token)` is stored. They have no expiry (D7). Single use comes from `used_at` being set in the same transaction as the account. `accept_invite` re-checks one email = one workspace.
- **Mock data source.** The same flows run on `NEXT_PUBLIC_DATA_SOURCE=mock`: a fake workspace in memory, `token=mock` is a valid invite and `token=used` is a used one, like `/reset-password?token=mock`.

### 4.2 Component map (design system only)

Every element on the Figma frames maps to an existing component. Extensions are small props on existing components, not new components.

| Figma element | Code | Change needed |
|---|---|---|
| Liquid grainy gradient (desktop right panel, mobile band, Welcome, CP card background) | `components/login/LiquidBackground.tsx` (WebGL, pauses off-screen, grain) | Accept a `className` or size so it can fill a 640-wide panel and a 232-high band. Today it fills its parent. |
| Mascot and its states | `components/login/Mascot.tsx` + `mascotScene.js` (`idle, typing, password, peek, happy, success, error, loading, sleepy`; `lookAtClient`, `keystroke`, `react("bounce"/"shake"/"giggle")`) | Add a size `"panel"` (240 desktop / 150 mobile). Add `react("jump")` for Welcome: an anticipation squash, launch stretch, apex, land squash and settle, built from the existing `bodyY` spring and squash (§4.4). The Figma **Mascot/Setup** states map 1:1: Idle=idle, Typing=typing, Password=password, Error=error, Happy=happy, Success=success. |
| Mascot wiring to the form | `AuthShell` pattern (`useAuthMascot`, `ToastHost`) | Generalise it into a `SetupShell` provider in the same file style. It's the same context, but with a split layout instead of a centred card. Reuse `useAuthMascot` as is. |
| Progress loader bar | — (pattern) | Build it from tokens inside the setup feature folder: a `role="progressbar"` track, `border/default`, and an `accent/primary` fill with `transform: scaleX()`. Not a DS component until it's used twice. |
| Inputs, select, password | `ds/InputField` (`InputField`, `FieldLabel`, `FieldHelper`, `FieldBox`), `ds/PasswordRule` | none |
| Buttons | `ds/Button`, `ButtonLink` (`loading`, `success`, `size="lg"` = 44) | none |
| Admin / Crew tag, access cards | `AccountTypeTag` in `workspace/PeopleSection.tsx` | Move `AccountTypeTag` to `ds/Badges.tsx`, which is where it belongs, and export it. Cards are `Surfaces` + `Asset/admin-role` and `Asset/Crew` PNGs (export from Figma to `public/assets/`). |
| People list rows, avatar, remove | `ds/Feedback` `Avatar`, `ds/Editor` `IconAction icon="trash"` | none |
| Admin \| Crew toggle | `ds/SegmentedControl` | none |
| Alerts, toasts, snackbar | `ds/Feedback` (`Alert`, `Toast`, `ToastStack`), the AuthShell toast host | none |
| ⓘ demo tooltip | `ds/Tooltip` (popover variant, 62:115173) | none |
| Bank account modal | `ds/Dialog` `FormModal` + `booking-form/PaymentInstruction` `PaymentInstructionCard` | none |
| New package modal | The Package library's existing New package modal + `savePackageAction` | Export the modal for reuse if it's local to the page. |
| Mobile sheets | `ds/BottomSheet`, `ActionBar` | none |
| Bookings empty state after Welcome | Existing Bookings "empty (first use)" state | none |
| Create password screens | `(auth)/reset-password` + `ResetPasswordForm` inside `AuthShell` | Parameterise the copy and the submit action (`mode: "reset" \| "invite"`) and add the optional Full name field. Don't fork the form. |
| Emails | `app/emails/workspace-created-admin.html`, `invite-crew.html` | Render with the values (Go-template placeholders → a small server renderer). |
| Motion tokens | `styles/motion.css` (`--ease-out`, `--dur-*`, `--press-scale`) | Add `--dur-welcome: 4000ms` and `--dur-welcome-reduced: 3000ms` if needed. |

### 4.3 Integration points

- **Database (one new migration, `021_organization_setup.sql`).**
  - `public.workspace_invites (id, workspace_id → workspaces, email citext, role check in ('admin','crew'), token_hash text unique, invited_by uuid → profiles, created_at, used_at)`, with RLS on and no API grants.
  - `provision_workspace(p jsonb)` and `accept_invite(p_token text, p_name text, p_password text)`, both `security definer`, `set search_path = ''` and `grant execute … to service_role` only.
  - `create_invites(p_emails jsonb)` for later invites from Crew (v1.1).
  - `handle_new_user` is unchanged: the RPC sets `raw_app_meta_data.role` and `workspace_id` as the template does.
  - Database tests: two workspaces, a slug clash, a duplicate email, a used token, and a rollback when the invite insert fails.
- **Server actions** in `lib/data/*/actions.ts` (mock and supabase parity): `createWorkspaceAction`, `checkEmailAvailableAction` (rate-limited), `acceptInviteAction`, `saveBankAccountAction` (wraps the existing settings update), and `markWelcomeSeenAction`.
- **Routes.**
  - `/get-started` (public, replaces the placeholder).
  - `/welcome` (auth).
  - `/invite` (public).
  - Proxy public-route list: add `/invite`.
  - `/auth/confirm` is unchanged, because invites don't use Supabase OTP.
- **Email.**
  - `lib/email/send.ts` uses `nodemailer` and the `SMTP_HOST/PORT/USER/PASS/FROM` env vars, added to `env.ts` with zod and required in staging and production.
  - In local and mock mode it writes to the console or Mailpit.
- **Auth config.** None for invites. If D9 = confirm, enable "Confirm email" for sign-ups created by `provision_workspace`. This works by setting `email_confirmed_at = null` and sending EM-A with a confirmation link through `auth.admin.generateLink({ type: 'signup' })`.

### 4.4 Motion and interaction spec (built in OS5, tuned in OS7)

| Moment | Spec |
|---|---|
| Wizard step change | The outgoing step fades and moves 8px over 150ms. The incoming step uses opacity + translateY(8px→0) over 250ms with `--ease-out`, applied to the container only (the `useEntrance` pattern). No stagger on fields (tens per day for no one, but it shouldn't feel slow). |
| Progress bar | `transform: scaleX()` with a 250ms `--ease-out` transition, moved on each field that becomes valid. |
| Mascot typing | Focus on any field → `typing` + `lookAtClient(field center)`. Each key → `keystroke()`. Password focus → `password`. Blur with an error → `error` + `react("shake")`. A valid step or Continue hover/focus → `happy`. Submitting → `loading`. Success → `success` + `react("giggle")`. |
| Continue press | DS Button `:active` `scale(var(--press-scale))` over `--dur-press`. Already built. |
| Modal / sheet | DS `FormModal` (`--dur-modal`, centred) and `BottomSheet` (its own). Already built. |
| Tooltip | DS `Tooltip` (`--dur-tooltip`, 0ms between adjacent triggers). Already built. |
| Welcome jump | `react("jump")`: anticipation squash 120ms (scaleX 1.12 / scaleY 0.86) → launch stretch 220ms with ease-out (0.92 / 1.1, rises about 25 % of the body height) → apex 120ms with happy eyes and sparkles → fall 220ms with ease-in-out and a land squash (1.1 / 0.9) → spring settle (bounce 0.3). A second jump at 1.4s, settled at 2.6s, redirect at 4s. Transform and scale only, all inside the three.js scene. |
| Reduced motion | No jumps, shake, float or step slide. Opacity changes only. Welcome redirects at 3s. `mascotScene` already honours `prefers-reduced-motion`. |
| Hover effects | Gated behind `(hover: hover) and (pointer: fine)`, as in landing.css. |

### 4.5 Security and privacy

- `provision_workspace` and `accept_invite` can only be called server-side with the service-role key (`lib/supabase/admin.ts`), never from the browser. Inputs are validated with zod on the server and again by database checks.
- Passwords are never stored in `sessionStorage` and never logged. Invite tokens are stored only as hashes. The token is removed from the URL (`history.replaceState`) after it's read.
- No account enumeration on `/invite` (used and unknown tokens behave the same). The email-taken message on OS-1 is unavoidable for sign-up, so it's rate-limited (D12) and checked only on Continue.
- One email = one workspace, enforced in both RPCs.
- RLS: the new table has RLS on with no policies. Workspace isolation tests (SD2) are extended with an invite in workspace A that can't be used for B.
- Public repo: no real emails, names or keys in code, fixtures or docs. The sample "Kirana Wedding" data is fictional.

## 5. Risks and roadmap

### 5.1 Phases

| Status | Phase | Work | Done when |
|---|---|---|---|
| ✅ | **OS1** Figma | Desktop flow, mobile key screens, Mascot/Setup, emails | Approved by the user (2026-12-07) |
| ✅ | **OS2** Database | Migration 021, both RPCs, database tests (two workspaces, rollback, used token), proving the `auth.users` insert on a live-like copy | `npm run db:test` green in CI. A provision + accept round trip passes locally and on a copy |
| ✅ | **OS3** Server | Actions (mock + supabase), email sender + templates, rate limit, env vars, routes and proxy | Unit tests for validation and slug, and an e2e (mock) that reaches `/welcome` |
| ✅ | **OS4** Wizard UI | `SetupShell` (LiquidBackground + Mascot panel), OS-1/2/3 with all mascot states, the progress loader, mobile layout with the top band and a sheet-style body | Pixel check against the Figma frames at 1440 and 390 (`g1`). The mascot state per field matches §4.4 |
| ✅ | **OS5** Ready, Welcome, invites | OS-4 checklist + modals and sheets + tooltip, `/welcome` with `react("jump")`, `/invite` reusing `ResetPasswordForm` (`mode="invite"`), Login snackbars | e2e: create → welcome → bookings; invite → create password → login → bookings read-only; used link → login |
| ✅ | **OS6** Accessibility and QA | Keyboard order, focus on step change (to the step heading), `aria-live` for the errors and the progress, contrast of text on the liquid background, axe on every screen | axe has 0 serious violations. Manual pass with VoiceOver on iOS Safari |
| ✅ | **OS7** Motion pass | After OS4–OS6 are built: run **/emil-design-eng** to review every animation (Before / After / Why table), then **/animate** (new motion, for example the Welcome jump and the step transition) and **/motion-design** (choreography and easing) to apply the fixes | Every row in §4.4 was reviewed and the review table is attached to the PR. Reduced motion is checked. Frame time < 16ms on a mid-range Android phone during Welcome |
| ⬜ | **OS8** Ship | Branch → PR (main is protected) → CI → deploy. Turn on automatic backups first (SHARED-DATABASE-PLAN SD0), which is a prerequisite for real sign-ups | Live: a test sign-up on production, then the test workspace is deleted |

### 5.2 Rollout
- **MVP (OS2–OS8):** the flow in this file.
- **v1.1:** resend or cancel invites from Crew, a Bahasa Indonesia translation, and a reminder email 14 days before the demo ends.
- **v2.0:** renewal and payment inside CIR, and turning a demo into a paid subscription without contacting the admin.

### 5.3 Technical risks

| Risk | Mitigation |
|---|---|
| A direct `auth.users` insert fails on live (GoTrue schema drift). **2026-12-07:** proven on the local stack (real GoTrue): password sign-in, wrong password refused, password reset, `my_profile` for the invitee | OS2 proves it on a copy first. The fallback is `auth.admin.createUser` + a compensating delete |
| Gmail SMTP limit (about 30 per hour, shared with Auth) delays invites when there are several sign-ups | Send invites from a small queue (a retry table, or just one attempt + "Resend" in v1.1). Move to Resend once there's a domain (D10) |
| Open sign-up spam fills the shared database | D12 rate limits + honeypot. Monitor `workspaces.created_at`. A CAPTCHA can be added later without UX changes to the steps |
| A link that never expires leaks through a forwarded email | It's single use and goes nowhere if already used. v1.1 adds cancel or resend, which rotates the token |
| Two WebGL contexts (LiquidBackground + Mascot) on low-end phones | Both pause off-screen. The Mascot falls back to its PNG without WebGL. Profile in OS7 and drop the liquid to a static image if frame time exceeds 16ms |
| Automatic backups are still off (SD0) | OS8 is blocked until backups are on |

### 5.4 Build log (2026-12-07)

**Built.**
- Database: migration 021, with `provision_workspace`, `accept_invite`, `invite_preview`, `email_available` and `update_default_payment`. The last one saves the Ready checklist's bank account.
- Server: `src/lib/data/supabase/setup-actions.ts`, the mock in `repo.ts`, `src/lib/email/send.ts`, `src/lib/rate-limit.ts` and `src/lib/setup/rules.ts`.
- Screens:
  - `src/components/setup/` (SetupShell, SetupWizard, ReadyStep);
  - `/get-started`, `/welcome`, `/(auth)/invite`;
  - `ResetPasswordForm` invite mode;
  - two new Login arrivals, `?invited=1` and `?used=1`.
- Shared changes:
  - `PackageModal` moved to `components/packages`;
  - `AccountTypeTag` moved to `ds/Badges`;
  - `Mascot` size `"panel"`;
  - `react("jump")` in `mascotScene.js`;
  - the role images `public/assets/role-{admin,crew}`.

**Tests.**
- Database: `db:test`, 22 files, including 022 with 43 checks.
- Unit: `tests/unit/organization-setup.test.ts`.
- Browser, mock data: `tests/e2e/OS-organization-setup.spec.ts`, which covers the flow, errors, invites, phone layout and axe at 1440 and 390.
- Browser, real Supabase: `tests/e2e-supabase/organization-setup.spec.ts`. It doesn't reset the database, and uses fresh emails on each run.

**Differences from the plan.**
- Unmet password rules and the `TextArea` counter now use `text/secondary` instead of Figma's `text/tertiary`. That grey is 2.3:1 on white and fails WCAG AA.
- The progress "time left" text also uses `text/secondary`.
- The Language selector is left out (the app is English-only).
- Welcome is marked as seen per account in `localStorage`.

**Before turning it on for real customers (OS8).**
1. ~~Apply migration 021 to live.~~ ✅ Done 2026-12-07, after a fresh dump (kept privately, outside the repo, with a rollback script). Grants checked: anon can call none of the functions; only `update_default_payment` is open to signed-in users.
2. Set `SMTP_HOST/PORT/USER/PASS/FROM` in Vercel. Without them, emails are logged as "not sent".
3. Turn on automatic backups (SD0).
