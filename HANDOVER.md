# HANDOVER — SONORA as of 2026-12-01

For whoever picks this project up next: the developer after a break, another person, or a new agent session. It says what exists, how it is hosted, what is proven and what is not. It points to the other documents instead of repeating them.

Written on 2026-12-01 from this repository's own documents and from what was checked that day. If this file and the code disagree, the code wins; fix this file.

## 1. What this is

A music-analysis lab: upload a recording, and SONORA measures it, runs pretrained music models over it and explains why it sounds the way it does. What it can do, screen by screen: [README.md](README.md).

Two parts:

- `backend/`: Python 3.12, FastAPI. Signal processing, the models, the analysis worker, the API.
- `frontend/`: Next.js. Everything the visitor sees.

One feature connects to a companion project: the tab **Geometry Dash level** starts the separate [gd-maker](https://github.com/atomictime01-netizen/gd-maker) project (a sibling folder, public MIT repository). The two share only a command line, progress lines and an output folder. Where gd-maker is missing, the tab says so and the rest of SONORA is unaffected.

## 2. Where everything is

| Thing | Place |
|---|---|
| What it does, quick start, hosting, privacy | [README.md](README.md) |
| What the product is for and what it must never claim | [PRODUCT.md](PRODUCT.md) |
| Look and feel, components | [DESIGN.md](DESIGN.md) |
| How the scores are made | [docs/METHODOLOGY.md](docs/METHODOLOGY.md) |
| Modules and data flow | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Models, their licences, what was rejected | [docs/MODELS.md](docs/MODELS.md) |
| How it was checked, and how far that goes | [docs/EVALUATION.md](docs/EVALUATION.md) |
| History of the level generator | [docs/GD_LEVEL_GENERATOR_TIMELINE.md](docs/GD_LEVEL_GENERATOR_TIMELINE.md) and the site's Build notes (`/notes`) |
| Hosting the engine from a PC | [deploy/local-engine/README.md](deploy/local-engine/README.md) |
| Settings | `backend/.env.example` |
| Licence | [LICENSE](LICENSE) |

Not in git: the model weights in `backend/model_store/` (downloaded at setup; only their small description files are in git), `backend/test-audio/` (the test recordings), `backend/data*` (libraries), `frontend/node_modules/`.

## 3. Running it

The quick start in the README is complete. Things that README does not say, all seen on the development PC:

- **`npm install` has never been run in `frontend/` on the development PC.** The site was checked from a copy of the frontend outside OneDrive. The first `npm install` puts about 500 MB into `frontend\node_modules`.
- **Smart App Control** (Windows) refuses PyTorch on that PC. SONORA runs without it: CLAP is skipped cleanly and no beat, loudness, section or event result depends on it.
- The same control sometimes refuses one of scipy's files on first load, and the server dies at start. Importing once more and starting again has worked every time: `backend\.venv\Scripts\python.exe -c "import scipy.signal, scipy.optimize, librosa, sonora.main"`.
- `scripts/download_models.py` fails there with a certificate error unless Python is told to use the system's certificate store.
- git has no user identity configured on that PC; a commit needs one passed on the command line.

## 4. How it is hosted

- **Website:** Vercel builds `frontend/` from this repository's `main` branch. **Every push to `main` goes live on the public site** within a minute or two. Both the repository (MIT) and the site are public.
- **Analysis engine:** a separate public instance on the developer's PC (port 8001), reached through Tailscale Funnel, started with `deploy\local-engine\start-engine.ps1`. **The public site can only analyse while that script runs.** On 2026-12-01 it was not running, and the site showed the engine as offline. Engine code changes take effect only when the script is restarted.
- In public mode each visitor's library lives in their own browser; the server keeps audio about 15 minutes and results 6 hours.

So: a frontend change is published by a push. A backend change is published by a push **and** a restart of the engine script.

## 5. What is proven, and what is not

**Proven**

- Backend tests pass (27 in the README's count, plus the level tab's job runner).
- The six dimensions and the moods were sanity-checked on a 27-track corpus. There are no human ratings behind that; [docs/EVALUATION.md](docs/EVALUATION.md) says how far it goes.
- The frontend type-checks, lints and builds with the hosted settings (checked 2026-12-01).
- The Build notes pages are live on the public site.
- The level tab makes levels through the page against a local backend (one 30-second test).

**Not proven**

- The level tab on the public site. The public engine was not running when it was checked. A public engine refuses the copied decoration by design, because copied sections are other creators' work; that leaves the two options that are not ready.
- Nobody has played a level made through the tab.
- Mood percentages are uncalibrated until the calibration script is run on labelled audio.

## 6. What to do next

1. Decide whether the public site should offer the level tab at all while its only working option is refused there.
2. If the public engine should carry the newest backend code, restart the start script.
3. Run `npm install` in `frontend/` on the development PC, so the site can be started from the repository itself.
4. Everything about the level generator's own next steps is in gd-maker's `HANDOVER.md`.

## 7. Rules that must survive a handover

- **Non-commercial only** while the Essentia models are in use (CC BY-NC-SA 4.0). Their licences stay disclosed in the app and in the docs.
- **No claim of scientific accuracy.** Scores are model estimates; missing evidence is disclosed, never invented.
- **Audio never leaves the machine** unless the visitor turns on the optional remote audio model. The text model receives derived numbers only.
- **Copied level decoration is never served from a public engine,** and generated levels are not for upload.
- **Nothing in the public pages** names accounts, e-mail addresses or folders of the developer, shows their own library, or quotes them.
- The test recordings are not redistributed.

## 8. Services

No keys or passwords are stored in this repository.

| Service | Used for | Needed? |
|---|---|---|
| GitHub | this repository (public, MIT) | yes |
| Vercel | building and serving the website | for the public site |
| Tailscale Funnel | making the PC's engine reachable | for the public site |
| Pollinations.ai | AI-written explanations (free, no key; derived numbers only) | optional; `SONORA_LLM_PROVIDER=none` turns it off |
| Anthropic API | the same, if chosen in `backend/.env` | optional |
| Hugging Face | model downloads at setup only; forced offline at runtime | at setup |
