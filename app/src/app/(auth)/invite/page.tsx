import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/login/ResetPasswordForm";

// Create password from an invite (ORGANIZATION-SETUP-PLAN US-OS7 · Figma CP1 empty · CP2 filled · CP3 creating ·
// CP-E1 rules / mismatch · CP-X link already used → Login). The email's link is /invite?token=… (app-sent, invite-crew
// .html). The link never expires and works once (D7): an open invite shows the form inside the shared auth card; a used,
// unknown or malformed token goes to Login with "This link was already used" (the same for both: no enumeration).
// Mock data source: ?token=mock is open, anything else counts as used.

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function InvitePage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense>
      <Checked searchParams={searchParams} />
    </Suspense>
  );
}

async function Checked({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const token = typeof q.token === "string" ? q.token : "";
  let invite: { email: string; workspaceName: string } | null = null;
  if (process.env.NEXT_PUBLIC_DATA_SOURCE === "supabase") {
    const { invitePreview } = await import("@/lib/setup/invite.server");
    invite = await invitePreview(token);
  } else if (token === "mock") {
    invite = { email: "rina@kirana.test", workspaceName: "Kirana Wedding" };
  }
  if (!invite) redirect("/login?used=1");
  return <ResetPasswordForm valid invite={{ token, email: invite.email, workspaceName: invite.workspaceName }} />;
}
