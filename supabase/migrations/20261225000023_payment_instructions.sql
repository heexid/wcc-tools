-- 023 · Payment instructions library (context/PAYMENT-INSTRUCTIONS-PLAN.md §4, decided 2026-12-25).
-- A workspace keeps many bank accounts. A booking picks one by id; the database copies its details into
-- bookings.payment_instruction (the snapshot every invoice prints), never the browser.
--   • No delete, ever: an instruction is turned Off instead (no grant, no policy, and a trigger).
--   • Off = not offered for new picks. A booking that already has it keeps it until someone picks another.
--   • Editing an instruction updates the bookings that use it, have no invoice and aren't canceled. A booking with an
--     invoice keeps the details it has (issued invoices never change: their own snapshot).
--   • A new booking has no default: payment_instruction_id is required on create.
-- workspace_settings.default_payment stays written by update_default_payment until phase C drops it (old app tabs).

-- ─── Table ──────────────────────────────────────────────────────────────────────────────────────
create table public.payment_instructions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  receipt_name text not null,
  account_number text not null,
  account_name text not null,
  is_active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_instructions_valid check (
    receipt_name = btrim(receipt_name) and account_name = btrim(account_name)
    and public.is_payment_instruction(jsonb_build_object('receiptName', receipt_name, 'accountNumber', account_number, 'accountName', account_name))),
  constraint payment_instructions_workspace_id_key unique (workspace_id, id),
  constraint payment_instructions_created_by_fkey foreign key (workspace_id, created_by)
    references public.profiles (workspace_id, id) on delete set null (created_by)
);
-- One On instruction per bank + account number (the name on the account can't tell two apart).
create unique index payment_instructions_active_unique
  on public.payment_instructions (workspace_id, lower(receipt_name), account_number) where is_active;
create index payment_instructions_workspace on public.payment_instructions (workspace_id, created_at);

alter table public.payment_instructions enable row level security;
create policy workspace_read on public.payment_instructions for select to authenticated
  using (workspace_id = (select public.current_workspace_id()));
revoke all on public.payment_instructions from anon, authenticated;
grant select on public.payment_instructions to authenticated;

create function public.payment_instructions_no_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform public.raise_code('no_delete', 'Payment instructions are never deleted: turn one Off instead.');
end;
$$;
create trigger payment_instructions_no_delete before delete on public.payment_instructions
  for each row execute function public.payment_instructions_no_delete();
revoke execute on function public.payment_instructions_no_delete() from public, anon, authenticated;

-- ─── Bookings point at the one they picked ──────────────────────────────────────────────────────
-- Null = a booking from before 023 whose details match no library row ("Not in library"); it keeps them.
alter table public.bookings add column payment_instruction_id uuid;
alter table public.bookings add constraint bookings_payment_instruction_id_fkey
  foreign key (workspace_id, payment_instruction_id) references public.payment_instructions (workspace_id, id);
create index bookings_payment_instruction on public.bookings (payment_instruction_id) where payment_instruction_id is not null;

-- ─── Helpers ────────────────────────────────────────────────────────────────────────────────────
-- The booking / invoice shape (PaymentInstruction in app/src/lib/data/types.ts).
create function public.payment_instruction_snapshot(pi public.payment_instructions)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('receiptName', pi.receipt_name, 'accountNumber', pi.account_number, 'accountName', pi.account_name);
$$;

create function public.payment_instruction_row(pi public.payment_instructions)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select public.payment_instruction_snapshot(pi) || jsonb_build_object(
    'id', pi.id,
    'isActive', pi.is_active,
    'updatedAt', to_char(pi.updated_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD'),
    'bookings', (select count(*)::int from public.bookings b where b.payment_instruction_id = pi.id),
    -- The ones an edit reaches: no invoice yet, not canceled (the edit modal's "Used in n bookings" note).
    'pendingBookings', (select count(*)::int from public.bookings b where b.payment_instruction_id = pi.id and b.canceled_at is null
                          and not exists (select 1 from public.invoices i where i.booking_id = b.id and i.voided_at is null)));
$$;

-- Security invoker: runs under the caller's RLS (workspace_read). p_tab: null (all) · 'active' · 'off'.
create function public.list_payment_instructions(p_tab text default null, p_search text default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(public.payment_instruction_row(pi) order by pi.created_at, pi.id), '[]')
    from public.payment_instructions pi
   where (p_tab is distinct from 'active' or pi.is_active)
     and (p_tab is distinct from 'off' or not pi.is_active)
     and (coalesce(btrim(p_search), '') = ''
          or strpos(lower(pi.receipt_name), lower(btrim(p_search))) > 0
          or strpos(pi.account_number, btrim(p_search)) > 0
          or strpos(lower(pi.account_name), lower(btrim(p_search))) > 0);
$$;

-- ─── save_payment_instruction (admin): create, or edit and update the bookings that use it ──────
-- DETAIL on 'payment_invalid' = {receiptName|accountNumber|accountName: 'invalid'} or {accountNumber: 'duplicate'}
-- (validatePayment() in app/src/lib/booking/payment.ts). Returns the row plus 'updatedBookings'.
create function public.save_payment_instruction(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws uuid := public.current_workspace_id();
  v_id uuid := public.try_uuid(p ->> 'id');
  v_receipt text := btrim(coalesce(p ->> 'receiptName', ''));
  v_number text := btrim(coalesce(p ->> 'accountNumber', ''));
  v_name text := btrim(coalesce(p ->> 'accountName', ''));
  v_row public.payment_instructions;
  v_active boolean;
  v_updated int := 0;
  e jsonb := '{}';
begin
  perform public.require_admin();
  if p ->> 'id' is not null then
    select is_active into v_active from public.payment_instructions where id = v_id and workspace_id = v_ws for update;
    if v_active is null then perform public.raise_code('not_found', 'Payment instruction not found.'); end if;
  end if;
  if char_length(v_receipt) not between 1 and 60 then e := e || '{"receiptName":"invalid"}'; end if;
  if v_number !~ '^[0-9]{5,20}$' then e := e || '{"accountNumber":"invalid"}'; end if;
  if char_length(v_name) not between 1 and 80 then e := e || '{"accountName":"invalid"}'; end if;
  if e = '{}' and coalesce(v_active, true) and exists (
       select 1 from public.payment_instructions o
        where o.workspace_id = v_ws and o.is_active and o.id is distinct from v_id
          and lower(o.receipt_name) = lower(v_receipt) and o.account_number = v_number) then
    e := '{"accountNumber":"duplicate"}';
  end if;
  if e <> '{}' then perform public.raise_code('payment_invalid', e::text); end if;

  if v_id is null then
    insert into public.payment_instructions (workspace_id, receipt_name, account_number, account_name, created_by)
    values (v_ws, v_receipt, v_number, v_name, auth.uid())
    returning * into v_row;
  else
    update public.payment_instructions
       set receipt_name = v_receipt, account_number = v_number, account_name = v_name,
           updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')
     where id = v_id and workspace_id = v_ws
    returning * into v_row;
    -- Bookings still to be invoiced follow the edit; each is a new version (a form open on one sees a conflict).
    -- Locked in id order, like every other booking write, so two edits never deadlock.
    perform 1 from public.bookings b
      where b.payment_instruction_id = v_id and b.workspace_id = v_ws and b.canceled_at is null
        and not exists (select 1 from public.invoices i where i.booking_id = b.id and i.voided_at is null)
      order by b.id for update;
    update public.bookings b
       set payment_instruction = public.payment_instruction_snapshot(v_row),
           updated_at = greatest(clock_timestamp(), b.updated_at + interval '1 millisecond')
     where b.payment_instruction_id = v_id and b.workspace_id = v_ws and b.canceled_at is null
       and not exists (select 1 from public.invoices i where i.booking_id = b.id and i.voided_at is null)
       and b.payment_instruction is distinct from public.payment_instruction_snapshot(v_row);
    get diagnostics v_updated = row_count;
  end if;
  return public.payment_instruction_row(v_row) || jsonb_build_object('updatedBookings', v_updated);
end;
$$;

-- ─── set_payment_instruction_active (admin): On / Off. Off never touches a booking ──────────────
create function public.set_payment_instruction_active(p_id uuid, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws uuid := public.current_workspace_id();
  v_row public.payment_instructions;
begin
  perform public.require_admin();
  select * into v_row from public.payment_instructions where id = p_id and workspace_id = v_ws for update;
  if v_row.id is null then perform public.raise_code('not_found', 'Payment instruction not found.'); end if;
  if p_active is null then perform public.raise_code('payment_invalid', '{"isActive":"invalid"}'); end if;
  if v_row.is_active = p_active then return public.payment_instruction_row(v_row); end if;
  if p_active and exists (
       select 1 from public.payment_instructions o
        where o.workspace_id = v_ws and o.is_active and o.id <> v_row.id
          and lower(o.receipt_name) = lower(v_row.receipt_name) and o.account_number = v_row.account_number) then
    perform public.raise_code('duplicate', 'Another instruction that is On has this bank and account number.');
  end if;
  update public.payment_instructions
     set is_active = p_active, updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')
   where id = v_row.id
  returning * into v_row;
  return public.payment_instruction_row(v_row);
end;
$$;

-- ─── update_default_payment (the Ready step): adds the account to the library ───────────────────
-- Same input and result as 021. An On instruction with this bank + number gets the new name; otherwise a new one.
create or replace function public.update_default_payment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws uuid := public.current_workspace_id();
  v jsonb := jsonb_build_object('receiptName', btrim(coalesce(p ->> 'receiptName', '')),
                                'accountNumber', btrim(coalesce(p ->> 'accountNumber', '')),
                                'accountName', btrim(coalesce(p ->> 'accountName', '')));
  v_id uuid;
begin
  perform public.require_admin();
  if not public.is_payment_instruction(v) then perform public.raise_code('payment_invalid', 'Enter the bank, account number and account name.'); end if;
  select id into v_id from public.payment_instructions
   where workspace_id = v_ws and is_active and lower(receipt_name) = lower(v ->> 'receiptName') and account_number = v ->> 'accountNumber';
  perform public.save_payment_instruction(v || case when v_id is null then '{}'::jsonb else jsonb_build_object('id', v_id) end);
  update public.workspace_settings set default_payment = v, updated_by = auth.uid() where workspace_id = v_ws;
  return v;
end;
$$;

-- ─── Booking reads carry the id; booking writes take it ─────────────────────────────────────────

create or replace function public.booking_row(b public.bookings)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with inv as (
    select i.type, i.issued_at from public.invoices i where i.booking_id = b.id and i.voided_at is null
  )
  select jsonb_build_object(
    'id', b.id, 'ref', b.ref, 'bookingName', b.booking_name, 'clientName', b.client_name, 'clientPhone', b.client_phone,
    'packageId', b.package_id, 'packageNameSnapshot', b.package_name_snapshot, 'packagePriceSnapshot', b.package_price_snapshot,
    'bookingDate', to_char(b.booking_date, 'YYYY-MM-DD'), 'eventStart', to_char(b.event_start, 'HH24:MI'), 'location', b.location, 'notes', b.notes,
    'terms', b.terms, 'paymentInstruction', b.payment_instruction, 'paymentInstructionId', b.payment_instruction_id,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', it.id, 'name', it.name, 'price', it.price, 'qty', it.qty) order by it.position, it.id)
                         from public.booking_items it where it.booking_id = b.id), '[]'),
    'crewIds', coalesce((select jsonb_agg(bc.crew_id order by bc.position, bc.crew_id) from public.booking_crew bc where bc.booking_id = b.id), '[]'),
    'total', b.total, 'totalPaid', b.total_paid, 'status', b.status,
    'canceledAt', case when b.canceled_at is null then null else public.iso_utc(b.canceled_at) end,
    'canceledBy', case when b.canceled_at is null then null else public.staff_name(b.canceled_by) end,
    'cancelReason', b.cancel_reason,
    'createdBy', public.staff_name(b.created_by),
    'createdAt', public.iso_utc(b.created_at), 'updatedAt', public.iso_utc(b.updated_at),
    'remaining', b.total - b.total_paid,
    'latestInvoiceType', (select type from inv order by issued_at desc limit 1),
    -- Set insertion order over newest-first invoices, like [...new Set(inv.map(type))].
    'invoiceTypes', coalesce((select jsonb_agg(t.type order by t.first_seen desc)
                                from (select type, max(issued_at) as first_seen from inv group by type) t), '[]'),
    'invoiceCount', (select count(*)::int from inv));
$$;

create or replace function public.filter_bookings(q jsonb)
returns setof jsonb
language sql
stable
set search_path = ''
as $$
  with o as (select id, n from public.ordered_booking_ids(q)),
  it as (
    select i.booking_id, jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price', i.price, 'qty', i.qty) order by i.position, i.id) as j
      from public.booking_items i join o on o.id = i.booking_id group by i.booking_id
  ),
  cr as (
    select c.booking_id, jsonb_agg(c.crew_id order by c.position, c.crew_id) as j
      from public.booking_crew c join o on o.id = c.booking_id group by c.booking_id
  ),
  iv as (
    select v.booking_id, v.type, max(v.issued_at) as last_at, count(*) as cnt
      from public.invoices v join o on o.id = v.booking_id where v.voided_at is null group by v.booking_id, v.type
  ),
  ivs as (
    select booking_id, sum(cnt)::int as cnt, (array_agg(type order by last_at desc))[1] as latest,
           jsonb_agg(type order by last_at desc) as types
      from iv group by booking_id
  )
  select jsonb_build_object(
    'id', b.id, 'ref', b.ref, 'bookingName', b.booking_name, 'clientName', b.client_name, 'clientPhone', b.client_phone,
    'packageId', b.package_id, 'packageNameSnapshot', b.package_name_snapshot, 'packagePriceSnapshot', b.package_price_snapshot,
    'bookingDate', to_char(b.booking_date, 'YYYY-MM-DD'), 'eventStart', to_char(b.event_start, 'HH24:MI'), 'location', b.location, 'notes', b.notes,
    'terms', b.terms, 'paymentInstruction', b.payment_instruction, 'paymentInstructionId', b.payment_instruction_id,
    'items', coalesce(it.j, '[]'),
    'crewIds', coalesce(cr.j, '[]'),
    'total', b.total, 'totalPaid', b.total_paid, 'status', b.status,
    'canceledAt', case when b.canceled_at is null then null else public.iso_utc(b.canceled_at) end,
    'canceledBy', case when b.canceled_at is null then null else coalesce(px.display_name, '') end,
    'cancelReason', b.cancel_reason,
    'createdBy', coalesce(pc.display_name, ''),
    'createdAt', public.iso_utc(b.created_at), 'updatedAt', public.iso_utc(b.updated_at),
    'remaining', b.total - b.total_paid,
    'latestInvoiceType', ivs.latest,
    'invoiceTypes', coalesce(ivs.types, '[]'),
    'invoiceCount', coalesce(ivs.cnt, 0))
  from o
  join public.bookings b on b.id = o.id
  left join it on it.booking_id = b.id
  left join cr on cr.booking_id = b.id
  left join ivs on ivs.booking_id = b.id
  left join public.profiles pc on pc.id = b.created_by
  left join public.profiles px on px.id = b.canceled_by
  order by o.n;
$$;

CREATE OR REPLACE FUNCTION public.booking_errors(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_ws uuid := public.current_workspace_id();
  e jsonb := '{}';
  v_existing public.bookings;
  v_pkg public.packages;
  v_name text := btrim(coalesce(p ->> 'clientName', ''));
  v_phone text := coalesce(p ->> 'clientPhone', '');
  v_item jsonb;
  v_ie jsonb;
  v_i int := 0;
  v_items_err jsonb := '{}';
  v_items_total bigint := 0;
  v_price bigint;
  v_qty bigint;
  v_total bigint;
  v_pi public.payment_instructions;
begin
  if public.try_uuid(p ->> 'id') is not null then
    select * into v_existing from public.bookings where id = public.try_uuid(p ->> 'id') and workspace_id = v_ws;
  end if;
  if v_existing.canceled_at is not null then e := e || '{"booking":"canceled"}';
  -- P7 optimistic concurrency: the form sends the updatedAt it loaded; someone else saved since → conflict.
  elsif v_existing.id is not null and nullif(p ->> 'expectedUpdatedAt', '') is not null
        and public.iso_utc(v_existing.updated_at) <> p ->> 'expectedUpdatedAt' then
    e := e || '{"booking":"conflict"}';
  end if;

  if v_name = '' then e := e || '{"clientName":"required"}';
  elsif char_length(v_name) < 2 or char_length(v_name) > 80 then e := e || '{"clientName":"length"}';
  end if;

  if btrim(v_phone) = '' then e := e || '{"clientPhone":"required"}';
  elsif public.normalize_phone(v_phone) is null then e := e || '{"clientPhone":"invalid"}';
  end if;

  if public.try_uuid(p ->> 'packageId') is not null then
    select * into v_pkg from public.packages where id = public.try_uuid(p ->> 'packageId') and workspace_id = v_ws;
  end if;
  if v_pkg.id is null then e := e || '{"packageId":"required"}';
  elsif not v_pkg.is_active and v_existing.package_id is distinct from v_pkg.id then
    e := e || '{"packageId":"archived"}'; -- rule 13: a newly picked archived package
  end if;

  if p ->> 'bookingDate' is null or p ->> 'bookingDate' = '' then e := e || '{"bookingDate":"required"}';
  elsif public.try_date(p ->> 'bookingDate') is null then
    e := e || '{"bookingDate":"invalid"}';
  end if;

  if char_length(coalesce(p ->> 'terms', '')) > 255 then e := e || '{"terms":"too_long"}'; end if;

  -- Event details (2026-11-21): all optional. eventStart "HH:MM" (24 h) or empty / null.
  if nullif(p ->> 'eventStart', '') is not null and (p ->> 'eventStart') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    e := e || '{"eventStart":"invalid"}';
  end if;
  if char_length(coalesce(p ->> 'location', '')) > 255 then e := e || '{"location":"too_long"}'; end if;
  if char_length(coalesce(p ->> 'notes', '')) > 255 then e := e || '{"notes":"too_long"}'; end if;

  -- Payment instruction (023): picked from the workspace's library by id. A new booking needs one; an edit that sends
  -- none keeps its own. An Off one is never newly picked, only kept by the booking that already has it (D14).
  if public.try_uuid(p ->> 'paymentInstructionId') is not null then
    select * into v_pi from public.payment_instructions where id = public.try_uuid(p ->> 'paymentInstructionId') and workspace_id = v_ws;
  end if;
  if v_pi.id is null then
    if v_existing.id is null or nullif(p ->> 'paymentInstructionId', '') is not null then
      e := e || '{"paymentInstructionId":"required"}';
    end if;
  elsif not v_pi.is_active and v_existing.payment_instruction_id is distinct from v_pi.id then
    e := e || '{"paymentInstructionId":"inactive"}';
  end if;

  for v_item in select value from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
    v_ie := '{}';
    if btrim(coalesce(v_item ->> 'name', '')) = '' then v_ie := v_ie || '{"name":"required"}'; end if;
    if v_item -> 'price' is null or jsonb_typeof(v_item -> 'price') = 'null' then v_ie := v_ie || '{"price":"required"}';
    else
      v_price := public.json_money(v_item -> 'price');
      if v_price is null then v_ie := v_ie || '{"price":"invalid"}'; end if;
    end if;
    if v_item -> 'qty' is null or jsonb_typeof(v_item -> 'qty') = 'null' then v_ie := v_ie || '{"qty":"required"}';
    else
      v_qty := public.json_money(v_item -> 'qty');
      if v_qty is null or v_qty < 1 or v_qty > 999 then v_ie := v_ie || '{"qty":"invalid"}'; end if;
    end if;
    if v_ie <> '{}' then v_items_err := v_items_err || jsonb_build_object(v_i::text, v_ie);
    else v_items_total := v_items_total + v_price * v_qty;
    end if;
    v_i := v_i + 1;
  end loop;
  if v_items_err <> '{}' then e := e || jsonb_build_object('items', v_items_err); end if;

  -- Rule 10: an edit may not drop the total below what's paid (checked only when the items are valid).
  if v_existing.id is not null and v_pkg.id is not null and v_items_err = '{}' then
    v_total := case when v_existing.package_id = v_pkg.id then v_existing.package_price_snapshot else v_pkg.price end + v_items_total;
    if v_total < v_existing.total_paid then
      e := e || jsonb_build_object('total', 'below_paid', 'minimumTotal', v_existing.total_paid);
    end if;
  end if;
  return e;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_booking_tx(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_ws uuid := public.current_workspace_id();
  v_id uuid := public.try_uuid(p ->> 'id');
  v_existing public.bookings;
  v_pkg public.packages;
  v_name text := btrim(p ->> 'clientName');
  v_pay jsonb;
  v_pi public.payment_instructions;
  v_repick boolean;
  v_old_items uuid[];
begin
  select * into v_pkg from public.packages where id = public.try_uuid(p ->> 'packageId') and workspace_id = v_ws;
  if v_id is not null then
    select * into v_existing from public.bookings where id = v_id and workspace_id = v_ws for update;
    if v_existing.id is null then perform public.raise_code('not_found', 'Booking not found.'); end if;
    -- Re-check under the row lock: a cancel or save that committed between booking_errors() and this lock.
    if v_existing.canceled_at is not null then
      perform public.raise_code('booking_invalid', '{"booking":"canceled"}');
    end if;
    if nullif(p ->> 'expectedUpdatedAt', '') is not null and public.iso_utc(v_existing.updated_at) <> p ->> 'expectedUpdatedAt' then
      perform public.raise_code('booking_invalid', '{"booking":"conflict"}');
    end if;
  end if;
  v_repick := v_existing.id is null or v_existing.package_id <> v_pkg.id; -- snapshot only on (re)pick (US-0)
  -- The snapshot is built here from the library, never taken from the client (023). It changes only when another
  -- instruction is picked, or when the form asks for the latest details of the same one ("Use latest").
  select * into v_pi from public.payment_instructions where id = public.try_uuid(p ->> 'paymentInstructionId') and workspace_id = v_ws;
  if v_pi.id is not null and (v_existing.id is null or v_existing.payment_instruction_id is distinct from v_pi.id
                              or p ->> 'refreshPayment' = 'true') then
    v_pay := public.payment_instruction_snapshot(v_pi);
  end if;

  if v_existing.id is null then
    insert into public.bookings (workspace_id, client_name, client_phone, booking_name, package_id, package_name_snapshot, package_price_snapshot,
                                 booking_date, event_start, location, notes, terms, payment_instruction, payment_instruction_id, created_by)
    values (v_ws, v_name, public.normalize_phone(p ->> 'clientPhone'),
            coalesce(nullif(btrim(coalesce(p ->> 'bookingName', '')), ''), v_name || ' · ' || v_pkg.name),
            v_pkg.id, v_pkg.name, v_pkg.price, (p ->> 'bookingDate')::date,
            nullif(p ->> 'eventStart', '')::time, btrim(coalesce(p ->> 'location', '')), btrim(coalesce(p ->> 'notes', '')),
            coalesce(p ->> 'terms', ''),
            v_pay, v_pi.id,
            auth.uid())
    returning id into v_id;

    insert into public.booking_items (workspace_id, booking_id, name, price, qty, position)
    select v_ws, v_id, btrim(it ->> 'name'), (it ->> 'price')::bigint, (it ->> 'qty')::int, (ord - 1)::int
      from jsonb_array_elements(coalesce(p -> 'items', '[]')) with ordinality as x(it, ord);
  else
    -- Order matters: bookings_total_covers_paid is checked after every statement, so the total may never dip
    -- below what's paid on the way. New items first (total only rises), then the booking row (a cheaper
    -- package lowers it), then the old items (down to the final total, which booking_errors() checked).
    select coalesce(array_agg(id), '{}') into v_old_items from public.booking_items where booking_id = v_id;
    insert into public.booking_items (workspace_id, booking_id, name, price, qty, position)
    select v_ws, v_id, btrim(it ->> 'name'), (it ->> 'price')::bigint, (it ->> 'qty')::int, (ord - 1)::int
      from jsonb_array_elements(coalesce(p -> 'items', '[]')) with ordinality as x(it, ord);

    update public.bookings set
      client_name = v_name,
      client_phone = public.normalize_phone(p ->> 'clientPhone'),
      booking_name = coalesce(nullif(btrim(coalesce(p ->> 'bookingName', '')), ''), v_name || ' · ' || v_pkg.name),
      package_id = v_pkg.id,
      package_name_snapshot = case when v_repick then v_pkg.name else package_name_snapshot end,
      package_price_snapshot = case when v_repick then v_pkg.price else package_price_snapshot end,
      booking_date = (p ->> 'bookingDate')::date,
      event_start = nullif(p ->> 'eventStart', '')::time,
      location = btrim(coalesce(p ->> 'location', '')),
      notes = btrim(coalesce(p ->> 'notes', '')),
      terms = coalesce(p ->> 'terms', ''),
      payment_instruction = coalesce(v_pay, payment_instruction),
      payment_instruction_id = coalesce(v_pi.id, payment_instruction_id),
      -- Every save is a new version, including items- or crew-only edits that change no booking column
      -- (P7 review #1); always ≥ 1 ms past the previous one, the precision versions are compared at (P8 review #10).
      updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')
    where id = v_id and workspace_id = v_ws;

    delete from public.booking_items where id = any (v_old_items);
  end if;


  -- Replace crew.
  delete from public.booking_crew where booking_id = v_id;
  insert into public.booking_crew (workspace_id, booking_id, crew_id, position)
  select v_ws, v_id, c.id, (min(x.ord) - 1)::int
    from jsonb_array_elements_text(coalesce(p -> 'crewIds', '[]')) with ordinality as x(cid, ord)
    join public.crew c on c.id::text = x.cid and c.workspace_id = v_ws   -- unknown crew ids are dropped, duplicates collapse (prototype)
   group by c.id;

  return v_id;
end;
$function$;

-- ─── Backfill ───────────────────────────────────────────────────────────────────────────────────
-- 1. Each workspace's default account (On). 2. Every other account a booking uses, newest use first: On unless an On
-- one already has its bank + number, then Off. 3. Link each unlinked booking to the instruction with exactly its
-- details. Safe to run again: nothing is added twice and a linked booking is left alone. Owner only (tests call it).
create function public.backfill_payment_instructions()
returns void
language plpgsql
set search_path = ''
as $$
declare r record;
begin
  for r in
    select 0 as pass, s.workspace_id, btrim(s.default_payment ->> 'receiptName') as receipt, s.default_payment ->> 'accountNumber' as num,
           btrim(s.default_payment ->> 'accountName') as acc, '2000-01-01T00:00:00Z'::timestamptz as last_used
      from public.workspace_settings s where s.default_payment is not null
    union all
    select 1, b.workspace_id, btrim(b.payment_instruction ->> 'receiptName'), b.payment_instruction ->> 'accountNumber',
           btrim(b.payment_instruction ->> 'accountName'), max(b.updated_at)
      from public.bookings b where b.payment_instruction_id is null
     group by 2, 3, 4, 5
     order by 1, 6 desc
  loop
    continue when exists (select 1 from public.payment_instructions o where o.workspace_id = r.workspace_id
                             and o.receipt_name = r.receipt and o.account_number = r.num and o.account_name = r.acc);
    insert into public.payment_instructions (workspace_id, receipt_name, account_number, account_name, is_active, created_at, updated_at)
    values (r.workspace_id, r.receipt, r.num, r.acc,
            not exists (select 1 from public.payment_instructions o where o.workspace_id = r.workspace_id and o.is_active
                           and lower(o.receipt_name) = lower(r.receipt) and o.account_number = r.num),
            r.last_used, greatest(r.last_used, now()));
  end loop;

  -- updated_at untouched: linking isn't an edit, and open forms keep their version. bookings_derive would bump it
  -- (any stored field changing is an edit to it), and nothing it derives changes here, so it's off for this one update.
  alter table public.bookings disable trigger bookings_derive;
  update public.bookings b
     set payment_instruction_id = (
           select o.id from public.payment_instructions o
            where o.workspace_id = b.workspace_id and o.receipt_name = btrim(b.payment_instruction ->> 'receiptName')
              and o.account_number = b.payment_instruction ->> 'accountNumber' and o.account_name = btrim(b.payment_instruction ->> 'accountName')
            order by o.is_active desc, o.created_at limit 1)
   where b.payment_instruction_id is null;
  alter table public.bookings enable trigger bookings_derive;
end;
$$;
revoke execute on function public.backfill_payment_instructions() from public, anon, authenticated;
select public.backfill_payment_instructions();

-- ─── Access ─────────────────────────────────────────────────────────────────────────────────────
revoke execute on function public.payment_instruction_snapshot(public.payment_instructions) from public, anon;
revoke execute on function public.payment_instruction_row(public.payment_instructions) from public, anon;
revoke execute on function public.list_payment_instructions(text, text) from public, anon;
revoke execute on function public.save_payment_instruction(jsonb) from public, anon;
revoke execute on function public.set_payment_instruction_active(uuid, boolean) from public, anon;
grant execute on function public.payment_instruction_snapshot(public.payment_instructions) to authenticated;
grant execute on function public.payment_instruction_row(public.payment_instructions) to authenticated;
grant execute on function public.list_payment_instructions(text, text) to authenticated;
grant execute on function public.save_payment_instruction(jsonb) to authenticated;
grant execute on function public.set_payment_instruction_active(uuid, boolean) to authenticated;
