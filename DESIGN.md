# SONORA design system

Recorded from the shipped frontend (`frontend/src`). Mode: **Operate** — a working tool for
producers who listen and inspect for long sessions in dim rooms, so the interface is dark-first
and light is reserved for data.

## World

A listening lab where every number is read off a calibrated scale. The world contributes four
things only: the palette, the type pairing, data density, and one signature move — the **tuner
scale** (a 0–100 scale with ticks and a needle). Navigation, tabs, buttons, inputs and tables are
standard web controls.

**Signature move.** Each of the six dimensions is a horizontal tuner scale: minor ticks every 2,
major every 10, longer ticks at the category bounds (20/40/60/80); the needle is the dimension's
colour with a soft glow; a translucent halo spans ± the score's uncertainty; low-confidence
needles are dashed (confidence never relies on colour); while the track plays a short cyan tick
marks the value of the window under the playhead. The same cyan needle is the playhead in every
time-based view (transport, waveform, timeline, spectrogram, chromagram, 3D landscape).

## Tokens (`src/app/globals.css`)

| Role | Value | Use |
|---|---|---|
| `--bg` | `#0b0a10` | page ground (violet-tinted near-black) |
| `--bg-sunken` | `#07070b` | rail, chart wells, inputs |
| `--panel` / `-2` / `-3` | `#111118` / `#16161f` / `#1c1c27` | panels, hover, raised controls |
| `--line` / `-2` / `-3` | ink at 7 / 12 / 20 % | hairline seams (no drop shadows on panels) |
| `--text` / `-2` / `-3` | `#ecebf3` / `#b6b4c6` / `#8d8ba0` | primary, secondary, muted |
| `--violet` | `#8b6cff` | selection, primary actions, labelled sections |
| `--cyan` | `#3fd8f0` | playhead, "now", active tab underline, progress |
| `--magenta` | `#ff4fa8` | transitions/events, peak hold |
| status | `#0ca30c` `#fab219` `#ec835a` `#d03b3b` | good / warning / serious / critical only, always with a label |

**Data series** (validated with the dataviz validator on `#111118`, dark mode, all checks pass in
this order): Energy `#d55181`, Danceability `#c98500`, Valence `#3987e5`, Acousticness
`#199e70`, Instrumentalness `#9085e9`, Emotional Intensity `#008300`.
**Comparison tracks** A/B/C: `#3987e5`, `#d95926`, `#199e70` (validated all-pairs; hence the
three-track cap). Text never wears a series colour; a dot or line key beside it carries identity.

**Spectrogram colour maps:** `sonora` (near-black → violet → cyan → white), magma, inferno,
viridis, mono — all monotonic in lightness.

## Type

Geist (UI) and Geist Mono (every figure, unit, timestamp and scale tick, tabular numerals). Sizes:
11 / 12 / 13 (body) / 15 / 17 (readouts) / 22 (track title) / 28 (scale values) / 30–36 (home
heading). No eyebrow labels above headings; headings carry their own weight.

## Components

- **Shell:** fixed 232 px rail (wordmark, four nav items with cyan active icon, recent analyses
  with a status bar per row, model status dots) + fixed 76 px transport bar. Under `md` the rail
  becomes a drawer behind a menu button; the transport drops the skip/replay buttons.
- **Build notes (`/notes`):** background reading, so it is not a nav item: one 11 px link at the
  foot of the rail and one line inside the feature it describes. A note is data
  (`src/lib/notes/*.ts`: chapters of paragraphs, quotes, figures, result lines, tables) rendered by
  `components/notes/NoteArticle.tsx` in the Methods layout (sticky "on this page" list, 68-character
  reading column at 14 px, figures up to 860 px). Outcomes use the status chips with their label
  (Failed / Passed / Partly / Open). Strips of a whole level scroll sideways inside their own
  wrapper on a phone; the page never does.
- **Panel:** `--panel` with a hairline border, 8 px radius, header row (title + actions, wraps).
  Panels are content regions, never a grid of identical cards.
- **Tabs:** text tabs with a 2 px cyan underline; scroll horizontally on small screens.
- **Segmented control / Toggle / Chip / Button / IconButton:** see `src/components/ui.tsx`.
  Chips carry semantic tone: violet = trained model, cyan = measured / similarity, neutral = derived.
- **Charts:** 2 px round-joined lines, hairline grids, 8 px markers with a 2 px surface ring, bars
  ≤ 24 px with 4 px rounded data ends, crosshair tooltips (values lead, labels follow), legends for
  ≥ 2 series, a single y-axis. Canvas for matrices, SVG for lines.

## Motion

One authored moment: tuner needles and halos settle from 0 to their value (900 ms,
`cubic-bezier(.16,1,.3,1)`) when a profile appears. Everything else is state feedback (150 ms
colour transitions, the live playhead). `prefers-reduced-motion` removes animation.

## States

Every async surface has loading (spinner + text), empty (dashed panel with the next action),
error (critical-tinted message naming the recovery) and, for jobs, queued / running (per-stage
progress) / failed (retry) / cancelled states. Missing models or skipped stages are shown, not hidden.

## Browser surfaces

Themed selection (violet 40 %), focus ring (2 px violet, 2 px offset), thin custom scrollbars,
cyan caret, `color-scheme: dark`.

## Responsive

Desktop-first; single-column grids below `md`/`xl`; charts and canvases measure their container
(no fixed widths) so nothing scrolls horizontally at 375 px; tables that cannot shrink live in
`overflow-x-auto` wrappers.
