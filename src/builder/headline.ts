/** Headline template (PRD pipeline step 7). No model in P0. */
import { commas } from "./py.ts";

export const TEMPLATE = "{count} tokens named for {theme} launched in {window}.";

/** Minutes from the first launch to the last, rounded up, at least 1. */
export function windowMinutes(first: Date, last: Date): number {
  return Math.max(1, Math.ceil((last.getTime() - first.getTime()) / 1000 / 60));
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
