# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js 16 (App Router, TypeScript, Tailwind CSS 4) frontend proxying to a Python FastAPI analysis backend (librosa DSP, Essentia ONNX models, LAION CLAP via PyTorch). Chosen in the original brief; confirmed.

## Users

Music producers and musicians who make or mix music and want to understand why a recording sounds the way it does — their own mixes, references they are chasing, or tracks they are studying. They are fluent in production vocabulary (BPM, key, LUFS, sidechain, spectral balance) and expect DAW-like precision rather than hand-holding. Researchers and curious listeners are secondary audiences.

## Product Purpose

SONORA analyses an uploaded recording and explains what makes it sound the way it does: six 0-100 musical dimensions (Energy, Danceability, Valence, Acousticness, Instrumentalness, Emotional Intensity) with confidence, multi-label moods with evidence, an acoustic fingerprint of signal measurements, an emotional timeline with sections and transitions, real-data visualisations, grounded explanations, an assistant that answers questions from the analysis, and multi-track comparison. Success is a producer trusting the numbers enough to act on them — because every number shows its evidence and its uncertainty.

## Positioning

Measured, evidence-carrying analysis rather than opaque scores: every dimension and mood exposes the trained-model outputs, signal measurements and weights it was fused from, separates measurement from interpretation, and never presents uncalibrated scores as probabilities. All audio processing runs locally.

## Operating Context

Single user on their own machine (localhost). Typical loop: drop in a track, listen while inspecting the analysis, scrub the timeline, open the spectrogram/3D landscape, ask why something feels a certain way, compare against a reference track. Quick analysis (~15-20 s) for a fast read; Deep analysis (~1-2 min on CPU) for timeline, sections, CLAP moods and explanations. Hardware baseline: 4-core laptop CPU, 8 GB RAM, no usable GPU.

## Capabilities and Constraints

- Formats: MP3, WAV, FLAC, M4A, AAC, OGG/Opus; up to 200 MB and 12 minutes (configurable).
- Local history library is optional: with history off, analyses and audio auto-delete after a retention window.
- Claude (Anthropic API) writes explanations and answers Ask SONORA only when an API key is configured; only derived numbers are sent, never audio. Without a key, a local grounded engine answers.
- Comparison supports up to three tracks at once (palette validated for all-pairs colour separation).
- Non-commercial use only: the Essentia models are CC BY-NC-SA 4.0. Licences must stay disclosed in-app and in docs.
- No accounts, no multi-user isolation (out of scope).

## Brand Commitments

Name: SONORA. Tagline: "Understand the science behind the sound." Binding visual direction from the brief: near-black and charcoal backgrounds, electric violet, cyan and magenta accents, restrained glow, precise typography, waveform-inspired patterns; inspired by (not copying) Ableton Live, Teenage Engineering, Spotify audio intelligence, Linear and scientific visualisation software. Avoid excessive glassmorphism, oversized gradients, unnecessary cards and generic SaaS layouts.

## Evidence on Hand

- Evaluation corpus: 27 Creative Commons / public-domain recordings in `backend/test-audio/` with licences in `manifest.json` (local testing only; several are non-commercial).
- No user testimonials, benchmarks against human ratings beyond the models' published metrics, or customers exist; none may be invented.

## Product Principles

1. Every number earns trust by showing its evidence, scale and uncertainty.
2. Measurement and interpretation are always visibly distinct.
3. The recording is the centre: listening and inspecting happen together, in sync.
4. Never fabricate — a missing model or failed stage is disclosed, not papered over.
5. Local and private by default; anything leaving the machine is opt-in and stated.

## Accessibility & Inclusion

Colour never carries meaning alone (legends, labels, table views); keyboard access to playback, timeline seeking and tabs; respects reduced-motion preferences.
