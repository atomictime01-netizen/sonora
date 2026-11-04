"""Download SONORA's evaluation corpus of Creative Commons recordings.

The files are used only for local testing and for building reference statistics.
They are saved to ``backend/test-audio/`` (git-ignored) together with a manifest that
records each track's author, source and licence. Do not redistribute them without
honouring their licences (several ccMixter tracks are non-commercial).

Each entry also lists *qualitative expectations* (e.g. "energy low") that
``scripts/evaluate_corpus.py`` checks. They describe broad, uncontroversial
contrasts between tracks — not ground-truth labels.

Usage:  python scripts/fetch_test_audio.py
"""

from __future__ import annotations

import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "test-audio"
UA = "SONORA-test-corpus/1.0 (local evaluation; +https://github.com/)"

KM_BASE = "https://incompetech.com/music/royalty-free/mp3-royaltyfree/"


class _KM:
    @staticmethod
    def format(title: str) -> str:
        return KM_BASE + urllib.parse.quote(title) + ".mp3"


KM = _KM()


class _IA:
    @staticmethod
    def format(item: str, name: str) -> str:
        return f"https://archive.org/download/{item}/" + urllib.parse.quote(name)


IA = _IA()
KM_LICENSE = "CC BY 4.0 — Kevin MacLeod (incompetech.com)"

