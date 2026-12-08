/** Display formats. Every number shown comes from a published edition. */

/** The paper's public address, for citations, the feed and posts, whatever host a page was read on. */
export const SITE_URL = "https://longtailtimes.inceptyon.io";

// Formatted by hand: Intl output differs between Node and workerd.
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-03" -> "3 December 2026" */
export function shortDate(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "2026-12-03" -> "3 December" */
export const dayMonth = (day: string) => shortDate(day).replace(/ \d{4}$/, "");

/** "2026-12-03" -> "3 Dec" */
export const dayMon = (day: string) => dayMonth(day).replace(/^(\d+ \w{3})\w*$/, "$1");

/** "2026-12-04" -> "Friday 4 December 2026" */
export const longDate = (day: string) => `${DAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${shortDate(day)}`;

/** "2026-12-03T02:47:40Z" -> "02:47" */
export const hm = (iso: string) => iso.slice(11, 16);

/** "2026-12-03T02:47:40Z" -> "02:47:40" */
export const hms = (iso: string) => iso.slice(11, 19);

export const n = (x: number) => x.toLocaleString("en-US");

/** 0.6228 -> "62.3%" */
export const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

const plural = (x: number, word: string) => `${x} ${word}${x === 1 ? "" : "s"}`;

/** Seconds -> "12 hours 10 minutes", rounded to the minute. */
export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "under a minute";
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && plural(h, "hour"), m && plural(m, "minute")].filter(Boolean).join(" ");
}

/** Seconds -> "18h 39m", rounded to the minute. */
export function shortDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "under a minute";
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
}

