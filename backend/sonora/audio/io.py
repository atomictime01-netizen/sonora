"""Audio validation, probing and decoding through FFmpeg.

Uploaded files are untrusted: we check the extension, sniff the container's magic
bytes, then let ffprobe confirm there is exactly one usable audio stream before any
decoding happens. FFmpeg always runs with a list argv (no shell) and a timeout.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Iterator

import numpy as np

FFMPEG = os.environ.get("SONORA_FFMPEG") or shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = os.environ.get("SONORA_FFPROBE") or shutil.which("ffprobe") or "ffprobe"

ALLOWED_EXTENSIONS = {".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".oga", ".opus"}

# Container family each extension may contain (as detected from magic bytes).
_EXT_FAMILIES = {
    ".mp3": {"mpeg"},
    ".wav": {"riff"},
    ".flac": {"flac"},
    ".m4a": {"mp4"},
    ".aac": {"adts", "mp4"},
    ".ogg": {"ogg"},
    ".oga": {"ogg"},
    ".opus": {"ogg"},
}

# Codecs every evergreen browser plays natively; anything else gets an AAC playback copy.
BROWSER_SAFE_CODECS = {
    "mp3", "aac", "flac", "vorbis", "opus",
    "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_u8",
}


class AudioError(Exception):
    """Raised for invalid, unsupported or undecodable audio."""


@dataclass
class ProbeInfo:
    container: str
    container_long: str
    codec: str
    codec_long: str
    duration: float
    sample_rate: int
    channels: int
    channel_layout: str | None
    bit_rate: int | None
    bits_per_sample: int | None
    sample_format: str | None
    size_bytes: int
    tags: dict[str, str] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


def sniff_container(head: bytes) -> str | None:
    """Identify the container from leading bytes. Returns a family name or None."""
    if len(head) < 12:
        return None
    if head[:4] in (b"RIFF", b"RF64", b"BW64") and head[8:12] == b"WAVE":
        return "riff"
    if head[:4] == b"fLaC":
        return "flac"
    if head[:4] == b"OggS":
        return "ogg"
    if head[4:8] == b"ftyp":
        return "mp4"
    if head[:4] == b"ADIF":
        return "adts"
    if head[:3] == b"ID3":
        # ID3v2 tags can prefix MP3 (most common), AAC/ADTS or even FLAC streams.
        size = ((head[6] & 0x7F) << 21) | ((head[7] & 0x7F) << 14) | ((head[8] & 0x7F) << 7) | (head[9] & 0x7F)
        rest = head[10 + size: 10 + size + 4]
        if rest[:4] == b"fLaC":
            return "flac"
        if len(rest) >= 2 and rest[0] == 0xFF and (rest[1] & 0xF6) == 0xF0:
            return "adts"
        return "mpeg"
    if head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        layer = (head[1] >> 1) & 0x03
        return "adts" if layer == 0 else "mpeg"
    return None


def check_extension_and_magic(path: Path, original_name: str) -> str:
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise AudioError(
            f"Unsupported file type '{ext or 'none'}'. Supported: MP3, WAV, FLAC, M4A, AAC, OGG/Opus."
        )
    with open(path, "rb") as fh:
        head = fh.read(64 * 1024)
    family = sniff_container(head)
    if family is None:
        raise AudioError("The file does not look like a supported audio container.")
    if family not in _EXT_FAMILIES[ext]:
        raise AudioError(
            f"The file extension is {ext} but its contents look like a different format ({family})."
        )
    return ext


def _clean_tag(value: object) -> str:
    text = re.sub(r"[\x00-\x1f\x7f]", " ", str(value)).strip()
    return text[:200]


def probe(path: Path, timeout: float = 30.0) -> ProbeInfo:
    cmd = [FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)]
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout, check=False)
    except FileNotFoundError as exc:
        raise AudioError("ffprobe is not installed or not on PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise AudioError("Timed out while inspecting the file.") from exc
    if proc.returncode != 0:
        raise AudioError("FFmpeg could not read this file; it may be corrupt or not audio.")
    try:
        info = json.loads(proc.stdout.decode("utf-8", errors="replace"))
    except json.JSONDecodeError as exc:
        raise AudioError("Could not parse audio metadata.") from exc

    streams = info.get("streams", [])
    audio = [s for s in streams if s.get("codec_type") == "audio"]
    video = [
        s for s in streams
        if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")
    ]
    if not audio:
        raise AudioError("No audio stream was found in this file.")
    if video:
        raise AudioError("Video files are not supported; please upload an audio file.")

    stream = audio[0]
    fmt = info.get("format", {})
    duration = float(stream.get("duration") or fmt.get("duration") or 0.0)
    tags: dict[str, str] = {}
    for source in (fmt.get("tags") or {}, stream.get("tags") or {}):
        for key, value in source.items():
            k = key.lower()
            if k in {"title", "artist", "album", "album_artist", "date", "genre", "composer", "comment"}:
                tags.setdefault(k, _clean_tag(value))

    def _int_or_none(value: object) -> int | None:
        try:
            return int(value)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return None

    return ProbeInfo(
        container=str(fmt.get("format_name", "")),
        container_long=str(fmt.get("format_long_name", "")),
        codec=str(stream.get("codec_name", "")),
        codec_long=str(stream.get("codec_long_name", "")),
        duration=duration,
        sample_rate=_int_or_none(stream.get("sample_rate")) or 0,
        channels=_int_or_none(stream.get("channels")) or 0,
        channel_layout=stream.get("channel_layout"),
        bit_rate=_int_or_none(stream.get("bit_rate")) or _int_or_none(fmt.get("bit_rate")),
        bits_per_sample=_int_or_none(stream.get("bits_per_raw_sample")) or _int_or_none(stream.get("bits_per_sample")) or None,
        sample_format=stream.get("sample_fmt"),
        size_bytes=_int_or_none(fmt.get("size")) or path.stat().st_size,
        tags=tags,
    )


def _ffmpeg_decode_cmd(path: Path, sr: int, channels: int, resample_cutoff: float | None = None) -> list[str]:
    cmd = [
        FFMPEG, "-nostdin", "-hide_banner", "-v", "error",
        "-i", str(path),
        "-map", "0:a:0", "-vn", "-sn", "-dn",
        "-ac", str(channels),
    ]
    if resample_cutoff is not None:
        # Explicit resampler bandwidth (used to match the preprocessing a model was trained with).
        cmd += ["-af", f"aresample={sr}:cutoff={resample_cutoff}"]
    else:
        cmd += ["-ar", str(sr)]
    return cmd + ["-f", "f32le", "-acodec", "pcm_f32le", "pipe:1"]


def decode(path: Path, sr: int, channels: int = 1, timeout: float = 300.0,
           resample_cutoff: float | None = None) -> np.ndarray:
    """Decode to float32 at ``sr``. Mono returns shape (n,), otherwise (n, channels)."""
    try:
        proc = subprocess.run(_ffmpeg_decode_cmd(path, sr, channels, resample_cutoff),
                              capture_output=True, timeout=timeout, check=False)
    except FileNotFoundError as exc:
        raise AudioError("ffmpeg is not installed or not on PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise AudioError("Timed out while decoding audio.") from exc
    if proc.returncode != 0 or not proc.stdout:
        msg = proc.stderr.decode("utf-8", errors="replace").strip().splitlines()
        raise AudioError("Audio decoding failed" + (f": {msg[-1][:200]}" if msg else "."))
    audio = np.frombuffer(proc.stdout, dtype="<f4").astype(np.float32, copy=True)
    if channels > 1:
        usable = (audio.size // channels) * channels
        audio = audio[:usable].reshape(-1, channels)
    return audio


def stream_decode(path: Path, sr: int, channels: int, chunk_seconds: float = 10.0) -> Iterator[np.ndarray]:
    """Yield float32 chunks of shape (n, channels) without holding the whole file in memory."""
    proc = subprocess.Popen(_ffmpeg_decode_cmd(path, sr, channels), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    frame_bytes = 4 * channels
    chunk_bytes = int(sr * chunk_seconds) * frame_bytes
    leftover = b""
    try:
        assert proc.stdout is not None
        while True:
            data = proc.stdout.read(chunk_bytes)
            if not data:
                break
            data = leftover + data
            usable = (len(data) // frame_bytes) * frame_bytes
            leftover = data[usable:]
            if usable:
                yield np.frombuffer(data[:usable], dtype="<f4").reshape(-1, channels)
    finally:
        if proc.stdout:
            proc.stdout.close()
        proc.kill()
        proc.wait(timeout=10)


def make_playback_copy(src: Path, dest_dir: Path, info: ProbeInfo) -> Path:
    """Return a browser-playable file: the original when possible, else an AAC transcode."""
    if info.codec in BROWSER_SAFE_CODECS:
        return src
    dest = dest_dir / "playback.m4a"
    cmd = [
        FFMPEG, "-nostdin", "-hide_banner", "-v", "error", "-y",
        "-i", str(src), "-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "256k", str(dest),
    ]
    proc = subprocess.run(cmd, capture_output=True, timeout=600, check=False)
    if proc.returncode != 0 or not dest.exists():
        raise AudioError("Could not create a browser-playable copy of this file.")
    return dest
