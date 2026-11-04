"""SONORA mood taxonomy.

Each mood declares *evidence recipes*: weighted references to model outputs, SONORA
dimensions and signal indicators. Weights are renormalised over whatever evidence is
available, so a mood can still be scored when, say, CLAP is not loaded (Quick mode) —
and the report says which evidence was missing.

Evidence keys
-------------
``mtg:<tag>``        MTG-Jamendo mood/theme tagger (trained), reference-normalised
``head:<name>``      Essentia binary classifier, probability of the positive class
``head:<name>:low``  1 - that probability
``dim:<name>``       SONORA dimension 0-1 (``:low`` inverts, ``:mid`` peaks at 0.5)
``dsp:<name>``       signal indicator 0-1 (see scores.dsp_indicators)
``clap``             CLAP zero-shot affinity for this mood's prompts (similarity-derived)
``min(a,b)``         both conditions must hold (fuzzy AND)

The taxonomy is extensible: add an entry to ``MOODS`` and, for open-vocabulary
discovery, CLAP prompts are generated automatically from ``prompts``.
"""

from __future__ import annotations

MOODS: list[dict] = [
    # ---------------- Positive ----------------
    {"id": "euphoric", "name": "Euphoric", "group": "Positive",
     "description": "Intense, elated happiness — a sense of release or celebration.",
     "prompts": ["euphoric music", "ecstatic celebratory music", "music with a euphoric rush"],
     "evidence": {"clap": 0.25, "min(dim:energy,dim:valence)": 0.30, "head:mood_happy": 0.15,
                  "mtg:uplifting": 0.10, "mtg:party": 0.10, "mtg:energetic": 0.10}},
    {"id": "joyful", "name": "Joyful", "group": "Positive",
     "description": "Bright, warm happiness without necessarily being intense.",
     "prompts": ["joyful music", "happy cheerful music", "a joyful bright song"],
     "evidence": {"clap": 0.25, "head:mood_happy": 0.25, "dim:valence": 0.20, "mtg:happy": 0.15, "mtg:fun": 0.15}},
    {"id": "hopeful", "name": "Hopeful", "group": "Positive",
     "description": "Looking forward; optimism that is often gentle or restrained.",
     "prompts": ["hopeful music", "optimistic hopeful melody", "music full of hope"],
     "evidence": {"clap": 0.30, "mtg:hopeful": 0.30, "mtg:inspiring": 0.15, "dim:valence": 0.15, "dim:intensity": 0.10}},
    {"id": "uplifting", "name": "Uplifting", "group": "Positive",
     "description": "Music that lifts the listener — rising, encouraging, affirming.",
     "prompts": ["uplifting music", "inspiring uplifting anthem", "music that lifts your spirits"],
     "evidence": {"clap": 0.25, "mtg:uplifting": 0.30, "mtg:motivational": 0.10, "mtg:inspiring": 0.10,
                  "dim:valence": 0.15, "dim:energy": 0.10}},
    {"id": "playful", "name": "Playful", "group": "Positive",
     "description": "Light, teasing, fun; often bouncy rhythms and bright timbres.",
     "prompts": ["playful music", "fun bouncy playful tune", "cheeky lighthearted music"],
     "evidence": {"clap": 0.30, "mtg:fun": 0.20, "mtg:funny": 0.10, "mtg:children": 0.10,
                  "dim:valence": 0.15, "dim:danceability": 0.15}},
    {"id": "triumphant", "name": "Triumphant", "group": "Positive",
     "description": "Victorious and grand — the feeling of overcoming.",
     "prompts": ["triumphant music", "victorious heroic fanfare", "triumphant epic finale"],
     "evidence": {"clap": 0.30, "mtg:epic": 0.20, "mtg:powerful": 0.10, "mtg:inspiring": 0.10,
                  "min(dim:energy,dim:valence)": 0.20, "mtg:trailer": 0.10}},
    {"id": "romantic", "name": "Romantic", "group": "Positive",
     "description": "Tender, affectionate, intimate warmth.",
     "prompts": ["romantic music", "tender love song", "romantic intimate ballad"],
     "evidence": {"clap": 0.30, "mtg:romantic": 0.30, "mtg:love": 0.20, "head:mood_relaxed": 0.10, "dim:energy:low": 0.10}},
    {"id": "dreamy", "name": "Dreamy", "group": "Positive",
     "description": "Soft-focus, floating, reverie-like.",
     "prompts": ["dreamy music", "hazy floating dreamlike music", "dreamy soft atmosphere"],
     "evidence": {"clap": 0.30, "mtg:dream": 0.30, "mtg:space": 0.10, "head:mood_relaxed": 0.15, "mtg:soft": 0.15}},
    # ---------------- Negative ----------------
    {"id": "melancholic", "name": "Melancholic", "group": "Negative",
     "description": "Reflective sadness; wistful rather than despairing.",
     "prompts": ["melancholic music", "wistful sad melody", "melancholy reflective music"],
     "evidence": {"clap": 0.25, "mtg:melancholic": 0.30, "mtg:sad": 0.10, "head:mood_sad": 0.20, "dim:valence:low": 0.15}},
    {"id": "somber", "name": "Somber", "group": "Negative",
     "description": "Grave, heavy-hearted and slow; mournful seriousness.",
     "prompts": ["somber music", "mournful solemn music", "grave funeral-like music"],
     "evidence": {"clap": 0.30, "head:mood_sad": 0.20, "mtg:sad": 0.15, "dim:valence:low": 0.15, "dim:energy:low": 0.20}},
    {"id": "haunting", "name": "Haunting", "group": "Negative",
     "description": "Eerie and lingering; it stays with you, often sparse and dark.",
     "prompts": ["haunting music", "eerie ghostly melody", "haunting atmospheric music"],
     "evidence": {"clap": 0.35, "mtg:dark": 0.15, "mtg:soundscape": 0.10, "dsp:tension": 0.10,
                  "mtg:melancholic": 0.10, "dim:valence:low": 0.10, "dsp:sparseness": 0.10}},
    {"id": "tense", "name": "Tense", "group": "Negative",
     "description": "Suspense and unresolved pressure.",
     "prompts": ["tense music", "suspenseful thriller music", "music building tension"],
     "evidence": {"clap": 0.30, "dsp:tension": 0.25, "mtg:action": 0.10, "head:mood_aggressive": 0.10,
                  "mtg:dark": 0.15, "mtg:trailer": 0.10}},
    {"id": "anxious", "name": "Anxious", "group": "Negative",
     "description": "Restless unease; nervous energy without resolution.",
     "prompts": ["anxious music", "nervous restless music", "uneasy unsettling music"],
     "evidence": {"clap": 0.35, "dsp:tension": 0.20, "dsp:onset_density": 0.10, "dim:valence:low": 0.15,
                  "head:mood_relaxed:low": 0.20}},
    {"id": "aggressive", "name": "Aggressive", "group": "Negative",
     "description": "Forceful, hostile or confrontational energy.",
     "prompts": ["aggressive music", "angry heavy music", "violent aggressive sound"],
     "evidence": {"clap": 0.25, "head:mood_aggressive": 0.40, "mtg:heavy": 0.15, "dim:energy": 0.10, "dim:valence:low": 0.10}},
    {"id": "mysterious", "name": "Mysterious", "group": "Negative",
     "description": "Enigmatic, questioning, concealing — curiosity mixed with darkness.",
     "prompts": ["mysterious music", "secretive mysterious atmosphere", "music full of mystery"],
     "evidence": {"clap": 0.35, "mtg:dark": 0.15, "mtg:deep": 0.10, "mtg:space": 0.10, "dsp:tension": 0.10,
                  "mtg:soundscape": 0.10, "dim:valence:low": 0.10}},
    {"id": "bittersweet", "name": "Bittersweet", "group": "Negative",
     "description": "Happiness and sadness at once — warmth tinged with loss.",
     "prompts": ["bittersweet music", "happy and sad at the same time", "nostalgic bittersweet song"],
     "evidence": {"clap": 0.30, "dsp:valence_mixed": 0.25, "mtg:melancholic": 0.10, "mtg:romantic": 0.10,
                  "mtg:emotional": 0.10, "mtg:hopeful": 0.15}},
    # ---------------- Energy ----------------
    {"id": "explosive", "name": "Explosive", "group": "Energy",
     "description": "Sudden bursts of force — big hits, surges and impacts.",
     "prompts": ["explosive music", "music with huge impacts and bursts", "explosive high energy drop"],
     "evidence": {"clap": 0.25, "dsp:surges": 0.30, "dim:energy": 0.20, "mtg:energetic": 0.10, "mtg:action": 0.15}},
    {"id": "powerful", "name": "Powerful", "group": "Energy",
     "description": "Weight and strength; full, commanding sound.",
     "prompts": ["powerful music", "strong commanding music", "massive powerful sound"],
     "evidence": {"clap": 0.25, "mtg:powerful": 0.25, "dim:energy": 0.20, "mtg:epic": 0.10, "mtg:heavy": 0.10, "dsp:loudness": 0.10}},
    {"id": "intense", "name": "Intense", "group": "Energy",
     "description": "High pressure and focus — energetic and emotionally charged.",
     "prompts": ["intense music", "relentless intense music", "high intensity soundtrack"],
     "evidence": {"clap": 0.25, "dim:intensity": 0.30, "dim:energy": 0.20, "mtg:dramatic": 0.10, "head:mood_aggressive": 0.15}},
    {"id": "driving", "name": "Driving", "group": "Energy",
     "description": "Relentless forward motion from a strong, steady pulse.",
     "prompts": ["driving music", "propulsive driving beat", "music with relentless forward momentum"],
     "evidence": {"clap": 0.25, "dsp:pulse": 0.20, "dim:danceability": 0.15, "dim:energy": 0.15, "dsp:groove": 0.15, "mtg:fast": 0.10}},
    {"id": "relaxed", "name": "Relaxed", "group": "Energy",
     "description": "At ease; unhurried and comfortable.",
     "prompts": ["relaxed music", "laid back chill music", "easygoing relaxing music"],
     "evidence": {"clap": 0.25, "head:mood_relaxed": 0.35, "mtg:relaxing": 0.15, "mtg:calm": 0.10, "dim:energy:low": 0.15}},
    {"id": "peaceful", "name": "Peaceful", "group": "Energy",
     "description": "Calm and untroubled; very low tension.",
     "prompts": ["peaceful music", "serene tranquil music", "calm peaceful soundscape"],
     "evidence": {"clap": 0.30, "mtg:calm": 0.20, "head:mood_relaxed": 0.20, "dim:energy:low": 0.15, "dsp:tension:low": 0.15}},
    {"id": "meditative", "name": "Meditative", "group": "Energy",
     "description": "Contemplative, slow-changing and inward.",
     "prompts": ["meditative music", "music for meditation", "slow contemplative drone"],
     "evidence": {"clap": 0.30, "mtg:meditative": 0.30, "dsp:repetition": 0.10, "dim:energy:low": 0.15,
                  "mtg:soundscape": 0.05, "mtg:slow": 0.10}},
    {"id": "hypnotic", "name": "Hypnotic", "group": "Energy",
     "description": "Repetitive and absorbing; loops that pull you in.",
     "prompts": ["hypnotic music", "repetitive trance-like groove", "hypnotic looping music"],
     "evidence": {"clap": 0.30, "dsp:repetition": 0.30, "dsp:pulse": 0.15, "dsp:harmonic_static": 0.15, "mtg:deep": 0.10}},
    # ---------------- Atmospheric ----------------
    {"id": "ethereal", "name": "Ethereal", "group": "Atmospheric",
     "description": "Weightless, airy and otherworldly.",
     "prompts": ["ethereal music", "airy celestial music", "otherworldly ethereal voices"],
     "evidence": {"clap": 0.35, "mtg:space": 0.15, "mtg:dream": 0.15, "mtg:soft": 0.10, "dsp:sparseness": 0.10, "dim:energy:low": 0.15}},
    {"id": "cinematic", "name": "Cinematic", "group": "Atmospheric",
     "description": "Sounds like a film score — narrative, scenic, dramatic.",
     "prompts": ["cinematic music", "epic film score", "orchestral movie soundtrack"],
     "evidence": {"clap": 0.30, "mtg:film": 0.15, "mtg:movie": 0.10, "mtg:trailer": 0.10, "mtg:epic": 0.10,
                  "mtg:documentary": 0.05, "mtg:dramatic": 0.10, "dim:intensity": 0.10}},
    {"id": "nostalgic", "name": "Nostalgic", "group": "Atmospheric",
     "description": "Evokes the past — retro sounds or wistful remembrance.",
     "prompts": ["nostalgic music", "retro vintage sound", "music that evokes memories of the past"],
     "evidence": {"clap": 0.40, "mtg:retro": 0.20, "mtg:melancholic": 0.15, "mtg:ballad": 0.10, "dim:valence:mid": 0.15}},
    {"id": "dark", "name": "Dark", "group": "Atmospheric",
     "description": "Shadowy, heavy or ominous colour.",
     "prompts": ["dark music", "ominous dark atmosphere", "dark brooding music"],
     "evidence": {"clap": 0.25, "mtg:dark": 0.30, "head:timbre:low": 0.15, "dim:valence:low": 0.20, "mtg:heavy": 0.10}},
    {"id": "atmospheric", "name": "Atmospheric", "group": "Atmospheric",
     "description": "Texture and space matter more than melody or beat.",
     "prompts": ["atmospheric music", "ambient textural soundscape", "spacious atmospheric pads"],
     "evidence": {"clap": 0.30, "mtg:soundscape": 0.20, "mtg:space": 0.10, "mtg:background": 0.10,
                  "dsp:sparseness": 0.15, "dim:instrumentalness": 0.15}},
    {"id": "whimsical", "name": "Whimsical", "group": "Atmospheric",
     "description": "Quirky, fanciful and storybook-like.",
     "prompts": ["whimsical music", "quirky fairytale music", "whimsical cartoon soundtrack"],
     "evidence": {"clap": 0.40, "mtg:funny": 0.15, "mtg:children": 0.15, "mtg:fun": 0.15, "dim:valence": 0.15}},
    {"id": "intimate", "name": "Intimate", "group": "Atmospheric",
     "description": "Close and personal — small ensembles, soft dynamics, nearness.",
     "prompts": ["intimate music", "soft close-mic acoustic performance", "quiet intimate song"],
     "evidence": {"clap": 0.35, "mtg:soft": 0.20, "dim:acousticness": 0.15, "dim:energy:low": 0.15, "head:mood_relaxed": 0.15}},
    {"id": "enigmatic", "name": "Enigmatic", "group": "Atmospheric",
     "description": "Puzzling and hard to read; ambiguous harmony or form.",
     "prompts": ["enigmatic music", "ambiguous puzzling music", "strange enigmatic sound"],
     "evidence": {"clap": 0.40, "mtg:deep": 0.15, "dsp:tension": 0.15, "dsp:harmonic_complexity": 0.15, "mtg:dark": 0.15}},
]

