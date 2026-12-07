"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type ReactNode } from "react";
import { maskPhone } from "@/lib/booking/business";
import { checkEmail, createWorkspace, NetworkError, newPasswordRules } from "@/lib/data/repo";
import type { Business } from "@/lib/data/types";
import type { ISODate } from "@/lib/format";
import { cleanEmail, initials, inviteError, validateAccount, validateBusinessStep, SETUP_DRAFT, SETUP_MSG, type Account, type Invite, type Role } from "@/lib/setup/rules";
import { Button } from "@/components/ds/Button";
import { Alert, Avatar } from "@/components/ds/Feedback";
import { InputField } from "@/components/ds/InputField";
import { PasswordRule } from "@/components/ds/PasswordRule";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { TextArea } from "@/components/ds/TextArea";
import { Txt } from "@/components/ds/Txt";
import { useAuthMascot } from "@/components/login/AuthShell";
import { caretPoint, type MascotState } from "@/components/login/Mascot";
import { AccountTypeTag } from "@/components/ds/Badges";
import { SetupHeading, SetupProgress } from "./SetupShell";
import { ReadyStep } from "./ReadyStep";

// Organization Setup wizard (ORGANIZATION-SETUP-PLAN US-OS1–OS4 · Figma OS-1a…OS-3, mobile M-OS-1b…M-OS-3).
// Three short steps, then Ready: Account (name, email, password) · Business (name, phone, address, business email
// prefilled) · Team (optional invites, email + Admin | Crew). "Create workspace" and "Skip for now" both create it.
// Rules: field errors on blur and on Continue; Continue stays disabled until the step's required fields are valid; the
// progress bar moves as fields become valid. The draft survives a refresh (sessionStorage) except the password.
// Mascot (shared with Login through useAuthMascot): a text field → typing, following the caret · password → password
// (peek when shown) · an error → error + shake · a valid step or Continue hover / focus → happy · creating → loading.

type Step = 1 | 2 | 3 | 4;
type Draft = { step: Step; account: Omit<Account, "password">; business: Business; invites: Invite[]; done?: { workspaceName: string; demoEnds: ISODate } };
const KEY = SETUP_DRAFT;
const EMPTY_BIZ: Business = { name: "", phone: "", address: "", email: "" };
const STEP_LABEL = { 1: "Step 1 of 3 · Your account", 2: "Step 2 of 3 · Your business", 3: "Step 3 of 3 · Your team", 4: "Done" } as const;
const TIME_LEFT = { 1: "About 2 min left", 2: "About 1 min left", 3: "Last step", 4: "" } as const;

function loadDraft(): Draft | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

export function SetupWizard() {
  const [step, setStep] = useState<Step>(1);
  const [account, setAccount] = useState<Account>({ name: "", email: "", password: "" });
  const [business, setBusiness] = useState<Business>(EMPTY_BIZ);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [done, setDone] = useState<Draft["done"]>();
  const [restored, setRestored] = useState(false);

  // Restore after mount (sessionStorage isn't there during the server render). A draft past step 1 without the
  // password goes back to step 1 with the password field empty.
  /* eslint-disable react-hooks/set-state-in-effect -- sessionStorage is read once on mount */
  useEffect(() => {
    const d = loadDraft();
    if (d) {
      setAccount({ ...d.account, password: "" });
      setBusiness(d.business);
      setInvites(d.invites);
      if (d.done) {
        setDone(d.done);
        setStep(4);
      }
    }
    setRestored(true);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!restored) return;
    try {
      const { password: _pw, ...acc } = account;
      sessionStorage.setItem(KEY, JSON.stringify({ step, account: acc, business, invites, done } satisfies Draft));
    } catch {}
  }, [restored, step, account, business, invites, done]);

  // Focus the new step's heading (not on first load: the first field is where people start).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    document.querySelector<HTMLElement>("[data-step-heading]")?.focus();
    window.scrollTo({ top: 0 });
  }, [step]);

  if (step === 4 && done) return <ReadyStep workspaceName={done.workspaceName} demoEnds={done.demoEnds} />;
  return (
    <Steps
      step={step as 1 | 2 | 3}
      setStep={setStep}
      account={account}
      setAccount={setAccount}
      business={business}
      setBusiness={setBusiness}
      invites={invites}
      setInvites={setInvites}
      onCreated={(d) => {
        setDone(d);
        setStep(4);
      }}
    />
  );
}

