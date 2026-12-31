"""Configuration for the Revenue Drop Investigator (read once at import).

Values come from the process environment or a project-root ``.env`` file.
Real environment variables always win, so tests and deployment settings can
override the file. Never commit ``.env``; see ``.env.example``.
"""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def load_dotenv(path: Path | None = None) -> None:
    """Minimal .env loader (no external dependency, never overrides set vars)."""
    target = path or (ROOT / ".env")
    if not target.exists():
        return
    try:
        lines = target.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[len("export ") :].strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


load_dotenv(ROOT / "backend" / ".env")


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.environ.get(name, "").strip()
    try:
        value = int(raw) if raw else default
    except ValueError:
        return default
    return value if value >= minimum else default


def _data_dir() -> Path:
    raw = os.environ.get("DATA_DIR", "").strip()
    if not raw:
        return (ROOT / "backend" / "data").resolve()
    path = Path(raw).expanduser()
    if not path.is_absolute():
        path = ROOT / path
    return path.resolve()


DATA_DIR = _data_dir()
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "analytics.duckdb"
MAX_UPLOAD_MB = _env_int("MAX_UPLOAD_MB", 50)
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
MAX_UPLOAD_FILES = _env_int("MAX_UPLOAD_FILES", 20)
# A full six-file Olist upload is allowed; more than six files worth of data is
# rejected to bound disk usage from one request.
MAX_UPLOAD_TOTAL_BYTES = _env_int("MAX_UPLOAD_TOTAL_MB", MAX_UPLOAD_MB * 6) * 1024 * 1024
UPLOAD_CHUNK_BYTES = 1024 * 1024
HOST = os.environ.get("BACKEND_HOST", "127.0.0.1").strip() or "127.0.0.1"
PORT = _env_int("BACKEND_PORT", 8000)
GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.environ.get("GROQ_MODEL", "").strip()
# Default model when GROQ_MODEL is unset/empty. Verified against official Groq
# docs (https://console.groq.com/docs/models):
#   - llama-3.1-8b-instant: context 131,072, max output 131,072
#   - openai/gpt-oss-120b:  context 131,072, max output 65,536
# The completion cap is centralised here. 8,192 tokens is verified supported by
# both models (well below the smaller 65,536 max-output limit), leaves ample
# context for the system prompt and aggregate analytics facts (roughly a few
# thousand tokens), and gives reasoning models about 5x the previous 1,536 cap.
DEFAULT_GROQ_MODEL = "llama-3.1-8b-instant"
# Verified against official Groq model pages (checked 2026-12-31). Only models
# listed here have verified limits; GROQ_MAX_COMPLETION_TOKENS stays below the
# smallest listed max output so any supported override remains valid.
GROQ_VERIFIED_MODEL_LIMITS = {
    "llama-3.1-8b-instant": {
        "context_window_tokens": 131_072,
        "max_completion_tokens": 131_072,
    },
    "openai/gpt-oss-120b": {
        "context_window_tokens": 131_072,
        "max_completion_tokens": 65_536,
    },
}
GROQ_MAX_COMPLETION_TOKENS = 8192
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.0-flash").strip() or "gemini-2.0-flash"
ALLOWED_EXT = {".csv"}
DEFAULT_STATUSES = ["delivered"]

_DEFAULT_CORS = (
    "http://127.0.0.1:8080,http://localhost:8080,"
    "http://127.0.0.1:8081,http://localhost:8081,"
    "http://127.0.0.1:5173,http://localhost:5173"
)
CORS_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("CORS_ORIGINS", _DEFAULT_CORS).split(",")
    if origin.strip()
]

# Merchandise GMV uses item price only. Freight is reported separately.
# Payments are reconciled in aggregate and are never joined into GMV.
TOLERANCE = 0.02
