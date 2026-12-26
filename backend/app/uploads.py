"""Streaming upload storage with extension, name and size enforcement.

Files are written under ``UPLOAD_DIR/<import_id>/<safe-name>`` in bounded
chunks. A file is never read completely into memory before its size is
checked: the read stops as soon as the per-file or per-batch limit is crossed
and the just-created directory is removed. The stored bytes are the exact
uploaded bytes (original uploads are preserved for audit).
"""

from __future__ import annotations

import io
import re
import shutil
import uuid
from pathlib import Path
from typing import BinaryIO, Iterable

from starlette.datastructures import Headers
from starlette.formparsers import MultiPartException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import (
    MAX_UPLOAD_BYTES,
    MAX_UPLOAD_FILES,
    MAX_UPLOAD_TOTAL_BYTES,
    UPLOAD_CHUNK_BYTES,
    UPLOAD_DIR,
)

# The raw HTTP request includes multipart boundaries and part headers on top of
# the uploaded file bytes. Keep that framing budget small and bounded.
MULTIPART_OVERHEAD_BYTES = 16 * 1024
MULTIPART_OVERHEAD_PER_FILE_BYTES = 1024


def upload_request_limit() -> int:
    """Maximum raw request-body size accepted for one upload request."""
    return (
        MAX_UPLOAD_TOTAL_BYTES
        + MULTIPART_OVERHEAD_BYTES
        + MAX_UPLOAD_FILES * MULTIPART_OVERHEAD_PER_FILE_BYTES
    )


_BAD_NAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WINDOWS_RESERVED = {
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}


class ImportValidationError(ValueError):
    """Raised for any user-correctable import problem."""


class UploadBodyLimitMiddleware:
    """Bound the raw request body for ``POST /api/import`` before upload storage.

    Content-Length is only used as an early rejection hint; every received body
    chunk is counted too, so chunked requests (and a false smaller
    Content-Length) are still limited. The body is never buffered here. Once the
    limit is crossed, no further body chunks are read, the multipart parser is
    ended early, and the downstream response is replaced with HTTP 413.
    """

    def __init__(self, app: ASGIApp, *, path: str = "/api/import") -> None:
        self.app = app
        self.path = path

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope.get("type") != "http"
            or scope.get("method") != "POST"
            or scope.get("path") != self.path
        ):
            await self.app(scope, receive, send)
            return

        limit = upload_request_limit()
        detail = f"Upload request body exceeds the {limit}-byte request limit."
        raw_length = Headers(scope=scope).get("content-length")
        if raw_length is not None:
            try:
                declared = int(raw_length.strip())
            except ValueError:
                declared = None
            if declared is not None and declared > limit:
                response = JSONResponse({"detail": detail}, status_code=413)
                await response(scope, receive, send)
                return

        received = 0
        overflowed = False
        response_sent = False

        async def limited_receive() -> Message:
            nonlocal received, overflowed
            if overflowed:
                raise MultiPartException("Upload request body limit exceeded.")
            message = await receive()
            if message["type"] == "http.request":
                body = message.get("body", b"")
                if received + len(body) > limit:
                    overflowed = True
                    # Abort form parsing before the route runs. Starlette
                    # catches MultiPartException to close any spooled upload
                    # files, and limited_send replaces the resulting response.
                    raise MultiPartException("Upload request body limit exceeded.")
                received += len(body)
            return message

        async def limited_send(message: Message) -> None:
            nonlocal response_sent
            if not overflowed:
                await send(message)
                return
            if not response_sent:
                response_sent = True
                response = JSONResponse({"detail": detail}, status_code=413)
                await response(scope, receive, send)

        try:
            await self.app(scope, limited_receive, limited_send)
        except Exception:
            if not overflowed:
                raise
        if overflowed and not response_sent:
            response_sent = True
            response = JSONResponse({"detail": detail}, status_code=413)
            await response(scope, receive, send)


def safe_filename(filename: str) -> str:
    """Return a base name that cannot escape a directory on any platform."""
    raw = (filename or "").replace("\x00", "").strip()
    # Treat both POSIX and Windows separators as path separators, even when
    # running on the other platform.
    base = raw.replace("\\", "/").rsplit("/", 1)[-1].strip()
    base = _BAD_NAME_CHARS.sub("_", base).strip(" .")
    if not base or base in {".", ".."}:
        raise ImportValidationError(f"Invalid file name: {filename!r}")
    stem = base.split(".", 1)[0].lower()
    if stem in _WINDOWS_RESERVED:
        base = f"_{base}"
    if not base.lower().endswith(".csv"):
        raise ImportValidationError(
            f"{base} is not a .csv file. Only CSV uploads are accepted."
        )
    return base


def _unique_target(directory: Path, name: str, taken: set[str]) -> Path:
    candidate = name
    stem, dot, ext = name.rpartition(".")
    index = 1
    while candidate.lower() in taken or (directory / candidate).exists():
        candidate = f"{stem}-{index}.{ext}" if dot else f"{name}-{index}"
        index += 1
    taken.add(candidate.lower())
    return directory / candidate


