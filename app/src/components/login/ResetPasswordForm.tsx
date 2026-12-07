"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ds/Button";
import { Alert } from "@/components/ds/Feedback";
import { InputField } from "@/components/ds/InputField";
import { PasswordRule } from "@/components/ds/PasswordRule";
import { Txt } from "@/components/ds/Txt";
import { useAuthMascot } from "@/components/login/AuthShell";
import type { MascotState } from "@/components/login/Mascot";
import { acceptInvite, NetworkError, newPasswordRules, resetPassword, type ResetPasswordErrors } from "@/lib/data/repo";
import { SETUP_MSG } from "@/lib/setup/rules";

// Create new password (Figma RP1–RP3, RP-E1, RP-E2) and Link expired (RP-X). See app/(auth)/reset-password/page.tsx.
// Live rules under New password (the Change password checklist minus "different from current"); on Update, unmet
// rules stay grey ×, New password and Confirm show their errors, the first wrong field takes focus and the mascot
// shakes. Success → every session is signed out → Login with "Password updated. Log in with your new password" (L-S2).
// Invite mode (ORGANIZATION-SETUP-PLAN US-OS7, Figma CP1–CP3, CP-E1): the same card and journey with "Create password"
// words, plus Full name above the password (D11). Success → Login with "Password created" (L-S3, email prefilled); a
// link used meanwhile → Login with "This link was already used".

export type InviteInfo = { token: string; email: string; workspaceName: string };
type Errors = ResetPasswordErrors & { name?: "invalid" };

const NEXT_MSG: Record<NonNullable<ResetPasswordErrors["next"]>, string> = {
  rules: "Use a password that meets both rules",
  same: "Use a password you haven’t used for CIR before",
};

/** A password input, or its Show / Hide button (which counts as the field, as on Login). */
const isPasswordField = (el: EventTarget | null) => {
  if (!(el instanceof HTMLElement)) return false;
  const input = el instanceof HTMLInputElement ? el : el.parentElement?.querySelector("input");
  return input?.name === "next" || input?.name === "confirm";
};
const isNameField = (el: EventTarget | null) => el instanceof HTMLInputElement && el.name === "name";

export function ResetPasswordForm({ valid, invite }: { valid: boolean; invite?: InviteInfo }) {
  const [expired, setExpired] = useState(!valid);
  return expired ? <LinkExpired /> : <CreatePassword invite={invite} onExpired={() => setExpired(true)} />;
}

