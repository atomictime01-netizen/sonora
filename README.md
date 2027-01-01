# SONORA — Local Music-Intelligence Lab

**Upload a recording, listen while it runs, and see the measurements, moods, structure and acoustic evidence behind how it sounds — all locally on your machine.**

<img width="1573" height="813" alt="SONORA overview screen showing core dimensions, mood intelligence and explanation" src="https://github.com/user-attachments/assets/0f51599d-ef41-452b-9fa8-378a035ad5f7" />
<img width="1572" height="827" alt="SONORA emotional timeline and section breakdown" src="https://github.com/user-attachments/assets/c34ff133-6103-42d9-ac2d-c449e7d4477a" />
<img width="1882" height="887" alt="SONORA visualisation lab with spectrograms and live audio views" src="https://github.com/user-attachments/assets/8f869286-de11-44c1-bb40-9ff7e56136f7" />

---

## What SONORA Does

SONORA combines DSP signal processing (`librosa`, NumPy, SciPy, FFmpeg) with pretrained music models (Essentia ONNX + LAION CLAP) in a FastAPI backend and Next.js frontend:

- **Six core dimensions (0–100):** Energy, Danceability, Valence, Acousticness, Instrumentalness and Emotional Intensity — each with a ± uncertainty band, confidence label and underlying evidence.
- **Mood intelligence:** 32 moods across four families plus open-vocabulary CLAP descriptors, showing the moments each mood peaks.
- **Acoustic fingerprint:** Tempo, key/mode tendency, EBU R128 loudness & range, true peak, spectral shape, harmony and groove — explicitly labelled as *measured*, *derived* or *estimated*.
- **Timeline & sections:** Overlapping-window trajectories, evidence-gated section labels (Intro / Chorus / Drop), transitions and narrative.
- **Visualisation lab & Halo visualiser:** WaveSurfer waveform, STFT / mel / CQT spectrograms, chromagram, live FFT spectrum, oscilloscope, 3D landscape and an audio-reactive circular Halo / 3D NCS sphere visualiser.
- **Ask SONORA & Compare:** Grounded Q&A from derived analysis data only (local engine, Pollinations.ai, or optional Claude), open-text CLAP probe ("does this sound like *X*?"), and side-by-side comparison of up to 3 tracks.
- **Exports & CLI:** Full JSON (`sonora.analysis/1`), six CSV tables, self-contained printable HTML report, PNG spectrograms, and a headless CLI (`scripts/analyse_file.py`).
- **Companion integration ([gd-maker](https://github.com/atomictime01-netizen/gd-maker)):** Optional **Geometry Dash level** tab that pairs SONORA's deep beat/section/drop analysis with our open-source 240 Hz simulator-verified Geometry Dash level generator ([live project showcase](https://atomictime01-netizen.github.io/gd-maker/)).

Audio stays on your machine — nothing is uploaded unless you explicitly enable the optional remote audio-language model.

---

## Quick Start

### Prerequisites

- **Python 3.12**
- **Node.js 20+**
- **FFmpeg** on `PATH`
- **~2.5 GB free disk** and **8 GB RAM** recommended (set `SONORA_ENABLE_CLAP=false` in `backend/.env` on smaller machines or Windows PCs where Smart App Control blocks PyTorch — beats, loudness, sections and Essentia all run without CLAP).

### 1. Clone and start the backend

```bash
git clone https://github.com/atomictime01-netizen/sonora.git
cd sonora/backend
python -m venv .venv
```

Activate the virtual environment:
- **Windows (PowerShell):** `.venv\Scripts\Activate.ps1`
- **macOS / Linux:** `source .venv/bin/activate`

Install dependencies, download the pretrained models, and launch FastAPI:

```bash
pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
python scripts/download_models.py        # Essentia ONNX (~30 MB) + LAION CLAP (~780 MB)
uvicorn sonora.main:app --host 127.0.0.1 --port 8000
```

### 2. Start the frontend (second terminal)

```bash
cd sonora/frontend
npm install
npm run dev                              # http://localhost:3000
```

Open <http://localhost:3000>, drop in an audio file, pick **Quick** (~15–30 s) or **Deep** (~1–3 min), and click **Analyse recording**.

> The frontend proxies `/api/*` to `SONORA_API_URL` (default `http://127.0.0.1:8000`). Set `SONORA_API_URL` before `npm run dev` to point at a remote backend.

---

## Headless CLI Usage

Analyse any audio file without starting the web server:

```bash
cd backend
python scripts/analyse_file.py path/to/track.mp3 --mode deep --out ./out
```

Supported flags (from `backend/scripts/analyse_file.py`): `--mode quick|deep` (default `deep`), `--out DIR`, `--llm` (opt in to an LLM-written explanation when configured).

Example console output:

```text
  [  8.3%] decode
  [ 25.0%] signal
  ...
track.mp3  (184s, deep, 42.6s)
  Energy                78.4  ±6.2  conf 0.84  high
  Danceability          71.2  ±7.0  conf 0.81  high
  moods: energetic 82, uplifting 68, driving 64, ...
  128.0 BPM · A minor · -9.4 LUFS · LRA 6.2
  sections: intro@0 | verse@16 | chorus@48 | ...
  output: out/result.json
```

---

## App Screens & Shortcuts

| Screen | What it shows |
|---|---|
| **New analysis** | Drag-and-drop upload with format/size/duration checks; Quick or Deep mode; library retention, AI prose and cache toggles. |
| **Overview** | Six tuner scales (needle halo = ± uncertainty, cyan tick = value at playhead), ranked moods with peak timestamps, descriptors, and explanation. |
| **Timeline** | Emotional curves, loudness curve, section table with label evidence, transitions and narrative. |
| **Halo visualiser** | Audio- and emotion-reactive spectrum ring + 3D **NCS sphere** (~18k dots). Click to play/pause, double-click for fullscreen. |
| **Visualisation lab** | STFT / mel / CQT spectrograms (zoom, pan, hover readout, PNG export), chromagram, live FFT, oscilloscope, 3D landscape. |
| **Fingerprint** | Spectral balance, pitch-class profile, groove grid, instrumentation/style estimates and raw feature table. |
| **Geometry Dash level** | Generates `.gdlvl` files when [gd-maker](https://github.com/atomictime01-netizen/gd-maker) is cloned alongside this repo (`../gd-maker`). |
| **Ask SONORA / Compare / Library** | Grounded Q&A + CLAP probe, 2–3 track side-by-side comparison, local library search and cleanup. |

**Keyboard shortcuts:** `Space` play/pause · `←` / `→` seek 5 s (`Shift`: 1 s) · `L` toggle loop · `Home` jump to start.

---

## Configuration & Optional Extras

Copy [`backend/.env.example`](backend/.env.example) to `backend/.env` to customize settings (all optional):

| Feature | Setting / Command |
|---|---|
| **AI explanations & Ask SONORA** | Default: `SONORA_LLM_PROVIDER=pollinations` (free, no key; derived numbers only, never audio). Set `SONORA_LLM_PROVIDER=anthropic` + `ANTHROPIC_API_KEY=...` in `backend/.env` to use Claude, or `SONORA_LLM_PROVIDER=none` to keep everything 100% local. |
| **Low-RAM / no-PyTorch mode** | `SONORA_ENABLE_CLAP=false` skips CLAP (~1.5 GB RAM) cleanly. |
| **Remote audio-language model** | Set `SONORA_REMOTE_AUDIO_LLM_URL`, `_MODEL`, `_KEY` for an opt-in 30 s excerpt toggle in Deep mode. |
| **Mood calibration & ref stats** | `python scripts/calibrate_moods.py labels.csv --audio-dir DIR` · `python scripts/build_reference_stats.py --dir DIR`. |

---

## Architecture & Documentation

```text
Audio ──> FFmpeg decode ──> DSP features (librosa/NumPy/SciPy)
                        ├──> Essentia ONNX (EfficientNet-Discogs, MusiCNN, 15 heads)
                        └──> LAION CLAP (Deep mode audio-text similarity)
                                    │
                                    ▼
             Temporal windows & sections ──> Evidence fusion ──> result.json
                                    │
                    ┌───────────────┴───────────────┐
                    ▼                               ▼
           Next.js Frontend               Optional gd-maker tab
        (visualisers, Ask, exports)      (240 Hz verified .gdlvl)
```

- [docs/METHODOLOGY.md](docs/METHODOLOGY.md) — Scoring recipe, evidence fusion and confidence estimation
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Modules, worker process and data contracts
- [docs/MODELS.md](docs/MODELS.md) — Model cards, weights and third-party licences
- [docs/EVALUATION.md](docs/EVALUATION.md) — Corpus sanity checks and evaluation limits
- [docs/GD_LEVEL_GENERATOR_TIMELINE.md](docs/GD_LEVEL_GENERATOR_TIMELINE.md) — Full engineering log of the Geometry Dash integration
- [deploy/local-engine/README.md](deploy/local-engine/README.md) — Split Vercel frontend + Tailscale Funnel self-hosting guide (plus `deploy/huggingface/` Dockerfile)
- [HANDOVER.md](HANDOVER.md) — Operational notes and platform caveats

---

## Testing

```bash
cd backend
python -m pytest -q                      # 37 passed, 1 skipped (optional tests/data/vignesh.wav)
python scripts/fetch_test_audio.py       # optional: downloads 27-track CC evaluation corpus locally
python scripts/evaluate_corpus.py --mode deep
```

---

## Privacy, Limitations & Contributing

- **Local-first privacy:** API binds to `127.0.0.1`; uploads are validated with magic bytes + `ffprobe`; Hugging Face access is forced offline at runtime; AI text providers receive derived numbers only (never audio).
- **Known limitations:** Dimension and mood scores are model estimates checked on a 27-track corpus without human ground-truth ratings (see [docs/EVALUATION.md](docs/EVALUATION.md)). Mood percentages are uncalibrated until `calibrate_moods.py` is run. Deep CPU analysis takes ~2–3 min for a 5-minute track on a 4-core laptop.
- **Contributing:** Issues and pull requests are welcome on [GitHub](https://github.com/atomictime01-netizen/sonora/issues). Please run `python -m pytest -q` in `backend/` and `npm run lint` in `frontend/` before opening a PR, and never commit audio files, model weights or `.env` files.

---

## License

- **SONORA source code:** [MIT License](LICENSE) © atomictime01-netizen.
- **Third-party pretrained models (downloaded at setup, not in git):**
  - **Essentia models (MTG):** **CC BY-NC-SA 4.0 (non-commercial use only)**. While SONORA uses these models, deployments using them are for non-commercial use.
  - **LAION CLAP:** Apache-2.0.
- See [docs/MODELS.md](docs/MODELS.md) for full model attributions. Geometry Dash belongs to RobTop Games; SONORA is not affiliated with or endorsed by RobTop Games.
