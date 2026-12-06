/** The share card: one edition's front page as a 1200 x 630 image, for links shared on social
 * sites. Built as SVG from the edition alone, and turned into PNG by png.ts. */
import type { FC } from "hono/jsx";
import { WIDTHS } from "./card_metrics.ts";
import type { Published } from "./data.ts";
import { hasDeathWord } from "./death.ts";
import { MiniDial, storyColor, storyHours } from "./dial.tsx";
import { longDate, n, shortDate } from "./format.ts";

export const W = 1200;
export const H = 630;
export const S = 1200; // the square copy, for wallets, which crop an image to a square
const LEFT = 48;
const TEXT_MAX = 580; // the text column's width
const C = { vacuum: "#020A12", cream: "#F2EBDD", steel: "#A7B3C2", ice: "#8FC4EE", yellow: "#F9D11E", rule: "#7E858C" };
const F = {
  mast: "Patua One",
  count: "Barlow Semi Condensed ExtraBold",
  text: "Barlow SemiBold",
  mono: "Lilex",
};

/** The width of text set in the card's text face at px, from its advance widths. */
export function textWidth(text: string, px: number): number {
  let em = 0;
  for (const ch of text) em += WIDTHS.text[ch.codePointAt(0)!] ?? 0.6;
  return em * px;
}

/** Whether the card's text face has a glyph for every character (so no control characters
 * either, which would make the SVG invalid). */
export const printsOnCard = (text: string) => Array.from(text).every((ch) => ch === " " || WIDTHS.text[ch.codePointAt(0)!] !== undefined);

/** Greedy word wrap at px within max; null when it takes more than lines lines or a word is wider than max. */
export function wrap(text: string, px: number, max: number, lines: number): string[] | null {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, px) > max) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out.length <= lines && out.every((l) => textWidth(l, px) <= max) ? out : null;
}

/** The headline at the largest size that fits in three lines (four when small), or null. */
function fit(text: string): { px: number; lines: string[] } | null {
  if (!printsOnCard(text)) return null;
  for (const px of [42, 38, 34, 30, 26, 22]) {
    const lines = wrap(text, px, TEXT_MAX, px >= 34 ? 3 : 4);
    if (lines) return { px, lines };
  }
  return null;
}

/** The same for the square copy: two lines across its full width. */
function fitSquare(text: string): { px: number; lines: string[] } | null {
  if (!printsOnCard(text)) return null;
  for (const px of [46, 42, 38, 34, 30, 26]) {
    const lines = wrap(text, px, S - 2 * LEFT, 2);
    if (lines) return { px, lines };
  }
  return null;
}

export const Card: FC<{ p: Published }> = ({ p }) => {
  const e = p.edition;
  // The card prints no news, so it leaves out any story whose theme has a death word (see death.ts).
  const [lead, ...rest] = e.stories.filter((s) => !hasDeathWord(s.theme));
  const head = (lead && fit(lead.headline)) ?? fit(`${n(e.numbers.stories)} stories of ${e.method.min_story_tokens} tokens or more.`)!;
  const headTop = 368;
  // Further stories as chips in their dial colours, as many as fit on one line.
  const chips: { x: number; color: string; theme: string; count: string }[] = [];
  let x = LEFT;
  for (const s of rest) {
    if (!printsOnCard(s.theme)) continue;
    const count = n(s.count);
    const w = textWidth(`${s.theme}  ${count}`, 22) + 28;
    if (x + w > LEFT + TEXT_MAX + 20) break;
    chips.push({ x, color: storyColor(s.rank), theme: s.theme, count });
    x += w;
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      <rect width={W} height={H} fill={C.vacuum} />
      <text x={LEFT} y="78" font-family={F.mast} font-size="54" fill={C.cream}>The Long Tail Times</text>
      <text x={LEFT} y="116" font-family={F.mono} font-size="19" fill={C.ice}>Edition No.{e.edition_number} · {longDate(e.edition_date)}</text>
      <line x1={LEFT} y1="134" x2={W - LEFT} y2="134" stroke={C.rule} stroke-width="1" />
      <text x={LEFT - 4} y="250" font-family={F.count} font-size="118" fill={C.yellow}>{n(e.numbers.tokens_seen)}</text>
      <text x={LEFT} y="300" font-family={F.count} font-size="40" fill={C.cream} letter-spacing="1">TOKENS LAUNCHED</text>
      <g font-family={F.text} font-size={head.px} fill={C.cream}>
        {head.lines.map((l, i) => <text x={LEFT} y={headTop + i * Math.round(head.px * 1.1)}>{l}</text>)}
      </g>
      {chips.map((c) => (
        <g>
          <rect x={c.x} y="548" width="40" height="3" fill={c.color} />
          <text x={c.x} y="580" font-family={F.text} font-size="22" fill={C.cream}>{c.theme} <tspan fill={C.steel}>{c.count}</tspan></text>
        </g>
      ))}
      <MiniDial stories={e.stories} hourly={e.numbers.hourly_utc ?? storyHours(e.stories)} x={680} y={150} size={460} />
      <text x={LEFT} y="614" font-family={F.mono} font-size="15" fill={C.steel}>Data by Coingecko API · Edition SHA-256 {p.sha256.slice(0, 16)}…</text>
    </svg>
  );
};

