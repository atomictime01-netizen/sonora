# Evaluation

**This is a sanity evaluation, not a benchmark.** No human ratings exist for the corpus, so no
accuracy claim is made. What it can show: whether broad, uncontroversial contrasts hold, whether
the same song with and without vocals separates on instrumentalness, and whether the six
dimensions measure different things.

## Corpus

27 Creative Commons / public-domain recordings fetched by `backend/scripts/fetch_test_audio.py`
(attribution and licences in `backend/test-audio/manifest.json`): 18 Kevin MacLeod instrumentals
(electronic, chiptune, solo piano, chamber strings, epic orchestral, rock, ambient, jazz, funk,
cinematic, polka, experimental), two Josh Woodward songs **with their official instrumental
versions**, Brad Sucks (indie rock with vocals), the Tuskegee Institute Singers (1916 a cappella
choir), an Antti Luode hip-hop beat, Sascha Ende (electronic pop with vocals) and an acoustic folk
track (Opus). The same corpus provides the reference statistics, so it is not an independent test set.

Expectations (e.g. "solo piano: low energy") were written by the developer **from titles and genre
descriptions, without listening**. Where independent evidence contradicts them, the failure is
kept in the report rather than tuned away.

## Results — Deep mode (engine 1.0.0)

- **Expectations:** 34 / 46 passed (74 %). Quick mode: 34 / 46 before the final reweighting.
- **Vocal vs instrumental pairs:** *The Dreamers* 14.5 → 44.3 (+29.8, pass); *Airplane Mode*
  4.6 → 16.2 (+11.6, below the +15 threshold). The voice classifier reports voice in 91 % of the
  *Airplane Mode* instrumental version — either it keeps backing vocals or the lead guitar is
  heard as voice; this was not verified by listening.
- **Format robustness:** the same 25 s excerpt as WAV, FLAC, M4A, ADTS-AAC and Ogg Vorbis scored
  within ±1 point on every dimension.
- **Contrast cases found:** low energy + high intensity (*Heartbreaking*, *Dark Fog*, *The Dreamers*),
  high danceability + moderate energy (*Werq*, *Funky Chunk*, *Hitman*, *Inspired*, *Movement Proposition*),
  high instrumentalness + low acousticness (*Pixelland*, *Hitman*, *Inspired*, …). **Not found:** high
  energy + low valence, and low danceability + high valence — the corpus has no aggressive dark track
  that the models rate as such, and no slow happy ballad.

### Analysis of the failures

| Failure | Evidence | Reading |
|---|---|---|
| *Floating Cities*, *Dark Fog*, *Movement Proposition* "should be low danceability" (78 / 68 / 89) | danceability classifier 0.69–0.89, pulse clarity ≈ 0.64, beat strength > 4× at 117–123 BPM | These "ambient" titles have steady beats; independent sources agree. The expectation was wrong. |
| *Clash Defiant* energy 46, *Volatile Reaction* 52 (expected high) | arousal regressors 4.6–5.0 / 9; relaxed classifier 74–84 %; loud (−11 / −8 LUFS) and dense onsets | Models and signal disagree; SONORA reports medium confidence. Mood heads trained largely on pop/electronic material appear less reliable on orchestral/rock. |
| *Bad Sign* acousticness 61 (expected low) | acoustic classifier 0.60, electronic classifier 0.06 | Improved from 73 by counting electric instruments towards "electronic"; a guitar band remains "mixed". |
| *Werq* instrumentalness 46 | voice classifier 0.48 | Likely vocal samples; unverified. |
| *Gymnopédie* danceability 42, *Spazzmatica Polka* valence 55 | borderline | Within uncertainty of the threshold. |

### Are the six dimensions distinct?

Pairwise Pearson correlations across the 27 tracks:

| | Dance | Valence | Acoustic | Instr. | Intensity |
|---|---|---|---|---|---|
| **Energy** | 0.77 | 0.79 | −0.71 | −0.31 | 0.17 |
| **Danceability** | | 0.67 | **−0.91** | 0.07 | −0.11 |
| **Valence** | | | −0.46 | −0.28 | −0.19 |
| **Acousticness** | | | | −0.08 | −0.08 |
| **Instrumentalness** | | | | | −0.35 |

Emotional intensity and instrumentalness are nearly independent of the others. Energy, valence,
danceability and acousticness co-vary strongly here — partly because of the corpus (its electronic
tracks are upbeat and danceable, its acoustic ones slow and sad), partly because the underlying
models inherit correlations from their training data (DEAM arousal and valence ratings correlate).
Energy–valence correlation dropped from 0.86 to 0.79 after weighting the aggressive classifier into
valence. A corpus with dark electronic music and joyful acoustic music is needed to separate corpus
bias from model bias.

## Per-track results (Deep)