CORPUS: list[dict] = [
    # --- Kevin MacLeod (instrumental, CC BY 4.0) ---
    {"id": "werq", "title": "Werq", "artist": "Kevin MacLeod", "genre": "Electronic dance",
     "url": KM.format("Werq"), "license": KM_LICENSE,
     "expect": {"danceability": "high", "acousticness": "low", "instrumentalness": "high"}},
    {"id": "pixelland", "title": "Pixelland", "artist": "Kevin MacLeod", "genre": "Chiptune",
     "url": KM.format("Pixelland"), "license": KM_LICENSE,
     "expect": {"acousticness": "low", "instrumentalness": "high"}},
    {"id": "gymnopedie", "title": "Gymnopedie No 1", "artist": "Kevin MacLeod (Erik Satie)", "genre": "Melancholic piano",
     "url": KM.format("Gymnopedie No 1"), "license": KM_LICENSE,
     "expect": {"energy": "low", "danceability": "low", "acousticness": "high", "instrumentalness": "high"}},
    {"id": "heartbreaking", "title": "Heartbreaking", "artist": "Kevin MacLeod", "genre": "Sad cinematic",
     "url": KM.format("Heartbreaking"), "license": KM_LICENSE,
     "expect": {"valence": "low", "energy": "low", "instrumentalness": "high"}},
    {"id": "clash_defiant", "title": "Clash Defiant", "artist": "Kevin MacLeod", "genre": "Epic orchestral",
     "url": KM.format("Clash Defiant"), "license": KM_LICENSE,
     "expect": {"energy": "high", "emotional_intensity": "high", "instrumentalness": "high"}},
    {"id": "sad_trio", "title": "Sad Trio", "artist": "Kevin MacLeod", "genre": "Chamber strings",
     "url": KM.format("Sad Trio"), "license": KM_LICENSE,
     "expect": {"valence": "low", "acousticness": "high", "danceability": "low"}},
    {"id": "volatile_reaction", "title": "Volatile Reaction", "artist": "Kevin MacLeod", "genre": "Rock / metal",
     "url": KM.format("Volatile Reaction"), "license": KM_LICENSE,
     "expect": {"energy": "high"}},
    {"id": "floating_cities", "title": "Floating Cities", "artist": "Kevin MacLeod", "genre": "Ambient",
     "url": KM.format("Floating Cities"), "license": KM_LICENSE,
     "expect": {"danceability": "low", "instrumentalness": "high"}},
    {"id": "dark_fog", "title": "Dark Fog", "artist": "Kevin MacLeod", "genre": "Dark ambient",
     "url": KM.format("Dark Fog"), "license": KM_LICENSE,
     "expect": {"energy": "low", "valence": "low", "danceability": "low"}},
    {"id": "bossa_antigua", "title": "Bossa Antigua", "artist": "Kevin MacLeod", "genre": "Bossa nova / jazz",
     "url": KM.format("Bossa Antigua"), "license": KM_LICENSE,
     "expect": {"instrumentalness": "high"}},
    {"id": "airport_lounge", "title": "Airport Lounge", "artist": "Kevin MacLeod", "genre": "Lounge jazz",
     "url": KM.format("Airport Lounge"), "license": KM_LICENSE,
     "expect": {"instrumentalness": "high"}},
    {"id": "funky_chunk", "title": "Funky Chunk", "artist": "Kevin MacLeod", "genre": "Funk",
     "url": KM.format("Funky Chunk"), "license": KM_LICENSE,
     "expect": {"danceability": "high"}},
    {"id": "sneaky_snitch", "title": "Sneaky Snitch", "artist": "Kevin MacLeod", "genre": "Playful / comedic",
     "url": KM.format("Sneaky Snitch"), "license": KM_LICENSE,
     "expect": {"instrumentalness": "high"}},
    {"id": "hitman", "title": "Hitman", "artist": "Kevin MacLeod", "genre": "Dark cinematic",
     "url": KM.format("Hitman"), "license": KM_LICENSE,
     "expect": {"valence": "low"}},
    {"id": "inspired", "title": "Inspired", "artist": "Kevin MacLeod", "genre": "Uplifting",
     "url": KM.format("Inspired"), "license": KM_LICENSE,
     "expect": {"valence": "high"}},
    {"id": "movement_proposition", "title": "Movement Proposition", "artist": "Kevin MacLeod", "genre": "Experimental",
     "url": KM.format("Movement Proposition"), "license": KM_LICENSE,
     "expect": {"danceability": "low"}},
    {"id": "despair_and_triumph", "title": "Despair and Triumph", "artist": "Kevin MacLeod", "genre": "Cinematic (develops)",
     "url": KM.format("Despair and Triumph"), "license": KM_LICENSE,
     "expect": {"instrumentalness": "high"}},
    {"id": "spazzmatica_polka", "title": "Spazzmatica Polka", "artist": "Kevin MacLeod", "genre": "Quirky polka",
     "url": KM.format("Spazzmatica Polka"), "license": KM_LICENSE,
     "expect": {"valence": "high", "instrumentalness": "high"}},
    # --- Internet Archive (vocal songs; paired vocal / instrumental versions of the same song) ---
    {"id": "the_dreamers", "title": "The Dreamers", "artist": "Josh Woodward", "genre": "Vocal singer-songwriter",
     "url": IA.format("jamendo-126405", "01-1069008-Josh Woodward-The Dreamers.mp3"),
     "license": "CC BY 3.0 — Josh Woodward (via archive.org)",
     "expect": {"instrumentalness": "low"}, "pair": "the_dreamers_instrumental"},
    {"id": "the_dreamers_instrumental", "title": "The Dreamers (Instrumental)", "artist": "Josh Woodward",
     "genre": "Same song, vocals removed",
     "url": IA.format("jamendo-126405", "02-1069009-Josh Woodward-The Dreamers _Instrumental Version_.mp3"),
     "license": "CC BY 3.0 — Josh Woodward (via archive.org)",
     "expect": {"instrumentalness": "high"}},
    {"id": "airplane_mode", "title": "Airplane Mode", "artist": "Josh Woodward", "genre": "Vocal pop-rock",
     "url": IA.format("jamendo-124697", "01-1057411-Josh Woodward-Airplane Mode.mp3"),
     "license": "CC BY 3.0 — Josh Woodward (via archive.org)",
     "expect": {"instrumentalness": "low"}, "pair": "airplane_mode_instrumental"},
    {"id": "airplane_mode_instrumental", "title": "Airplane Mode (Instrumental)", "artist": "Josh Woodward",
     "genre": "Same song, vocals removed",
     "url": IA.format("jamendo-124697", "02-1057412-Josh Woodward-Airplane Mode _Instrumental Version_.mp3"),
     "license": "CC BY 3.0 — Josh Woodward (via archive.org)",
     "expect": {"instrumentalness": "high"}},
    {"id": "bad_sign", "title": "Bad Sign", "artist": "Brad Sucks", "genre": "Indie rock with vocals",
     "url": IA.format("Out_Of_It-3406", "Brad_Sucks_-_04_-_Bad_Sign.mp3"),
     "license": "CC BY-SA 3.0 — Brad Sucks (via archive.org)",
     "expect": {"instrumentalness": "low", "acousticness": "low"}},
    {"id": "old_time_religion", "title": "The Old Time Religion", "artist": "Tuskegee Institute Singers",
     "genre": "A cappella choir (1916)",
     "url": "https://upload.wikimedia.org/wikipedia/commons/d/d5/The_Old_Time_Religion_-_Tuskegee_Institute_Singers.flac",
     "license": "Public domain (via Wikimedia Commons)",
     "expect": {"instrumentalness": "low", "acousticness": "high", "danceability": "low"}},
    {"id": "hiphop_b_minor", "title": "Hip Hop In B Minor", "artist": "Antti Luode", "genre": "Hip-hop beat",
     "url": "https://upload.wikimedia.org/wikipedia/commons/9/98/Hip_Hop_In_B_Minor_%28Antti_Luode%29.mp3",
     "license": "CC BY 3.0 — Antti Luode (via Wikimedia Commons)",
     "expect": {"acousticness": "low"}},
    # --- Wikimedia Commons ---
    {"id": "everybody_up", "title": "Everybody Up", "artist": "Sascha Ende", "genre": "Electronic pop with vocals",
     "url": "https://upload.wikimedia.org/wikipedia/commons/4/4b/Everybody_Up_by_Sascha_Ende.mp3",
     "license": "CC BY 4.0 — Sascha Ende (via Wikimedia Commons)",
     "expect": {"acousticness": "low"}},
    {"id": "never_alone", "title": "Never Alone (Acoustic Indie Folk)", "artist": "Infraction", "genre": "Acoustic folk",
     "url": "https://upload.wikimedia.org/wikipedia/commons/" + urllib.parse.quote("e/e5/Infraction_–_Never_Alone_(Acoustic_Indie_Folk).opus"),
     "license": "CC BY 3.0 — Infraction (via Wikimedia Commons)", "commons_title": "File:Infraction – Never Alone (Acoustic Indie Folk).opus",
     "expect": {"acousticness": "high"}},
]


