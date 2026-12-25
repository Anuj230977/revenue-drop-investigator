"""One-command local startup for the Revenue Drop Investigator.

Starts the FastAPI backend on 127.0.0.1:8000 and, when node_modules exists,
the Vite dev server on 127.0.0.1:8080 (which proxies /api to the backend).
Both bind to loopback only. Then opens the browser.

Usage:
    python run.py              # backend + frontend
    python run.py --no-browser # do not open a browser
    python run.py --api-only   # backend only

Stop with Ctrl+C. Both child processes are terminated on exit.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
API_PORT = int(os.environ.get("BACKEND_PORT", "8000"))
WEB_PORT = int(os.environ.get("WEB_PORT", "8080"))


def load_env(path: Path) -> None:
    """Minimal .env loader (no external dependency, never overrides set vars)."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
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


def _project_venv_python() -> Path | None:
    """Return the project-local .venv interpreter when it exists."""
    candidates = (
        ROOT / ".venv" / "Scripts" / "python.exe",
        ROOT / ".venv" / "bin" / "python",
    )
    for candidate in candidates:
        if candidate.exists():
            try:
                if candidate.resolve() == Path(sys.executable).resolve():
                    return None
            except OSError:
                pass
            return candidate
    return None


def _stop_child(child: subprocess.Popen) -> None:
    """Stop a child process and any descendants it spawned."""
    if child.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(child.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
        except (OSError, subprocess.SubprocessError):
            child.terminate()
    else:
        child.terminate()
    try:
        child.wait(timeout=10)
    except subprocess.TimeoutExpired:
        child.kill()


def wait_for(url: str, timeout: float = 30.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=5) as response:
                # Drain the body so the dev server can finish its response
                # cleanly instead of logging an aborted connection.
                response.read()
                if response.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            time.sleep(0.5)
    return False


def main() -> int:
    load_env(ROOT / ".env")
    if os.environ.get("RDI_VENV_REEXEC") != "1":
        venv_python = _project_venv_python()
        if venv_python is not None:
            env = dict(os.environ)
            env["RDI_VENV_REEXEC"] = "1"
            try:
                return subprocess.call([str(venv_python), str(Path(__file__).resolve()), *sys.argv[1:]], env=env)
            except OSError:
                pass
    api_only = "--api-only" in sys.argv
    open_browser = "--no-browser" not in sys.argv

    env = dict(os.environ)
    env.setdefault("PYTHONPATH", str(ROOT))
    env.setdefault("PYTHONUNBUFFERED", "1")

    children: list[subprocess.Popen] = []
    try:
        api = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "backend.app.main:app",
                "--host",
                HOST,
                "--port",
                str(API_PORT),
            ],
            cwd=ROOT,
            env=env,
        )
        children.append(api)
        if not wait_for(f"http://{HOST}:{API_PORT}/api/health"):
            print(f"[run] Backend did not become ready on http://{HOST}:{API_PORT}")
            return 1
        print(f"[run] API ready at http://{HOST}:{API_PORT}/docs")

        web_url = f"http://{HOST}:{WEB_PORT}/"
        if not api_only:
            npm = shutil.which("npm") or shutil.which("npm.cmd")
            if npm and (ROOT / "node_modules").exists():
                if os.name == "nt":
                    web = subprocess.Popen(
                        f'"{npm}" run dev',
                        cwd=ROOT,
                        env=env,
                        shell=True,
                        creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
                    )
                else:
                    web = subprocess.Popen([npm, "run", "dev"], cwd=ROOT, env=env)
                children.append(web)
                if wait_for(web_url, timeout=60.0):
                    print(f"[run] Web app ready at {web_url}")
                    if open_browser:
                        webbrowser.open(web_url)
                else:
                    print(f"[run] Vite did not answer on {web_url}; the API is still running.")
            else:
                print(
                    "[run] node_modules not found or npm missing. Run `npm install` once, "
                    "then start again for the web UI. The API is running."
                )

        print("[run] Press Ctrl+C to stop.")
        while api.poll() is None:
            time.sleep(1)
        return api.returncode or 0
    except KeyboardInterrupt:
        print("\n[run] Stopping.")
        return 0
    finally:
        # Stop the web server first so it stops proxying to a closing API.
        for child in reversed(children):
            _stop_child(child)


if __name__ == "__main__":
    raise SystemExit(main())
