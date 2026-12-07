/** The day drawn as a collider event display. Each story is a spray of tracks from the centre aimed
 * at its busiest hour (00:00 at the top, clockwise), one track per the same number of tokens for
 * every story, so a bigger story is a denser, wider, longer spray. The red rim is launches per hour. */
import type { FC } from "hono/jsx";
import { storyPeak, type Story } from "./data.ts";
import { n } from "./format.ts";

const W = 674;
const H = 596;
const CX = 336;
const CY = 291;
const R_CORE = 26; // shortest track
const R_TRACK = 194; // longest track
const R_RING = 200; // dashed detector ring
const R_RIM = 207; // rim bars start here
const RIM = 30; // the busiest hour's bar
const R_TICKS = 250;
const R_HOURS = 281;
/** About this many tracks in all; every story draws one per the same number of tokens. */
const TRACKS = 250;
/** Half-width of a spray, in degrees: the lead's is SPREAD_MIN + SPREAD, smaller stories narrower. */
const SPREAD_MIN = 16;
const SPREAD = 34;
/** A labelled spray moves at most this far, in degrees, off its busiest hour to clear another. */
const NUDGE_MAX = 30;

/** How many tokens each track stands for. */
export const tokensPerTrack = (stories: Story[]) =>
  Math.max(1, Math.ceil(stories.reduce((a, s) => a + s.tokens.length, 0) / TRACKS));
/** Stories drawn in their own colour and labelled on the dial, by rank. */
export const SIGNALS = ["#FFD23A", "#C28BFF", "#35D0FF", "#57E389", "#FF9F43"];
const OTHER = "#7C93AB";
/** A front-page story's colour on the dial, by rank. */
export const storyColor = (rank: number) => SIGNALS[rank - 1] ?? OTHER;

const f = (x: number) => Math.round(x * 10) / 10;
const angle = (minute: number) => (minute / 1440) * 2 * Math.PI;
const at = (r: number, a: number): [number, number] => [CX + r * Math.sin(a), CY - r * Math.cos(a)];

/** A fixed pseudo-random fraction for a seed, so a track's bend never changes between renders. */
function unit(seed: number): number {
  let x = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 2 ** 32;
}

interface Track { d: string; w: number; o: number; x: number; y: number; qx: number; qy: number; r: number; a: number; c: number; dot: boolean }

const RAD = Math.PI / 180;

interface Aim { centre: number; half: number } // degrees

/** Each spray's direction and width. The labelled stories, in rank order, move up to NUDGE_MAX off
 * their busiest hour when they would overlap an earlier spray by more than a third of the narrower. */
export function aims(stories: Story[]): Aim[] {
  const lead = Math.max(1, stories[0]?.count ?? 1);
  const placed: Aim[] = [];
  return stories.map((s, i) => {
    const half = SPREAD_MIN + SPREAD * Math.sqrt(s.count / lead);
    const base = (storyPeak(s).hour + 0.5) * 15;
    if (i >= SIGNALS.length) return { centre: base, half };
    const clash = (c: number) => Math.max(0, ...placed.map((p) => {
      const d = Math.abs(((c - p.centre + 540) % 360) - 180);
      return (p.half + half - d) / Math.min(p.half, half);
    }));
    let best = { centre: base, half };
    let worst = clash(base);
    for (let k = 4; worst > 2 / 3 && k <= NUDGE_MAX; k += 4) {
      for (const c of [base + k, base - k]) {
        const v = clash(c);
        if (v < worst) [best, worst] = [{ centre: c, half }, v];
      }
    }
    placed.push(best);
    return best;
  });
}

/** c on each track is how near it runs to the spray's axis, so labels pin to the spray's core.
 * Tracks bend either way; about one in ten curls at its tip and half end in a dot. */
