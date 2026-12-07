import type { Metadata } from "next";
import { SetupShell } from "@/components/setup/SetupShell";
import { SetupWizard } from "@/components/setup/SetupWizard";

// Organization Setup (context/ORGANIZATION-SETUP-PLAN.md · Figma Workspace Onboarding › OS-1a…OS-4e, mobile M-OS-*).
// Every landing CTA lands here. A new business creates its own workspace as a 3-month demo, then Welcome → Bookings.
export const metadata: Metadata = { title: "CIR · Organization Setup" };

export default function GetStarted() {
  return (
    <SetupShell>
      <SetupWizard />
    </SetupShell>
  );
}
