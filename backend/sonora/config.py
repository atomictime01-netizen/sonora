"""Runtime configuration.

All settings come from environment variables (optionally loaded from ``backend/.env``).
Secrets such as ``ANTHROPIC_API_KEY`` are only ever read server-side.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent


_DOTENV: dict[str, str] = {}


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader. Existing environment variables win, except secrets (see below)."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key:
            _DOTENV[key] = value
            if key not in os.environ:
                os.environ[key] = value


_load_dotenv(BACKEND_DIR / ".env")

# Models are loaded only from model_store/ (see scripts/download_models.py). Without this,
# huggingface_hub/transformers phone home on every load and may fetch converted weights.
# It must be set before either library is imported anywhere in the process.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")


def _bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    model_dir: Path
    host: str
    port: int
    max_upload_mb: int
    max_duration_s: float
    min_duration_s: float
    ephemeral_ttl_minutes: int
    history_enabled_default: bool
    compute_threads: int
    # Learned models
    enable_essentia: bool
    enable_clap: bool
    clap_model_id: str
    # LLM (explanations + Ask SONORA). Only derived analysis data is sent, never audio.
    # Provider: "pollinations" (default, free, no key), "anthropic" (needs a key) or "none".
    llm_provider: str
    pollinations_url: str
    pollinations_model: str
    anthropic_model: str
    llm_effort: str
    enable_llm: bool
    # Optional remote audio-language model (e.g. MOSS-Audio served behind an
    # OpenAI-compatible endpoint). Sends audio off-machine, so it is opt-in per analysis.
    remote_audio_llm_url: str | None
    remote_audio_llm_model: str | None
    remote_audio_llm_key: str | None
    # Abuse protection
    uploads_per_hour: int
    asks_per_hour: int
    cors_origins: list[str] = field(default_factory=list)
    cors_origin_regex: str | None = None
    # Public hosting (e.g. a Hugging Face Space serving many visitors). Each browser sends a
    # random client key; visitors only ever see their own analyses, nothing is kept in a
    # shared library, audio is deleted shortly after analysis and results expire. The
    # visitor's permanent library lives in their own browser (IndexedDB).
    public_mode: bool = False
    trust_proxy: bool = False
    audio_retention_minutes: int = 15
    max_active_per_client: int = 2

    @property
    def analyses_dir(self) -> Path:
        return self.data_dir / "analyses"

    @property
    def tmp_dir(self) -> Path:
        return self.data_dir / "tmp"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "sonora.db"

    @property
    def anthropic_api_key(self) -> str | None:
        # Claude is enabled only by a key given to SONORA on purpose: SONORA_ANTHROPIC_API_KEY
        # (anywhere) or ANTHROPIC_API_KEY written in backend/.env. An ANTHROPIC_API_KEY or auth
        # token merely inherited from the shell or another tool's session is ignored, so SONORA
        # never spends credentials it was not explicitly handed.
        return os.environ.get("SONORA_ANTHROPIC_API_KEY") or _DOTENV.get("ANTHROPIC_API_KEY") or None

    @property
    def anthropic_base_url(self) -> str:
        return os.environ.get("SONORA_ANTHROPIC_BASE_URL", "https://api.anthropic.com")

    @property
    def pollinations_token(self) -> str | None:
        return os.environ.get("POLLINATIONS_TOKEN") or None

    @property
    def llm_configured(self) -> bool:
        if not self.enable_llm:
            return False
        if self.llm_provider == "pollinations":
            return True
        if self.llm_provider == "anthropic":
            return bool(self.anthropic_api_key)
        return False

    @property
    def llm_model(self) -> str | None:
        if self.llm_provider == "pollinations":
            return self.pollinations_model
        if self.llm_provider == "anthropic":
            return self.anthropic_model
        return None

    @property
    def llm_label(self) -> str:
        return {"pollinations": "Pollinations AI", "anthropic": "Claude"}.get(self.llm_provider, "AI")

    @property
    def llm_recipient(self) -> str:
        return {"pollinations": "Pollinations.ai", "anthropic": "Anthropic"}.get(self.llm_provider, "the AI provider")


def load_settings() -> Settings:
    data_dir = Path(os.environ.get("SONORA_DATA_DIR", BACKEND_DIR / "data")).resolve()
    model_dir = Path(os.environ.get("SONORA_MODEL_DIR", BACKEND_DIR / "model_store")).resolve()
    cors = os.environ.get("SONORA_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    return Settings(
        data_dir=data_dir,
        model_dir=model_dir,
        host=os.environ.get("SONORA_HOST", "127.0.0.1"),
        port=_int("SONORA_PORT", 8000),
        max_upload_mb=_int("SONORA_MAX_UPLOAD_MB", 200),
        max_duration_s=_float("SONORA_MAX_DURATION_S", 12 * 60),
        min_duration_s=_float("SONORA_MIN_DURATION_S", 3.0),
        ephemeral_ttl_minutes=_int("SONORA_EPHEMERAL_TTL_MINUTES", 120),
        history_enabled_default=_bool("SONORA_HISTORY_DEFAULT", True),
        compute_threads=max(1, _int("SONORA_THREADS", min(4, os.cpu_count() or 2))),
        enable_essentia=_bool("SONORA_ENABLE_ESSENTIA", True),
        enable_clap=_bool("SONORA_ENABLE_CLAP", True),
        clap_model_id=os.environ.get("SONORA_CLAP_MODEL", "laion/larger_clap_music_and_speech"),
        llm_provider=os.environ.get("SONORA_LLM_PROVIDER", "pollinations").strip().lower(),
        pollinations_url=os.environ.get("SONORA_POLLINATIONS_URL", "https://text.pollinations.ai/openai"),
        pollinations_model=os.environ.get("SONORA_POLLINATIONS_MODEL", "openai"),
        anthropic_model=os.environ.get("SONORA_LLM_MODEL", "claude-opus-5-5"),
        llm_effort=os.environ.get("SONORA_LLM_EFFORT", "medium"),
        enable_llm=_bool("SONORA_ENABLE_LLM", True),
        remote_audio_llm_url=os.environ.get("SONORA_REMOTE_AUDIO_LLM_URL") or None,
        remote_audio_llm_model=os.environ.get("SONORA_REMOTE_AUDIO_LLM_MODEL") or None,
        remote_audio_llm_key=os.environ.get("SONORA_REMOTE_AUDIO_LLM_KEY") or None,
        uploads_per_hour=_int("SONORA_UPLOADS_PER_HOUR", 60),
        asks_per_hour=_int("SONORA_ASKS_PER_HOUR", 120),
        cors_origins=[o.strip() for o in cors.split(",") if o.strip()],
        cors_origin_regex=os.environ.get("SONORA_CORS_ORIGIN_REGEX") or None,
        public_mode=_bool("SONORA_PUBLIC", False),
        trust_proxy=_bool("SONORA_TRUST_PROXY", False),
        audio_retention_minutes=_int("SONORA_AUDIO_RETENTION_MINUTES", 15),
        max_active_per_client=_int("SONORA_MAX_ACTIVE_PER_CLIENT", 2),
    )


settings = load_settings()