def _resolve_commons_url(title: str) -> str | None:
    api = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode(
        {"action": "query", "format": "json", "titles": title, "prop": "imageinfo", "iiprop": "url"}
    )
    req = urllib.request.Request(api, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.load(resp)
    for page in data.get("query", {}).get("pages", {}).values():
        info = (page.get("imageinfo") or [{}])[0]
        if info.get("url"):
            return info["url"]
    return None


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    for entry in CORPUS:
        url = entry["url"]
        if entry.get("commons_title"):
            url = _resolve_commons_url(entry["commons_title"]) or url
        ext = Path(urllib.parse.urlparse(url).path).suffix.lower() or ".mp3"
        dest = OUT / f"{entry['id']}{ext}"
        if not dest.exists():
            print(f"downloading {entry['id']} ...", flush=True)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=120) as resp, open(dest, "wb") as fh:
                    while chunk := resp.read(1 << 16):
                        fh.write(chunk)
            except Exception as exc:  # keep going; report failures at the end
                print(f"  FAILED {entry['id']}: {exc}", flush=True)
                dest.unlink(missing_ok=True)
                continue
        record = {k: v for k, v in entry.items() if k != "commons_title"}
        record.update({"file": dest.name, "source_url": url, "bytes": dest.stat().st_size})
        manifest.append(record)
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"{len(manifest)}/{len(CORPUS)} tracks available in {OUT}")
    return 0 if len(manifest) == len(CORPUS) else 1


if __name__ == "__main__":
    sys.exit(main())
