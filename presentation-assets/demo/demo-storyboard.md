# Revenue Drop Investigator — Demo Storyboard

**Target duration:** 2 minutes 30 seconds  
**Application viewport:** 1440 x 900 (desktop)  
**Recording resolution:** 1920 x 1080 (downscaled from 1440x900 with browser chrome)  
**Frame rate:** 30 fps minimum  
**Audio:** 44.1 kHz, mono narration

---

## Shot-by-Shot Breakdown

### Scene 1: Introduction (0:00-0:15) — 15 seconds

| Time | Visual | Action | Audio Cue |
|------|--------|--------|-----------|
| 0:00 | Browser opens to `http://127.0.0.1:8080` — Overview tab loads | Page loads, "SYNTHETIC DEMO DATA" badge visible | "This is Revenue Drop Investigator..." |
| 0:03 | Wide shot of Overview tab — four KPI cards, monthly chart, comparison table | Static hold | "...a local-first analytics tool..." |
| 0:08 | Slow pan down to monthly GMV chart | Smooth scroll down ~200px | "...when revenue drops, you need to know..." |
| 0:12 | Pan back up to KPI cards | Smooth scroll up | "...this application computes every metric..." |
| 0:15 | Cut to Scene 2 | | |

**Setup:** Clean Chrome/Edge window, no bookmarks bar, address bar visible but not focused. Application already loaded with synthetic demo.

---

### Scene 2: Dashboard Overview (0:15-0:40) — 25 seconds

| Time | Visual | Action | Audio Cue |
|------|--------|--------|-----------|
| 0:15 | Overview tab — KPI cards centered | Static hold | "On the Overview tab, you see the core comparison..." |
| 0:18 | Hover over GMV change card (shows -3.38%) | Mouse hover, tooltip if any | "...GMV declined about 3.4%..." |
| 0:21 | Click baseline month dropdown, show options | Click, pause on open dropdown | "Global filters at the top let you change..." |
| 0:24 | Click comparison month dropdown | Click, pause | "...baseline month, comparison month..." |
| 0:27 | Click status dropdown, show "delivered" selected | Click, pause | "...order status, product category..." |
| 0:30 | Click category dropdown, show "all" | Click, pause | "...customer state..." |
| 0:33 | Click state dropdown, show "all" | Click, pause | "...and the entire analysis updates instantly." |
| 0:36 | Pan down to monthly comparison table | Smooth scroll | |
| 0:39 | Pan back to top | Smooth scroll up | |
| 0:40 | Cut to Scene 3 (click Revenue tab in sidebar) | Click "Revenue" in left nav | |

**Navigation:** Click "Revenue" in collapsible sidebar (desktop: always visible). Wait for tab transition.

---

### Scene 3: Revenue Analysis (0:40-1:05) — 25 seconds

| Time | Visual | Action | Audio Cue |
|------|--------|--------|-----------|
| 0:40 | Revenue tab loads — Volume/Ticket KPIs visible | Static hold | "The Revenue tab breaks down the GMV change..." |
| 0:43 | Point to Volume Effect KPI (+$26K) | Mouse hover | "Volume effect asks: how much did the change in order count..." |
| 0:46 | Point to Ticket Effect KPI (-$56K) | Mouse hover | "Ticket effect asks: how much did the change in AOV..." |
| 0:49 | Pan to decomposition bar chart | Smooth scroll | "Here, volume was actually positive..." |
| 0:52 | Hover over volume bar, then ticket bar | Mouse hover each | "...but ticket effect was negative..." |
| 0:55 | Show "Reconciles: true" badge | Static hold | "The reconciliation check confirms..." |
| 0:58 | Scroll down to monthly GMV trend chart | Smooth scroll | "The monthly GMV trend below marks incomplete months..." |
| 1:02 | Point to lighter-colored incomplete month marker | Mouse hover | "...so you never mistake partial data for a real drop." |
| 1:05 | Cut to Scene 4 (click Dashboard tab) | Click "Dashboard" in sidebar | |

**Navigation:** Click "Dashboard" in sidebar. Wait for transition.

---

### Scene 4: Accounting Bridge (1:05-1:35) — 30 seconds

| Time | Visual | Action | Audio Cue |
|------|--------|--------|-----------|
| 1:05 | Dashboard tab loads — five KPIs, trend charts | Static hold | "The Dashboard tab consolidates everything..." |
| 1:08 | Scroll down to Accounting Bridge section | Smooth scroll (1-2 sec) | "The Accounting Bridge is a key feature..." |
| 1:11 | Section enters viewport — animation triggers (volume effect step) | Wait for animation | "...it animates the decomposition step by step..." |
| 1:15 | Volume effect highlighted, explanatory text visible | Static hold | "...first the volume effect..." |
| 1:18 | Scroll slightly — ticket effect step animates | Smooth scroll | "...then the ticket effect..." |
| 1:22 | Scroll slightly — reconciliation step animates | Smooth scroll | "...then the reconciliation." |
| 1:26 | Show "Reconciles: true" badge up close | Static hold / zoom if possible | "Notice the reconciliation badge..." |
| 1:30 | Scroll back up to top of Dashboard | Smooth scroll up | "This is financial-grade accountability..." |
| 1:35 | Cut to Scene 5 (click AI Analyst tab) | Click "AI analyst" in sidebar | |

**Note:** The Accounting Bridge animation is scroll-triggered via IntersectionObserver. Scroll slowly to let each step animate. Reduced motion is OFF for recording.

---

### Scene 5: AI Analyst (1:35-2:15) — 40 seconds

