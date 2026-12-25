# Plan: Payment instructions (more than one, picked per booking)

| | |
|---|---|
| **Status** | **2026-12-25:** plan written · §1.2 answered by the user (D6–D14 confirmed) · PI-A (Figma) ✅ (tile icon pending) · PI-B (code) ⬜ next · PI-C (ship) ⬜ |
| **Goal** | A workspace can keep several bank accounts / payment methods. Every booking picks one on purpose (no silent default), and the list is managed on its own page. |
| **Source** | Client feedback (2026-12-25): one studio receives money on more than one account, so the single prefilled instruction is wrong for some bookings. |
| **Order** | One phase at a time, each confirmed before the next: **A. Hi-fi in Figma → B. Code slices → C. Push to main** (branch + PR, `main` is protected). |
| **Figma** | File "bs internal tools". **Bookings** › *Booking · Hi-fi flow* › **lane K** (K1–K10; lane I is marked superseded) New page **Payment Instructions** › *Screens* (P01–P09) + *Hi-fi flow* (lanes A–D). Desktop only (no mobile frames for this feature). DS: *Booking components* › **Payment instruction card** (9 states), **Payment instruction option**, **Payment instruction dropdown** (List · Search · Empty · Loading · Error); *Selection & navigation* › **Toggle** (new); *Assets* › **Asset/Payments (placeholder)**; **App launcher** + MS1/WM7 sheets have a **Payments** tile. |
| **Companions** | `PRD.md` · `INTERACTIONS.md` · `SHARED-DATABASE-PLAN.md` · `ORGANIZATION-SETUP-PLAN.md` (Ready step "Add your bank account") · `agents/FEATURES.md` §3, §4, §7 |

---

## 0. How it works today (from the code)

| Part | Today | File |
|---|---|---|
| Storage | **One** instruction per workspace: `workspace_settings.default_payment` (jsonb). Every booking copies it into `bookings.payment_instruction` (jsonb, **not null**). | `supabase/migrations/20261116000001_booking.sql` |
| New booking | The form is **prefilled** with the default. The card shows bank · number · a.n. name + **Edit**. | `components/booking-form/BookingForm.tsx:420`, `PaymentInstruction.tsx` |
| Edit | **Edit** opens a modal with 3 free-text fields. The change only applies to that booking. | `PaymentInstructionModal` |
| Invoices / PDF | Each invoice snapshot copies the booking's instruction when it's issued. Old PDFs never change. | `components/pdf/InvoiceDocument.tsx:170` |
| Setup | Ready step, "Add your bank account" → `update_default_payment` RPC. | `components/setup/ReadyStep.tsx`, migration 021 |
| Read-only | Booking detail + read-only booking show the card without Edit. | `BookingDetail.tsx:213`, `BookingReadOnly.tsx:149` |
| Validation | Receipt name 1–60, account number 5–20 digits, account name 1–80. The same rules exist in the TS code and the SQL `is_payment_instruction()`. | `lib/booking/payment.ts` |

**What the client is asking for, and what follows from it.** Today the instruction is a value the booking owns and can edit freely. In the new version the booking **refers to an item in a library**, the same way it picks a package. The Package Library is the pattern to copy: a dedicated page, an On/Off status instead of delete, and bookings keep a snapshot.

---

## 1. Target behaviour

1. **New booking:** the Payment instruction field starts **empty** ("Choose payment instruction"). The booking can't be saved without one.
2. **Pick:** clicking the card opens a **dropdown** with the workspace's instructions that are **On**, plus an entry point **+ Add payment instruction** and **Manage**.
3. **Add:** *+ Add payment instruction* opens the **Payment instructions page in a new tab** with the create modal already open. After saving, the booking tab updates its list **and selects the new item**, so the user doesn't have to look for it.
4. **Dedicated page** `/payment-instructions`, opened from a new **app launcher tile**: list, search, create, edit, and an **On/Off toggle** (status). **No delete**, anywhere (UI, API or RLS). Off = not shown in the dropdown.
5. **Editing an item** updates the bookings that use it **and have no invoice yet**. Bookings that already have an invoice keep their old details, and issued invoices/PDFs never change. Turning an item Off never changes any booking.

