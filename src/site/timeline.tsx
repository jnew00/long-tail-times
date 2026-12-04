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

export const Timeline: FC<{ times: string[] }> = ({ times }) => {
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
        aria-label={`Launches per ${unit(step)} from ${clock(start)} to ${clock(end)} UTC. Most in one ${unit(step)}: ${n(counts[peak])}, at ${range(peak)}.`}
      >
        {yTicks.map((v) => (
          <div class="grid" style={`bottom:${(v / top) * 100}%`}><span>{n(v)}</span></div>
        ))}
        <div class="bars">
          {counts.map((c, i) => (
            <div class="bin" title={`${range(i)}: ${n(c)} ${c === 1 ? "token" : "tokens"}`}>
              {i === peak && <span class="peak" style={`bottom:${(c / top) * 100}%`}>{n(c)}</span>}
              <div class="bar" style={`height:${(c / top) * 100}%`} />
            </div>
          ))}
        </div>
      </div>
      <div class="xaxis">
        {xLabels.map((t) => <span style={`left:${pct(t)}`}>{clock(t)}</span>)}
      </div>
    </figure>
  );
};
