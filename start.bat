@echo off
REM Revenue Drop Investigator - one command Windows startup.
REM Requires: Python 3.10+ and Node.js 18+ installed, with `pip install -r requirements.txt`
REM and `npm install` run once in this folder. Uses the project-local .venv when present.
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" run.py %*
) else (
  python run.py %*
)
