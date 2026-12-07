"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { AuthMascotProvider, type AuthMascot } from "@/components/login/AuthShell";
import { LiquidBackground } from "@/components/login/LiquidBackground";
import { Mascot, type MascotApi, type MascotState } from "@/components/login/Mascot";
import { Txt } from "@/components/ds/Txt";

// Organization Setup frame (Figma Workspace Onboarding › OS-1…OS-4e, mobile M-OS-*). One LiquidBackground and one live
// mascot, moved by CSS between the two layouts so there is only ever one WebGL context of each:
//   desktop (tablet and up): form side (logo 48 from the top, 80 side padding, 560 column) · right panel 640/1440 of the
//     width, sticky at full height: liquid gradient + grain, mascot 240 centred.
//   mobile: the panel becomes a 232 band on top (logo + mascot 150), the form a white sheet over its bottom edge
//     (radius sheet, pad group/base).
// Screens drive the mascot with useAuthMascot(state), exactly as the Login screens do.

const Logo = ({ className }: { className?: string }) => (
  <Link href="/" className={`flex w-fit items-center gap-compact rounded-control outline-none focus-visible:shadow-focus-ring ${className ?? ""}`}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/assets/mascot-64.png" srcSet="/assets/mascot-64.png 1x, /assets/mascot-64@2x.png 2x" alt="" width={32} height={32} className="size-32" />
    <span className="text-heading-panel text-text-primary">
      <Txt>CIR</Txt>
    </span>
  </Link>
);

export function SetupShell({ children }: { children: ReactNode }) {
  const [state, setState] = useState<MascotState>("idle");
  const api = useRef<MascotApi | null>(null);
  const [ctx] = useState<AuthMascot>(() => ({ setState, api }));
  return (
    <AuthMascotProvider value={ctx}>
      <main className="flex min-h-dvh bg-surface-default max-tablet:flex-col">
        <aside
          aria-hidden
          className="relative isolate order-1 flex shrink-0 items-center justify-center overflow-hidden max-tablet:h-[calc(var(--spacing-48)*4+var(--spacing-32)+var(--spacing-8))] max-tablet:pt-(--spacing-mobile-header-height) tablet:sticky tablet:top-0 tablet:order-2 tablet:h-dvh tablet:w-[44.4444%]"
        >
          <LiquidBackground />
          <Mascot state={state} apiRef={api} size="panel" />
        </aside>
        {/* Mobile: the logo sits on the band (the aside above is decorative). */}
        <Logo className="absolute top-base left-base z-1 tablet:hidden" />
        <div className="relative z-1 order-2 flex flex-1 flex-col bg-surface-default px-[calc(var(--spacing-64)+var(--spacing-16))] pt-region pb-region max-desktop:px-region max-tablet:-mt-group max-tablet:rounded-t-sheet max-tablet:px-base max-tablet:pt-group max-tablet:pb-[calc(var(--spacing-32)+var(--safe-area-bottom))] tablet:order-1">
          <Logo className="max-tablet:hidden" />
          <div className="mt-[calc(var(--spacing-48)+var(--spacing-8))] flex w-full max-w-[calc(var(--spacing-64)*8+var(--spacing-48))] flex-col max-tablet:mt-0">
            {children}
          </div>
        </div>
      </main>
    </AuthMascotProvider>
  );
}

/** "Organization Setup · Step 1 of 3 · Your account ……… About 2 min left" over a 6 track (Figma Progress). The fill is
 *  full width and slides in with translateX (composite only; scaleX would squash its rounded end) as required fields
 *  become valid; mobile drops the "Organization Setup" label. */
export function SetupProgress({ step, right, value }: { step: string; right: string; value: number }) {
  const v = Math.min(1, Math.max(0.04, value));
  return (
    <div className="flex flex-col gap-[calc(var(--spacing-12)-var(--spacing-2))]">
      <div className="flex items-baseline gap-compact text-caption">
        <span className="text-caption-strong text-text-accent max-tablet:hidden">
          <Txt>Organization Setup</Txt>
        </span>
        <span className="text-text-secondary">
          <Txt>{step}</Txt>
        </span>
        <span className="flex-1" />
        {/* Figma: text/tertiary; text/secondary for AA contrast (axe, OS6). */}
        <span className="text-text-secondary">
          <Txt>{right}</Txt>
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Organization Setup progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v * 100)}
        aria-valuetext={step}
        className="h-6 overflow-hidden rounded-pill bg-border-default"
      >
        <div
          className="h-full rounded-pill bg-accent-primary transition-transform duration-(--dur-indicator) ease-(--ease-out) motion-reduce:transition-none"
          style={{ transform: `translateX(${(v - 1) * 100}%)` }}
        />
      </div>
    </div>
  );
}

/** Step heading (Figma "Heading": Marketing heading + Mobile body in text/secondary, gap compact). Focus moves here on
 *  every step change, so screen readers hear where they are. */
export function SetupHeading({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-compact">
      <h1 tabIndex={-1} data-step-heading className="text-marketing-heading text-text-primary outline-none">
        <Txt>{title}</Txt>
      </h1>
      {children && <div className="text-mobile-body text-text-secondary">{children}</div>}
    </div>
  );
}
