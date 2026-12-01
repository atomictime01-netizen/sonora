# SONORA

**Understand the science behind the sound.**

<img width="1573" height="813" alt="Screenshot 2026-11-05 230152" src="https://github.com/user-attachments/assets/0f51599d-ef41-452b-9fa8-378a035ad5f7" />
<img width="1572" height="827" alt="Screenshot 2026-11-05 230019" src="https://github.com/user-attachments/assets/c34ff133-6103-42d9-ac2d-c449e7d4477a" />
<img width="1882" height="887" alt="Screenshot 2026-11-05 225827" src="https://github.com/user-attachments/assets/8f869286-de11-44c1-bb40-9ff7e56136f7" />


SONORA is a local music-intelligence lab. Upload a recording and it measures it, runs
pretrained music models over it, and explains why it sounds the way it does — while you
listen to it.

- **Six core dimensions (0–100):** Energy, Danceability, Valence, Acousticness,
  Instrumentalness and Emotional Intensity — each with its evidence, a ± uncertainty band,
  and a confidence label.
- **Mood intelligence:** 32 moods in four families plus open-vocabulary descriptors, each
  with the classifier / similarity evidence behind it and the moments it is strongest.
- **Acoustic fingerprint:** tempo, key and mode tendency, EBU R128 loudness and range, true
  peak, spectral shape, harmony, groove, production measurements — labelled as *measured*,
  *derived* or *estimated*.
- **Emotional timeline:** overlapping-window analysis, sections (with evidence-gated labels
  such as Intro / Chorus / Drop), transitions and a narrative.
- **Visualisation lab:** WaveSurfer waveform (zoom, loop ranges, sections), STFT / mel / CQT
  spectrograms, chromagram, live FFT spectrum, oscilloscope and a 3D landscape — all from the
  actual audio, synchronised with playback.
- **Ask SONORA:** questions answered only from the analysis (an AI model via Pollinations.ai by default, or a
  local grounded engine), plus a CLAP probe for “does this sound like *X*?”.
- **Comparison:** up to three tracks — radar overlay, score table, mood comparison, timeline
  overlay, fingerprint differences and “how are these tracks different?”.
- **Exports:** full JSON, six CSV tables, a self-contained printable HTML report, PNG images
  of the spectrogram and chromagram.

Everything runs on this machine. Audio is never uploaded anywhere unless you explicitly enable
the optional remote audio model.

---

## Quick start (Windows, macOS or Linux)

Requirements: **Python 3.12**, **Node.js 20+**, **FFmpeg** on `PATH`, ~2.5 GB free disk,
8 GB RAM recommended (CLAP needs ~1.5 GB; disable it with `SONORA_ENABLE_CLAP=false` on smaller
machines).

```bash
# 1. Backend
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
python scripts/download_models.py          # Essentia ONNX (~30 MB) + CLAP (~780 MB)
uvicorn sonora.main:app --host 127.0.0.1 --port 8000
```

```bash
# 2. Frontend (second terminal)
cd frontend
npm install
npm run dev                                 # http://localhost:3000
```

Open <http://localhost:3000>, drop in a recording, choose **Quick** or **Deep**, and press
**Analyse recording**. The analysis page streams real progress per stage; you can listen,
scrub and cancel while it runs.

The frontend proxies `/api/*` to `SONORA_API_URL` (default `http://127.0.0.1:8000`), so the
browser sees a single origin (needed for the Web Audio analyser). To use a backend on another
machine — e.g. a GPU server — set `SONORA_API_URL` before `npm run dev`.

### Optional extras

