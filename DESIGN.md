---
name: The Long Tail Times
description: What the internet minted yesterday. A daily front page of Solana token names, drawn as a collider event display.
colors:
  vacuum: "#020A12"
  rule: "#3C5368"
  rule-strong: "#C9CDD0"
  rule-soft: "#7E858C"
  ring: "#3A5A7A"
  grid-line: "#3F5F7A"
  cream: "#F2EBDD"
  steel: "#A7B3C2"
  ice: "#8FC4EE"
  yellow: "#F9D11E"
  lemon: "#F8E420"
  red: "#FF4D4D"
  signal-1: "#FFD23A"
  signal-2: "#C28BFF"
  signal-3: "#35D0FF"
  signal-4: "#57E389"
  signal-5: "#FF9F43"
  signal-other: "#4F6880"
typography:
  masthead:
    fontFamily: "Patua One, Georgia, serif"
    fontSize: "75px"
    fontWeight: 400
    lineHeight: "80px"
    letterSpacing: "-0.005em"
  display:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, sans-serif"
    fontSize: "131px"
    fontWeight: 800
    lineHeight: "104px"
    letterSpacing: "-0.01em"
  display-unit:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, sans-serif"
    fontSize: "73px"
    fontWeight: 800
    lineHeight: "66px"
    letterSpacing: "0.01em"
  figure:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, sans-serif"
    fontSize: "64px"
    fontWeight: 800
    lineHeight: "62px"
    letterSpacing: "0.005em"
  headline:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "35px"
    fontWeight: 600
    lineHeight: "37px"
    letterSpacing: "-0.005em"
  title:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "25px"
    fontWeight: 600
    lineHeight: "25px"
    letterSpacing: "0.004em"
  story-head:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, sans-serif"
    fontSize: "clamp(2rem, 4.4vw, 3.1rem)"
    fontWeight: 600
    lineHeight: 1.04
  news-head:
    fontFamily: "Source Serif 4, Georgia, serif"
    fontSize: "21.5px"
    fontWeight: 700
    lineHeight: 1.1
  body:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 500
    lineHeight: 1.45
    fontFeature: "tnum"
  note:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.35
  label:
    fontFamily: "Lilex, ui-monospace, Menlo, monospace"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.01em"
  label-small:
    fontFamily: "Lilex, ui-monospace, Menlo, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  chip:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, sans-serif"
    fontSize: "31.5px"
    fontWeight: 600
    lineHeight: "40px"
    letterSpacing: "0.015em"
  dial-hour:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, sans-serif"
    fontSize: "25px"
    fontWeight: 700
  tag-count:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "max(13px, 3.2cqw)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.01em"
rounded:
  focus: "2px"
  bar: "3px"
  box: "6px"
spacing:
  gutter: "24px"
  gutter-narrow: "16px"
  bleed: "12px"
  column-gap: "50px"
  page-width: "1024px"
components:
  busiest-chip:
    textColor: "{colors.lemon}"
    typography: "{typography.chip}"
    rounded: "{rounded.box}"
    height: "51px"
    width: "350px"
  dial-tag:
    backgroundColor: "#0B0F14E6"
    rounded: "{rounded.box}"
    typography: "{typography.tag-count}"
  hour-cell:
    textColor: "{colors.cream}"
    typography: "{typography.label}"
    height: "62px"
  hour-cell-peak:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.vacuum}"
  wire:
    textColor: "{colors.cream}"
    typography: "{typography.news-head}"
    padding: "0 10px 0 16px"
  story-item:
    textColor: "{colors.cream}"
    typography: "{typography.title}"
    padding: "2px 4px 10px"
  tally:
    textColor: "{colors.yellow}"
    typography: "{typography.figure}"
    padding: "0 12px 0 22px"
  footer-nav:
    textColor: "{colors.cream}"
    typography: "{typography.label}"
---

# Design System: The Long Tail Times

## Overview

**Creative North Star: "The Event Display"**

The site draws one UTC day of Solana token launches as a collider event display: a near-black page, thin steel-blue detector rings, and one coloured spray of tracks per story on a 24-hour dial. The front page is composed as one fixed 1024px cover: the day's count and lead headline on the left, the dial on the right, then a 24-cell table of launches per hour, the lead story's news headlines, the further stories in two columns, the day's numbers, and the footer. Every other page (story, archive, method, corrections, 404) uses the same ground, masthead, rules and type, with a compact masthead.

