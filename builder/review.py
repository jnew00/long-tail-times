"""Human review of one build: top stories with merged variants, and every blocklist drop."""

from collections import Counter, defaultdict

from . import db, headline
from .normalise import display


def render(edition, analysis, top):
    n, f = edition["numbers"], edition["filtered"]
    out = [
        f"# Review: {edition['covers']} (edition No. {edition['edition_number']}"
        f"{', backfilled' if edition['backfilled'] else ''})",
        "",
        f"Tokens seen {n['tokens_seen']:,} · stories of {edition['method']['min_story_tokens']}+ "
        f"{n['stories']:,} · tokens in stories {n['tokens_in_stories']:,} "
        f"({n['share_in_stories']:.1%}) · blocklisted {f['blocklisted']:,} · unnamed {f['unnamed']:,}",
        f"Most copied: {n['most_copied']['name']} ({n['most_copied']['count']:,}) · "
        f"busiest hour {n['busiest_hour_utc']['hour']:02d}:00 UTC ({n['busiest_hour_utc']['tokens']:,})",
        "",
        f"## Top {top}",
        "",
    ]
    for s in analysis["stories"][:top]:
        first, last = s["tokens"][0]["launched"], s["tokens"][-1]["launched"]
        minutes = headline.window_minutes(first, last)
        line = (headline.write(s["count"], s["theme"], minutes) if s["theme"] else
                f"no printable theme, kept off the front page (most common name: {s['variants'][0]['example']})")
        out.append(f"{s['rank']}. **{s['count']:,}** · {line}")
        out.append(f"   first {db.iso(first)[11:16]}, last {db.iso(last)[11:16]}, "
                   f"middle 80% within {s['span80_seconds'] // 60} min")
        shown = s["variants"][:12]
        parts = [f"`{v['key']}` {v['count']:,} ({v['example']})" for v in shown]
        more = len(s["variants"]) - len(shown)
        out.append("   variants: " + " · ".join(parts) + (f" · +{more} more" if more > 0 else ""))
    out += ["", f"## Blocklist drops: {len(analysis['blocked']):,} tokens", ""]
    by_cat = defaultdict(lambda: defaultdict(Counter))
    for t in analysis["blocked"]:
        by_cat[t["category"]][t["term"]][f"{display(t['name'])} [{display(t['symbol'])}]"] += 1
    for cat in sorted(by_cat, key=lambda c: -sum(sum(x.values()) for x in by_cat[c].values())):
        terms = by_cat[cat]
        out.append(f"### {cat} ({sum(sum(x.values()) for x in terms.values()):,})")
        for term in sorted(terms, key=lambda t: (-sum(terms[t].values()), t)):
            names = terms[term]
            listed = ", ".join(f"{name} ×{c}" if c > 1 else name for name, c in names.most_common())
            out.append(f"- **{term}** ({sum(names.values()):,}): {listed}")
        out.append("")
    if analysis["unnamed"]:
        names = Counter((t["name"] or "").strip() for t in analysis["unnamed"])
        out.append(f"## Unnamed after normalising: {len(analysis['unnamed']):,}")
        out.append(", ".join(f"{k or '(empty)'} ×{c}" for k, c in names.most_common(40)))
        out.append("")
    return "\n".join(out)