function tracks(s: Story, aim: Aim, step: number, reach: number): Track[] {
  const out: Track[] = [];
  for (let i = 0; i < s.tokens.length; i += step) {
    const seed = s.rank * 100_003 + i;
    const g = unit(seed) + unit(seed + 1) - 1; // -1..1, thinning toward the edges
    const a = (aim.centre + aim.half * g) * RAD;
    const core = 1 - Math.abs(g);
    const r = R_CORE + (R_TRACK - R_CORE) * reach * (0.45 + 0.55 * unit(seed + 3)) * (0.7 + 0.3 * core);
    const [x, y] = at(r, a);
    const side = unit(seed + 9) < 0.5 ? -1 : 1;
    const k = side * (0.04 + 0.3 * unit(seed + 7));
    const [mx, my] = at(r / 2, a);
    const qx = mx + k * r * Math.cos(a);
    const qy = my + k * r * Math.sin(a);
    let d = `M${CX} ${CY}Q${f(qx)} ${f(qy)} ${f(x)} ${f(y)}`;
    const curl = unit(seed + 11) < 0.1;
    if (curl) {
      // Two half-turns, the second tighter, continuing the bend: a spiral at the tip.
      const rho = 4 + 7 * unit(seed + 12);
      const tl = Math.hypot(x - qx, y - qy) || 1;
      const nx = (-(y - qy) / tl) * side;
      const ny = ((x - qx) / tl) * side;
      const sweep = side > 0 ? 1 : 0;
      const [ox, oy] = [x + 2 * rho * nx, y + 2 * rho * ny];
      const [px, py] = [ox - 1.2 * rho * nx, oy - 1.2 * rho * ny];
      d += `A${f(rho)} ${f(rho)} 0 0 ${sweep} ${f(ox)} ${f(oy)}A${f(0.6 * rho)} ${f(0.6 * rho)} 0 0 ${sweep} ${f(px)} ${f(py)}`;
    }
    out.push({
      d, w: f(0.7 + 0.8 * core), o: f(0.35 + 0.55 * core), x, y, qx, qy, r, a, c: Math.round(core * 10),
      dot: !curl && unit(seed + 13) < 0.5,
    });
  }
  return out;
}

/** An annular sector for hour i, its length in proportion to the count. */
function rimBar(i: number, c: number, max: number): string {
  const a0 = angle(i * 60 + 11);
  const a1 = angle(i * 60 + 49);
  const r1 = R_RIM + RIM * (c / max);
  const [x0, y0] = at(R_RIM, a0);
  const [x1, y1] = at(R_RIM, a1);
  const [x2, y2] = at(r1, a1);
  const [x3, y3] = at(r1, a0);
  return `M${f(x0)} ${f(y0)}A${R_RIM} ${R_RIM} 0 0 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${f(r1)} ${f(r1)} 0 0 0 ${f(x3)} ${f(y3)}Z`;
}

interface Box { x0: number; y0: number; x1: number; y1: number }

const overlaps = (a: Box, b: Box, gap: number) =>
  a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;

const inside = (b: Box, r: number) =>
  [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].every(([x, y]) => Math.hypot(x - CX, y - CY) <= r);

interface Tag { s: Story; color: string; box: Box; ax: number; ay: number; lx: number; ly: number }

/** Points along every track, which a label should not cover. */
function ink(all: Track[]): [number, number][] {
  const out: [number, number][] = [];
  for (const t of all) {
    for (const u of [0.45, 0.7, 0.9, 1]) {
      const v = 1 - u;
      out.push([v * v * CX + 2 * v * u * t.qx + u * u * t.x, v * v * CY + 2 * v * u * t.qy + u * u * t.y]);
    }
  }
  return out;
}

/** Pin a label beside the story's busiest tracks, in the clearest nearby space inside the ring,
 * away from the centre and from other labels. A story whose label finds no room keeps its tracks
 * and its place in the list. */
function place(s: Story, color: string, ts: Track[], taken: Box[], points: [number, number][]): Tag | null {
  const lead = s.rank === 1;
  const w = Math.min(160, Math.max(s.theme.length * (lead ? 10 : 9) + 24, n(s.count).length * (lead ? 16 : 12.5) + 24));
  const h = lead ? 60 : 50;
  let best: (Tag & { score: number }) | null = null;
  for (const t of [...ts].sort((p, q) => q.c - p.c || q.r - p.r).slice(0, 8)) {
    for (const dr of [36, 0, -40, -80, -120]) {
      for (const da of [0, 0.22, -0.22, 0.44, -0.44, 0.66, -0.66]) {
        const [cx, cy] = at(Math.max(60, t.r + dr), t.a + da);
        const box = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
        const lx = Math.min(Math.max(t.x, box.x0), box.x1);
        const ly = Math.min(Math.max(t.y, box.y0), box.y1);
        const leader = Math.hypot(lx - t.x, ly - t.y);
        if (leader < 12) continue;
        if (!inside(box, R_RING + 8)) continue;
        if (overlaps(box, { x0: CX - 40, y0: CY - 40, x1: CX + 40, y1: CY + 40 }, 0)) continue;
        if (taken.some((b) => overlaps(box, b, 8))) continue;
        const covered = points.filter(([x, y]) => x > box.x0 - 4 && x < box.x1 + 4 && y > box.y0 - 4 && y < box.y1 + 4).length;
        const score = covered + leader / 25;
        if (!best || score < best.score) best = { s, color, box, ax: t.x, ay: t.y, lx, ly, score };
      }
    }
  }
  if (!best) return null;
  taken.push(best.box);
  return best;
}

