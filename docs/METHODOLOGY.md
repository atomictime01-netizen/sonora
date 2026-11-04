# Methodology

This document describes how SONORA turns audio into every number it shows. The live
weights are also served by the API (`GET /api/system → methodology`) and rendered on the
**Methods & models** page, generated from the same code that scores — so they cannot drift.

## 0. Three kinds of number

| Kind | Examples | Meaning |
|---|---|---|
| **Measurement** | BPM, LUFS, LRA, true peak, spectral centroid, onset rate, chroma | A direct property of the signal, computed by documented DSP. |
| **Model estimate** | classifier probabilities, arousal/valence, instrument tags, the six dimensions, moods | Output of models trained on labelled music, or a fusion of such outputs. Perceptual and uncertain. |
| **Similarity** | CLAP cosine, “affinity”, open-vocabulary descriptors | How well a phrase matches the audio *relative to other phrases*. Not a probability. |

The UI labels each value with its kind. Calibrated probabilities exist only after
`scripts/calibrate_moods.py` has been run on labelled data.

## 1. Signal layer

All DSP runs on a 22.05 kHz mono decode (FFmpeg), 2048-point STFT, 512 hop (43 frames/s).

- **Loudness** — streaming ITU-R BS.1770-4 K-weighting at native rate (≤48 kHz), 400 ms
  gated integrated loudness, EBU Tech 3342 loudness range from 3 s short-term blocks, 4×
  oversampled true peak (only around candidate peaks), clipping ratio, stereo width
  (side/(mid+side) energy) and correlation. Cross-checked against pyloudnorm in tests (<0.3 LU).
- **Spectral** — centroid, bandwidth, 85 % rolloff, flatness, contrast, ZCR, 13 MFCCs,
  energy share in seven bands, spectral tilt (dB/octave, 100 Hz–10 kHz).
- **Harmonic–percussive separation** — median filtering on the 128-band mel spectrogram
  (Fitzgerald 2010); harmonicity = harmonic share of energy.
- **Rhythm** — dynamic-programming beat tracker on the log-mel spectral flux; pulse clarity =
  peak of the onset-envelope autocorrelation (40–220 BPM); tempo confidence combines pulse
  clarity with separation from half/double/3:2 alternatives; beat regularity from inter-beat
  intervals; beat strength = onset strength on beats ÷ mean. A 16-step grid per bar (downbeat
  phase from low-frequency onsets) gives **groove consistency** (cosine similarity of each bar to
  the median bar), **bar repetition**, **pattern entropy** and **syncopation** (off-beat vs on-beat
  onset energy). Tempo variability (rubato) is the folded tempogram tempo's coefficient of variation.
- **Tonal** — chroma from a 36-bin/octave CQT (Deep) or STFT (Quick), energy-weighted
  pitch-class profile correlated with 24 keys under three profiles (Krumhansl–Kessler,
  Temperley, Albrecht–Shanahan) and averaged. Key confidence mixes correlation strength and the
  margin over the runner-up. **Mode tendency** = best major minus best minor correlation.
  Harmonic change rate = beat-synchronous chroma changes per minute; **tonal tension** per frame
  = ½(1 − correlation of 2 s-smoothed chroma with the home-key template) + ½ chroma entropy.

## 2. Learned layer

Essentia's models expect Essentia's own mel front-end, which has no Windows build, so SONORA
re-implements `TensorflowInputMusiCNN` exactly: 16 kHz mono (FFmpeg resampler bandwidth 0.91 to
match libsamplerate), 512-sample symmetric Hann frames, 256 hop, power spectrum → 96 Slaney mel
bands (0–8 kHz, unit-area triangles) → `log10(1 + 10000·x)`. Against Essentia's regression values
the mean absolute error is 0.0045 (tolerance 0.01).

- **EffNet-Discogs** patches of 128 frames (hop 62 ≈ 1 Hz in Deep, 128 in Quick) → 1280-d
  embeddings + 400 Discogs style activations. Heads run per patch and are averaged, as in
  Essentia's reference pipelines.
- **MusiCNN** patches of 187 frames (hop 93 / 187) → 200-d embeddings + 50 MSD tags →
  DEAM and emoMusic arousal/valence regressors (1–9 scale), averaged.
- **CLAP** (Deep): 10 s windows at 48 kHz (hop 5 s, or 10 s for tracks over 2.5 min); each of the
  32 moods and 54 open-vocabulary words is embedded from three phrasings and averaged.

**Reference normalisation.** Multi-label tags have class-dependent baselines. Each MTG-Jamendo
mood/theme and instrument tag is turned into a *relative strength*
`σ((logit(a) − median_logit) / max(spread, 0.6))` against its distribution over the reference
corpus (`model_store/reference_stats.json`). CLAP affinity combines a within-track z-score (how
this phrase ranks among all 86 for this track) with a reference z-score (how this track ranks
among the corpus for this phrase), passed through a logistic.

## 3. The six dimensions

Each dimension is a weighted mean of components on 0–1. Signal components map a measurement
linearly between fixed bounds (`NORMS` in `sonora/analysis/scores.py`); weights are
renormalised over available components.