const FIRST_PRINTING = 25; // as in collect.ts, which this file does not import: the card is drawn for link previews too

/** The collectible's image: the card's parts stacked in a square, the dial in the middle, and
 * for a numbered copy its number and printing. */
export const Square: FC<{ p: Published; serial?: number }> = ({ p, serial }) => {
  const e = p.edition;
  const [lead, ...rest] = e.stories.filter((s) => !hasDeathWord(s.theme));
  const head = (lead && fitSquare(lead.headline)) ?? fitSquare(`${n(e.numbers.stories)} stories of ${e.method.min_story_tokens} tokens or more.`)!;
  const chips: { x: number; color: string; theme: string; count: string }[] = [];
  let x = LEFT;
  for (const s of rest) {
    if (!printsOnCard(s.theme)) continue;
    const count = n(s.count);
    const w = textWidth(`${s.theme}  ${count}`, 22) + 28;
    if (x + w > S - LEFT) break;
    chips.push({ x, color: storyColor(s.rank), theme: s.theme, count });
    x += w;
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={S} height={S} viewBox={`0 0 ${S} ${S}`}>
      <rect width={S} height={S} fill={C.vacuum} />
      <text x={LEFT} y="100" font-family={F.mast} font-size="70" fill={C.cream}>The Long Tail Times</text>
      <text x={LEFT} y="146" font-family={F.mono} font-size="24" fill={C.ice}>Edition No. {e.edition_number} · {longDate(e.edition_date)}</text>
      {serial && (
        <g text-anchor="end">
          <text x={S - LEFT} y="100" font-family={F.count} font-size="60" fill={C.cream}>Copy {n(serial)}</text>
          <text x={S - LEFT} y="146" font-family={F.mono} font-size="24" fill={serial <= FIRST_PRINTING ? C.yellow : C.steel}>{serial <= FIRST_PRINTING ? "First" : "Second"} printing</text>
        </g>
      )}
      <line x1={LEFT} y1="170" x2={S - LEFT} y2="170" stroke={C.rule} stroke-width="1" />
      <text x={LEFT - 4} y="296" font-family={F.count} font-size="124" fill={C.yellow}>{n(e.numbers.tokens_seen)}</text>
      <text x={S - LEFT} y="258" text-anchor="end" font-family={F.count} font-size="44" fill={C.cream} letter-spacing="1">TOKENS LAUNCHED</text>
      <text x={S - LEFT} y="294" text-anchor="end" font-family={F.mono} font-size="22" fill={C.ice}>on {shortDate(e.covers)}, UTC</text>
      <MiniDial stories={e.stories} hourly={e.numbers.hourly_utc ?? storyHours(e.stories)} x={275} y={318} size={650} />
      <g font-family={F.text} font-size={head.px} fill={C.cream}>
        {head.lines.map((l, i) => <text x={LEFT} y={1024 + i * Math.round(head.px * 1.1)}>{l}</text>)}
      </g>
      {chips.map((c) => (
        <g>
          <rect x={c.x} y="1106" width="40" height="3" fill={c.color} />
          <text x={c.x} y="1136" font-family={F.text} font-size="22" fill={C.cream}>{c.theme} <tspan fill={C.steel}>{c.count}</tspan></text>
        </g>
      ))}
      <text x={LEFT} y="1178" font-family={F.mono} font-size="16" fill={C.steel}>Data by Coingecko API · Edition SHA-256 {p.sha256.slice(0, 16)}…</text>
    </svg>
  );
};

export const cardSvg = (p: Published) => (<Card p={p} />).toString();
export const squareSvg = (p: Published, serial?: number) => (<Square p={p} serial={serial} />).toString();
