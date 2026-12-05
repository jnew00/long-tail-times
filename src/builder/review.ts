/** Human review of one build: top stories with merged variants, and every blocklist drop. */
import * as db from "./db.ts";
import type { Analysis, Edition } from "./edition.ts";
import * as headline from "./headline.ts";
import { display } from "./normalise.ts";
import { Counter, commas, percent, sortedBy } from "./py.ts";
import { strip } from "./unicode.ts";

export function render(edition: Edition, analysis: Analysis, top: number): string {
  const n = edition.numbers;
  const f = edition.filtered;
  const out = [
    `# Review: ${edition.covers} (edition No. ${edition.edition_number}${edition.backfilled ? ", backfilled" : ""})`,
    "",
    `Tokens seen ${commas(n.tokens_seen)} · stories of ${edition.method.min_story_tokens}+ ` +
      `${commas(n.stories)} · tokens in stories ${commas(n.tokens_in_stories)} ` +
      `(${percent(n.share_in_stories, 1)}) · blocklisted ${commas(f.blocklisted)} · unnamed ${commas(f.unnamed)}`,
    `Most copied: ${n.most_copied.name ?? "None"} (${commas(n.most_copied.count)}) · ` +
      `busiest hour ${String(n.busiest_hour_utc.hour).padStart(2, "0")}:00 UTC (${commas(n.busiest_hour_utc.tokens)})`,
    "",
    `## Top ${top}`,
    "",
  ];
  for (const s of analysis.stories.slice(0, top)) {
    const first = s.tokens[0].launched;
    const last = s.tokens[s.tokens.length - 1].launched;
    const minutes = headline.halfWindow(s.tokens.map((t) => t.launched)).minutes;
    const line = s.theme
      ? headline.write(s.count, s.theme, minutes)
      : `no printable theme, kept off the front page (most common name: ${s.variants[0].example})`;
    out.push(`${s.rank}. **${commas(s.count)}** · ${line}`);
    out.push(`   first ${db.iso(first).slice(11, 16)}, last ${db.iso(last).slice(11, 16)}, ` +
      `middle 80% within ${Math.floor(s.span80_seconds / 60)} min`);
    const shown = s.variants.slice(0, 12);
    const parts = shown.map((v) => `\`${v.key}\` ${commas(v.count)} (${v.example})`);
    const more = s.variants.length - shown.length;
    out.push("   variants: " + parts.join(" · ") + (more > 0 ? ` · +${more} more` : ""));
  }
  out.push("", `## Blocklist drops: ${commas(analysis.blocked.length)} tokens`, "");
  const byCat = new Map<string, Map<string, Counter<string>>>();
  for (const t of analysis.blocked) {
    if (!byCat.has(t.category)) byCat.set(t.category, new Map());
    const terms = byCat.get(t.category)!;
    if (!terms.has(t.term)) terms.set(t.term, new Counter());
    terms.get(t.term)!.add(`${display(t.name)} [${display(t.symbol)}]`);
  }
  const total = (terms: Map<string, Counter<string>>) => [...terms.values()].reduce((a, c) => a + c.total(), 0);
  for (const cat of sortedBy(byCat.keys(), (c) => [-total(byCat.get(c)!)])) {
    const terms = byCat.get(cat)!;
    out.push(`### ${cat} (${commas(total(terms))})`);
    for (const term of sortedBy(terms.keys(), (t) => [-terms.get(t)!.total(), t])) {
      const names = terms.get(term)!;
      const listed = names.mostCommon().map(([name, c]) => (c > 1 ? `${name} ×${c}` : name)).join(", ");
      out.push(`- **${term}** (${commas(names.total())}): ${listed}`);
    }
    out.push("");
  }
  if (analysis.unnamed.length) {
    const names = new Counter(analysis.unnamed.map((t) => strip(t.name || "")));
    out.push(`## Unnamed after normalising: ${commas(analysis.unnamed.length)}`);
    out.push(names.mostCommon(40).map(([k, c]) => `${k || "(empty)"} ×${c}`).join(", "));
    out.push("");
  }
  return out.join("\n");
}