The design is dense and flat. Structure comes from 1px and 2px horizontal rules and thin vertical dividers, not from cards, panels or shadows. Colour carries data: yellow for the day's totals and the lead story, one signal colour per labelled story, red only for launches per hour, ice blue for times, sources and captions. All copy is factual: counts, themes and times. The headline template ("N tokens named for THEME launched in WINDOW.") is set as a sentence, not restyled.

The dial and the busiest-hour chip show real data only. The dial encoding (below) replaced the comp's invented dial, and was the user's decision.

**Key Characteristics:**
- Dark only (`color-scheme: dark`); one ground colour, Vacuum.
- Tabular figures everywhere (`font-variant-numeric: tabular-nums` on body).
- Rules and dividers for structure; no cards, no shadows.
- Yellow means the day's totals and the lead; red means launches per hour; signal colours mean a specific story.
- One fixed-width cover that scales as one piece above 1104px and stacks below 960px.

## Colors

A near-black ground with cream text, steel and ice for secondary information, and saturated colours reserved for data.

### Primary
- **Track Yellow** (yellow): the day's token count, the numbers in the tallies, the busiest hour's cell in the hour table, link hover colour, text selection background.
- **Chip Lemon** (lemon): the busiest-hour chip's border and text only.

### Secondary
- **Rim Red** (red): the rim bars on the dial, launches per hour. Bars draw at 0.82 opacity; the busiest hour's bar at full opacity. No other element uses red.
- **Signal colours** (signal-1 to signal-5): the five labelled stories on the dial, by rank: yellow, violet, cyan, green, orange. A story page's top rule and timeline bars use its story's signal colour (`--c`), falling back to Steel for rank 6 and below.
- **Signal Other** (signal-other): tracks of stories ranked 6 and below, drawn at 0.4 opacity and unlabelled.

### Tertiary
- **Ice** (ice): times and sources in mono (hour labels in the table, news source lines, captions, archive dates, timeline news marks), the ornament's dot, and the focus outline.

### Neutral
- **Vacuum** (vacuum): the page ground, the token table's sticky header, and `theme-color`.
- **Cream** (cream): primary text, the masthead, headlines, the tally rule.
- **Steel** (steel): secondary text (summaries, key, gap lines, field labels, table headers), dial ticks and the outer bound.
- **Rule Strong** (rule-strong): section rules on the front page (under the masthead, above the news, the stories, the tallies and the footer).
- **Rule Soft** (rule-soft): dividers inside a section (between news columns, between stories, between tallies).
- **Rule** (rule): row lines in tables, archive and prose pages.
- **Ring** (ring): the dial's dashed detector ring, the ornament arcs, link underlines at rest, the token table's header rule.
- **Grid Line** (grid-line): the borders of the hour table.

### Named Rules
**The Red Is Hourly Rule.** Red appears only as launches per hour on the dial rim. Do not use it for errors, emphasis or decoration.

**The Real Data Rule.** The dial, its labels and the busiest-hour chip show only counts and times read from the edition. No illustrative tracks, no sample numbers, no placeholder sprays.

## Typography

**Masthead Font:** Patua One (with Georgia)
**Display Font:** Barlow Semi Condensed 600/700/800 (with Arial Narrow); Barlow Condensed 800 for the dial tag counts
**Body Font:** Barlow 500/600/700 (with system-ui)
**News Headline Font:** Source Serif 4 700 (with Georgia)
**Label/Mono Font:** Lilex 400/500 (with ui-monospace, Menlo)

**Character:** A slab serif for the paper's name, heavy condensed sans for counts, a plain sans for headlines and text, a monospace for times and sources, and a serif kept for headlines written by outside outlets. All fonts are self-hosted woff2 in `public/fonts/` with latin and latin-ext subsets; the masthead, the two 800 condensed weights and Barlow 600 are preloaded.

