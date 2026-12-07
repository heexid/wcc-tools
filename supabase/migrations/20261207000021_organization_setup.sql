-- 021 · Organization Setup (context/ORGANIZATION-SETUP-PLAN.md, phase OS2).
-- Self-serve sign-up creates a whole workspace in one transaction, and invited people set their own password through a
-- one-time link. Both functions are called only by the app server with the service-role key, never from a browser.
--
--   provision_workspace(p jsonb)                    → { workspaceId, slug, userId, paidUntil }
--     workspace (slug from the business name, 3-month demo) · settings · admin login (+ profile and crew entry through
--     the existing auth.users triggers) · invite rows. All or nothing, like supabase/templates/WORKSPACE-SETUP.md.
--   accept_invite(p_token, p_name, p_password)      → { email, role, workspaceName }
--     an unused invite → its login, in the invite's workspace with the invite's role; the invite is marked used.
--     A used or unknown token raises the same error (no enumeration). Invites have no expiry (decision D7).
--   email_available(p_email)                        → boolean, for the sign-up form's check on Continue.
--   invite_preview(p_token)                         → { email, role, workspaceName } of an unused invite, else null
--                                                     (/invite shows Create password or sends the person to Login).
--   update_default_payment(p jsonb)                 → the workspace's bank account (the Ready checklist). The one
--                                                     function here an admin calls with their own session.
--
-- Errors are P0001 with a short code the server maps to copy: email_taken · invite_used · invalid:<field>.
-- Logins are written straight into auth.users + auth.identities, as the setup template and seed.local-users do.
-- The password hash is bcrypt (cost 10, GoTrue's default), so Supabase Auth's normal sign-in accepts it.

create extension if not exists pgcrypto with schema extensions;

-- ─── Invites ────────────────────────────────────────────────────────────────────────────────────
create table public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' and char_length(email) <= 254),
  role text not null check (role in ('admin', 'crew')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'), -- sha256 of the token in the email; the token itself is never stored
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  user_id uuid -- the login made from this invite (set together with used_at)
);
-- One email = one workspace: at most one open invite per email across all workspaces.
create unique index workspace_invites_open_email_key on public.workspace_invites (email) where used_at is null;
create index workspace_invites_workspace_idx on public.workspace_invites (workspace_id);
alter table public.workspace_invites enable row level security; -- no policies and no grants: not readable through the API
revoke all on public.workspace_invites from anon, authenticated;

-- ─── Helpers (internal) ─────────────────────────────────────────────────────────────────────────
-- Same rules as the app's PasswordRule checklist: at least 8 characters, a letter and a number. bcrypt reads 72 bytes.
create function public.setup_password_ok(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null and char_length(p) >= 8 and octet_length(p) <= 72 and p ~ '[A-Za-z]' and p ~ '[0-9]'
$$;

-- True when no login and no open invite uses this email (one email = one workspace).
create function public.email_available(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from auth.users u where lower(u.email) = lower(btrim(p_email)))
     and not exists (select 1 from public.workspace_invites i where i.email = lower(btrim(p_email)) and i.used_at is null)
$$;

-- kirana-wedding, then kirana-wedding-2, -3 … (workspaces.slug: a-z 0-9 single dashes, 2–40 characters).
create function public.workspace_slug(p_name text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_base text := left(trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g')), 34);
  v_slug text;
  v_n int := 1;
begin
  v_base := trim(both '-' from v_base);
  if char_length(v_base) < 2 then v_base := 'workspace'; end if;
  v_slug := v_base;
  while exists (select 1 from public.workspaces w where w.slug = v_slug) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;
  return v_slug;
end;
$$;

-- A login in a workspace: auth.users + auth.identities. The auth.users triggers make the profile and the crew entry.
create function public.provision_login(p_ws uuid, p_email text, p_name text, p_role text, p_password text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_user uuid := gen_random_uuid();
begin
  if exists (select 1 from auth.users u where lower(u.email) = v_email) then
    raise exception 'email_taken';
  end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated', v_email,
          extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
          jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', p_role, 'workspace_id', p_ws),
          jsonb_build_object('display_name', btrim(p_name)), now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_user::text, v_user, jsonb_build_object('sub', v_user::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());

  if not exists (select 1 from public.profiles p where p.id = v_user and p.workspace_id = p_ws and p.role = p_role and p.active)
     or not exists (select 1 from public.crew c where c.user_id = v_user and c.workspace_id = p_ws) then
    raise exception 'The login % was not created correctly', v_email;
  end if;
  return v_user;
end;
$$;

-- ─── provision_workspace ────────────────────────────────────────────────────────────────────────
-- p = { admin: { name, email, password, jobTitle? }, business: { name, phone, address, email },
--       invites: [ { email, role, tokenHash } ] }
create function public.provision_workspace(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin jsonb := coalesce(p -> 'admin', '{}');
  v_biz jsonb := coalesce(p -> 'business', '{}');
  v_invites jsonb := coalesce(p -> 'invites', '[]');
  v_admin_email text := lower(btrim(v_admin ->> 'email'));
  v_name text := btrim(v_admin ->> 'name');
  v_biz_name text := btrim(v_biz ->> 'name');
  v_start date := (now() at time zone 'Asia/Jakarta')::date;
  v_paid_until date := ((now() at time zone 'Asia/Jakarta')::date + interval '3 months' - interval '1 day')::date;
  v_ws uuid;
  v_slug text;
  v_user uuid;
  r record;
begin
  -- validation (the server validates first; these are the last line)
  if v_name is null or char_length(v_name) not between 2 and 50 then raise exception 'invalid:admin.name'; end if;
  if v_admin_email is null or v_admin_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then raise exception 'invalid:admin.email'; end if;
  if not public.setup_password_ok(v_admin ->> 'password') then raise exception 'invalid:admin.password'; end if;
  if v_biz_name is null or char_length(v_biz_name) not between 2 and 60 then raise exception 'invalid:business.name'; end if;
  if jsonb_typeof(v_invites) <> 'array' or jsonb_array_length(v_invites) > 50 then raise exception 'invalid:invites'; end if;
  if not public.email_available(v_admin_email) then raise exception 'email_taken'; end if;

  for r in select lower(btrim(i ->> 'email')) as email, i ->> 'role' as role, i ->> 'tokenHash' as token_hash
             from jsonb_array_elements(v_invites) as i
  loop
    if r.email is null or r.email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then raise exception 'invalid:invites.email'; end if;
    if r.role is null or r.role not in ('admin', 'crew') then raise exception 'invalid:invites.role'; end if;
    if r.token_hash is null or r.token_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid:invites.tokenHash'; end if;
    if r.email = v_admin_email or not public.email_available(r.email) then raise exception 'email_taken'; end if;
  end loop;
  if (select count(distinct lower(btrim(i ->> 'email'))) from jsonb_array_elements(v_invites) i) <> jsonb_array_length(v_invites) then
    raise exception 'invalid:invites.duplicate';
  end if;

  -- 1 · workspace: a 3-month demo from today (WIB), view only after paid_until (migration 019)
  v_slug := public.workspace_slug(v_biz_name);
  insert into public.workspaces (slug, name, status, subscription_months, subscription_start, paid_until)
  values (v_slug, v_biz_name, 'active', 3, v_start, v_paid_until)
  returning id into v_ws;

  insert into public.workspace_settings (workspace_id, business_name, business_address, business_email, business_phone)
  values (v_ws, v_biz_name, btrim(v_biz ->> 'address'), lower(btrim(v_biz ->> 'email')), btrim(v_biz ->> 'phone'));

  -- 2 · the admin who signed up
  v_user := public.provision_login(v_ws, v_admin_email, v_name, 'admin', v_admin ->> 'password');
  if nullif(btrim(v_admin ->> 'jobTitle'), '') is not null then
    update public.crew set role = left(btrim(v_admin ->> 'jobTitle'), 50) where user_id = v_user and workspace_id = v_ws;
  end if;

  -- 3 · invites (the emails go out from the app after this commits)
  insert into public.workspace_invites (workspace_id, email, role, token_hash, invited_by)
  select v_ws, lower(btrim(i ->> 'email')), i ->> 'role', i ->> 'tokenHash', v_user
    from jsonb_array_elements(v_invites) as i;

  return jsonb_build_object('workspaceId', v_ws, 'slug', v_slug, 'userId', v_user, 'paidUntil', v_paid_until);
end;
$$;

-- ─── accept_invite ──────────────────────────────────────────────────────────────────────────────
create function public.accept_invite(p_token text, p_name text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.workspace_invites;
  v_user uuid;
  v_ws_name text;
begin
  select * into v_inv
    from public.workspace_invites i
   where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and i.used_at is null
     for update;
  if not found then raise exception 'invite_used'; end if; -- used and unknown look the same

  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) not between 2 and 50 then raise exception 'invalid:name'; end if;
  if not public.setup_password_ok(p_password) then raise exception 'invalid:password'; end if;

  v_user := public.provision_login(v_inv.workspace_id, v_inv.email, p_name, v_inv.role, p_password);
  update public.workspace_invites set used_at = now(), user_id = v_user where id = v_inv.id;

  select s.business_name into v_ws_name from public.workspace_settings s where s.workspace_id = v_inv.workspace_id;
  return jsonb_build_object('email', v_inv.email, 'role', v_inv.role, 'workspaceName', v_ws_name);
end;
$$;

-- ─── invite_preview ─────────────────────────────────────────────────────────────────────────────
create function public.invite_preview(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('email', i.email, 'role', i.role, 'workspaceName', s.business_name)
    from public.workspace_invites i
    join public.workspace_settings s on s.workspace_id = i.workspace_id
   where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and i.used_at is null
$$;

-- ─── update_default_payment (admin, own workspace) ──────────────────────────────────────────────
-- Prefills every new booking's payment instruction (workspace_settings.default_payment).
create function public.update_default_payment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb := jsonb_build_object('receiptName', btrim(coalesce(p ->> 'receiptName', '')),
                                'accountNumber', btrim(coalesce(p ->> 'accountNumber', '')),
                                'accountName', btrim(coalesce(p ->> 'accountName', '')));
begin
  perform public.require_admin();
  if not public.is_payment_instruction(v) then perform public.raise_code('payment_invalid', 'Enter the bank, account number and account name.'); end if;
  update public.workspace_settings set default_payment = v, updated_by = auth.uid()
   where workspace_id = public.current_workspace_id();
  return v;
end;
$$;

-- ─── Access: service role only ──────────────────────────────────────────────────────────────────
revoke execute on function public.setup_password_ok(text) from public, anon, authenticated;
revoke execute on function public.email_available(text) from public, anon, authenticated;
revoke execute on function public.workspace_slug(text) from public, anon, authenticated;
revoke execute on function public.provision_login(uuid, text, text, text, text) from public, anon, authenticated, service_role;
revoke execute on function public.provision_workspace(jsonb) from public, anon, authenticated;
revoke execute on function public.accept_invite(text, text, text) from public, anon, authenticated;
grant execute on function public.email_available(text) to service_role;
grant execute on function public.provision_workspace(jsonb) to service_role;
grant execute on function public.accept_invite(text, text, text) to service_role;
revoke execute on function public.invite_preview(text) from public, anon, authenticated;
grant execute on function public.invite_preview(text) to service_role;
revoke execute on function public.update_default_payment(jsonb) from public, anon;
grant execute on function public.update_default_payment(jsonb) to authenticated;
