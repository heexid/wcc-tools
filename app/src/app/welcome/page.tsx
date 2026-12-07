"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ds/Button";
import { Txt } from "@/components/ds/Txt";
import { LiquidBackground } from "@/components/login/LiquidBackground";
import { Mascot, type MascotApi } from "@/components/login/Mascot";
import { accountId, getProfile, peekProfile } from "@/lib/data/repo";
import type { Profile } from "@/lib/data/types";
import { firstName } from "@/lib/setup/rules";

// Welcome (ORGANIZATION-SETUP-PLAN US-OS6 · Figma W-1 + "Mascot jump storyboard"). Reached from Ready's "Open CIR".
// Full-screen liquid gradient, the mascot in success with two happy jumps (react("jump"), squash and stretch in the
// three.js scene), a thin bar that fills linearly, then Bookings with replace (Back doesn't return here).
// 4 s; reduced motion: no jumps (happy eyes only, the scene handles it) and 3 s. "Go to Bookings now" skips.
// Shown once per account on this device: a second visit goes straight to Bookings.

const SEEN = (id: string) => `cir:welcomed:${id}`;
const JUMPS = [150, 1250]; // ms after the scene is ready: hop · settle · hop · settle by ≈ 2.6 s

export default function WelcomePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(() => peekProfile());
  const [total, setTotal] = useState(4000);
  const [filling, setFilling] = useState(false);
  const jumped = useRef(false);
  // The "seen" mark is written on the way out, not on mount: a remounted effect (React dev Strict Mode, Back) must not
  // read its own mark and skip the welcome it is showing.
  const go = useCallback(() => {
    try {
      const id = accountId();
      if (id) localStorage.setItem(SEEN(id), "1");
    } catch {}
    router.replace("/bookings");
  }, [router]);

  useEffect(() => {
    try {
      const id = accountId();
      if (id && localStorage.getItem(SEEN(id))) return void router.replace("/bookings");
    } catch {}
    getProfile()
      .then(setProfile)
      .catch(() => {});
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 3000 : 4000;
    const raf = requestAnimationFrame(() => {
      setTotal(ms);
      setFilling(true);
    });
    const t = setTimeout(go, ms);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [go, router]);

  // Jumps start when the three.js scene exists (it loads after first paint); without WebGL the PNG just stays.
  const onApi = useCallback((api: MascotApi | null) => {
    if (!api || jumped.current) return;
    jumped.current = true;
    for (const at of JUMPS) setTimeout(() => api.react("jump"), at);
  }, []);

  const name = profile ? firstName(profile.displayName) : "";
  return (
    <main className="relative isolate flex min-h-dvh flex-col items-center justify-center gap-group overflow-hidden px-layout-gutter text-center">
      <LiquidBackground />
      <Mascot state="success" size="hero" calm apiRef={onApi} />
      <div className="motion-stagger flex flex-col items-center gap-compact">
        <h1 className="text-marketing-heading text-text-primary">
          <Txt>{name ? `Welcome to CIR, ${name}` : "Welcome to CIR"}</Txt>
        </h1>
        <p role="status" className="text-mobile-body text-text-secondary">
          {profile?.workspace ? `${profile.workspace} is ready. ` : ""}Taking you to Bookings
        </p>
        <div aria-hidden className="mt-base h-4 w-[calc(var(--spacing-48)*5)] overflow-hidden rounded-pill bg-surface-default">
          <div className="h-full rounded-pill bg-accent-primary ease-linear" style={{ transform: `translateX(${filling ? 0 : -100}%)`, transitionProperty: "transform", transitionDuration: `${total}ms` }} />
        </div>
        <Button variant="ghost" onClick={go} className="mt-compact">
          Go to Bookings now
        </Button>
      </div>
    </main>
  );
}
