-- 021 · Organization Setup: provision_workspace (all or nothing) and accept_invite (one use, no expiry).
begin;
select plan(43);

create function pg_temp.h(t text) returns text language sql as $$ select encode(extensions.digest(t, 'sha256'), 'hex') $$;
create function pg_temp.input(biz text, email text, invites jsonb default '[]') returns jsonb language sql as $$
  select jsonb_build_object(
    'admin', jsonb_build_object('name', 'Ayu Lestari', 'email', email, 'password', 'secret123', 'jobTitle', 'Owner'),
    'business', jsonb_build_object('name', biz, 'phone', '+62 21-555-0100', 'address', 'Jl. Kemang Raya No. 12', 'email', email),
    'invites', invites)
$$;
create function pg_temp.svc() returns void language plpgsql as $$ begin execute 'reset role'; execute 'set local role service_role'; end $$;
create temp table out (k text primary key, v jsonb);
grant all on out to service_role;

-- ─── provision_workspace: the happy path ────────────────────────────────────────────────────────
select pg_temp.svc();
insert into out values ('a', public.provision_workspace(pg_temp.input('Kirana Wedding', 'Ayu@Kirana.test',
  jsonb_build_array(jsonb_build_object('email', 'rina@kirana.test', 'role', 'crew', 'tokenHash', pg_temp.h('tok-rina')),
                    jsonb_build_object('email', 'dimas@kirana.test', 'role', 'admin', 'tokenHash', pg_temp.h('tok-dimas'))))));
reset role;

select is((select v ->> 'slug' from out where k = 'a'), 'kirana-wedding', 'slug made from the business name');
select is((select subscription_months from public.workspaces where slug = 'kirana-wedding'), 3::smallint, '3-month demo');
select is((select subscription_start from public.workspaces where slug = 'kirana-wedding'), (now() at time zone 'Asia/Jakarta')::date, 'demo starts today (WIB)');
select is((select paid_until from public.workspaces where slug = 'kirana-wedding'),
          ((now() at time zone 'Asia/Jakarta')::date + interval '3 months' - interval '1 day')::date, 'paid until = start + 3 months - 1 day');
select is((select status from public.workspaces where slug = 'kirana-wedding'), 'active', 'workspace is active');
select is((select business_name || ' | ' || business_email from public.workspace_settings s join public.workspaces w on w.id = s.workspace_id where w.slug = 'kirana-wedding'),
          'Kirana Wedding | ayu@kirana.test', 'settings row: business name and lower-cased email');

select is((select raw_app_meta_data ->> 'role' from auth.users where email = 'ayu@kirana.test'), 'admin', 'admin login: role admin');
select is((select (raw_app_meta_data ->> 'workspace_id')::uuid from auth.users where email = 'ayu@kirana.test'),
          (select (v ->> 'workspaceId')::uuid from out where k = 'a'), 'admin login: in the new workspace');
select ok((select encrypted_password = extensions.crypt('secret123', encrypted_password) from auth.users where email = 'ayu@kirana.test'), 'admin password is a bcrypt hash of the password');
select ok((select encrypted_password like '$2a$10$%' from auth.users where email = 'ayu@kirana.test'), 'bcrypt cost 10, as GoTrue');
select is((select count(*)::int from auth.identities i join auth.users u on u.id = i.user_id where u.email = 'ayu@kirana.test' and i.provider = 'email'), 1, 'admin has an email identity');
select is((select p.role || ' ' || p.display_name from public.profiles p join auth.users u on u.id = p.id where u.email = 'ayu@kirana.test'), 'admin Ayu Lestari', 'admin profile');
select is((select c.role from public.crew c join auth.users u on u.id = c.user_id where u.email = 'ayu@kirana.test'), 'Owner', 'admin crew entry with the job title');

select is((select count(*)::int from public.workspace_invites where used_at is null and workspace_id = (select (v ->> 'workspaceId')::uuid from out where k = 'a')), 2, 'two open invites');
select is((select invited_by from public.workspace_invites where email = 'rina@kirana.test'), (select (v ->> 'userId')::uuid from out where k = 'a'), 'invited by the admin');
select is((select count(*)::int from auth.users where email in ('rina@kirana.test', 'dimas@kirana.test')), 0, 'no login for invitees yet');

-- ─── all or nothing ─────────────────────────────────────────────────────────────────────────────
select pg_temp.svc();
select throws_ok($$ select public.provision_workspace(pg_temp.input('Other Studio', 'ayu@kirana.test')) $$, 'P0001', 'email_taken', 'an email with a login is taken');
select throws_ok($$ select public.provision_workspace(pg_temp.input('Other Studio', 'rina@kirana.test')) $$, 'P0001', 'email_taken', 'an email with an open invite is taken');
select throws_ok($$ select public.provision_workspace(pg_temp.input('Other Studio', 'new@other.test',
  jsonb_build_array(jsonb_build_object('email', 'new@other.test', 'role', 'crew', 'tokenHash', pg_temp.h('x'))))) $$, 'P0001', 'email_taken', 'inviting yourself fails');
select throws_ok($$ select public.provision_workspace(pg_temp.input('Other Studio', 'new@other.test',
  jsonb_build_array(jsonb_build_object('email', 'a@other.test', 'role', 'owner', 'tokenHash', pg_temp.h('y'))))) $$, 'P0001', 'invalid:invites.role', 'a bad invite role fails');