### 1.1 Decisions

| # | Decision | Status |
|---|---|---|
| D1 | New booking: the instruction is **empty** by default and **required to save**. Error: "Choose a payment instruction". | ✅ user |
| D2 | Adding one is an explicit interaction (dropdown → *Add*), not a free edit inside the booking. | ✅ user |
| D3 | Instructions **can't be deleted**. | ✅ user |
| D4 | Dedicated page. *Add* from the booking form opens it in a **new tab**. | ✅ user |
| D5 | The booking stores `payment_instruction_id` **and** the jsonb snapshot it has now. The server builds the snapshot from the row: it never trusts jsonb sent by the client. PDFs stay as they are. | 🟡 recommended |
| D6 | No delete. Each item has a **status toggle On/Off** (like the package *active* toggle). Off items don't appear in the dropdown. Bookings already using one keep it. | ✅ user |
| D7 | Editing a library item: bookings with **no invoice yet** (and not canceled) take the new details at once. Bookings with **≥1 invoice** keep their old details. In Edit booking they show "Updated in library · Use latest", and taking it only affects their future invoices. Issued invoices never change. | ✅ user |
| D8 | The per-booking free-text Edit modal is **removed**. The booking only picks from a **dropdown**, which has a direct **+ Add payment instruction** entry point. | ✅ user |
| D9 | New tab → return: the booking tab refreshes the list (`BroadcastChannel('cir:payment-instructions')`, plus a refetch on `visibilitychange` as a fallback) and **auto-selects** the item that was just created, **only if** nothing is selected yet. | 🟡 recommended |
| D10 | `workspace_settings.default_payment` is moved into the library as the first item (backfill). The Ready step's "Add your bank account" creates a library item. The column stays for one release, then it's dropped. | 🟡 recommended |
| D11 | New **app launcher tile** for the page (like Package Lib). **Icon to come from the user**, so use a placeholder until then. | ✅ user · ⏸ icon |
| D12 | No extra label field. **Payment receipt name** is the label (title line in the dropdown, the card and the list). | ✅ user |
| D15 | Hi-fi is **desktop only**, documented as a flow like the other pages. On mobile, *Add payment instruction* also opens the page in a new tab (no in-place sheet). E15 is closed this way. | ✅ user |
| D16 | Every "New booking" screen in Figma shows the **Empty** card (the screen showing missing required fields shows Error). Screens where an invoice is already being created keep a chosen instruction, because they can't exist without one. | ✅ user |
| D17 | The toggle is drawn at 36×20. In code it gets a **44px tap area** on touch screens. | ✅ user |
| D14 | Old bookings that use an item that is now **Off** keep it as it is, and the user can re-pick an On item when editing. Legacy bookings link to the matching library item by the backfill, and if there is no match they keep their snapshot ("Not in library"). | ✅ user |
| D13 | A workspace with exactly one active instruction: still empty (D1), with no auto-select. | ✅ follows D1 (the client asked for an explicit choice) |

### 1.2 Answers from the user (2026-12-25)

1. No delete, only a status **toggle On/Off**. Off = not in the dropdown → D6.
2. Yes, but scoped: edits reach only bookings **with no invoice yet**. Bookings with invoices keep the old details → D7.
3. Yes: only pick from a **dropdown**, with a direct entry point to add a new one → D8.
4. New **app launcher tile**. The user will send the icon → D11.
5. Use **Payment receipt name** as the label → D12.
6. Old bookings on an Off item keep it and can be edited (re-picked) → D14.

---

## 2. Best practice check