| What | How |
|---|---|
| AI-written explanations, Ask SONORA and comparison write-ups | On by default via [Pollinations.ai](https://pollinations.ai) (free, no key; model `openai`). Optional `POLLINATIONS_TOKEN` raises rate limits. To use Claude instead, set `SONORA_LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY=...` in `backend/.env` (a key merely inherited from your shell is ignored). `SONORA_LLM_PROVIDER=none` keeps everything local. Only derived numbers are sent — never audio. See `backend/.env.example`. |
| Remote audio-language model (e.g. MOSS-Audio on a GPU box behind an OpenAI-compatible API) | Set `SONORA_REMOTE_AUDIO_LLM_URL` (+ `_MODEL`, `_KEY`). Deep analysis then shows an opt-in toggle that sends one 30 s excerpt. |
| Calibrated mood probabilities | Run `python scripts/calibrate_moods.py labels.csv --audio-dir DIR` on labelled validation audio. |
| Better tag normalisation | Rebuild reference statistics on a larger, representative folder: `python scripts/build_reference_stats.py --dir DIR`. |

All settings are listed in [`backend/.env.example`](backend/.env.example).

---

## Using it

| Screen | What it does |
|---|---|
| **New analysis** | Drag-and-drop or browse; format, size and duration are validated before upload. Choose Quick (~15–30 s per track on a 4-core laptop) or Deep (~1–3 min). Toggle keeping it in the library, AI-written prose, and cache reuse. |
| **Analysis → Overview** | Key readouts, the six tuner scales (needle halo = ± uncertainty, dashed needle = low confidence, cyan tick = value at the playhead), ranked moods with drill-down evidence and timestamps, discovered descriptors, and the explanation (observations vs interpretation). |
| **Analysis → Timeline** | Emotional development curves with sections and transitions; click to jump and inspect a moment; loudness curve; section table with label evidence; narrative. |
| **Analysis → Halo visualiser** | A circular, NCS-style spectrum ring driven by the live audio *and* the analysis: colour follows valence, reach follows energy, glow follows emotional intensity, the pulse combines the kick drum with the beat grid (scaled by danceability), tonal tension makes the ring wobble, and detected events fire shockwaves. The outer orbit shows the whole track's intensity journey with the playhead. Click to play/pause, double-click for full screen; a Classic style turns the emotion mapping off for comparison, and **NCS sphere** shows a 3D ball of ~18k glowing dots that ripples with the bass, mids and highs (NCS green or emotion colour). |
| **Analysis → Visualisation lab** | Spectrogram (STFT log/linear, mel, CQT; colour maps; frequency ranges; zoom/pan; hover readout; follow playhead; PNG), chromagram, live spectrum, oscilloscope, 3D landscape. |
| **Analysis → Fingerprint** | Spectral balance, pitch-class profile, groove grid, sonic-character radar, instrumentation and style estimates, the full feature table and raw model outputs. |
| **Analysis → Geometry Dash level** | Makes a level file for the game from the analysed track: difficulty, game modes, how busy, variations, and decoration (copied from the source levels, bare, or designed). Needs the separate `gd-maker` project with its section library and physics simulator next to this repository; where that is missing the tab says so. Copied decoration is other creators' work: it is only offered on your own machine, every result lists its source levels, and the files are not for upload. |
| **Ask SONORA** | Side panel with suggested questions, AI/local engine switch and the CLAP descriptor probe. |
| **Compare** | Pick two or three analyses. |
| **Library** | Search, keep/temporary toggle, delete one or all, history default, storage location and usage. |
| **Methods & models** | The live scoring recipe, model cards and licences, privacy statement. |
| **Build notes** | A quiet link at the foot of the rail (`/notes`): illustrated write-ups of how parts of SONORA were made. The first is the Geometry Dash level tab; its long version is [docs/GD_LEVEL_GENERATOR_TIMELINE.md](docs/GD_LEVEL_GENERATOR_TIMELINE.md). |

Keyboard: **Space** play/pause · **← / →** seek 5 s (Shift: 1 s) · **L** toggle loop · **Home** start.

Command line: `python scripts/analyse_file.py track.mp3 --mode deep` analyses a file without the server.

---

## Hosting it on the web

The public site is split in two:

- **Website — Vercel.** The Next.js app in `frontend/` (root directory `frontend`). It is built with
  `NEXT_PUBLIC_SONORA_STORAGE=browser` and `NEXT_PUBLIC_SONORA_API_URL=<engine URL>`.
- **Analysis engine — this PC, through Tailscale Funnel** (step-by-step tunnel setup:
  [deploy/local-engine/README.md](deploy/local-engine/README.md)). Start it with
  `powershell -ExecutionPolicy Bypass -File deploy\local-engine\start-engine.ps1`. It runs a
  separate public instance on port 8001 (`SONORA_PUBLIC=true`, data in `backend/data-public`) and
  publishes it at the machine's fixed Funnel address (`https://<pc>.<tailnet>.ts.net`). Your own
  library on port 8000 is untouched. The website only works while the PC is on and the script runs.
  `deploy/huggingface/` holds a ready Dockerfile for a Hugging Face Docker Space instead (needs a
  Hugging Face PRO plan).

In this mode each visitor's library (audio, results, spectrograms, CLAP data) lives in their own
browser (IndexedDB). The server is a shared, temporary engine:

- every browser sends a random key (`X-Sonora-Client`), and visitors can only see or open their
  own analyses — there is no shared library;
- audio is deleted from the server about 15 minutes after its analysis, results after 6 hours;
- when a feature needs the server's copy and it has expired (Ask SONORA, exports, comparison,
  the CLAP probe, re-analysis), the browser restores it with `POST /api/analyses/{id}/restore`;