### Hierarchy
- **Masthead** (400, 75px/80px; 48px in the compact masthead): "The Long Tail Times" only.
- **Display** (800, 131px/104px, Track Yellow): the day's token count.
- **Display unit** (800, 73px/66px, uppercase, Cream): "TOKENS LAUNCHED" under the count. This is the only uppercase text in the system.
- **Figure** (800, 64px/62px, Track Yellow): the tallies; the most copied name drops to 46px.
- **Headline** (600, 35px/37px): the lead story's headline. 
- **Title** (600, 25px/25px): further stories' headlines.
- **Story head** (Semi Condensed 600, clamp(2rem, 4.4vw, 3.1rem)/1.04): the story page's h1. Prose pages use Semi Condensed 800 at 2.6rem.
- **News head** (Source Serif 4 700, 21.5px/1.1): an outlet's own headline on the front page; 1.1rem on the story page. In the small wire under a further story it is set in Lilex 400 15px instead.
- **Body** (500, 18px/1.45): running text; prose paragraphs max 68ch.
- **Note** (500, 13 to 14px, Steel): the dial key, news gap lines.
- **Label** (Lilex 400, 16px): the dateline and footer nav. Label small (Lilex 400, 12 to 13px, Ice or Steel): captions, table headers, timeline axes.

### Named Rules
**The Mono Is Time Rule.** Lilex sets times, dates, sources, captions and table headers. Headlines and counts are never set in mono, except the small wire headline under a further story.

**The Outside Voice Rule.** Source Serif 4 is used only for headlines written by news outlets, so their words are visibly not ours.

## Layout

The page is a single column `max-width: 1024px` with 24px side padding (16px at 600px and below). Front-page sections bleed 12px past the padding on each side (`margin: 0 -12px`) so their rules run wider than the text.

The front page cover, in order:
1. Masthead: 105px tall with the title, motto and the ornament (four concentric arcs and a line ending in an Ice dot) at top right; then a 34px mono dateline ("Edition No.N · date" left, "Launches of D Month · UTC" right).
2. The event, 596px tall: the tally column (352px wide: count, unit, tally rule ending in a small circle, lead headline, its context line, busiest-hour chip, key) over an absolutely positioned 674px dial on the right.
3. The hour table: 24 cells in 12 columns (8 below 960px, 6 at 600px and below), mono, peak hour in yellow.
4. Wires: up to three news headlines for the lead story in columns of 335fr / 339fr / 326fr, divided by Rule Soft.
5. Further stories: two columns filled top to bottom (`grid-auto-flow: column`, `--rows` set from the count), 50px column gap, a Rule Soft centre line.
   Each story, the lead included, has a context line under its headline: its three most common names in Cream with Steel counts (each name kept whole, the separator dot ending the line before), then "N in its busiest hour, HH:00–HH:00 UTC" in Steel with the time in Ice mono. The figures are those on the story page.
   Each story is keyed to the dial: a row's top rule starts with a 48px, 3px segment in its spray colour (Signal Other for ranks 6 and below), and its busiest-hour line opens with an 18px needle (a small dial in the story colour, its needle at the spray's aim) and a 60px sparkline of the story's launches per hour, its busiest hour solid. A whole row is one link. Dial labels and leaders show at load; only the tracks animate.
6. Tallies: four figures in a row (stories of 5 or more, share in any story, most copied name at 1.5x width, names left out).
7. Footer: centred mono nav separated by "·", then fine print (backfill note, edition SHA-256).

The news strip at desktop width does not need to match the comp; the user decided this.

### Responsive behaviour
- **1104px and wider:** the whole `.page` scales as one piece with CSS `zoom`, in 48px steps from 1.0781 at 1104px to 1.6406 at 1680px (zoom = step width / 1024). The cover does not reflow. `html { overflow-x: clip }` hides the scrollbar's share of the margin.
- **960px to 1103px:** the cover at its native 1024px.
- **959px and below:** the event stacks: tally, then the dial (full width up to 640px), then the rest. Wires, further stories and tallies become one column or wrap; the most copied name moves last at full width.
- **600px and below:** the masthead title scales with `clamp(30px, 9.4vw, 75px)`, the count with `min(131px, 27vw)`, the dateline stacks, the ornament shrinks to 200px at 0.6 opacity, footer separators drop, the token table hides its DEX column, and dial tags widen around their text to keep an 11px floor.

### Named Rules
**The One Cover Rule.** Above 1104px the cover scales as one piece; below 960px it stacks. Between those widths it is shown at its designed size. Do not add intermediate reflow steps.