type StepsProps = {
  step: 1 | 2 | 3;
  setStep: (s: Step) => void;
  account: Account;
  setAccount: React.Dispatch<React.SetStateAction<Account>>;
  business: Business;
  setBusiness: React.Dispatch<React.SetStateAction<Business>>;
  invites: Invite[];
  setInvites: React.Dispatch<React.SetStateAction<Invite[]>>;
  onCreated: (d: NonNullable<Draft["done"]>) => void;
};

function Steps({ step, setStep, account, setAccount, business, setBusiness, invites, setInvites, onCreated }: StepsProps) {
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [taken, setTaken] = useState<string | null>(null); // the email Continue found taken
  const [pending, setPending] = useState<"email" | "create" | null>(null);
  const [notice, setNotice] = useState<"network" | "create" | "rate" | "inviteTaken" | null>(null);
  const [focus, setFocus] = useState<"text" | "password" | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [ctaHover, setCtaHover] = useState(false);
  const [mood, setMood] = useState<"error" | null>(null);
  const honeypot = useRef<HTMLInputElement>(null);

  const accErr = validateAccount(account);
  const bizErr = validateBusinessStep(business);
  const rules = newPasswordRules(account.password);
  const stepValid = step === 1 ? !Object.keys(accErr).length && cleanEmail(account.email) !== taken : step === 2 ? !Object.keys(bizErr).length : true;

  useEffect(() => {
    if (mood !== "error") return;
    const t = setTimeout(() => setMood(null), 1600);
    return () => clearTimeout(t);
  }, [mood]);
  const state: MascotState = pending
    ? "loading"
    : (mood ?? (focus === "password" ? (revealed ? "peek" : "password") : focus === "text" ? "typing" : ctaHover || stepValid ? "happy" : "idle"));
  const mascot = useAuthMascot(state);
  const flashError = () => {
    if (mood === "error") mascot.current?.react("shake");
    setMood("error");
  };

  // Progress: each step is a third; inside a step the bar moves with each valid required field (Figma 4% at start).
  const doneIn = step === 1 ? 3 - Object.keys(accErr).length : step === 2 ? 4 - Object.keys(bizErr).length : 2;
  const progress = (step - 1) / 3 + (doneIn / (step === 1 ? 3 : step === 2 ? 4 : 2)) * (1 / 3) * (step === 3 ? 0.55 : 1);

  // "Touched" is per step ("1.email" ≠ "2.email"): Business name must not inherit Full name's blur.
  const show = (k: string, msg: string | undefined) => (touched[`${step}.${k}`] ? msg : undefined);
  const blur = (k: string) => (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setTouched((t) => ({ ...t, [`${step}.${k}`]: true }));
    const errs: Record<string, string | undefined> = step === 1 ? accErr : bizErr;
    if (e.target.value && errs[k]) flashError();
  };
  const typed = (el: HTMLInputElement | HTMLTextAreaElement) => {
    mascot.current?.keystroke();
    if (el instanceof HTMLInputElement && el.type !== "password") {
      const p = caretPoint(el);
      mascot.current?.lookAtClient(p.x, p.y);
    }
  };
  const onFocusIn = (e: FocusEvent<HTMLFormElement>) => {
    const el = e.target;
    const input = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : el.parentElement?.querySelector("input");
    if (!input) return setFocus(null);
    setFocus(input.name === "password" ? "password" : "text");
  };
  // Hover counts for a mouse only: a tap fires pointerenter and would leave the mascot happy on phones.
  const ctaProps = {
    onPointerEnter: (e: React.PointerEvent) => e.pointerType === "mouse" && setCtaHover(true),
    onPointerLeave: () => setCtaHover(false),
    onFocus: () => setCtaHover(true),
    onBlur: () => setCtaHover(false),
  };

  /** Continue with errors (a keyboard Enter on an invalid step): show them all, focus the first. */
  const refuse = (keys: string[]) => {
    setTouched((t) => Object.fromEntries([...Object.entries(t), ...keys.map((k) => [`${step}.${k}`, true])]));
    flashError();
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-setup] [aria-invalid='true']")?.focus());
  };

  async function next(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setNotice(null);
    if (step === 1) {
      if (Object.keys(accErr).length) return refuse(Object.keys(accErr));
      setPending("email");
      try {
        const r = await checkEmail(account.email);
        if (!r.available) {
          setTaken(cleanEmail(account.email));
          setPending(null);
          return refuse(["email"]);
        }
      } catch (err) {
        if (!(err instanceof NetworkError)) throw err;
        // Can't check now: go on; Create workspace checks again.
      }
      setPending(null);
      setBusiness((b) => (b.email ? b : { ...b, email: cleanEmail(account.email) }));
      setStep(2);
    } else if (step === 2) {
      if (Object.keys(bizErr).length) return refuse(Object.keys(bizErr));
      setStep(3);
    }
  }

  async function create(skip: boolean) {
    if (pending) return;
    setNotice(null);
    setPending("create");
    try {
      const r = await createWorkspace({ account, business, invites: skip ? [] : invites, website: honeypot.current?.value || undefined });
      if (r.ok) {
        mascot.current?.react("giggle");
        try {
          sessionStorage.removeItem(KEY);
        } catch {}
        onCreated({ workspaceName: r.workspaceName, demoEnds: r.demoEnds });
        return;
      }
      setPending(null);
      flashError();
      if (r.code === "email_taken") {
        setTaken(cleanEmail(account.email));
        setTouched((t) => ({ ...t, "1.email": true }));
        setStep(1);
      } else if (r.code === "invite_taken") setNotice("inviteTaken");
      else if (r.code === "rate_limited") setNotice("rate");
      else setNotice("create");
    } catch (err) {
      if (!(err instanceof NetworkError)) throw err;
      setPending(null);
      flashError();
      setNotice("network");
    }
  }

  const emailError = cleanEmail(account.email) === taken && taken ? (
    <>
      {SETUP_MSG.emailTaken}.{" "}
      <Link href={`/login?email=${encodeURIComponent(account.email.trim())}`} className="text-text-accent underline-offset-2 hover:underline">
        Log in instead
      </Link>
    </>
  ) : (
    show("email", accErr.email)
  );

  return (
    <form
      data-setup
      noValidate
      onSubmit={next}
      onFocus={onFocusIn}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFocus(null)}
      className="flex flex-col gap-section"
    >
      {/* Honeypot (D12): off-screen, skipped by keyboard and screen readers; only bots fill it. */}
      <div aria-hidden className="absolute -left-[calc(var(--spacing-64)*100)] size-px overflow-hidden">
        <input ref={honeypot} name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>
      <SetupProgress step={STEP_LABEL[step]} right={TIME_LEFT[step]} value={progress} />
      <div key={step} className="motion-enter flex flex-col gap-section">
        {step === 1 && (
          <>
            <SetupHeading title="Create your account">Start your 3-month demo. You become the admin of your workspace</SetupHeading>
            <div className="flex flex-col gap-base">
              <InputField
                label="Full name"
                required
                name="name"
                autoComplete="name"
                placeholder="e.g. Ayu Lestari"
                value={account.name}
                error={show("name", accErr.name)}
                onBlur={blur("name")}
                onChange={(e) => (typed(e.target), setAccount((a) => ({ ...a, name: e.target.value })))}
              />
              <InputField
                label="Email"
                required
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@business.com"
                value={account.email}
                error={emailError || undefined}
                onBlur={blur("email")}
                onChange={(e) => (typed(e.target), setAccount((a) => ({ ...a, email: e.target.value })))}
              />
              <div className="flex flex-col gap-compact">
                <InputField
                  label="Password"
                  required
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={account.password}
                  error={show("password", accErr.password)}
                  aria-describedby="setup-pw-rules"
                  onRevealChange={setRevealed}
                  onBlur={blur("password")}
                  onChange={(e) => (typed(e.target), setAccount((a) => ({ ...a, password: e.target.value })))}
                />
                <ul id="setup-pw-rules" aria-label="Password rules" className="flex flex-col gap-6">
                  <PasswordRule ok={rules.length}>At least 8 characters</PasswordRule>
                  <PasswordRule ok={rules.letterAndNumber}>Contains a letter and a number</PasswordRule>
                </ul>
              </div>
            </div>
            <Actions>
              <span className="flex-1 max-tablet:hidden" />
              <Button type="submit" size="lg" disabled={!stepValid} loading={pending === "email"} className="max-tablet:flex-1" {...ctaProps}>
                {pending === "email" ? "Checking…" : "Continue"}
              </Button>
            </Actions>
            <p className="text-body text-text-secondary">
              Already have an account?{" "}
              <Link href="/login" className="text-body-strong text-text-accent underline-offset-2 hover:underline">
                Log in
              </Link>
            </p>
          </>
        )}

        {step === 2 && (
          <>
            <SetupHeading title="About your business">Printed on every invoice you send. You can change it later</SetupHeading>
            <div className="flex flex-col gap-base">
              <InputField
                label="Business name"
                required
                name="businessName"
                autoComplete="organization"
                placeholder="e.g. Kirana Wedding"
                value={business.name}
                error={show("name", bizErr.name)}
                onBlur={blur("name")}
                onChange={(e) => (typed(e.target), setBusiness((b) => ({ ...b, name: e.target.value })))}
              />
              <InputField
                label="Business phone"
                required
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="e.g. +62 812 3456 7890"
                value={business.phone}
                error={show("phone", bizErr.phone)}
                onBlur={blur("phone")}
                onChange={(e) => (typed(e.target), setBusiness((b) => ({ ...b, phone: maskPhone(e.target.value) })))}
              />
              <TextArea
                label="Address"
                required
                name="address"
                maxLength={150}
                placeholder="Street, city"
                value={business.address}
                error={show("address", bizErr.address)}
                onBlur={blur("address")}
                onValueChange={(v) => (mascot.current?.keystroke(), setBusiness((b) => ({ ...b, address: v })))}
              />
              <InputField
                label="Business email"
                required
                name="businessEmail"
                type="email"
                inputMode="email"
                placeholder="hello@business.com"
                value={business.email}
                helper="Filled in from your account. Change it if invoices go out from another address"
                error={show("email", bizErr.email)}
                onBlur={blur("email")}
                onChange={(e) => (typed(e.target), setBusiness((b) => ({ ...b, email: e.target.value })))}
              />
            </div>
            <Actions>
              <Button variant="secondary" size="lg" icon="arrow-left" onClick={() => setStep(1)}>
                Back
              </Button>
              <span className="flex-1 max-tablet:hidden" />
              <Button type="submit" size="lg" disabled={!stepValid} className="max-tablet:flex-1" {...ctaProps}>
                Continue
              </Button>
            </Actions>
          </>
        )}

        {step === 3 && (
          <>
            <SetupHeading title="Invite your team">Optional. You can invite people later from Crew</SetupHeading>
            {notice && <SetupNotice notice={notice} />}
            <TeamStep adminName={account.name} adminEmail={account.email} invites={invites} setInvites={setInvites} onError={flashError} onTyped={typed} disabled={!!pending} />
            <Actions>
              <Button variant="secondary" size="lg" icon="arrow-left" disabled={!!pending} onClick={() => setStep(2)}>
                Back
              </Button>
              <span className="flex-1 max-tablet:hidden" />
              <Button variant="ghost" size="lg" disabled={!!pending} onClick={() => create(true)} className="max-tablet:order-last max-tablet:w-full">
                Skip for now
              </Button>
              <Button size="lg" loading={pending === "create"} onClick={() => create(false)} className="max-tablet:flex-1" {...ctaProps}>
                {pending === "create" ? "Creating…" : notice === "network" || notice === "create" ? "Try again" : "Create workspace"}
              </Button>
            </Actions>
          </>
        )}
      </div>
    </form>
  );
}