MOOD_BY_ID = {m["id"]: m for m in MOODS}
GROUPS = ["Positive", "Negative", "Energy", "Atmospheric"]

# Open-vocabulary descriptors scored only with CLAP (Deep mode). They are shown separately
# as "discovered descriptors" — similarity-ranked, never presented as classifier output.
OPEN_VOCABULARY = [
    "brooding", "serene", "anthemic", "gritty", "lush", "sparse", "groovy", "funky", "eerie", "majestic",
    "wistful", "defiant", "sensual", "chaotic", "tender", "menacing", "jubilant", "lonely", "warm", "cold",
    "glitchy", "lo-fi", "retro-futuristic", "spiritual", "heroic", "frantic", "lazy", "sultry", "sentimental",
    "ominous", "carefree", "solemn", "bouncy", "spacious", "claustrophobic", "industrial", "pastoral",
    "psychedelic", "noir", "cozy", "reflective", "rebellious", "festive", "gloomy", "sophisticated",
    "minimal", "dense", "raw", "polished", "vintage", "futuristic", "tribal", "elegant", "suspenseful",
]


def open_vocab_prompts() -> dict[str, list[str]]:
    return {w: [f"{w} music", f"this music sounds {w}", f"a {w} piece of music"] for w in OPEN_VOCABULARY}


def mood_prompts() -> dict[str, list[str]]:
    return {m["id"]: m["prompts"] for m in MOODS}
