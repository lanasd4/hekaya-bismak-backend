import { Transform } from 'class-transformer';

/** "true"/"false" query-string -> boolean. (enableImplicitConversion would turn "false" into true.) */
export const ToBoolean = () =>
  Transform(({ value }) => {
    if (value === 'true' || value === true || value === '1') return true;
    if (value === 'false' || value === false || value === '0') return false;
    return undefined;
  });

/** Date-only strings ("2026-12-31") as an upper bound mean "until the end of that day". */
export function endOfRange(value: string): Date {
  const d = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) d.setUTCHours(23, 59, 59, 999);
  return d;
}

/** "2026-12" for a date (UTC): the calendar-month key used by subscription_deliveries.period_month. */
export function monthKey(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Same day n months later; the 31st becomes the last day of a shorter month. */
export function addMonths(d: Date, n: number): Date {
  const r = new Date(d);
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(d.getUTCDate(), last));
  return r;
}

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 24 * 3600 * 1000);