const Actions = ({ children }: { children: ReactNode }) => <div className="flex items-center gap-control max-tablet:flex-wrap">{children}</div>;

function SetupNotice({ notice }: { notice: "network" | "create" | "rate" | "inviteTaken" }) {
  const copy = {
    network: ["Can’t connect to CIR", "Check your internet connection and try again. Nothing was saved."],
    create: ["Couldn’t create your workspace", "Nothing was saved. Try again."],
    rate: ["Too many tries from this network", "Wait an hour, then try again. Nothing was saved."],
    inviteTaken: ["Someone in your list already has a CIR account", "Each email can belong to one workspace. Remove them and try again."],
  }[notice];
  // The row opens (motion-collapse) so the buttons slide down instead of jumping; the alert fades in inside it.
  return (
    <div role="alert" className="motion-collapse -mt-section">
      <div className="min-h-0 overflow-hidden">
        <div className="pt-section">
          <Alert tone={notice === "network" ? "warning" : "danger"} title={copy[0]} className="motion-notice">
            {copy[1]}
          </Alert>
        </div>
      </div>
    </div>
  );
}

/** Team step (Figma OS-3): the two access cards, the people list ("you" first) and the invite row. */
function TeamStep({
  adminName,
  adminEmail,
  invites,
  setInvites,
  onError,
  onTyped,
  disabled,
}: {
  adminName: string;
  adminEmail: string;
  invites: Invite[];
  setInvites: React.Dispatch<React.SetStateAction<Invite[]>>;
  onError: () => void;
  onTyped: (el: HTMLInputElement) => void;
  disabled: boolean;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("crew");
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState(""); // aria-live: "Added …" / "Removed …"
  const input = useRef<HTMLInputElement>(null);

  const add = () => {
    const e = inviteError(email, adminEmail, invites);
    if (e) {
      setError(e);
      onError();
      input.current?.focus();
      return;
    }
    setInvites((l) => [...l, { email: cleanEmail(email), role }]);
    setSaid(`Added ${cleanEmail(email)} as ${role === "admin" ? "Admin" : "Crew"}`);
    setEmail("");
    setError(null);
    input.current?.focus();
  };

  return (
    <div className="flex flex-col gap-group">
      <div className="grid grid-cols-2 gap-control max-tablet:grid-cols-1">
        <AccessCard role="admin" title="Full access" text="Manages bookings, packages, invoices and people" />
        <AccessCard role="crew" title="View only" text="Sees bookings, the schedule and invoices" />
      </div>
      <ul aria-label="People in your workspace" className="flex flex-col gap-compact">
        <PersonRow initials={initials(adminName)} name={`${adminName.trim()} (you)`} detail={adminEmail.trim()} role="admin" />
        {invites.map((i) => (
          <PersonRow
            key={i.email}
            initials={initials(i.email)}
            name={i.email}
            detail="Invite ready"
            role={i.role}
            enter
            onRemove={
              disabled
                ? undefined
                : () => {
                    setInvites((l) => l.filter((x) => x.email !== i.email));
                    setSaid(`Removed ${i.email}`);
                    input.current?.focus();
                  }
            }
          />
        ))}
      </ul>
      <div className="flex items-end gap-control max-tablet:flex-col max-tablet:items-stretch">
        <InputField
          ref={input}
          label="Email"
          name="inviteEmail"
          type="email"
          inputMode="email"
          placeholder="teammate@business.com"
          value={email}
          disabled={disabled}
          error={error ?? undefined}
          className="flex-1"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault(); // Enter adds the person; it doesn't create the workspace
              add();
            }
          }}
          onChange={(e) => {
            onTyped(e.target);
            setEmail(e.target.value);
            if (error) setError(null);
          }}
        />
        <div className={`flex items-center gap-control ${error ? "tablet:mb-[calc(var(--spacing-20)+var(--spacing-4))]" : ""}`}>
          <SegmentedControl<Role>
            label="Access for this person"
            value={role}
            onChange={setRole}
            options={[
              { value: "admin", label: "Admin" },
              { value: "crew", label: "Crew" },
            ]}
            className="w-[calc(var(--spacing-48)*3+var(--spacing-16))] max-tablet:flex-1"
          />
          <Button variant="secondary" size="lg" icon="plus" disabled={disabled} onClick={add}>
            Add
          </Button>
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </div>
  );
}

