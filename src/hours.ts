// Opening hours. All times are Addis Ababa time (UTC+3, no daylight saving), in 24-hour minutes from midnight.
// A shop with no hours is open all day; closed days are weekday digits, 0 = Sunday … 6 = Saturday.
// Hours may run past midnight (18:00–02:00): the part after midnight belongs to the day it started on.
import { UserError } from "./errors.js";
import { LOCALE, type Lang, type T } from "./i18n/index.js";

export interface Hours {
  open_min: number | null;
  close_min: number | null;
  closed_days: string;
}

const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;
/** Weekdays in the order shown to owners: Monday first. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

/** Day of the week (0 = Sunday), minute of the day and the UTC time of local midnight, in Addis Ababa. */
function addis(now: number): { day: number; min: number; midnight: number } {
  const local = now + ADDIS_OFFSET_MS;
  const localMidnight = Math.floor(local / DAY_MS) * DAY_MS;
  return {
    day: new Date(localMidnight).getUTCDay(),
    min: Math.floor((local - localMidnight) / MIN_MS),
    midnight: localMidnight - ADDIS_OFFSET_MS,
  };
}

function closedOn(h: Hours, day: number): boolean {
  return h.closed_days.includes(String(day));
}

/** True if the shop set hours or closed days at all. */
export function hasHours(h: Hours): boolean {
  return h.open_min !== null || h.closed_days !== "";
}

/** True if a customer may order now (the operator's on/off switch is checked separately). */
export function isOpenAt(h: Hours, now = Date.now()): boolean {
  const { day, min } = addis(now);
  if (h.open_min === null || h.close_min === null) return !closedOn(h, day);
  const open = h.open_min;
  const close = h.close_min;
  if (open < close) return !closedOn(h, day) && min >= open && min < close;
  // Past midnight: open from `open` until midnight, and from midnight until `close` on the next day.
  if (min >= open) return !closedOn(h, day);
  if (min < close) return !closedOn(h, (day + 6) % 7);
  return false;
}

/** When the shop opens next (UTC ms), or undefined if it is open now or never opens. */
export function nextOpening(h: Hours, now = Date.now()): number | undefined {
  if (isOpenAt(h, now)) return undefined;
  const { day, midnight } = addis(now);
  for (let k = 0; k <= 7; k++) {
    if (closedOn(h, (day + k) % 7)) continue;
    const at = midnight + k * DAY_MS + (h.open_min ?? 0) * MIN_MS;
    if (at > now) return at;
  }
  return undefined;
}

/** "08:00" */
export function formatMin(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** A weekday name in the user's language (0 = Sunday). */
export function dayName(lang: Lang, day: number, style: "long" | "short" = "long"): string {
  // 4 January 2026 was a Sunday.
  return new Date(Date.UTC(2026, 0, 4 + day)).toLocaleString(LOCALE[lang], { weekday: style, timeZone: "UTC" });
}

/** "08:00–20:00" or "all day". */
export function hoursText(t: T, h: Hours): string {
  if (h.open_min === null || h.close_min === null) return t("hours_all_day");
  return `${formatMin(h.open_min)}–${formatMin(h.close_min)}`;
}

/** "Sunday, Saturday" or "none", Monday first. */
export function closedDaysText(t: T, h: Hours): string {
  const days = WEEK.filter((d) => closedOn(h, d)).map((d) => dayName(t.lang, d));
  return days.length > 0 ? days.join(", ") : t("hours_no_closed_days");
}

/** "today at 08:00", "tomorrow at 08:00" or "on Monday at 08:00". */
export function whenText(t: T, at: number, now = Date.now()): string {
  const days = Math.round((addis(at).midnight - addis(now).midnight) / DAY_MS);
  const time = formatMin(addis(at).min);
  if (days === 0) return t("when_today", { time });
  if (days === 1) return t("when_tomorrow", { time });
  return t("when_day", { day: dayName(t.lang, addis(at).day), time });
}

/** The closed-days string with one day switched (kept sorted). */
export function toggleDay(closedDays: string, day: number): string {
  const set = new Set(closedDays.split("").filter(Boolean));
  const d = String(day);
  if (set.has(d)) set.delete(d);
  else set.add(d);
  return [...set].sort().join("");
}

/**
 * Parses opening hours typed by the owner: "8:00-20:00", "8-20", "08.30 – 21:00", "18:00-02:00".
 * "-" means open all day (returns null).
 */
export function parseHours(input: string): { open: number; close: number } | null {
  const clean = input.trim().toLowerCase();
  if (clean === "-" || clean === "24h" || clean === "always") return null;
  const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*[-–—to]+\s*(\d{1,2})(?:[:.](\d{2}))?$/.exec(clean);
  if (!m) throw new UserError("err_hours");
  const toMin = (h: string, mm = "0") => {
    const hour = Number(h);
    const minute = Number(mm);
    if (hour > 24 || minute > 59 || (hour === 24 && minute > 0)) throw new UserError("err_hours");
    return (hour % 24) * 60 + minute;
  };
  const open = toMin(m[1], m[2]);
  const close = toMin(m[3], m[4]);
  if (open === close) throw new UserError("err_hours");
  return { open, close };
}
