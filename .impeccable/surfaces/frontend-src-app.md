---
version: 1
slug: "frontend-src-app"
primary_target: "frontend/src/app"
related_targets: []
---

# SONORA app shell — surface brief

Scope: the whole SONORA web app (upload/home, analysis dashboard with Overview / Timeline / Lab / Fingerprint, Ask panel, Compare, Library, Methods). Visitor mode: Operate.

Audience & job: producers and musicians drop in a track and want to read its musical profile while listening, scrub to moments, inspect the spectrum, ask why, and compare against references. Constraints: CPU-only analysis (Quick ~15 s, Deep ~1-2 min), local single-user, scores must always show evidence + uncertainty; brief pins near-black/charcoal ground with violet/cyan/magenta accents, restrained glow, waveform patterns.

## Direction contract

THESIS: A listening lab where every number is read off a calibrated scale. Refuses the category default of six donut gauges and stacked SaaS cards.

OWN-WORLD: Violet-tinted near-black ground (#0b0a10), charcoal panels on hairline seams, no drop shadows. Brand violet for selection and primary actions, cyan reserved for the playhead/needle and "now", magenta for peaks and alerts. Data series use the validated six-hue set. Geist for UI, Geist Mono for every figure, unit and scale tick.

STORY: The visitor sees the track's identity in one read (six tuner scales + top moods), presses play, watches the needle sweep the waveform, timeline and spectrogram together, clicks a moment to see what is happening there, and asks SONORA why.

FIRST VIEWPORT: Left rail nav; persistent transport bar at bottom. Dashboard: track header row (title, format, mode, actions), then a waveform strip with section markers across full width; below, the six tuner scales in a 2x3 grid beside the ranked mood list, fingerprint key readouts in a mono strip.

FORM: Grounded candidate 7 of 7 — the tuner dial (calibrated horizontal scale, glowing needle, station marks). seed:6df3b72033187b89. Signature move: each 0-100 dimension is a tuner scale whose needle glow width is its ± uncertainty; the cyan playhead needle sweeps every time-based view in sync. Raise kept from emission-line challenger: low-confidence estimates draw dashed, never by colour alone.

RISK: Tuner metaphor could read as retro costume; it is held to scales, ticks and needle only — all controls stay standard web controls.

Unresolved: none.
