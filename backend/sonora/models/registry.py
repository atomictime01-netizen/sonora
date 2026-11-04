"""Catalogue of every pretrained model SONORA can use, with provenance and licence.

The metrics quoted here are copied from each model's published metadata (the ``.json``
files distributed next to the Essentia weights, or the Hugging Face model card). They
describe performance on the authors' own test sets, not on arbitrary user uploads.
"""

from __future__ import annotations

ESSENTIA_BASE_URL = "https://essentia.upf.edu/models"
ESSENTIA_LICENSE = "CC BY-NC-SA 4.0 (Music Technology Group, Universitat Pompeu Fabra)"

# Relative paths on the Essentia model server (without extension).
ESSENTIA_FILES = [
    "feature-extractors/discogs-effnet/discogs-effnet-bsdynamic-1",
    "feature-extractors/musicnn/msd-musicnn-1",
    "classification-heads/mood_happy/mood_happy-discogs-effnet-1",
    "classification-heads/mood_sad/mood_sad-discogs-effnet-1",
    "classification-heads/mood_aggressive/mood_aggressive-discogs-effnet-1",
    "classification-heads/mood_relaxed/mood_relaxed-discogs-effnet-1",
    "classification-heads/mood_party/mood_party-discogs-effnet-1",
    "classification-heads/mood_acoustic/mood_acoustic-discogs-effnet-1",
    "classification-heads/mood_electronic/mood_electronic-discogs-effnet-1",
    "classification-heads/danceability/danceability-discogs-effnet-1",
    "classification-heads/voice_instrumental/voice_instrumental-discogs-effnet-1",
    "classification-heads/mtg_jamendo_moodtheme/mtg_jamendo_moodtheme-discogs-effnet-1",
    "classification-heads/mtg_jamendo_instrument/mtg_jamendo_instrument-discogs-effnet-1",
    "classification-heads/engagement/engagement_regression-discogs-effnet-1",
    "classification-heads/approachability/approachability_regression-discogs-effnet-1",
    "classification-heads/timbre/timbre-discogs-effnet-1",
    "classification-heads/tonal_atonal/tonal_atonal-discogs-effnet-1",
    "classification-heads/deam/deam-msd-musicnn-2",
    "classification-heads/emomusic/emomusic-msd-musicnn-2",
]

# name -> (file stem, embedding it consumes, human description)
ESSENTIA_HEADS: dict[str, dict] = {
    "mood_happy": {"file": "mood_happy-discogs-effnet-1", "embedding": "effnet", "positive": "happy",
                    "task": "Binary mood classifier (happy vs not)"},
    "mood_sad": {"file": "mood_sad-discogs-effnet-1", "embedding": "effnet", "positive": "sad",
                  "task": "Binary mood classifier (sad vs not)"},
    "mood_aggressive": {"file": "mood_aggressive-discogs-effnet-1", "embedding": "effnet", "positive": "aggressive",
                         "task": "Binary mood classifier (aggressive vs not)"},
    "mood_relaxed": {"file": "mood_relaxed-discogs-effnet-1", "embedding": "effnet", "positive": "relaxed",
                      "task": "Binary mood classifier (relaxed vs not)"},
    "mood_party": {"file": "mood_party-discogs-effnet-1", "embedding": "effnet", "positive": "party",
                    "task": "Binary mood classifier (party vs not)"},
    "mood_acoustic": {"file": "mood_acoustic-discogs-effnet-1", "embedding": "effnet", "positive": "acoustic",
                       "task": "Binary classifier (acoustic vs not)"},
    "mood_electronic": {"file": "mood_electronic-discogs-effnet-1", "embedding": "effnet", "positive": "electronic",
                         "task": "Binary classifier (electronic vs not)"},
    "danceability": {"file": "danceability-discogs-effnet-1", "embedding": "effnet", "positive": "danceable",
                      "task": "Binary classifier (danceable vs not)"},
    "voice_instrumental": {"file": "voice_instrumental-discogs-effnet-1", "embedding": "effnet", "positive": "instrumental",
                            "task": "Binary classifier (instrumental vs voice)"},
    "timbre": {"file": "timbre-discogs-effnet-1", "embedding": "effnet", "positive": "bright",
                "task": "Binary timbre classifier (bright vs dark)"},
    "tonal_atonal": {"file": "tonal_atonal-discogs-effnet-1", "embedding": "effnet", "positive": "tonal",
                      "task": "Binary classifier (tonal vs atonal)"},
    "engagement": {"file": "engagement_regression-discogs-effnet-1", "embedding": "effnet", "positive": None,
                    "task": "Regression: how engaging/attention-grabbing the music is"},
    "approachability": {"file": "approachability_regression-discogs-effnet-1", "embedding": "effnet", "positive": None,
                         "task": "Regression: how approachable/mainstream the music is"},
    "mtg_moodtheme": {"file": "mtg_jamendo_moodtheme-discogs-effnet-1", "embedding": "effnet", "positive": None,
                       "task": "Multi-label mood/theme tagger (56 tags, MTG-Jamendo)"},
    "mtg_instrument": {"file": "mtg_jamendo_instrument-discogs-effnet-1", "embedding": "effnet", "positive": None,
                        "task": "Multi-label instrument tagger (40 tags, MTG-Jamendo)"},
    "deam": {"file": "deam-msd-musicnn-2", "embedding": "musicnn", "positive": None,
              "task": "Arousal/valence regression trained on DEAM (1-9 scale)"},
    "emomusic": {"file": "emomusic-msd-musicnn-2", "embedding": "musicnn", "positive": None,
                  "task": "Arousal/valence regression trained on emoMusic (1-9 scale)"},
}

