#!/usr/bin/env sh
# Revenue Drop Investigator - one command startup (Linux/macOS/Git Bash).
cd "$(dirname "$0")" || exit 1
if [ -x ".venv/bin/python" ]; then
  exec ".venv/bin/python" run.py "$@"
elif [ -x ".venv/Scripts/python.exe" ]; then
  exec ".venv/Scripts/python.exe" run.py "$@"
else
  exec python3 run.py "$@"
fi