- per-IP upload limits, at most two analyses in progress per visitor, 10-minute / 100 MB tracks.

Pushing to `main` on GitHub redeploys the website. Engine changes take effect when you restart
the start script.

## How it works (short version)

1. **Signal processing** (librosa, NumPy, SciPy, FFmpeg) — loudness (BS.1770 / R128, true peak),
   STFT descriptors, HPSS, beat tracking, groove grid, key profiles, harmony, tension.
2. **Learned representations** — Essentia **EfficientNet-Discogs** and **MusiCNN** embeddings via
   ONNX Runtime (CPU), **LAION CLAP** for audio–text similarity (Deep).
3. **Classifiers** — 15 Essentia heads (mood, danceability, voice/instrumental, acoustic/electronic,
   timbre, engagement, MTG-Jamendo mood/theme and instruments) and DEAM/emoMusic arousal–valence.
4. **Temporal analysis** — the same scoring on overlapping windows; self-similarity segmentation.
5. **Fusion** — documented weighted evidence fusion into dimensions and moods, with
   agreement-based confidence; missing evidence is disclosed, never invented.
6. **Interpretation** — a deterministic explanation composer; optionally an AI model (Pollinations or Claude), from derived data only.

Details: [docs/METHODOLOGY.md](docs/METHODOLOGY.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
[docs/MODELS.md](docs/MODELS.md) · [docs/EVALUATION.md](docs/EVALUATION.md). How the level generator was
built, failed attempts included: [docs/GD_LEVEL_GENERATOR_TIMELINE.md](docs/GD_LEVEL_GENERATOR_TIMELINE.md).

---

## Testing

```bash
cd backend
python -m pytest -q              # 27 tests: signal layer, fusion, pipeline, API, remote provider
python scripts/fetch_test_audio.py       # downloads the 27-track CC corpus (local use only)
python scripts/evaluate_corpus.py --mode deep
```

`tests/test_signal.py` checks the Essentia mel front-end against Essentia's own regression values
when `tests/data/vignesh.wav` is present (download link in the test).

---

## Privacy and security

- The API binds to `127.0.0.1`; uploaded audio is served only back to the local frontend.
- Uploads are validated by extension, magic bytes and `ffprobe` (audio stream required, video
  rejected), size- and duration-limited, stored under random IDs and never published.
- With **history off**, analyses and their audio are deleted automatically after the retention
  window (default 2 h); temporary uploads are cleaned hourly.
- Analysis runs in a separate worker process; FFmpeg is invoked without a shell and with timeouts.
- The AI text provider (Pollinations.ai by default) receives only derived numbers and labels —
  never audio or file paths. Turn the toggle off per analysis, or set `SONORA_LLM_PROVIDER=none`.
  The remote audio model receives a 30 s excerpt only when you tick its box for that analysis.
- Hugging Face access is forced offline at runtime; models load only from `backend/model_store/`.

## Licences

SONORA's own code: all rights reserved, see [LICENSE](LICENSE). State of the project and how it is
hosted: [HANDOVER.md](HANDOVER.md). Third-party models keep their licences:
**Essentia models — CC BY-NC-SA 4.0 (non-commercial use only)**, LAION CLAP — Apache-2.0.
The evaluation corpus is Creative Commons / public-domain music listed with attribution in
`backend/test-audio/manifest.json`; several tracks are non-commercial and none are redistributed.

## Known limitations

- Dimensions and moods are model estimates of perceived qualities, not ground truth. They were
  sanity-checked on a 27-track corpus without human ratings (see docs/EVALUATION.md); no claim of
  scientific accuracy is made.
- Mood percentages are uncalibrated evidence strengths until you run the calibration script.
- The danceability classifier and corpus make danceability correlate strongly with electronic
  production; quiet acoustic music with a strong groove may be under-rated.
- Structure labels are rule-based and conservative; many sections keep neutral names.
- CPU-only inference: Deep analysis of a 5-minute track takes ~2–3 minutes on a 4-core laptop.
- No accounts or multi-user isolation — SONORA is designed for one person on one machine.