## Elevation & Depth

The system is flat. There are no box shadows anywhere. Depth exists only inside the dial: a radial gradient from #11202F at the centre to Vacuum at the detector ring, and draw order (unlabelled tracks first, then labelled stories in reverse rank so the lead draws on top). Dial tags sit on a 90% opaque near-black fill (`rgb(11 15 20 / 0.9)`) so tracks under them stay faintly visible.

### Named Rules
**The No Shadow Rule.** Separate things with rules and dividers. Do not add box shadows, glows or raised cards.

## Shapes

Square by default. Rules are 1px (2px above the news strip, 3px in the story colour above a story page's h1, 1.5px for the tally rule). Radius appears only in three places: 6px on the busiest-hour chip and the dial tags, 3px on the top corners of timeline bars, and 2px on the focus outline. Circles belong to the detector: the dial's rings, mesh and rim, the ornament arcs, the tally rule's end circle, and the dots at track tips and leader anchors.

## Components

### Event Display Dial (signature)
An SVG figure, viewBox 674 x 596, centre (336, 291), drawn on the server from the edition.
- **Geometry:** shortest track 26, longest 194, dashed detector ring at r 200 (stroke 2.5, dash 16 7), rim bars from r 207 up to 30 long, tick bound at r 250 (long ticks every 3 hours, 16; short, 7), hour labels at r 281 every 3 hours. A mesh of three circles (r 60, 120, 180) and 24 spokes in #24394F.
- **Time axis:** 00:00 at the top, clockwise, 15 degrees per hour.
- **Sprays:** each story's spray aims at the centre of that story's busiest hour (the earlier hour on a tie). Its half-width is 16 + 34 x sqrt(count / lead count) degrees, so the lead's is 50. The five labelled stories, in rank order, move up to 30 degrees off their busiest hour, in 4-degree steps, when they would overlap an earlier spray by more than two thirds of the narrower spray.
- **Tracks:** one track per N tokens, where N = ceil(tokens in all stories / 250) and is the same for every story, so a bigger story is a denser, wider spray. Track length scales by 0.62 + 0.38 x sqrt(count / lead count). Each track is a quadratic curve from the centre, bent either way by a seeded pseudo-random value, so a given edition always draws the same tracks. Tracks near the spray's axis are thicker (0.7 to 1.5) and more opaque (0.35 to 0.9). About one in ten ends in a curl; about one in four of the rest end in a dot.
- **Rim:** one red annular bar per hour, its length proportional to that hour's launches (all launches, from the edition's hourly counts; for older editions without them, tokens in the stories). The peak hour's bar is fully opaque; each bar carries a title with its count.
- **Colours:** signal-1 to signal-5 for ranks 1 to 5; signal-other at 0.4 opacity for the rest.
- **Labels:** HTML links over the SVG, one per labelled story, placed by search inside the ring beside the spray's densest tracks, away from the centre, other labels and track ink, with a leader line and 4px anchor dot. Border 1.5px (2px for the lead) and text in the story's colour; theme in Semi Condensed 700, count in Barlow Condensed 800, both sized in container query units with px floors. Hover tints the fill with 16% of the story colour. A story whose label finds no room keeps its tracks and its place in the list.
- **Key:** a 13px Steel note under the chip states the encoding in words, with the real N. The figure's `aria-label` carries the same statement.
- **Motion:** with `prefers-reduced-motion: no-preference`, tracks draw out from the centre over 1.1s (`cubic-bezier(0.16, 1, 0.3, 1)`), ranks 1 to 5 staggered 0.05s to 0.3s; dots, leaders and tags fade in over 0.5s after 0.85s. Hovering a tag or a further story in the list dims every other spray and leader to 0.12 opacity (0.25s). With reduced motion there is no animation.

### Busiest-Hour Chip
- **Shape:** 6px radius, 2px Chip Lemon border, 350 x 51px.
- **Text:** "Busiest HH:00–HH:00 UTC" in the chip type, Chip Lemon.
- **Hover:** a 12% yellow fill. It links to the hour table when the edition records hourly counts; otherwise it is plain text.

### Hour Table
- **Style:** 24 cells, Grid Line borders, mono. Hour label 14px Ice in a 25px row; count 21px Cream in a 37px row.
- **Peak:** 2px yellow outline, the label row filled yellow with Vacuum text, the count in yellow.