| Dimension | Main evidence (weight) | Design notes |
|---|---|---|
| **Energy** | arousal regressors (26 %), loudness (15 %), onset density (14 %), aggressive (10 %), percussiveness (8 %), brightness (7 %), not-relaxed (5 %), party (4 %), tempo (4 %) | Tempo is a weak cue on purpose: a fast but soft track stays low. Signal intensity carries about half the weight because arousal regressors shrink towards the scale middle. |
| **Danceability** | danceability classifier (35 %), pulse clarity (15 %), beat regularity, tempo suitability (Gaussian around 120 BPM, half/double-time aware), groove consistency (10 % each), beat emphasis (8 %), party (7 %), syncopation balance (5 %) | Fast free-time music scores low through regularity, groove and the classifier, not through tempo. |
| **Valence** | valence regressors (30 %), happy-vs-sad classifiers (25 %), MTG positive-vs-negative tags (15 %), not-aggressive (12 %), mode tendency (7 %), tension (6 %), bright timbre (5 %) | Mode is a weak cue only. The aggressive classifier is weighted up so powerful-but-dark music can score low. |
| **Acousticness** | acoustic classifier (35 %), acoustic vs electric/electronic instrument tags (30 %), not-electronic (15 %), MSD tags (10 %), sub-bass share (10 %) | Electric guitar, bass and keys count 0.6 towards electronic. Recording quality is not an input. |
| **Instrumentalness** | voice/instrumental classifier (40 %), share of time without vocals (25 %), voice instrument tag (15 %), MSD vocalist tags (10 %) | The time share prevents brief backing vocals from making a track “vocal-led”. |
| **Emotional intensity** | expressive-vs-background mood tags (22 %), engagement (15 %), dynamic contrast/LRA (14 %), development over time (10 %), polarity of valence (10 %), tension (8 %), non-repetition (8 %), harmonic movement (6 %), arousal (5 %), rubato (4 %) | Deliberately not derived from loudness: quiet sorrowful piano can score high, loud repetitive background music moderate. |

Categories follow the brief's bands (0–20, 21–40, …). Window-level scores (timeline) use the same
functions with window measurements; track-only components (LRA, development, repetition) are
replaced by local loudness relative to the track.

### Confidence and uncertainty

```
spread      = weighted std of component values
agreement   = 1 − spread / 0.35            (clipped 0–1)
reliability = weighted mean of per-component priors (trained heads 0.7–0.85, heuristics 0.3–0.6)
coverage    = available weight / declared weight
confidence  = 0.45·agreement + 0.35·reliability + 0.20·coverage
± band      = 100 · (0.5·spread + 0.25·(1 − reliability) + 0.10·(1 − coverage)), clipped 3–35
```

High ≥ 0.72, medium ≥ 0.5, low otherwise. This is a transparent heuristic, **not** a
statistical confidence interval or a probability.

## 4. Moods

32 moods in four families (Positive, Negative, Energy, Atmospheric), defined in
`sonora/analysis/taxonomy.py` with descriptions, CLAP prompts and evidence recipes mixing
trained classifiers, MTG tags, SONORA dimensions, signal indicators, CLAP affinity and fuzzy ANDs
(`min(energy, valence)` for *euphoric*).

```
score = (Σ wᵢ·vᵢ over available evidence + Σ wⱼ·0.30 over missing evidence) / Σ all weights
```

Missing evidence shrinks a mood towards a low prior (0.30) instead of being renormalised away, so
a mood cannot look strong just because its most direct evidence (e.g. CLAP in Quick mode) is absent.

Labels: strong ≥ 70, detected ≥ 50, possible ≥ 38. **Timestamps** are runs of timeline windows
where the mood's windowed score is above both its own 70th percentile and min(track score, 55).
**Blends** pair moods ≥ 55 from different families. **Open-vocabulary descriptors** rank 54 extra
words by CLAP affinity alone and are always presented as similarity.

## 5. Timeline, structure and transitions

- Windows: 6 s every 3 s (Deep) or 10 s every 5 s (Quick); curves get a light [¼ ½ ¼] smoothing.
- **Segmentation**: 0.5 s blocks of z-scored MFCC, chroma, RMS and a 12-d PCA of EffNet embeddings,
  2 s smoothing, cosine self-similarity, Foote checkerboard novelty (8 s half-width), peaks ≥ 8 s
  apart (count ≈ duration/22 s), segments < 6 s merged, segments clustered by average-linkage
  cosine distance (threshold 0.45) into A, B, C…
- **Functional labels** only when rules hold, each with the evidence string shown in the UI:
  Intro/Outro (first/last segment ≥ 2 LU below the median, ≤ 30–40 s), Chorus (loudest recurring
  cluster ≥ 0.5 LU above median in a vocal track), Verse (other recurring cluster, quieter), Bridge
  (unique material in the second half before the last chorus), Drop (recurring loudest material
  entering with a ≥ 3 LU jump in an electronic, danceable track), Breakdown (mid-track passage
  ≤ −4 LU followed by a ≥ 3 LU lift). Otherwise names stay neutral (“Section B2”).
- **Events**: energy surges/drops (±6 LU within 3 s), rhythmic entrances, harmonic shifts (chroma
  novelty), key changes (20 s windows, sustained), instrumentation changes (EffNet embedding
  novelty + the instrument tags that changed), vocal entrances, emotional peak.

## 6. Explanations

`compose_explanation` writes every sentence from a value in the result and keeps observations
(measurements) separate from interpretations (relationships such as energy-vs-valence contrast,
intensity-vs-energy, danceability drivers, mode caveats). Ask SONORA's local engine answers from
the same data and corrects false premises (“why is it so sad?” when valence is 70).

When AI text is enabled, the provider (Pollinations.ai by default, or Claude) receives a compact
JSON context (dimensions with evidence, moods, measurements, sections, events, a downsampled
timeline, warnings) and the same grounding rules: use only the data, quote values with units and
m:ss times, separate measurement from interpretation, never treat mode as decisive, never call
evidence strengths probabilities. Ask SONORA streams the answer. With Claude, requests also use
prompt caching on the analysis context and adaptive thinking with configurable effort. The
written explanation is always labelled with the provider and model that produced it.