| Time | Visual | Action | Audio Cue |
|------|--------|--------|-----------|
| 1:35 | AI Analyst tab loads — question chips, textarea, buttons | Static hold | "The AI Analyst provides narrative explanations..." |
| 1:38 | Click suggested question chip: "Why did revenue change..." | Click chip | "Let me ask: 'Why did revenue change...'" |
| 1:40 | Or: Type custom question in textarea | Type deliberately | |
| 1:43 | Click "Ask AI Analyst (Groq)" button | Click, button shows "Working..." | |
| 1:45 | Wait for response — loading skeleton visible | Wait 3-10 seconds | "[Wait for response]" |
| 1:50 | Response appears — six-section Markdown report | Static hold | "The response follows a strict six-section..." |
| 1:53 | Scroll through: Executive Summary | Slow scroll | "Executive Summary, Observed Data..." |
| 1:56 | Scroll through: Observed Data, Main Contributors | Slow scroll | "...Main Contributors, Possible Explanations..." |
| 1:59 | Scroll through: Possible Explanations, Recommended Investigation, Data Limitations | Slow scroll | "...Recommended Investigation, and Data Limitations." |
| 2:02 | Scroll down to token usage panel | Slow scroll | "The token usage panel shows actual Groq usage..." |
| 2:05 | Point to: prompt tokens, completion tokens, total, cap, remaining budget | Mouse hover each | "...prompt tokens, completion tokens, total tokens..." |
| 2:08 | Point to "Not reported" if any missing | Mouse hover | "...missing metadata shows as 'Not reported'..." |
| 2:11 | Click "Generate Rule-Based Analysis" button | Click, show rule-based response | "A rule-based analyst is also available..." |
| 2:14 | Brief show of rule-based response | Static hold | "...for deterministic, no-API explanations." |
| 2:15 | Cut to Scene 6 | | |

**Important:** The AI call takes 3-10 seconds. Do not cut the wait — show the "Working..." state, then the completed response. This demonstrates real API latency.

---

### Scene 6: Technology & Conclusion (2:15-2:35) — 20 seconds

| Time | Visual | Action | Audio Cue |
|------|--------|--------|-----------|
| 2:15 | Return to Overview tab (or stay on AI Analyst) | Click "Overview" in sidebar | "Under the hood: Python 3.12, FastAPI..." |
| 2:18 | Quick pan across KPI cards | Smooth pan | "...Pandas, NumPy, and DuckDB..." |
| 2:21 | Quick pan to monthly chart | Smooth pan | "...frontend is React 19 with TypeScript..." |
| 2:24 | Quick cut to sidebar showing all 8 tabs | Static hold | "...TanStack Router, and Recharts..." |
| 2:27 | Show "SYNTHETIC DEMO DATA" badge close-up | Static hold | "...Everything runs locally by default..." |
| 2:30 | Fade to project title screen: "Revenue Drop Investigator" + GitHub URL | Fade/transition | "...turning raw order data into auditable revenue intelligence." |
| 2:35 | End | Hold final frame 2 sec | |

---

## Technical Recording Checklist

### Pre-Recording
- [ ] Close all unnecessary applications
- [ ] Disable Windows notifications (Focus Assist)
- [ ] Set display scaling to 100%
- [ ] Use Chrome/Edge incognito window
- [ ] Hide bookmarks bar (`Ctrl+Shift+B`)
- [ ] Start dev servers: `.\.venv\Scripts\python.exe run.py --no-browser`
- [ ] Verify application loads at `http://127.0.0.1:8080`
- [ ] Verify Groq API key configured in `backend/.env` for AI Analyst
- [ ] Test AI Analyst response time once before recording

### Recording Software Options (Windows)
Since no CLI recording tools detected:
1. **Windows Game Bar** (Win+G) — built-in, records app window or full screen, 1080p/30fps
2. **PowerPoint** (Insert > Screen Recording) — records selected area, saves to slide
3. **OBS Studio** (free, install if needed) — most control, best quality
4. **ShareX** (free, portable) — lightweight, good for short clips
5. **ScreenToGif** (free, portable) — records to GIF/MP4, good for demos

**Recommendation:** Use **OBS Studio** if installable (best quality, window capture). Otherwise **Windows Game Bar** (no install needed).

### OBS Studio Settings (if used)
- **Canvas:** 1920x1080
- **Source:** Window Capture > Chrome/Edge > `http://127.0.0.1:8080`
- **Audio:** Microphone (narration) + Desktop Audio (optional, for UI sounds)
- **Output:** MP4, H.264, CBR 8000 Kbps, 30 fps
- **Hotkeys:** Start/Stop recording bound to unused keys

### Windows Game Bar Settings
- Win+G to open
- Settings > Capturing > Record max 4 hours, 1080p, 30 fps
- Win+Alt+R to start/stop recording
- Records to `Videos/Captures/`

---

## Post-Recording
- [ ] Verify MP4 plays correctly
- [ ] Check duration ~2:30
- [ ] Check resolution 1920x1080 (or 1440x900)
- [ ] Verify audio level (normalize if needed)
- [ ] Trim start/end dead air
- [ ] Save to `presentation-assets/demo/revenue-drop-investigator-demo.mp4`
- [ ] Create thumbnail: first frame at 0:00

---

## If Recording Fails — Deliverable Checklist

If no recording tool works, the following are **still delivered**:

| File | Status |
|------|--------|
| `presentation-assets/demo/demo-script.md` | ✅ Created |
| `presentation-assets/demo/demo-storyboard.md` | ✅ This file |
| `presentation-assets/demo/README.md` | To create |
| `presentation-assets/demo/revenue-drop-investigator-demo.mp4` | ❌ Not recorded (no tools) |

**Action required:** Install OBS Studio or use Windows Game Bar to record. The script and storyboard are complete and ready for a single-take recording session (~10 minutes including retakes).