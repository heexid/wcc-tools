-- 020 · KPIs follow the month open in the calendar: Outstanding balance counts only Partially paid bookings
-- whose booking date is in p_ym (was: every Partially paid booking). Everything else as in 004.
-- Read-only function, same signature: grants and RLS (security invoker) carry over; safe on live data.
create or replace function public.get_kpis(p_ym text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with m as (
    select p_ym as cur,
           to_char(to_date(p_ym || '-01', 'YYYY-MM-DD') - interval '1 month', 'YYYY-MM') as prev
  ),
  live as (select * from public.bookings where canceled_at is null),
  partial as (select live.* from live, m where status = 'partially_paid' and to_char(booking_date, 'YYYY-MM') = m.cur),
  inv as (select amount, to_char(issued_at at time zone 'Asia/Jakarta', 'YYYY-MM') as ym from public.invoices where voided_at is null)
  select jsonb_build_object(
    'bookingsThisMonth', (select count(*)::int from live, m where to_char(booking_date, 'YYYY-MM') = m.cur),
    'bookingsPrevMonth', (select count(*)::int from live, m where to_char(booking_date, 'YYYY-MM') = m.prev),
    'outstanding', (select coalesce(sum(total - total_paid), 0) from partial),
    'outstandingCount', (select count(*)::int from partial),
    'collectedThisMonth', (select coalesce(sum(amount), 0) from inv, m where inv.ym = m.cur),
    'collectedPrevMonth', (select coalesce(sum(amount), 0) from inv, m where inv.ym = m.prev))
  from m;
$$;