function AccessCard({ role, title, text }: { role: Role; title: string; text: string }) {
  const img = role === "admin" ? "role-admin" : "role-crew";
  return (
    <div className="flex items-start gap-control rounded-card border border-border-default bg-surface-default p-control">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/assets/${img}.png`} srcSet={`/assets/${img}.png 1x, /assets/${img}@2x.png 2x`} alt="" width={32} height={32} className="size-32 shrink-0" />
      <div className="flex min-w-0 flex-col gap-micro">
        <div className="flex items-center gap-compact">
          <AccountTypeTag type={role} />
          <span className="text-body-strong text-text-primary">
            <Txt>{title}</Txt>
          </span>
        </div>
        <p className="text-caption text-text-secondary">{text}</p>
      </div>
    </div>
  );
}

function PersonRow({ initials: ini, name, detail, role, onRemove, enter }: { initials: string; name: string; detail: string; role: Role; onRemove?: () => void; enter?: boolean }) {
  // An added person rises in (motion-enter); removal is instant — the list should answer at once.
  return (
    <li className={`${enter ? "motion-enter " : ""}flex items-center gap-control rounded-card border border-border-default bg-surface-default px-base py-control`}>
      <Avatar initials={ini} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body-strong text-text-primary">{name}</span>
        <span className="truncate text-caption text-text-secondary">{detail}</span>
      </div>
      <AccountTypeTag type={role} />
      {onRemove ? (
        <Button variant="ghost" iconOnly icon="trash" aria-label={`Remove ${name}`} onClick={onRemove} />
      ) : (
        <span aria-hidden className="size-icon-md" />
      )}
    </li>
  );
}