const pct = (v: number, of: number) => `${f((v / of) * 1000) / 10}%`;
const HOURS = ["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"];

/** hourly: 24 counts from 00:00 UTC. storiesOnly: the rim counts only the stories' tokens, so it is
 * drawn quieter. only: one story's rank; its spray is drawn alone among dimmed ones, without labels. */
export const Dial: FC<{ stories: Story[]; hourly: number[]; href: (s: Story) => string; label: string; storiesOnly?: boolean; only?: number; caption?: string }> = (
  { stories, hourly, href, label, storiesOnly, only, caption },
) => {
  const step = tokensPerTrack(stories);
  const lead = Math.max(1, stories[0]?.count ?? 1);
  const dirs = aims(stories);
  const drawn = stories.map((s, i) => ({
    s, color: SIGNALS[i] ?? OTHER, ts: tracks(s, dirs[i], step, 0.62 + 0.38 * Math.sqrt(s.count / lead)),
  }));
  const taken: Box[] = [];
  const points = ink(drawn.flatMap((d) => d.ts));
  const tags = only ? [] : drawn.slice(0, SIGNALS.length).map((d) => place(d.s, d.color, d.ts, taken, points)).filter((t): t is Tag => t !== null);
  const max = Math.max(1, ...hourly);
  // Stories without a label carry their rank along their spray, in the first clear spot from its tip inward.
  const ranks: { rank: number; x: number; y: number }[] = [];
  const near = (x: number, y: number, t: Tag) => {
    const [dx, dy] = [t.lx - t.ax, t.ly - t.ay];
    const u = Math.min(1, Math.max(0, ((x - t.ax) * dx + (y - t.ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - t.ax - u * dx, y - t.ay - u * dy) < 22;
  };
  if (!only) drawn.slice(SIGNALS.length).forEach((d, i) => {
    const reach = Math.max(R_CORE, ...d.ts.map((t) => t.r));
    const a = dirs[SIGNALS.length + i].centre * RAD;
    for (const r of [Math.min(R_TRACK - 8, reach + 13), R_TRACK - 8, 160, 130, 100, 72]) {
      for (const da of [0, 0.1, -0.1, 0.2, -0.2]) {
        const [x, y] = at(r, a + da);
        if (tags.some((t) => (x > t.box.x0 - 10 && x < t.box.x1 + 10 && y > t.box.y0 - 10 && y < t.box.y1 + 10) || near(x, y, t))) continue;
        if (ranks.some((o) => Math.hypot(x - o.x, y - o.y) < 20)) continue;
        ranks.push({ rank: d.s.rank, x, y });
        return;
      }
    }
  });
  return (
    <figure class={only ? "dial solo" : "dial"}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <defs>
          <radialGradient id="chamber">
            <stop offset="0" stop-color="#11202F" />
            <stop offset="1" stop-color="#020A12" />
          </radialGradient>
        </defs>
        <circle cx={CX} cy={CY} r={R_RING} fill="url(#chamber)" />
        <g class="mesh">
          {[60, 120, 180].map((r) => <circle cx={CX} cy={CY} r={r} />)}
          {Array.from({ length: 24 }, (_, i) => {
            const [x0, y0] = at(R_CORE, angle(i * 60));
            const [x1, y1] = at(R_RING, angle(i * 60));
            return <line x1={f(x0)} y1={f(y0)} x2={f(x1)} y2={f(y1)} />;
          })}
        </g>
        <circle class="ring" cx={CX} cy={CY} r={R_RING} />
        <g class={storiesOnly ? "rim quiet" : "rim"}>
          {hourly.map((c, i) => <path d={rimBar(i, c, max)} class={c === max ? "peak" : undefined} style={`--i:${i}`}><title>{`${String(i).padStart(2, "0")}:00 UTC: ${n(c)}`}</title></path>)}
        </g>
        <circle class="bound" cx={CX} cy={CY} r={R_TICKS} />
        <g class="ticks">
          {Array.from({ length: 24 }, (_, i) => {
            const len = i % 3 ? 7 : 16;
            const [x0, y0] = at(R_TICKS - len / 2, angle(i * 60));
            const [x1, y1] = at(R_TICKS + len / 2, angle(i * 60));
            return <line x1={f(x0)} y1={f(y0)} x2={f(x1)} y2={f(y1)} />;
          })}
        </g>
        <g class="hours">
          {HOURS.map((t, i) => {
            const [x, y] = at(R_HOURS, angle(i * 180));
            return <text x={f(x)} y={f(y)}>{t}</text>;
          })}
        </g>
        {[...drawn.slice(SIGNALS.length), ...drawn.slice(0, SIGNALS.length).reverse()].map((d) => (
          <g class={only && d.s.rank !== only ? "tracks dim" : "tracks"} data-rank={d.s.rank} stroke={d.color} fill={d.color} opacity={SIGNALS.includes(d.color) ? undefined : "0.6"}>
            {d.ts.map((t) => <path d={t.d} stroke-width={t.w} stroke-opacity={t.o} />)}
            {d.ts.filter((t) => t.dot).map((t) => <circle cx={f(t.x)} cy={f(t.y)} r={f(0.6 + t.w)} opacity={t.o} />)}
          </g>
        ))}
        <g class="ranks" aria-hidden="true">
          {ranks.map((r) => <text x={f(r.x)} y={f(r.y)}>{r.rank}</text>)}
        </g>
        {tags.map((t) => (
          <g class="leader" data-rank={t.s.rank} stroke={t.color} fill={t.color}>
            <line x1={f(t.ax)} y1={f(t.ay)} x2={f(t.lx)} y2={f(t.ly)} />
            <circle cx={f(t.ax)} cy={f(t.ay)} r="4" />
          </g>
        ))}
      </svg>
      {tags.map((t) => (
        <a
          class={t.s.rank === 1 ? "tag lead" : "tag"}
          data-rank={t.s.rank}
          href={href(t.s)}
          style={`--c:${t.color};left:${pct((t.box.x0 + t.box.x1) / 2, W)};top:${pct(t.box.y0, H)};--w:${pct(t.box.x1 - t.box.x0, W)};height:${pct(t.box.y1 - t.box.y0, H)}`}
        >
          <span class="tag-name"><bdi>{t.s.theme}</bdi></span>
          <span class="tag-n">{n(t.s.count)}</span>
        </a>
      ))}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
};

/** The day's dial alone as a standalone SVG for the archive: chamber, rim and sprays, drawn as
 * on the front page but without labels or hour figures. Colours are attributes, since an image
 * does not see the page's stylesheet. */
export const MiniDial: FC<{ stories: Story[]; hourly: number[]; x?: number; y?: number; size?: number }> = ({ stories, hourly, x, y, size = 240 }) => {
  const step = tokensPerTrack(stories);
  const lead = Math.max(1, stories[0]?.count ?? 1);
  const dirs = aims(stories);
  const max = Math.max(1, ...hourly);
  const R = R_RIM + RIM + 6;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`${CX - R} ${CY - R} ${2 * R} ${2 * R}`} x={x} y={y} width={size} height={size}>
      <circle cx={CX} cy={CY} r={R_RING} fill="#0B1824" />
      <g fill="none" stroke="#24394F" stroke-width="1">
        {[60, 120, 180].map((r) => <circle cx={CX} cy={CY} r={r} />)}
      </g>
      <circle cx={CX} cy={CY} r={R_RING} fill="none" stroke="#3A5A7A" stroke-width="2.5" stroke-dasharray="16 7" />
      <g fill="#FF4D4D">
        {hourly.map((c, i) => <path d={rimBar(i, c, max)} opacity={c === max ? "1" : "0.82"} />)}
      </g>
      {stories.map((s, i) => ({ s, i, color: SIGNALS[i] ?? OTHER })).reverse().map(({ s, i, color }) => (
        <g stroke={color} fill="none" stroke-linecap="round" opacity={SIGNALS.includes(color) ? undefined : "0.6"}>
          {tracks(s, dirs[i], step, 0.62 + 0.38 * Math.sqrt(s.count / lead)).map((t) => (
            <path d={t.d} stroke-width={t.w} stroke-opacity={t.o} />
          ))}
        </g>
      ))}
    </svg>
  );
};

/** Tokens per UTC hour across the given stories: the rim for editions published before the
 * day's hourly counts were recorded. */
export function storyHours(stories: Story[]): number[] {
  const out = new Array<number>(24).fill(0);
  for (const s of stories) for (const t of s.tokens) out[Number(t.launched_at.slice(11, 13))]++;
  return out;
}
