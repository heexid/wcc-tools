-- 023 · Payment instructions library: never deleted, On / Off, picked by id, snapshot built by the database, an edit
-- reaches only the bookings still to be invoiced, and the backfill (context/PAYMENT-INSTRUCTIONS-PLAN.md §4 tests).
begin;
select plan(52);

create temp table w as select (select id from public.workspaces where slug = 'main') as a, '00000000-0000-4000-8000-0000000023b0'::uuid as b;
insert into public.workspaces (id, slug, name) select b, 'studio-pi', 'Studio PI' from w;
insert into public.workspace_settings (workspace_id, business_name, business_address, business_email, business_phone)
select b, 'Studio PI', 'Jl. PI 1', 'pi@studio.test', '+62 21-555-0230' from w;
insert into auth.users (id, email, raw_app_meta_data)
select x.id::uuid, x.email, jsonb_build_object('role', x.role, 'workspace_id', case x.ws when 'a' then w.a else w.b end)
  from w, (values ('00000000-0000-4000-8000-0000000023a1', 'pa23@t.test', 'admin', 'a'), ('00000000-0000-4000-8000-0000000023a2', 'pc23@t.test', 'crew', 'a'),
                  ('00000000-0000-4000-8000-0000000023b1', 'pb23@t.test', 'admin', 'b')) x(id, email, role, ws);