EMBEDDING_MODELS: dict[str, dict] = {
    "effnet": {"file": "discogs-effnet-bsdynamic-1", "patch_frames": 128, "embedding_dim": 1280,
               "task": "EfficientNet-B0 trained on Discogs-4M for 400 music styles; produces 1280-d embeddings"},
    "musicnn": {"file": "msd-musicnn-1", "patch_frames": 187, "embedding_dim": 200,
                "task": "MusiCNN trained on the Million Song Dataset (50 tags); produces 200-d embeddings"},
}

CLAP_INFO = {
    "id": "laion/larger_clap_music_and_speech",
    "license": "Apache-2.0",
    "task": "Contrastive audio-text embeddings (HTSAT audio encoder + RoBERTa text encoder) trained on "
            "music and speech audio-text pairs",
    "use": "Zero-shot similarity between the recording and natural-language mood descriptors",
    "source": "https://huggingface.co/laion/larger_clap_music_and_speech",
    "output_semantics": "Cosine similarity (not a probability). SONORA reports reference-normalised relative affinity.",
}

# Models we evaluated but do not ship by default (documented in docs/MODELS.md).
EVALUATED_NOT_SHIPPED = [
    {
        "id": "m-a-p/MERT-v1-95M",
        "reason": "Strong general music representation, but ships without mood/emotion heads (needs probes "
                  "trained on labelled data such as DEAM/MTG-Jamendo), runs at 24 kHz with 13 hidden layers, "
                  "and is CC BY-NC 4.0. Supported as a future pluggable embedding.",
    },
    {
        "id": "OpenMOSS/MOSS-Audio",
        "reason": "Audio-language model (4.6B-8.6B parameters) able to describe musical style and emotion, but "
                  "far beyond CPU/2 GB-GPU hardware. Exposed as an opt-in remote inference provider instead.",
    },
    {
        "id": "laion/larger_clap_music",
        "reason": "The published Hugging Face checkpoint has a degenerate text encoder: its RoBERTa attention "
                  "weights are ~14x smaller than in the sibling checkpoints, every prompt produces an almost "
                  "identical embedding (pairwise cosine 0.999) and audio-text similarity collapses to ~0. "
                  "Verified with transformers 5.22; replaced by larger_clap_music_and_speech.",
    },
    {
        "id": "Essentia MuSe arousal/valence head",
        "reason": "Published concordance correlation on its own test set is ~0.03-0.05, so it is not used.",
    },
]
