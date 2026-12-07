// /invite (server component only — deliberately not a Server Action, which anyone could call): the open invite behind
// a token, or null when it is used, unknown or malformed (the page then sends the person to Login, decision D7).
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Role } from "./rules";

export type InvitePreview = { email: string; role: Role; workspaceName: string };

export async function invitePreview(token: string): Promise<InvitePreview | null> {
  if (!token || token.length > 200) return null;
  const { data, error } = await supabaseAdmin().rpc("invite_preview" as never, { p_token: token } as never);
  if (error) throw new Error(`invite_preview: ${error.message}`);
  return (data as InvitePreview | null) ?? null;
}