create function pg_temp.be(p_user text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.owner() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
-- The error's MESSAGE (or SQLSTATE when it has no code), 'ok' when it runs; always undone.
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
declare m text; c text;
begin
  begin execute p_sql; return 'ok';
  exception when others then get stacked diagnostics m = message_text, c = returned_sqlstate;
    return case when c = 'P0001' then m else c end;
  end;
end $$;
create function pg_temp.detail(p_sql text) returns jsonb language plpgsql as $$
declare d text;
begin execute p_sql; return null; exception when others then get stacked diagnostics d = pg_exception_detail; return d::jsonb; end $$;
create function pg_temp.pi(p_receipt text) returns uuid language sql as $$ select id from public.payment_instructions where receipt_name = p_receipt $$;
create function pg_temp.booking(p_name text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('clientName', p_name, 'clientPhone', '081234567890', 'bookingDate', '2026-12-28', 'items', '[]'::jsonb,
                            'crewIds', '[]'::jsonb, 'terms', '', 'packageId', (select id from public.packages where name = 'Silver Package')) || p_extra $$;
create temp table t (k text primary key, v jsonb);
grant all on t to authenticated;

-- ─── Access ─────────────────────────────────────────────────────────────────────────────────────
select ok(not has_function_privilege('anon', 'public.save_payment_instruction(jsonb)', 'execute'), 'anon may not save');
select ok(not has_function_privilege('anon', 'public.list_payment_instructions(text,text)', 'execute'), 'anon may not list');
select ok(not has_function_privilege('authenticated', 'public.backfill_payment_instructions()', 'execute'), 'the backfill is owner only');
select ok(not has_table_privilege('authenticated', 'public.payment_instructions', 'insert, update, delete, truncate'), 'no direct writes for signed-in users');
select ok(has_table_privilege('authenticated', 'public.payment_instructions', 'select'), 'signed-in users read through RLS');

-- ─── Never deleted ──────────────────────────────────────────────────────────────────────────────
select pg_temp.be('00000000-0000-4000-8000-0000000023a1');
select is(pg_temp.try($$ delete from public.payment_instructions $$), '42501', 'an admin can''t delete');
select pg_temp.owner();
select is(pg_temp.try($$ delete from public.payment_instructions where receipt_name = 'Bank BNI' $$), 'no_delete', 'not even the owner: the trigger refuses');

-- ─── Create, validate, duplicates ───────────────────────────────────────────────────────────────
select pg_temp.be('00000000-0000-4000-8000-0000000023a2');
select is(pg_temp.try($$ select public.save_payment_instruction('{"receiptName":"Bank X","accountNumber":"12345","accountName":"X"}') $$), 'forbidden', 'crew can''t add');
select is(pg_temp.try(format('select public.set_payment_instruction_active(%L, false)', pg_temp.pi('Bank BCA'))), 'forbidden', 'crew can''t turn one Off');
select is(jsonb_array_length(public.list_payment_instructions('active', null)), 2, 'crew reads the list: 2 On');

select pg_temp.be('00000000-0000-4000-8000-0000000023a1');
insert into t select 'jago', public.save_payment_instruction('{"receiptName":" Bank Jago ","accountNumber":"100200300","accountName":" bs.moment Ops "}');
select is((select v - 'id' - 'updatedAt' from t where k = 'jago'),
          '{"receiptName":"Bank Jago","accountNumber":"100200300","accountName":"bs.moment Ops","isActive":true,"bookings":0,"pendingBookings":0,"updatedBookings":0}'::jsonb,
          'a new instruction: trimmed, On, no bookings');
select is(pg_temp.detail($$ select public.save_payment_instruction('{"receiptName":"","accountNumber":"12a4","accountName":""}') $$),
          '{"receiptName":"invalid","accountNumber":"invalid","accountName":"invalid"}'::jsonb, 'every field is checked at once');
select is(pg_temp.detail($$ select public.save_payment_instruction('{"receiptName":"bank bca","accountNumber":"1234567890","accountName":"Someone Else"}') $$),
          '{"accountNumber":"duplicate"}'::jsonb, 'an On one with this bank + number (any case) is a duplicate');
select is(pg_temp.detail($$ select public.save_payment_instruction('{"receiptName":"Bank BNI","accountNumber":"0298765432","accountName":"Budi Santoso"}') $$),
          null, 'matching only an Off one is fine');
select is(pg_temp.try(format('select public.set_payment_instruction_active(%L, true)',
          (select id from public.payment_instructions where receipt_name = 'Bank BNI' and not is_active))), 'duplicate', 'the Off twin can''t come back On');
select is(pg_temp.try(format('select public.save_payment_instruction(%L)', jsonb_build_object('id', gen_random_uuid(), 'receiptName', 'A', 'accountNumber', '12345', 'accountName', 'B'))),
          'not_found', 'editing an unknown id');
select is((public.set_payment_instruction_active(pg_temp.pi('Bank Jago'), false) ->> 'isActive')::boolean, false, 'turned Off');
select is(jsonb_array_length(public.list_payment_instructions('off', null)), 2, 'the Off tab lists it');
select is(jsonb_array_length(public.list_payment_instructions(null, '100200')), 1, 'search finds an account number');
select is((public.set_payment_instruction_active(pg_temp.pi('Bank Jago'), true) ->> 'isActive')::boolean, true, 'and On again');

-- ─── Picking one on a booking ───────────────────────────────────────────────────────────────────
select is(pg_temp.detail($$ select public.save_booking(pg_temp.booking('No Pick')) $$), '{"paymentInstructionId":"required"}'::jsonb, 'a new booking must pick one');
select is(pg_temp.detail($$ select public.save_booking(pg_temp.booking('Bad Pick', '{"paymentInstructionId":"nope"}')) $$),
          '{"paymentInstructionId":"required"}'::jsonb, 'a malformed id is no pick');
select is(pg_temp.detail(format('select public.save_booking(pg_temp.booking(%L, %L))', 'Off Pick',
          jsonb_build_object('paymentInstructionId', (select id from public.payment_instructions where receipt_name = 'Bank BNI' and not is_active)))),
          '{"paymentInstructionId":"inactive"}'::jsonb, 'an Off one can''t be picked');

insert into t select 'draft', public.save_booking(pg_temp.booking('Draft Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Jago'),
  'paymentInstruction', jsonb_build_object('receiptName', 'Fake Bank', 'accountNumber', '99999', 'accountName', 'Not Us'))));