function CreatePassword({ invite, onExpired }: { invite?: InviteInfo; onExpired: () => void }) {
  const router = useRouter();
  const [v, setV] = useState({ name: "", next: "", confirm: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [typing, setTyping] = useState(false);
  // The invite token is a credential: keep it in memory, drop it from the address bar and history.
  useEffect(() => {
    if (invite) history.replaceState(history.state, "", "/invite");
  }, [invite]);
  const [network, setNetwork] = useState(false);
  const [pending, setPending] = useState(false);
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [mood, setMood] = useState<"error" | "success" | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (mood !== "error") return;
    const t = setTimeout(() => setMood(null), 1600);
    return () => clearTimeout(t);
  }, [mood]);
  const state: MascotState = pending ? "loading" : (mood ?? (focused ? (revealed ? "peek" : "password") : typing ? "typing" : "idle"));
  const mascot = useAuthMascot(state);
  const flashError = () => {
    if (mood === "error") mascot.current?.react("shake");
    setMood("error");
  };
  const rules = newPasswordRules(v.next);
  const field = (name: "name" | "next" | "confirm") => form.current?.elements.namedItem(name) as HTMLInputElement | null;

  const show = (e: Errors) => {
    setErrors(e);
    flashError();
    field(e.name ? "name" : e.next ? "next" : "confirm")?.focus();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local: Errors = {};
    if (invite && (v.name.trim().length < 2 || v.name.trim().length > 50)) local.name = "invalid";
    if (!rules.length || !rules.letterAndNumber) local.next = "rules";
    if (v.next !== v.confirm) local.confirm = "mismatch";
    if (local.name || local.next || local.confirm) return show(local);
    setPending(true);
    try {
      if (invite) {
        const r = await acceptInvite({ token: invite.token, name: v.name, next: v.next, confirm: v.confirm });
        if (r.ok) {
          setMood("success");
          router.replace(`/login?invited=1&email=${encodeURIComponent(r.email)}`);
          return; // stay in "Creating…" until Login takes over
        }
        setPending(false);
        if ("used" in r) return router.replace("/login?used=1");
        return show(r.errors);
      }
      const r = await resetPassword(v);
      if (r.ok) {
        setMood("success");
        router.replace("/login?reset=1");
        return; // stay in "Updating…" until Login takes over
      }
      setPending(false);
      if ("expired" in r) return onExpired();
      show(r.errors);
    } catch (err) {
      if (!(err instanceof NetworkError)) throw err;
      setNetwork(true);
      flashError();
      setPending(false);
    }
  }

  const set = (k: "name" | "next" | "confirm") => (e: React.ChangeEvent<HTMLInputElement>) => {
    mascot.current?.keystroke();
    setV((s) => ({ ...s, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };

  return (
    <form
      ref={form}
      noValidate
      onSubmit={submit}
      onFocus={(e) => (setFocused(isPasswordField(e.target)), setTyping(isNameField(e.target)))}
      onBlur={(e) => (setFocused(isPasswordField(e.relatedTarget)), setTyping(isNameField(e.relatedTarget)))}
      className="flex w-full flex-col items-center gap-base motion-stagger"
    >
      <div className="flex w-[calc(var(--spacing-64)*4+var(--spacing-32)+var(--spacing-12))] flex-col items-center gap-micro">
        <h2 className="text-heading-panel text-text-primary">
          <Txt>{invite ? "Create your password" : "Create a new password"}</Txt>
        </h2>
        <p className="text-center text-body text-text-secondary">
          {invite ? (
            <>
              You sign in to {invite.workspaceName} with
              <span className="block text-body-strong text-text-primary wrap-anywhere">{invite.email}</span>
            </>
          ) : (
            "Pick one you don’t use anywhere else"
          )}
        </p>
      </div>
      {network && (
        <div className="motion-collapse -mt-base w-full">
          <div className="min-h-0 overflow-hidden">
            <div className="pt-base">
              <Alert tone="warning" title="Can't connect to CIR" className="motion-notice">
                Check your internet connection and try again.
              </Alert>
            </div>
          </div>
        </div>
      )}
      {invite && (
        <InputField
          label="Full name"
          required
          name="name"
          autoComplete="name"
          placeholder="e.g. Rina Putri"
          value={v.name}
          disabled={pending}
          error={errors.name ? SETUP_MSG.name : undefined}
          onChange={set("name")}
        />
      )}
      <div className="flex w-full flex-col gap-base">
        <InputField
          label={invite ? "Password" : "New password"}
          required
          name="next"
          type="password"
          autoComplete="new-password"
          placeholder={invite ? "Enter a password" : "Enter new password"}
          value={v.next}
          disabled={pending}
          error={errors.next ? NEXT_MSG[errors.next] : undefined}
          aria-describedby="pw-rules"
          onRevealChange={setRevealed}
          onChange={set("next")}
        />
        <ul id="pw-rules" aria-label="Password rules" className="flex flex-col gap-6">
          <PasswordRule ok={rules.length}>At least 8 characters</PasswordRule>
          <PasswordRule ok={rules.letterAndNumber}>Contains a letter and a number</PasswordRule>
        </ul>
      </div>
      <InputField
        label={invite ? "Confirm password" : "Confirm new password"}
        required
        name="confirm"
        type="password"
        autoComplete="new-password"
        placeholder="Enter it again"
        value={v.confirm}
        disabled={pending}
        error={errors.confirm ? "Passwords don’t match." : undefined}
        onRevealChange={setRevealed}
        onChange={set("confirm")}
      />
      <div className="flex w-full">
        <Button type="submit" loading={pending} className="w-full">
          {pending ? (invite ? "Creating…" : "Updating…") : network ? "Try again" : invite ? "Create password" : "Update password"}
        </Button>
      </div>
    </form>
  );
}

function LinkExpired() {
  const router = useRouter();
  useAuthMascot("idle");
  return (
    <div className="flex w-full flex-col items-center gap-base motion-stagger">
      <div className="flex w-[calc(var(--spacing-64)*4+var(--spacing-32)+var(--spacing-12))] flex-col items-center gap-micro">
        <h2 className="text-heading-panel text-text-primary">
          <Txt>This link has expired</Txt>
        </h2>
        <p className="text-center text-body text-text-secondary">Reset links work once and expire after 1 hour. Ask for a new one.</p>
      </div>
      <div className="flex w-full">
        <Button className="w-full" onClick={() => router.push("/forgot-password")}>
          Send a new link
        </Button>
      </div>
      <div className="flex w-full">
        <Button variant="ghost" icon="arrow-left" className="w-full" onClick={() => router.push("/login")}>
          Back to login
        </Button>
      </div>
    </div>
  );
}