| Topic | Practice | How it applies here |
|---|---|---|
| Required choice, no default | Don't preselect when a wrong value costs money. Show an empty state that says what to do. | The empty card shows "Choose payment instruction" and a chevron, not a fake value. The error only shows after a save attempt (same timing as other fields). |
| Opening a new tab | A new tab breaks the user's place, but here it **protects the unsaved booking**, because the leave guard never fires. Say it opens a new tab (↗ icon + "opens in a new tab" for screen readers), and sync back. | D9. Without the sync the user comes back and doesn't see the new item, which is the main way this fails. |
| Library vs. value | References + snapshots for anything printed on a financial document. Change open records, freeze invoiced ones. | D5 and D7: the invoice is the freeze point. |
| No hard delete | A status toggle keeps history and links working. | D3 and D6. RLS has no `delete` policy, and the RPCs have no delete. |
| Dropdown size | List ≤ 7 items. Add search when there are more than 7. Mobile uses a bottom sheet. | Uses the DS `Dropdown` on desktop (same as the Package dropdown) and `BottomSheet` on mobile. Footer entry: **+ Add payment instruction** ↗. |
| Sensitive data | Account numbers are shown in full (they're printed on invoices anyway). Crew can read, only admins write. | Same role model as packages. |
| Server is the authority | Never accept client jsonb for money-related data. | The RPC takes `payment_instruction_id`, checks workspace + active, and writes the snapshot itself. |

---

## 3. Edge cases

| # | Case | Expected behaviour |
|---|---|---|
| E1 | Workspace has **0** On instructions (new workspace that skipped the Ready step, or all Off) | The dropdown shows only an empty state, "No payment instructions yet", with **+ Add payment instruction** (new tab). Save is blocked with the D1 error. |
| E2 | User adds an item in the new tab but **closes it without saving** | The booking tab doesn't change. Nothing is selected. |
| E3 | User adds **two** items in the new tab | The list refreshes for both. Only the first is auto-selected (D9 only fills an empty field). |
| E4 | The booking tab already had a choice before *Add* | The list refreshes. The choice **is not replaced**. |
| E5 | Item is turned **Off** (in another tab or by another admin) after being picked, before Save, on a **new** booking | The server rejects it with "This payment instruction is turned off. Choose another one". The field shows the error and the dropdown opens. (Edit booking that already had it: allowed, see E7.) |
| E6 | Item is **edited** in the library while the booking form is open | On save the server writes the **latest** details for the chosen id if the booking has no invoice yet, and the form card updates through the sync. A booking with invoices keeps its details (D7). |
| E7 | Editing an **old booking** whose item is now Off | The card shows its details with an "Off" tag. Saving other fields keeps it (D14). Re-picking only offers On items. |
| E8 | Old booking whose snapshot **doesn't match** any library item (legacy free-text edits) | Card shows the snapshot with "Not in library". Editing the booking without re-picking keeps it as it is. |
| E9 | Library item edited after bookings used it (D7) | Bookings **without invoices** update right away (calendar, detail, next invoice). Bookings **with invoices** keep their details, and Edit booking shows "Updated in library · Use latest". Issued invoices never change. |
| E10 | Booking already has invoices and the instruction changes | Allowed. Only **future** invoices use the new one. The diff strip says "payment instruction". This already exists: `BookingForm.tsx:454`. |
| E11 | Duplicate (same receipt name + account number among active items) | Inline error: "This account is already in the list". |
| E12 | Turning Off the **last** On item | Allowed, with the warning "New bookings will need a payment instruction". |
| E13 | **Crew** opens the page or the dropdown | Page is read only (no Add, Edit or toggle). The dropdown isn't shown, because crew can't edit bookings. |
| E14 | **Expired workspace** (view only, migration 019) | Writes blocked the same way as other modules. |
| E15 | New tab opened on **mobile** / PWA standalone | `target=_blank` may open in the system browser, where the user might not be signed in. Decided (D15): it opens in a new tab on mobile too; the visibilitychange refetch covers coming back. If the new tab isn't signed in, the normal login sends the user on to `/payment-instructions?new=1`. |
| E16 | Popup blocked / `BroadcastChannel` not available | The link is a plain `<a target="_blank" rel="noopener">`, so nothing gets blocked. The `visibilitychange` refetch covers browsers without BroadcastChannel. |
| E17 | Network fails while loading the dropdown list | Inline "Couldn't load payment instructions · Try again". |
| E18 | Leave guard | Opening the new tab must **not** trigger the leave guard (it isn't navigation away). |
| E19 | Two workspaces | RLS + RPC check `workspace_id`. Ids from another workspace are rejected as "not found". |
| E20 | Ready step (setup) after this change | "Add your bank account" creates library item #1. The checklist item is "Added" when at least 1 On item exists. |
| E21 | Edit an item used by a booking that's **canceled** | The canceled booking isn't changed (it is final). |
| E22 | A booking gets its **first invoice** while an item is being edited | The edit RPC and the issue-invoice RPC both lock the booking row. The invoice copies whatever the booking holds at that moment, so it's never half-updated. |

---

## 4. Technical outline (for phase B)

**Database (new migration `0230_payment_instructions`)**
- `payment_instructions` (`id`, `workspace_id`, `receipt_name`, `account_number`, `account_name`, `is_active`, `created_by`, `created_at`, `updated_at`), the same checks as `is_payment_instruction()`, and a unique index on `(workspace_id, lower(receipt_name), account_number) where is_active`.
- RLS: select for workspace members, insert/update for admins, **no delete policy**. Plus a trigger that blocks `delete`, as a belt-and-braces guard.
- RPCs: `save_payment_instruction(p)` (create or edit; an edit also rewrites `bookings.payment_instruction` where `payment_instruction_id = id`, there's no invoice, and the booking isn't canceled, locking those rows), `set_payment_instruction_active(id, bool)`, and the list read.
- `bookings.payment_instruction_id uuid null references payment_instructions`. The create/update booking RPCs accept the id, **require** it on create, reject an Off id unless it's the booking's current one (D14), and build the jsonb snapshot server-side.
- Backfill: one library row per workspace from `default_payment`, plus one per distinct booking snapshot (optional, Q6). Link the bookings that match.
- `update_default_payment` (Ready step) writes to the library. `default_payment` is deprecated.
- **Live:** free plan → manual dump before applying. No `db push` (see memory: live access rules).

**App**
- `lib/data/types.ts`: `PaymentInstructionItem` (id + fields + status). `PaymentInstruction` stays as the snapshot shape (the PDF doesn't change).
- Repo (mock + Supabase): list / save / set active. Mock fixtures with 3 items, one of them Off.
- `/payment-instructions` page: copy the `/packages` page structure (list, search, empty state, On/Off toggle, modal reusing `PaymentInstructionModal` fields + `validatePayment`). `?new=1` opens the create modal. The edit modal says "Bookings without an invoice will use the new details".
- App launcher: a new tile (placeholder icon until the user sends one).
- `PaymentInstructionField`: states **Empty · Filled · Error · Read-only · Off tag · Not-in-library tag · Updated-in-library hint**. Clicking opens the dropdown (DS `Dropdown` on desktop, BottomSheet on mobile).
- `lib/booking/form.ts`: `paymentInstructionId` required (zod) and `emptyBooking()` with no prefill. `BookingForm` takes the list instead of `payment`.
- Sync: a small `usePaymentInstructionsSync()` hook (BroadcastChannel + visibilitychange).
- Remove `PaymentInstructionModal` from the booking form (if Q3 = yes).

**Tests**
- pgTAP: no delete (RLS + trigger), crew can't write, cross-workspace id rejected, Off id rejected on create but kept on edit, snapshot built server-side, an edit updates bookings without invoices only (cases: no invoice, with invoice, canceled), backfill.
- Unit: validation, duplicate rule, form schema requires the id.
- e2e: new booking can't save empty → pick → save; add in new tab → return → auto-selected; turned Off while open (E5); old booking with an Off item (E7); edit an item → draft booking updated, invoiced booking unchanged, PDF unchanged (D7).
- Visual: dropdown, empty state, page (1440 + 390).
- `npm run g1` (tokens only), parity tests updated (`tests/unit/parity.test.ts`).

---

## 5. Tracker

Legend: ⬜ to do · 🟡 in progress · ✅ done · ⏸ blocked

### Phase A — Hi-fi (Figma) · *current phase*

| ID | Task | Status |
|---|---|---|
| A0 | User answers §1.2 (Q1–Q6) | ✅ 2026-12-25 |
| A1 | Audit lane I + the *Payment instruction card* component in Figma. List the frames that change. | ✅ The card is used in 41 desktop form frames + 4 mobile frames; they all follow the component (Filled now shows a chevron instead of Edit). |
| A2 | Component: Payment instruction card variants (Empty · Hover · Error · Filled · Open · Off tag · Not-in-library tag · Updated-in-library tag · Read-only) | ✅ |
| A3 | Component: Payment instruction option + dropdown (List, Search when there are more than 7, Empty, Loading, Error; footer *+ Add payment instruction* and *Manage* ↗) | ✅ |
| A4 | Booking form frames K1–K7 + every "New booking" screen switched to the Empty card (15 · required fields missing → Error) | ✅ |
| A5 | Edit booking frames K8 Off, K9 not in library, K10 invoiced + "Use latest" | ✅ |
| A6 | Payment instructions page P01–P09 + Hi-fi flow lanes A–D: list with toggle, new, edit (+ "used in 24 bookings" note), field errors, duplicate, turn off the last one, empty, no results, crew read-only. New DS **Toggle**. | ✅ |
| A7 | Mobile: dropped on purpose (D15). The mobile frames were removed. Payments tile added to the MS1/WM7 launcher sheets only. | ✅ n/a |
| A8 | App launcher **Payments** tile (desktop component + MS1, WM7) with a placeholder icon. Ready step copy unchanged (it creates library item #1 in code). | ✅ · ⏸ icon from the user |
| A9 | Review with the user → sign-off | ✅ 2026-12-25 (answers 1–3) · Payments tile icon still to come from the user |

### Phase B — Code slices

| ID | Slice | Status |
|---|---|---|
| B1 | Migration: table, RLS, no-delete trigger, RPCs, booking id column, backfill + pgTAP | ✅ |
| B2 | Types + repo (mock and Supabase) + fixtures/seed | ✅ |
| B3 | `/payment-instructions` page + modal + On/Off toggle + app launcher tile | ✅ |
| B4 | Card states + dropdown (desktop; phones use the same dropdown at full width, no separate sheet) | ✅ |
| B5 | Booking form: empty default, required, save flow, server snapshot, remove per-booking modal | ✅ |
| B6 | New-tab add + sync + auto-select (D9, E2–E4, E16, E18) | ✅ |
| B7 | Edit booking: Off / not-in-library / "Use latest" (E7–E9) + library edit flows to bookings without invoices (D7) | ✅ |
| B8 | Ready step writes to the library (D10, E20) | ✅ |
| B9 | Tests: unit, e2e, visual, parity, `g1`. Update `agents/FEATURES.md` §3/§4/§7 and the new section | ✅ (R03 mobile launcher frames still need the Payments tile in Figma) |

### Phase C — Ship to main

| ID | Task | Status |
|---|---|---|
| C1 | Branch `payment-instructions` → PR (main is protected) | ✅ PR #39 |
| C2 | CI green + review fixes | ✅ (fix: the backfill no longer bumps booking versions) |
| C3 | Manual dump of live DB → apply the migration on live → verify backfill counts | 🟡 dump + rollback in ~/wcc-tools-backups/2026-12-25-before-023; waiting for the go to run on live |
| C4 | Merge (by the user) → deploy check on live: new booking, add in a new tab, old bookings render, PDFs unchanged | ⬜ |
| C5 | Later: drop `workspace_settings.default_payment` (separate migration) | ⬜ |