select is((select v -> 'paymentInstruction' from t where k = 'draft'), '{"receiptName":"Bank Jago","accountNumber":"100200300","accountName":"bs.moment Ops"}'::jsonb,
          'the snapshot comes from the library, not the request');
select is((select (v ->> 'paymentInstructionId')::uuid from t where k = 'draft'), pg_temp.pi('Bank Jago'), 'the booking row returns the id');
insert into t select 'invoiced', public.save_booking(pg_temp.booking('Invoiced Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Jago'))));
select lives_ok(format('select public.create_invoice(%L, %L)', (select v ->> 'id' from t where k = 'invoiced'), 'full'), 'one booking gets an invoice');
insert into t select 'canceled', public.save_booking(pg_temp.booking('Canceled Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Jago'))));
select lives_ok(format('select public.cancel_booking(%L)', (select v ->> 'id' from t where k = 'canceled')), 'one is canceled');
create temp table seen as select id, updated_at from public.bookings where client_name in ('Draft Client', 'Invoiced Client', 'Canceled Client');
grant select on seen to authenticated;

-- ─── Editing an instruction ─────────────────────────────────────────────────────────────────────
insert into t select 'edit', public.save_payment_instruction(jsonb_build_object('id', pg_temp.pi('Bank Jago'), 'receiptName', 'Bank Jago', 'accountNumber', '100200399', 'accountName', 'bs.moment Ops'));
select is((select (v ->> 'updatedBookings')::int from t where k = 'edit'), 1, 'one booking followed the edit');
select is((select payment_instruction ->> 'accountNumber' from public.bookings where client_name = 'Draft Client'), '100200399', 'the booking without an invoice has the new number');
select ok((select b.updated_at > s.updated_at from public.bookings b join seen s using (id) where b.client_name = 'Draft Client'), 'and is a new version');
select is((select payment_instruction ->> 'accountNumber' from public.bookings where client_name = 'Invoiced Client'), '100200300', 'the invoiced booking keeps its details');
select is((select payment_instruction ->> 'accountNumber' from public.bookings where client_name = 'Canceled Client'), '100200300', 'so does the canceled one');
select is((select snapshot #>> '{booking,paymentInstruction,accountNumber}' from public.invoices i join public.bookings b on b.id = i.booking_id where b.client_name = 'Invoiced Client'),
          '100200300', 'its invoice is unchanged');
select ok((select b.updated_at = s.updated_at from public.bookings b join seen s using (id) where b.client_name = 'Invoiced Client'), 'and the invoiced booking is not a new version');

-- ─── Editing a booking ──────────────────────────────────────────────────────────────────────────
create function pg_temp.edit(p_name text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select public.save_booking(pg_temp.booking(p_name, jsonb_build_object('id', (select id from public.bookings where client_name = p_name))) || p_extra) $$;
select is(pg_temp.edit('Invoiced Client') -> 'paymentInstruction' ->> 'accountNumber', '100200300', 'an edit that sends no id keeps the booking''s details');
select is(pg_temp.edit('Invoiced Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Jago'))) -> 'paymentInstruction' ->> 'accountNumber', '100200300',
          'sending the same id doesn''t refresh it');
select is(pg_temp.edit('Invoiced Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Jago'), 'refreshPayment', true)) -> 'paymentInstruction' ->> 'accountNumber', '100200399',
          '"Use latest" does');
select is((public.set_payment_instruction_active(pg_temp.pi('Bank Jago'), false) ->> 'bookings')::int, 3, 'turned Off while 3 bookings use it');
select is(pg_temp.edit('Draft Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Jago'))) ->> 'paymentInstructionId', pg_temp.pi('Bank Jago')::text,
          'a booking keeps its Off instruction');
select is(pg_temp.edit('Draft Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Mandiri'))) -> 'paymentInstruction' ->> 'receiptName', 'Bank Mandiri',
          'and can pick another');
select is(pg_temp.detail($$ select pg_temp.edit('Draft Client', jsonb_build_object('paymentInstructionId', pg_temp.pi('Bank Jago'))) $$),
          '{"paymentInstructionId":"inactive"}'::jsonb, 'but can''t go back to the Off one');

