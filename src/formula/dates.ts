// Excel 1900 date serials, including the 1900 leap-year bug: serial 60 is
// the nonexistent 1900-02-29, serial 1 is 1900-01-01, serial 61 is 1900-03-01.

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
/** 9999-12-31. */
export const MAX_SERIAL = 2_958_465;

/** Serial for year/month/day; month and day may overflow or underflow, as in DATE(). */
export function toSerial(y: number, m: number, d: number): number {
  const yy = y + Math.floor((m - 1) / 12);
  const mm = (((m - 1) % 12) + 12) % 12;
  const first = new Date(EPOCH);
  first.setUTCFullYear(yy, mm, 1);
  let s = Math.round((first.getTime() - EPOCH) / DAY);
  if (s < 61) s -= 1; // before 1900-03-01, Excel counts the fake Feb 29
  return s + d - 1;
}

/** Year, month (1-12) and day of a serial (fraction ignored). */
export function fromSerial(serial: number): [number, number, number] {
  const s = Math.floor(serial);
  if (s === 60) return [1900, 2, 29];
  if (s === 0) return [1900, 1, 0];
  const d = new Date(EPOCH + (s < 60 ? s + 1 : s) * DAY);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

/** Serial of a local date-time, with the time of day as a fraction. */
export function dateToSerial(date: Date, withTime: boolean): number {
  const s = toSerial(date.getFullYear(), date.getMonth() + 1, date.getDate());
  if (!withTime) return s;
  const secs =
    date.getHours() * 3600 +
    date.getMinutes() * 60 +
    date.getSeconds() +
    date.getMilliseconds() / 1000;
  return s + secs / 86_400;
}