def _is_blank(chunk: bytes) -> bool:
    return not chunk.strip()


def save_upload_streams(
    uploads: Iterable[tuple[str, BinaryIO]],
    import_id: str | None = None,
    *,
    max_bytes: int | None = None,
    total_bytes: int | None = None,
    max_files: int | None = None,
) -> tuple[str, list[tuple[str, Path]]]:
    """Validate and store one upload batch; return (import_id, [(name, path)]).

    Each item is ``(client_filename, readable_binary_stream)``. Every stream is
    read at most ``UPLOAD_CHUNK_BYTES`` at a time and reading aborts as soon as
    a limit is exceeded.
    """
    max_bytes = MAX_UPLOAD_BYTES if max_bytes is None else max_bytes
    total_bytes = MAX_UPLOAD_TOTAL_BYTES if total_bytes is None else total_bytes
    max_files = MAX_UPLOAD_FILES if max_files is None else max_files
    items = list(uploads)
    if not items:
        raise ImportValidationError("No file was uploaded.")
    if len(items) > max_files:
        raise ImportValidationError(
            f"Too many files ({len(items)}). Upload at most {max_files} CSV files."
        )

    import_id = import_id or uuid.uuid4().hex[:12]
    dest_dir = UPLOAD_DIR / import_id
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    dest_dir.mkdir(parents=True, exist_ok=False)
    saved: list[tuple[str, Path]] = []
    taken: set[str] = set()
    total = 0
    try:
        for filename, stream in items:
            # Name and extension are checked before any bytes are read.
            safe = safe_filename(filename)
            target = _unique_target(dest_dir, safe, taken)
            size = 0
            has_content = False
            with target.open("wb") as out:
                while True:
                    chunk = stream.read(UPLOAD_CHUNK_BYTES)
                    if not chunk:
                        break
                    if not isinstance(chunk, (bytes, bytearray)):
                        raise ImportValidationError(f"{safe} is not a binary CSV upload.")
                    size += len(chunk)
                    total += len(chunk)
                    if size > max_bytes:
                        raise ImportValidationError(
                            f"{safe} exceeds the {max_bytes // (1024 * 1024)} MB limit."
                        )
                    if total > total_bytes:
                        raise ImportValidationError(
                            "The upload batch exceeds the total size limit of "
                            f"{total_bytes // (1024 * 1024)} MB."
                        )
                    if b"\x00" in chunk:
                        raise ImportValidationError(
                            f"{safe} contains binary data; only text CSV files are accepted."
                        )
                    # Store every byte verbatim, even a whitespace-only chunk;
                    # only the emptiness check looks at whether content exists.
                    if not _is_blank(chunk):
                        has_content = True
                    out.write(chunk)
            if not has_content:
                raise ImportValidationError(f"{safe} is empty.")
            saved.append((target.name, target))
    except Exception:
        shutil.rmtree(dest_dir, ignore_errors=True)
        raise
    return import_id, saved


def save_upload_set(
    uploads: list[tuple[str, bytes]],
    import_id: str | None = None,
    *,
    max_bytes: int | None = None,
    total_bytes: int | None = None,
    max_files: int | None = None,
) -> tuple[str, list[tuple[str, Path]]]:
    """Bytes-based compatibility helper (validates each size before writing)."""
    max_bytes = MAX_UPLOAD_BYTES if max_bytes is None else max_bytes
    total_bytes = MAX_UPLOAD_TOTAL_BYTES if total_bytes is None else total_bytes
    max_files = MAX_UPLOAD_FILES if max_files is None else max_files
    if not uploads:
        raise ImportValidationError("No file was uploaded.")
    if len(uploads) > max_files:
        raise ImportValidationError(
            f"Too many files ({len(uploads)}). Upload at most {max_files} CSV files."
        )
    total = 0
    # Validate every name and size before touching the filesystem.
    for filename, data in uploads:
        safe = safe_filename(filename)
        if len(data) > max_bytes:
            raise ImportValidationError(
                f"{safe} exceeds the {max_bytes // (1024 * 1024)} MB limit."
            )
        total += len(data)
        if total > total_bytes:
            raise ImportValidationError(
                "The upload batch exceeds the total size limit of "
                f"{total_bytes // (1024 * 1024)} MB."
            )
    return save_upload_streams(
        [(name, io.BytesIO(data)) for name, data in uploads],
        import_id=import_id,
        max_bytes=max_bytes,
        total_bytes=total_bytes,
        max_files=max_files,
    )


def save_upload(filename: str, data: bytes) -> Path:
    """Single-file helper retained for compatibility with existing callers."""
    _id, saved = save_upload_set([(filename, data)])
    return saved[0][1]


def remove_import_uploads(import_id: str) -> None:
    """Remove the stored copies for a failed import (validated import_id only)."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", import_id or ""):
        return
    shutil.rmtree(UPLOAD_DIR / import_id, ignore_errors=True)


def remove_tree(path: Path) -> None:
    shutil.rmtree(path.parent, ignore_errors=True)
