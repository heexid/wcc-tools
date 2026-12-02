// KPI card copy for the month open in the calendar (`ym`, YYYY-MM): "Bookings on November", "vs October".
// The year shows only when the month isn't in today's year ("Bookings on January 2027"); tooltips always name it.
import { formatMonthShortYear, formatMonthYear, type ISODate } from "@/lib/format";

const prevYm = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

export function kpiLabels(ym: string, today: ISODate) {
  const year = Number(today.slice(0, 4));
  const month = formatMonthShortYear(ym, year);
  const [y, m] = ym.split("-").map(Number);
  const full = formatMonthYear(y, m);
  return {
    bookings: `Bookings on ${month}`,
    outstanding: `Outstanding balance on ${month}`,
    collected: `Collected on ${month}`,
    vs: `vs ${formatMonthShortYear(prevYm(ym), year)}`,
    info: {
      bookings: `Bookings with a booking date in ${full}`,
      outstanding: `Remaining on Partially paid bookings dated in ${full}`,
      collected: `Sum of invoices created in ${full}`,
    },
  };
}