### Wires (news headlines)
- **Large (front-page lead):** source and time in 15px Lilex Ice; the outlet's headline in Source Serif 4 700; then the gap line in 14px Barlow Steel, for example "18h 39m after the first Quantum token".
- **Small (under a further story):** source, time and gap on one line (the gap drops to its own line at 600px and below), headline in 15px Lilex.
- **Story page:** a numbered list with the headline in serif, then "Source, date, time UTC." and a full sentence: "Posted N hours M minutes before/after the first of these tokens launched." A fine-print note states the headlines are shown beside the tokens, not as their cause.
- The gap line is required: the editorial rules require each news item to show the time between it and the first token. Our text never paraphrases the article or states a cause.

### Further Stories
- Headline in Title type as a link with no underline at rest; Rule Soft lines between items. Under it either the story's first news item as a small wire, or, for stories launched within 6 hours, the first and last launch times in 20px mono.

### Tallies
- Figure above, Cream 21px label below (`column-reverse` keeps the label second in the DOM order). Rule Soft dividers between. The most copied name uses #F6E27A at 46px and truncates with an ellipsis.

### Navigation
- **Masthead:** the title links home; compact masthead (64px) on every page but the front, with a note ("Story 5 of 9") in the dateline on story pages.
- **Footer nav:** Lilex 16px Cream links with no underline, "·" separators in Steel; underline on hover. Always includes "Data by Coingecko API".
- **Links in text:** Cream with a 1px Ring underline at 0.18em offset; hover turns text and underline yellow.
- **Focus:** 2px Ice outline, 3px offset, on every focusable element.

### Token Table (story page)
- Mono caption in Ice, sticky header row on Vacuum with Ring rule, Rule lines between rows, long values wrap anywhere. Links out to Solscan and GeckoTerminal only.

### Launch Timeline (story page)
- Per-minute bins as bars in the story's signal colour (3px top radius), hover turns a bar Cream; Rule grid lines; dashed Ice vertical marks for news items with mono labels.

### Archive Grid
- One card per edition: its dial as a 240px image (sprays, mesh, dashed ring and red rim, no labels), the edition number and date in Ice mono, and the lead headline in Cream. A lead whose theme has a death word prints no headline here, since no news sits beside it.

### Share Card (`/edition/DATE/card.png`)
- 1200 x 630 PNG on Vacuum: Patua One masthead, Ice mono edition line, a Rule line, the day's count in Track Yellow at 118px Barlow Semi Condensed ExtraBold over "TOKENS LAUNCHED", the lead headline in Barlow SemiBold (42px down to 22px to fit three or four lines in a 580px column), the next stories as chips under a 40 x 3px bar in their signal colours, the dial at 460px on the right, and "Data by Coingecko API" with the edition's hash in Steel mono.
- Leaves out any story whose theme has a death word, and any text its fonts have no glyphs for; when the headline cannot be printed it prints the story count instead.

## Do's and Don'ts

### Do:
- **Do** draw the dial from the edition's data only: sprays aimed at each story's busiest hour, one track per N tokens with the same N for every story, the red rim as launches per hour.
- **Do** state the dial's encoding in a visible note and in the figure's `aria-label`, with the real N.
- **Do** give every news item its source, its posting time and a gap line measured from the first token of the story's theme.
- **Do** use Track Yellow for the day's totals and the lead story, and the rank's signal colour wherever a specific story is drawn or headed.
- **Do** set times, dates and sources in Lilex, and outside outlets' headlines in Source Serif 4.
- **Do** separate sections with Rule Strong and items within a section with Rule Soft.
- **Do** keep the front page as a 1024px cover: scale it with `zoom` above 1104px, stack it below 960px.
- **Do** keep tabular figures on every number.

### Don't:
- **Don't** use red for anything other than launches per hour.
- **Don't** draw invented or decorative tracks, sample counts or placeholder sprays in the dial or the chip.
- **Don't** add box shadows, glows or card containers; the system is flat.
- **Don't** paraphrase a news article or imply it caused the tokens; show the outlet's headline as written.
- **Don't** show prices, price charts, buy links or token logos.
- **Don't** add a light theme; the ground is always Vacuum.