| Track | Genre | Energy | Dance | Valence | Acoustic | Instr. | Intensity | Top moods | Checks |
|---|---|---|---|---|---|---|---|---|---|
| Werq | Electronic dance | 59 | 93 | 64 | 11 | 46 | 50 | Hypnotic, Driving, Playful | ✓danc ✓acou ✗inst |
| Pixelland | Chiptune | 72 | 92 | 68 | 13 | 91 | 45 | Playful, Joyful, Whimsical | ✓acou ✓inst |
| Gymnopedie No 1 | Melancholic piano | 13 | 42 | 33 | 86 | 94 | 51 | Intimate, Relaxed, Melancholic | ✓ener ✗danc ✓acou ✓inst |
| Heartbreaking | Sad cinematic | 11 | 30 | 31 | 84 | 91 | 56 | Intimate, Relaxed, Melancholic | ✓vale ✓ener ✓inst |
| Clash Defiant | Epic orchestral | 46 | 58 | 34 | 47 | 70 | 48 | Tense, Cinematic, Driving | ✗ener ✗emot ✓inst |
| Sad Trio | Chamber strings | 11 | 31 | 38 | 86 | 78 | 51 | Intimate, Somber, Melancholic | ✓vale ✓acou ✓danc |
| Volatile Reaction | Rock / metal | 52 | 62 | 44 | 40 | 70 | 61 | Tense, Cinematic, Powerful | ✗ener |
| Floating Cities | Ambient | 26 | 78 | 34 | 36 | 92 | 32 | Relaxed, Hypnotic, Dreamy | ✗danc ✓inst |
| Dark Fog | Dark ambient | 31 | 68 | 35 | 25 | 83 | 56 | Enigmatic, Mysterious, Dreamy | ✓ener ✓vale ✗danc |
| Bossa Antigua | Bossa nova / jazz | 38 | 53 | 46 | 76 | 85 | 35 | Intimate, Relaxed, Driving | ✓inst |
| Airport Lounge | Lounge jazz | 39 | 56 | 45 | 45 | 74 | 39 | Relaxed, Intimate, Romantic | ✓inst |
| Funky Chunk | Funk | 64 | 83 | 75 | 48 | 83 | 37 | Playful, Joyful, Driving | ✓danc |
| Sneaky Snitch | Playful / comedic | 26 | 48 | 44 | 80 | 84 | 45 | Cinematic, Intimate, Tense | ✓inst |
| Hitman | Dark cinematic | 54 | 75 | 40 | 15 | 69 | 61 | Tense, Explosive, Cinematic | ✓vale |
| Inspired | Uplifting | 46 | 93 | 63 | 20 | 87 | 32 | Hypnotic, Driving, Uplifting | ✓vale |
| Movement Proposition | Experimental | 65 | 89 | 44 | 15 | 83 | 68 | Tense, Driving, Cinematic | ✗danc |
| Despair and Triumph | Cinematic (develops) | 12 | 38 | 26 | 77 | 90 | 54 | Relaxed, Somber, Intimate | ✓inst |
| Spazzmatica Polka | Quirky polka | 74 | 90 | 55 | 2 | 88 | 53 | Driving, Hypnotic, Aggressive | ✗vale ✓inst |
| The Dreamers | Vocal singer-songwriter | 33 | 44 | 41 | 83 | 14 | 59 | Romantic, Intimate, Melancholic | ✓inst |
| The Dreamers (Instrumental) | Same song, vocals removed | 30 | 50 | 41 | 83 | 44 | 54 | Romantic, Intimate, Melancholic | ✗inst |
| Airplane Mode | Vocal pop-rock | 71 | 77 | 66 | 45 | 5 | 61 | Joyful, Explosive, Playful | ✓inst |
| Airplane Mode (Instrumental) | Same song, vocals removed | 72 | 65 | 57 | 38 | 16 | 56 | Driving, Aggressive, Explosive | ✗inst |
| Bad Sign | Indie rock with vocals | 58 | 62 | 57 | 61 | 13 | 45 | Driving, Explosive, Nostalgic | ✓inst ✗acou |
| The Old Time Religion | A cappella choir (1916) | 26 | 35 | 40 | 75 | 13 | 52 | Relaxed, Somber, Meditative | ✓inst ✓acou ✓danc |
| Hip Hop In B Minor | Hip-hop beat | 33 | 83 | 43 | 17 | 64 | 46 | Relaxed, Driving, Hypnotic | ✓acou |
| Everybody Up | Electronic pop with vocals | 67 | 79 | 58 | 13 | 34 | 62 | Driving, Powerful, Tense | ✓acou |
| Never Alone (Acoustic Indie Folk) | Acoustic folk | 38 | 54 | 45 | 77 | 62 | 45 | Romantic, Relaxed, Intimate | ✓acou |

## Reproducing

```bash
cd backend
python scripts/fetch_test_audio.py
python scripts/build_reference_stats.py
python scripts/evaluate_corpus.py --mode deep   # writes test-audio/evaluation_deep.json
```

## What a real evaluation would need

Human ratings (e.g. DEAM-style arousal/valence and per-mood presence judgements from several
listeners) on a held-out, genre-balanced set; then `scripts/calibrate_moods.py` for calibrated
probabilities and concordance correlation / AUC per dimension and mood.