select throws_ok($$ select public.provision_workspace(pg_temp.input('Other Studio', 'new@other.test',
  jsonb_build_array(jsonb_build_object('email', 'a@other.test', 'role', 'crew', 'tokenHash', pg_temp.h('1')),
                    jsonb_build_object('email', 'A@other.test', 'role', 'admin', 'tokenHash', pg_temp.h('2'))))) $$, 'P0001', 'invalid:invites.duplicate', 'the same invitee twice fails');
select throws_ok($$ select public.provision_workspace(jsonb_set(pg_temp.input('Other Studio', 'new@other.test'), '{admin,password}', '"short1"')) $$, 'P0001', 'invalid:admin.password', 'a short password fails');
select throws_ok($$ select public.provision_workspace(jsonb_set(pg_temp.input('Other Studio', 'new@other.test'), '{admin,password}', '"lettersonly"')) $$, 'P0001', 'invalid:admin.password', 'a password without a number fails');
select throws_ok($$ select public.provision_workspace(jsonb_set(pg_temp.input('Other Studio', 'new@other.test'), '{business,phone}', '"12"')) $$, '23514', null, 'a bad phone fails on the settings check');
reset role;
select is((select count(*)::int from public.workspaces where name = 'Other Studio'), 0, 'failed setups left no workspace');
select is((select count(*)::int from auth.users where email = 'new@other.test'), 0, 'failed setups left no login');

-- slug clash → -2
select pg_temp.svc();
insert into out values ('b', public.provision_workspace(pg_temp.input('Kirana  Wedding!', 'second@kirana.test')));
reset role;
select is((select v ->> 'slug' from out where k = 'b'), 'kirana-wedding-2', 'a taken slug gets -2');

-- ─── invite_preview ─────────────────────────────────────────────────────────────────────────────
select pg_temp.svc();
select is(public.invite_preview('tok-rina'), '{"email": "rina@kirana.test", "role": "crew", "workspaceName": "Kirana Wedding"}'::jsonb, 'preview of an open invite');
select is(public.invite_preview('nope'), null, 'no preview for an unknown token');
reset role;

-- ─── accept_invite ──────────────────────────────────────────────────────────────────────────────
select pg_temp.svc();
insert into out values ('r', public.accept_invite('tok-rina', 'Rina Putri', 'photo2026'));
reset role;
select is((select v from out where k = 'r'), '{"email": "rina@kirana.test", "role": "crew", "workspaceName": "Kirana Wedding"}'::jsonb, 'accept returns email, role and workspace');
select is((select p.role || ' ' || p.display_name || ' ' || (p.workspace_id = (select (v ->> 'workspaceId')::uuid from out where k = 'a'))::text
             from public.profiles p join auth.users u on u.id = p.id where u.email = 'rina@kirana.test'),
          'crew Rina Putri true', 'invitee: crew profile in the inviting workspace');
select ok((select used_at is not null and user_id = (select id from auth.users where email = 'rina@kirana.test') from public.workspace_invites where email = 'rina@kirana.test'), 'invite marked used, linked to the login');

select pg_temp.svc();
select throws_ok($$ select public.accept_invite('tok-rina', 'Rina Putri', 'photo2026') $$, 'P0001', 'invite_used', 'a used link fails');
select throws_ok($$ select public.accept_invite('nope', 'Somebody', 'photo2026') $$, 'P0001', 'invite_used', 'an unknown link fails the same way');
select throws_ok($$ select public.accept_invite('tok-dimas', 'Dimas', 'short') $$, 'P0001', 'invalid:password', 'a weak password keeps the invite');
reset role;
select ok((select used_at is null from public.workspace_invites where email = 'dimas@kirana.test'), 'the invite is still open after a failed attempt');

select pg_temp.svc();
select is(public.invite_preview('tok-rina'), null, 'no preview once used');
reset role;

-- ─── update_default_payment ─────────────────────────────────────────────────────────────────────
create function pg_temp.be(u uuid) returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', jsonb_build_object('sub', u)::text, true); execute 'set local role authenticated'; end $$;
select pg_temp.be((select (v ->> 'userId')::uuid from out where k = 'a'));
select is(public.update_default_payment('{"receiptName": " Bank BCA ", "accountNumber": "1234567890", "accountName": "Ayu Lestari"}'),
          '{"receiptName": "Bank BCA", "accountNumber": "1234567890", "accountName": "Ayu Lestari"}'::jsonb, 'admin saves the bank account (trimmed)');
select throws_ok($$ select public.update_default_payment('{"receiptName": "", "accountNumber": "1", "accountName": "x"}') $$, 'P0001', 'payment_invalid', 'an incomplete bank account is refused');
reset role;
select is((select default_payment ->> 'receiptName' from public.workspace_settings where workspace_id = (select (v ->> 'workspaceId')::uuid from out where k = 'a')), 'Bank BCA', 'stored in its own workspace only');
select is((select count(*)::int from public.workspace_settings where default_payment ->> 'accountName' = 'Ayu Lestari'), 1, 'no other workspace changed');
select pg_temp.be((select id from auth.users where email = 'rina@kirana.test'));
select throws_ok($$ select public.update_default_payment('{"receiptName": "X", "accountNumber": "12345", "accountName": "Y"}') $$, 'P0001', null, 'crew can''t save it');
reset role;

-- ─── access ─────────────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select throws_ok($$ select public.provision_workspace('{}') $$, '42501', null, 'signed-in users can''t call provision_workspace');
reset role;

select * from finish();
rollback;
