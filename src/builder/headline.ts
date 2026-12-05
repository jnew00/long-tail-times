/** Headline template (PRD pipeline step 7). No model in P0. */
import { commas } from "./py.ts";

export const TEMPLATE = "{count} tokens named for {theme} launched, half within {window}.";

/** Minutes from the first launch to the last, rounded up, at least 1. */
export function windowMinutes(first: Date, last: Date): number {
  return Math.max(1, Math.ceil((last.getTime() - first.getTime()) / 1000 / 60));
}

export interface HalfWindow {
  start: Date;
  end: Date;
  minutes: number;
}

/** The shortest span that holds half of the launches, half rounded up; the earliest such
 * span when several are as short. Minutes are rounded up, at least 1. times ascending. */
export function halfWindow(times: Date[]): HalfWindow {
  const k = Math.ceil(times.length / 2);
  let at = 0;
  for (let i = 1; i + k <= times.length; i++) {
    if (times[i + k - 1].getTime() - times[i].getTime() < times[at + k - 1].getTime() - times[at].getTime()) at = i;
  }
  const [start, end] = [times[at], times[at + k - 1]];
  return { start, end, minutes: windowMinutes(start, end) };
}

export function formatWindow(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes - hours * 60;
  const parts: string[] = [];
  if (hours) parts.push(`${hours} hour${hours !== 1 ? "s" : ""}`);
  if (mins) parts.push(`${mins} minute${mins !== 1 ? "s" : ""}`);
  return parts.join(" ");
}

export function write(count: number, theme: string | null, minutes: number): string {
  const fields: Record<string, string> = { count: commas(count), theme: theme ?? "None", window: formatWindow(minutes) };
  return TEMPLATE.replace(/\{(\w+)\}/g, (_, k: string) => fields[k]);
}
