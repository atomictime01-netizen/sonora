# Architecture

```
Browser (Next.js 16 / React 19)                       Python backend
┌──────────────────────────────┐   /api/* rewrite   ┌─────────────────────────────────────────┐
│ App shell: rail + transport  │ ─────────────────▶ │ FastAPI (event loop, localhost only)    │
│  one global <audio> element  │                    │  upload validation · ffprobe · SQLite   │
│  Web Audio AnalyserNode      │ ◀── range audio ── │  exports · Ask SONORA · compare · probe │
│ WaveSurfer · canvas · R3F    │ ◀── uint8 visuals  │            │ multiprocessing queues      │
└──────────────────────────────┘                    │            ▼                            │
                                                    │ Analysis worker process (spawned once)  │
                                                    │  L1 DSP: FFmpeg, librosa, SciPy         │
                                                    │  L2/3 models: ONNX Runtime, PyTorch CLAP │
                                                    │  L4 timeline + structure                │
                                                    │  L5 fusion · L6 explanation (± AI text) │
                                                    └─────────────────────────────────────────┘
                                                      data/analyses/<id>/ result.json, visuals/*.u8
```

## Process model

- **API process** — FastAPI/uvicorn. Validates uploads (extension, magic bytes, ffprobe, size and
  duration), stores the original under a random id, creates a browser-safe playback copy only when
  needed (AAC), and dispatches jobs. Serves audio with HTTP range support, results gzip-compressed,
  and visual matrices as compact binaries.
- **Worker process** — spawned once (`multiprocessing`, spawn context), loads models once, warms
  numba kernels, runs jobs sequentially. Running analysis in-process starved the event loop through
  GIL contention (uploads timed out while a track was analysing); the worker isolates the CPU load
  so uploads, polling and audio streaming stay responsive. Progress snapshots and terminal events
  flow back over a queue; cancellation is a shared `multiprocessing.Event` checked cooperatively;
  a crashed worker is detected, its job marked failed, and a new worker started.
- **Cleanup thread** — every 10 minutes deletes expired temporary analyses, orphaned folders and
  stale temp uploads.

## Data flow of one analysis

1. Decode: 22.05 kHz mono (DSP), 16 kHz mono with matched resampler (Essentia), 48 kHz (CLAP, Deep).
2. Streaming loudness pass on the native-rate stereo decode.
3. Frame features → rhythm → tonal.
4. Learned models per patch (EffNet + heads, MusiCNN + regressors, CLAP windows); per-patch outputs kept.
5. Timeline windows aggregate measurements and patch outputs, then score with the same functions as the track.
6. Global evidence → six dimensions → moods (+ timestamps, blends, descriptors).
7. Structure and events (Deep) → narrative → explanation (→ Pollinations or Claude, if enabled).
8. Visual matrices (STFT dB, mel dB, CQT dB, chroma) pooled to ≤ 6000 columns, quantised to uint8.
9. `result.json` (schema `sonora.analysis/1`) with model identifiers, configuration, timings and
   disclosures. Results are cached by SHA-256 + mode + engine version.

## Frontend

- `src/lib/player.ts` — the single `<audio>` element (persistent across routes), lazily created
  AudioContext/AnalyserNode, a zustand store and a requestAnimationFrame playhead hook.
- `components/viz/Waveform` — WaveSurfer 8 bound to the shared element (sections as regions,
  drag-selection becomes the loop range, zoom, timeline).
- `components/viz/MatrixView` — canvas renderer for spectrogram/chroma: per-row bin mapping for
  linear/log/mel/CQT scales, max-pooling per pixel column, zoom/pan, hover readout, playhead.
- `components/viz/LiveScopes` — real-time FFT spectrum and triggered oscilloscope.
- `components/viz/Landscape3D` — React Three Fiber terrain from the mel matrix with a playhead plane.
- `components/scores/TunerScale` — the six dimension scales.
- Next.js `cacheComponents` is on; dynamic params and `usePathname` are read inside `<Suspense>`.

## Technology choices

| Choice | Why |
|---|---|
| **FastAPI + Python** | The audio/ML ecosystem (librosa, ONNX Runtime, PyTorch, transformers) lives in Python. |
| **librosa** over Essentia's DSP | Essentia publishes no Windows wheels; librosa covers the DSP and Essentia's mel front-end was re-implemented and verified. |
| **Essentia models via ONNX Runtime** | The best CPU-sized music models with published task heads and metrics; ~30 MB total; no TensorFlow dependency. |
| **LAION CLAP** | Open-vocabulary, extensible mood similarity under Apache-2.0. |
| **SQLite + folders** | Local single-user storage; transparent and deletable. Postgres/Supabase would only matter for a hosted multi-user deployment. |
| **Next.js rewrites** | One origin for the browser, so the Web Audio analyser can read the audio without CORS tainting. |
| **WaveSurfer.js 8** | Mature waveform rendering with regions, timeline and external media support. |
| **Canvas for spectrograms** | Millions of cells; SVG would be too slow. SVG is used for the line charts. |
| **React Three Fiber** | Declarative Three.js with orbit controls for the 3D landscape. |
