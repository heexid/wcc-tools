-- 022 · Invoice PDFs are rendered in the browser on every download and never stored (decided 2026-12-07).
-- An issued invoice's PDF must not change when the business information changes later: only invoices issued after a
-- change carry the new details. The snapshot already froze name / address / phone / email; this adds the logo's
-- Storage path (branding/<workspace id>/logo/<hash>.<ext>, or null for "no logo").
--
-- Invoices issued before 022 have no "logo" key in snapshot.business. The app reads that as "issued before the
-- business was frozen" and prints the CURRENT business block (logo, name, address, phone, email) for them.
--
-- The only change to create_invoice_tx below is the 'logo' key. Nothing else (invoices, the `invoices` bucket,
-- pdf_path) changes here: the bucket's files are emptied by hand after the app stops using it.

CREATE OR REPLACE FUNCTION public.create_invoice_tx(p_booking_id uuid, p_type text, p_dp_method text, p_dp_value numeric, p_amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_ws uuid := public.current_workspace_id();
  b public.bookings;
  v_count int;
  v_amount bigint;
  v_number text;
  v_year int := public.studio_year();
  v_now timestamptz := now();
  v_actor text;
  v_snapshot jsonb;
  v_id uuid;
begin
  -- Row lock: a second create_invoice on the same booking waits here, then sees the first one's invoice.
  select * into b from public.bookings where id = p_booking_id and workspace_id = v_ws for update;
  if b.id is null then perform public.raise_code('not_found', 'Booking not found.'); end if;
  select count(*) into v_count from public.invoices where booking_id = b.id and voided_at is null;

  v_amount := public.invoice_amount(b.total, b.total_paid, v_count, b.canceled_at is not null,
                                    p_type, p_dp_method, p_dp_value, p_amount);

  -- Never reuse a taken number (a seed / import may hold one above the counter).
  loop
    v_number := public.next_invoice_number(v_ws, v_year);
    exit when not exists (select 1 from public.invoices where workspace_id = v_ws and number = v_number);
  end loop;

  select coalesce((select display_name from public.profiles where id = auth.uid()), 'System') into v_actor;

  -- Same shape and key names as the prototype's InvoiceSnapshot (app/src/lib/data/types.ts).
  select jsonb_build_object(
      'invoiceNumber', v_number,
      'issuedAt', public.iso_utc(v_now),
      'business', jsonb_build_object('name', s.business_name, 'address', s.business_address, 'phone', s.business_phone, 'email', s.business_email,
                                   'logo', s.business_logo_path),
      'booking', jsonb_build_object(
        'ref', b.ref,
        'bookingName', b.booking_name,
        'clientName', b.client_name,
        'clientPhone', b.client_phone,
        'bookingDate', to_char(b.booking_date, 'YYYY-MM-DD'),
        'packageName', b.package_name_snapshot,
        'packagePrice', b.package_price_snapshot,
        'packageSummary', coalesce((select pk.summary from public.packages pk where pk.id = b.package_id), ''),
        'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'price', i.price, 'qty', i.qty, 'subtotal', i.price * i.qty) order by i.position)
                             from public.booking_items i where i.booking_id = b.id), '[]'),
        'eventStart', to_char(b.event_start, 'HH24:MI'),
        'location', b.location,
        'notes', b.notes,
        'terms', b.terms,
        'paymentInstruction', b.payment_instruction),
      'total', b.total,
      'type', p_type,
      'dpMethod', case when p_type = 'dp' then p_dp_method end,
      'dpPercentage', case when p_type = 'dp' and p_dp_method = 'percentage' then p_dp_value end,
      'amount', v_amount,
      'paidBefore', b.total_paid,
      'paidAfter', b.total_paid + v_amount,
      'remainingAfter', b.total - b.total_paid - v_amount,
      'createdBy', v_actor)
    into v_snapshot
    from (select 1) one left join lateral (select * from public.workspace_settings where workspace_id = v_ws) s on true;

  insert into public.invoices (workspace_id, booking_id, number, type, dp_method, dp_percentage, amount, snapshot, snapshot_hash, issued_at, created_by)
  values (v_ws, b.id, v_number, p_type,
          case when p_type = 'dp' then p_dp_method end,
          case when p_type = 'dp' and p_dp_method = 'percentage' then p_dp_value end,
          v_amount, v_snapshot, public.snapshot_hash(v_snapshot), v_now, auth.uid())
  returning id into v_id;
  return v_id;
end;
$function$;
