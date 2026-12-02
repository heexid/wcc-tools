-- 020 · KPIs follow the month open in the calendar: Outstanding balance counts only the Partially paid bookings
-- dated in that month (seed: Oct 2.250.000 · 5, Nov 42.500.000 · 8, Dec 4.000.000 · 1 = Figma's 48.750.000).
-- Read as the table owner (the seed's single workspace); workspace isolation is covered by 018.
begin;
select plan(8);

select is((public.get_kpis('2026-11') ->> 'outstanding')::bigint, 42500000::bigint, 'Nov outstanding');
select is((public.get_kpis('2026-11') ->> 'outstandingCount')::int, 8, 'Nov outstanding count');
select is((public.get_kpis('2026-10') ->> 'outstanding')::bigint, 2250000::bigint, 'Oct outstanding');
select is((public.get_kpis('2026-12') ->> 'outstanding')::bigint, 4000000::bigint, 'Dec outstanding');
select is((public.get_kpis('2026-12') ->> 'outstandingCount')::int, 1, 'Dec outstanding count');
select is((public.get_kpis('2027-01') ->> 'outstanding')::bigint, 0::bigint, 'a month with no bookings: 0');
select is((select sum((public.get_kpis(m) ->> 'outstanding')::bigint) from unnest(array['2026-10', '2026-11', '2026-12']) m),
          48750000::numeric, 'the months add up to the old all-months total');
select ok(has_function_privilege('authenticated', 'public.get_kpis(text)', 'execute'), 'authenticated may still call get_kpis');

select * from finish();
rollback;
