# Models: what was evaluated, what ships, and why

Target hardware: 4-core laptop CPU, 8 GB RAM, no usable GPU (a 2 GB MX230). That rules out
multi-billion-parameter audio-language models locally and favours small, task-trained models.

## Shipped

### Essentia pretrained models — CC BY-NC-SA 4.0 (non-commercial)

Downloaded by `scripts/download_models.py` from <https://essentia.upf.edu/models/> as ONNX
(~30 MB total) and executed with ONNX Runtime. Metrics are the authors' published figures.

| Model | Task | Training data | Published metric |
|---|---|---|---|
| discogs-effnet-bsdynamic-1 | 400 Discogs styles; 1280-d embeddings | Discogs-4M | ROC-AUC 0.954 |
| msd-musicnn-1 | 50 MSD tags; 200-d embeddings | Million Song Dataset | ROC-AUC 0.88 |
| mood_happy / sad / aggressive / relaxed / party (effnet) | binary moods | MTG in-house | 5-fold acc. ≈ 0.87–0.96 |
| mood_acoustic / mood_electronic (effnet) | acoustic vs not / electronic vs not | MTG in-house | — |
| danceability-discogs-effnet-1 | danceable vs not | 306 tracks | 5-fold acc. 0.97 |
| voice_instrumental-discogs-effnet-1 | voice vs instrumental | 1000 excerpts | 5-fold acc. 0.96 |
| timbre / tonal_atonal (effnet) | bright vs dark; tonal vs atonal | MTG in-house | — |
| engagement / approachability regression (effnet) | engagement, approachability | in-house, 22k | Pearson 0.73 |
| mtg_jamendo_moodtheme-discogs-effnet-1 | 56 mood/theme tags | MTG-Jamendo, 18k tracks | ROC-AUC 0.76 |
| mtg_jamendo_instrument-discogs-effnet-1 | 40 instrument tags | MTG-Jamendo, 25k tracks | ROC-AUC 0.78 |
| deam-msd-musicnn-2 | arousal/valence (1–9) | DEAM, 1802 songs | valence r 0.74, arousal r 0.77 |
| emomusic-msd-musicnn-2 | arousal/valence (1–9) | emoMusic, 1000 songs | valence r 0.74, arousal r 0.82 |

Front-end fidelity: see [METHODOLOGY.md §2](METHODOLOGY.md#2-learned-layer) — mean error 0.0045
against Essentia's own regression values. Sanity check on real music: the house track *Werq* is
tagged House 0.29, danceable 0.98, electronic 0.97; the sad piano piece *Heartbreaking* sad 0.89,
piano 0.92, DEAM valence 3.75/9.

### LAION CLAP `laion/larger_clap_music_and_speech` — Apache-2.0

HTSAT audio encoder + RoBERTa text encoder (194 M parameters, ~780 MB) via Hugging Face
transformers on CPU (~1 s per 10 s window). Used only in Deep mode for zero-shot mood affinity,
open-vocabulary descriptors and the probe. Loaded strictly offline from `model_store/hf`.

**Finding:** the sibling checkpoint `laion/larger_clap_music` is broken on the Hub. Its RoBERTa
attention weights have std 0.0074 (≈14× smaller than the sibling checkpoints, below even the
0.02 init scale); every prompt embeds almost identically (pairwise cosine 0.999), so audio–text
similarity collapses to ~0.005. Verified with transformers 5.22. SONORA refuses any CLAP checkpoint
whose text tower fails this check at load time.

### AI text provider (optional) — Pollinations.ai by default

Writes explanations, answers Ask SONORA and summarises comparisons from derived numbers only.
The default is Pollinations.ai's OpenAI-compatible endpoint (`text.pollinations.ai/openai`,
model `openai`, free and keyless; requests are marked private). Its anonymous tier serves one
request at a time, so SONORA retries 429/5xx responses with backoff. Set
`SONORA_LLM_PROVIDER=anthropic` (plus a key in `backend/.env`) to use Claude
(`claude-opus-5-5`), or `none` to stay fully local.

## Evaluated, not shipped

| Model | Reason |
|---|---|
| **MERT-v1-95M** (m-a-p) | Strong general music representation (13 layers × 768-d at 75 Hz, 24 kHz input) but ships without mood/emotion heads — it needs probes trained on labelled data (DEAM, MTG-Jamendo) that this build cannot train responsibly; CC BY-NC 4.0; heavier on CPU than EffNet. A natural future embedding backend. |
| **MOSS-Audio** (OpenMOSS) | Audio-language model (4.6 B / 8.6 B, Apache-2.0) that can describe style, instrumentation and emotional progression — far beyond CPU/2 GB-GPU hardware. Supported instead as an **opt-in remote provider** (OpenAI-compatible endpoint, e.g. SGLang on a GPU machine). |
| **Essentia MuSe arousal/valence head** | Published concordance correlation ≈ 0.03–0.05 on its own test set — essentially uninformative. |
| **laion/larger_clap_music** | Degenerate text encoder (above). |
| **laion/clap-htsat-unfused** | Works, but ranked mood prompts less sensibly than `larger_clap_music_and_speech` on test clips. |

## Datasets referenced

DEAM and emoMusic (arousal/valence regressors), MTG-Jamendo (mood/theme and instrument taggers),
Million Song Dataset (MusiCNN), Discogs-4M (EffNet). SONORA does not redistribute any dataset.
No model was trained or fine-tuned in this project; SONORA's contribution is the front-end
reproduction, the fusion, the temporal analysis and the presentation.
