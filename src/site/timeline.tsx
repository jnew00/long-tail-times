/** A story's launches over time: a column chart in HTML and CSS, so its text never scales. */
import type { FC } from "hono/jsx";
import { n } from "./format.ts";

const STEPS = [1, 2, 5, 10, 15, 20, 30, 60]; // minutes per bar
const LABEL_EVERY = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720]; // minutes between axis labels
const MAX_BARS = 72;
const MINUTE = 60_000;

export interface Bins {
  step: number; // minutes per bar
  start: number; // ms, aligned to the step
  counts: number[];
}

/** Count launches per bar, choosing the finest step that keeps the chart to MAX_BARS bars. */
export function binLaunches(times: string[]): Bins {
  const ms = times.map((t) => Date.parse(t));
  const first = Math.min(...ms);
  const last = Math.max(...ms);
  const step = STEPS.find((m) => Math.floor(last / (m * MINUTE)) - Math.floor(first / (m * MINUTE)) + 1 <= MAX_BARS) ?? 60;
  const width = step * MINUTE;
  const start = Math.floor(first / width) * width;
  const counts = new Array<number>(Math.floor((last - start) / width) + 1).fill(0);
  for (const t of ms) counts[Math.floor((t - start) / width)]++;
  return { step, start, counts };
}

/** Clean y-axis ticks: 1, 2 or 5 times a power of ten, at most four steps. */
function ticks(max: number): number[] {
  for (let p = 1; ; p *= 10) {
    for (const m of [1, 2, 5]) {
      const step = m * p;
      if (Math.ceil(max / step) <= 4) return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
    }
  }
}

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const unit = (step: number) => (step === 1 ? "minute" : step === 60 ? "hour" : `${step} minutes`);

/** Marks inside the chart, numbered as listed; marks closer than 2% of the width share one
 * rule, labelled "1–3" or "1, 2". */
export function markGroups(marks: { at: string; label: string }[], start: number, end: number) {
  const inside = marks.map((m, i) => ({ t: Date.parse(m.at), i: i + 1, m })).filter((x) => x.t >= start && x.t <= end)
    .sort((a, b) => a.t - b.t || a.i - b.i);
  const groups: (typeof inside)[] = [];
  for (const x of inside) {
    const g = groups.at(-1);
    if (g && (x.t - g[0].t) / (end - start) < 0.02) g.push(x);
    else groups.push([x]);
  }
  return groups.map((g) => {
    const nums = g.map((x) => x.i);
    const run = nums.every((v, k) => k === 0 || v === nums[k - 1] + 1);
    return {
      at: g[0].t,
      label: nums.length === 1 ? String(nums[0]) : run ? `${nums[0]}–${nums.at(-1)}` : nums.join(", "),
      title: g.map((x) => `${clock(x.t)} UTC: ${x.m.label}`).join("\n"),
    };
  });
}

/** marks: news posting times, drawn as numbered rules when they fall inside the chart. */
export const Timeline: FC<{ times: string[]; marks?: { at: string; label: string }[] }> = ({ times, marks = [] }) => {
  const { step, start, counts } = binLaunches(times);
  const end = start + counts.length * step * MINUTE;
  const yTicks = ticks(Math.max(...counts));
  const top = yTicks.at(-1)!;
  const peak = counts.indexOf(Math.max(...counts));
  const spanMinutes = counts.length * step;
  const every = LABEL_EVERY.find((m) => spanMinutes / m <= 6) ?? 720;
  const xLabels: number[] = [];
  for (let t = Math.ceil(start / (every * MINUTE)) * every * MINUTE; t <= end; t += every * MINUTE) xLabels.push(t);
  const pct = (t: number) => `${((t - start) / (end - start)) * 100}%`;
  const range = (i: number) => `${clock(start + i * step * MINUTE)}–${clock(start + (i + 1) * step * MINUTE)} UTC`;
  return (
    <figure class="timeline">
      <figcaption>Launches per {unit(step)}, UTC</figcaption>
      <div
        class="plot"
        role="img"
        aria-label={`Launches per ${unit(step)}, UTC. The first bar starts at ${clock(start)}; there are ${n(counts.length)} bars. The most in one bar: ${n(counts[peak])}, in ${range(peak)}.`}
      >
        {yTicks.map((v) => (
          <div class="grid" style={`bottom:${(v / top) * 100}%`}><span>{n(v)}</span></div>
        ))}
        {markGroups(marks, start, end).map((g) => (
          <div class="mark" style={`left:${pct(g.at)}`} title={g.title}><span>{g.label}</span></div>
        ))}
        <div class="bars" style={`--n:${counts.length}`}>
          {counts.map((c, i) => (
            <div class="bin" title={`${range(i)}: ${n(c)} ${c === 1 ? "token" : "tokens"}`}>
              {i === peak && <span class="peak" style={`bottom:${(c / top) * 100}%`}>{n(c)}</span>}
              <div class="bar" style={`height:${(c / top) * 100}%;--i:${i}`} />
            </div>
          ))}
        </div>
      </div>
      <div class="xaxis">
        {xLabels.map((t, i) => {
          const at = (x: number) => (x - start) / (end - start);
          const last = xLabels[xLabels.length - 1];
          const cls = at(t) > 0.94 ? "end" : i === xLabels.length - 2 && at(last) > 0.94 && at(last) - at(t) < 0.2 ? "near-end" : undefined;
          return <span class={cls} style={`left:${pct(t)}`}>{clock(t)}</span>;
        })}
      </div>
    </figure>
  );
};