-- ─── Workspaces ─────────────────────────────────────────────────────────────────────────────────
select pg_temp.be('00000000-0000-4000-8000-0000000023b1');
select is(public.list_payment_instructions(null, null), '[]'::jsonb, 'another workspace sees none of A''s');
select is(pg_temp.try(format('select public.set_payment_instruction_active(%L, false)', (select id from public.payment_instructions limit 1))), 'not_found', 'nor finds one by id');
select pg_temp.owner();
select is(pg_temp.try(format('select public.save_payment_instruction(%L)', jsonb_build_object('id', pg_temp.pi('Bank BCA'), 'receiptName', 'Stolen', 'accountNumber', '12345', 'accountName', 'B'))),
          'forbidden', 'signed out: nothing');
select pg_temp.be('00000000-0000-4000-8000-0000000023b1');
select is(pg_temp.detail(format('select public.save_booking(%L)', jsonb_build_object('clientName', 'B Client', 'clientPhone', '081234567890', 'bookingDate', '2026-12-28',
          'packageId', (public.save_package('{"name":"PI Pack","price":1000,"summary":"","description":""}') ->> 'id'), 'paymentInstructionId', (select pg_temp.pi('Bank BCA')), 'items', '[]'::jsonb))),
          '{"paymentInstructionId":"required"}'::jsonb, 'A''s instruction is no pick in B');

-- ─── Ready step and backfill ────────────────────────────────────────────────────────────────────
select is(public.update_default_payment('{"receiptName":"Bank B","accountNumber":"5550001","accountName":"Studio PI"}') ->> 'accountName', 'Studio PI', 'the Ready step saves an account');
select is((select receipt_name || ' ' || is_active from public.payment_instructions), 'Bank B true', 'it is in B''s library, On');

select pg_temp.owner();
insert into public.packages (workspace_id, name, price) select b, 'Old Pack', 1 from w;
alter table public.bookings disable trigger bookings_derive;
insert into public.bookings (workspace_id, client_name, client_phone, package_id, package_name_snapshot, package_price_snapshot, booking_date, payment_instruction, ref)
select w.b, x.n, '+6281234567890', (select id from public.packages where name = 'Old Pack'), 'Old Pack', 1, '2026-01-01', x.p::jsonb, x.r
  from w, (values ('Old One', '{"receiptName":"Bank B","accountNumber":"5550001","accountName":"Studio PI"}', 'BK-2026-9901'),
                  ('Old Two', '{"receiptName":"BANK B","accountNumber":"5550001","accountName":"Other Name"}', 'BK-2026-9902'),
                  ('Old Three', '{"receiptName":"Bank C","accountNumber":"7770001","accountName":"Studio PI"}', 'BK-2026-9903')) x(n, p, r);
alter table public.bookings enable trigger bookings_derive;
create temp table before_backfill as select id, updated_at from public.bookings where workspace_id = (select b from w);
select public.backfill_payment_instructions();
select public.backfill_payment_instructions();
select is((select count(*)::int from public.bookings x join before_backfill y using (id) where x.updated_at <> y.updated_at), 0,
          'linking keeps every booking''s version (open edit forms don''t conflict)');
select ok((select tgenabled = 'O' from pg_trigger where tgname = 'bookings_derive'), 'bookings_derive is on again after the backfill');
select is((select count(*)::int from public.payment_instructions where workspace_id = (select b from w)), 3, 'backfill: one per distinct account, twice run = once');
select is((select string_agg(receipt_name || ':' || is_active, ', ' order by receipt_name) from public.payment_instructions where workspace_id = (select b from w)),
          'BANK B:false, Bank B:true, Bank C:true', 'a second name for an On bank + number comes in Off');
select is((select count(*)::int from public.bookings where workspace_id = (select b from w) and payment_instruction_id is null), 0, 'every old booking is linked');

select * from finish();
rollback;
