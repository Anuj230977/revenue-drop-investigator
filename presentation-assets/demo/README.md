# Revenue Drop Investigator — Demo Assets

## Contents

| File | Description |
|------|-------------|
| `demo-script.md` | Complete narration script (2:30 target) |
| `demo-storyboard.md` | Shot-by-shot storyboard with timestamps, actions, and audio cues |
| `revenue-drop-investigator-demo.mp4` | **Not recorded** — no recording tools available on this system |

## Recording Status

**Video recording: NOT COMPLETED**

No screen recording software was detected on this system:
- `ffmpeg` — not found
- `obs` / OBS Studio — not installed
- `ScreenToGif` — not installed
- `ShareX` — not installed
- Windows Game Bar — available via Win+G but not scriptable

## Recommended Next Steps

To record the demo, choose one:

### Option 1: Windows Game Bar (no install)
1. Press `Win+G` to open Game Bar
2. Settings (gear) → Capturing → Max recording length: 4 hours, 1080p, 30 fps
3. Open Chrome to `http://127.0.0.1:8080` (start dev servers first)
4. Press `Win+Alt+R` to start recording
5. Follow the storyboard in `demo-storyboard.md`
6. Press `Win+Alt+R` to stop
7. Find recording in `Videos/Captures/`
8. Move/rename to `presentation-assets/demo/revenue-drop-investigator-demo.mp4`

### Option 2: OBS Studio (recommended, best quality)
1. Install OBS Studio from obsproject.com
2. Add "Window Capture" source → select Chrome/Edge window with the app
3. Set canvas to 1920x1080, output MP4 H.264 8000 Kbps 30fps
4. Add microphone for narration
5. Start recording, follow storyboard, stop recording
6. File saves to configured output directory

### Option 3: PowerPoint Screen Recording
1. Open PowerPoint → Insert → Screen Recording
2. Select area (1440x900 application viewport)
3. Record, follow storyboard
4. Right-click video on slide → Save Media As → MP4

## Required Application State for Recording

Before recording:
```powershell
cd D:\Opencode\ai project\ai powered revenue invest\revenue-drop-investigator\work
.\.venv\Scripts\python.exe run.py --no-browser
```
Wait for both servers to start (API on :8000, Web on :8080). Verify at `http://127.0.0.1:8080`.

**Groq API key must be configured** in `backend/.env` for AI Analyst scene to work.

## Script & Storyboard Summary

**Total target duration:** 2 minutes 30 seconds

| Scene | Time | Tab | Key Action |
|-------|------|-----|------------|
| 1. Introduction | 0:00-0:15 | Overview | Show app, explain problem |
| 2. Dashboard Overview | 0:15-0:40 | Overview | KPIs, filters, comparison table |
| 3. Revenue Analysis | 0:40-1:05 | Revenue | Volume/Ticket decomposition |
| 4. Accounting Bridge | 1:05-1:35 | Dashboard | Scroll-triggered stepped animation |
| 5. AI Analyst | 1:35-2:15 | AI Analyst | Live Groq call, token usage panel |
| 6. Technology | 2:15-2:35 | Overview | Stack summary, local-first philosophy |

## Verification Checklist (Post-Recording)

- [ ] MP4 plays in VLC/Windows Media Player
- [ ] Duration: ~2:30 (±10 seconds)
- [ ] Resolution: 1920x1080 or 1440x900
- [ ] Audio: Clear narration, no background noise
- [ ] No sensitive data visible (no .env, no API keys, no real customer data)
- [ ] Synthetic demo badge visible throughout
- [ ] All 6 scenes present in order
- [ ] File saved as `presentation-assets/demo/revenue-drop-investigator-demo.mp4`

## Related Assets

Screenshots (captured separately in Phase 2):
```
presentation-assets/screenshots/
├── 01-overview-desktop.png
├── 02-revenue-trends-desktop.png
├── 03-supporting-trends-desktop.png
├── 04-contribution-analysis-desktop.png
├── 05-accounting-bridge-desktop.png
├── 06-ai-analyst-desktop.png
├── 07-overview-mobile.png
├── 08-revenue-trends-mobile.png
├── 09-ai-analyst-mobile.png
└── SCREENSHOT_INDEX.md
```

---

*Created as part of Phase 3 — Project Demo preparation. Video recording pending available tools.*