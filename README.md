# Stillpoint

Camera-guided meditation with a quality score after every session.

## Run it

Needs only Python (already installed) and an internet connection the first time, for the face model.

```powershell
python serve.py
```

(`serve.py` is a small wrapper around Python's built-in server that turns off browser caching, so
updated code always loads.)

Then open http://localhost:5173. The camera only works on `localhost` or `https`.

**Test without a camera:** open http://localhost:5173/?sim. A simulated face is used, including a
68 bpm pulse and 14 breaths/min, so you can check the scoring and the beta estimates.

## Features

| Area | What it does |
|---|---|
| Session tab | Setup (Guidance, Ambient, Breathing and Length: Untimed or 30 s to 15 min), then the framing check, the session and its results, all in one tab. Navigation: Session · Progress · Settings |
| Untimed mode | The default mode. The timer counts up and disruptions are tracked: leaving the camera view for 6 s, or a large sustained head movement (Normal; Gentle and Strict in Settings). By default it logs a break and keeps going, recording your longest stretch; it can instead end at the first disruption. Results show undisrupted time, breaks and why it ended; Progress → Untimed graphs undisrupted minutes per session with your personal best highlighted |
| Breathing patterns | Free, Box 4-4-4-4, 4-7-8, Coherent 5.5; each shows its rhythm and a description on hover/focus |
| Pre-session check | Head-and-shoulders outline with live guidance: face, both shoulders and upper chest in view, centred, distance, lighting; a spoken reminder if shoulders/chest are out of view |
| Session | Breathing pacer, progress ring, voice cues, optional gentle nudges, screen kept awake, Esc or "End session" to stop |
| Score | 0-100 = 40% Breathing (rate + regularity from shoulder/chest motion; 6-10/min best) + 35% Stillness (head-pose stability, movement energy, fidget count) + 25% Face (AU4 brow lowering, AU23/24 lip pressing and jaw tension: 60% average intensity, 40% share of time any is clearly active). Nods and head drops lower the score and raise a "Drowsy" flag |
| Results | Summary: part scores, breathing line, the Session timeline (checkboxes for the breath waveform rising on inhale and falling on exhale, Stillness, Face, and Breath rate in its own strip below), and a tip. Details: one scrolling panel with Breathing, Stillness, Face and Session sections; every field has a description. Mood rating |
| Progress | Totals, streak; tabs: Quality (score per session with goal line, plus checkboxes for Breathing, Stillness, Face, and Breath rate in its own strip; below it, Undisrupted time per untimed session as bars stacked from each undisrupted stretch, personal-best stretch highlighted), Calendar (months as rows, days 1-31 as columns, each day labelled with hours:minutes practised), and History: a paged list of all sessions; open any for full results (hover any Details field for an explanation) |
| Settings | 8 themes plus System, goal score, nudges, camera preview, beta toggle, ambient volume, JSON/CSV export and import |
| Voice | Choose any installed voice (grouped by language), style presets (Soothing, Natural, Slow & deep, Bright), speed, pitch, volume, preview |

**More voices:** Windows → Settings → Time & language → Speech → Add voices. Microsoft Edge also offers
many "Natural" online voices. On Android, the WebView has limited speech support, so the packaged app
will need a native text-to-speech plugin (for example `@capacitor-community/text-to-speech`).

## Files

```
index.html          page shell and tab bar
css/styles.css      themes and responsive layout (no-scroll design)
js/app.js           tabs, screens, session flow
js/tracker.js       camera + MediaPipe Face and Pose Landmarkers + chest-motion signal → per-frame features (and ?sim tracker)
js/metrics.js       scoring (breathing, stillness, face, nods), timeline, beta heart rate; tuning constants in SCORING
js/audio.js         synthesised bell, chime, ambient noise, text-to-speech
js/charts.js        small SVG charts (line, bar, calendar heatmap) with hover tooltips
js/store.js         local storage, unlock ladder, streaks, CSV
```

## Tuning the score

Breathing is measured from the vertical motion of the shoulders (MediaPipe Pose), with the upper-chest
image region as an alternative when it gives a clearer signal, and head motion as a last resort. Individual
breaths are segmented to get rate, breath-to-breath variability, exhale:inhale ratio and sighs.

The constants in `SCORING` (`js/metrics.js`) can be tuned against real sessions. Results → Details shows
the raw values. Main knobs: `headScale` / `energyScale` (stillness), `faceWeights` / `faceOffset` / `faceScale` / `faceActive` / `faceEpisodeWeight` (face),
`fidgetHead` / `fidgetShoulder` / `fidgetWrist` (what counts as a fidget), `nodPitch` / `nodDrop` (nods),
and `rateScore()` / `regularityScore()` for breathing.

## Working offline

To run without internet, download `face_landmarker.task` (about 3.6 MB) and `pose_landmarker_lite.task` from Google's MediaPipe
model page into `models/`. The tracker looks there first. The MediaPipe JS/WASM files can be
copied in the same way, changing `MP_CDN` in `js/tracker.js`.

## Packaging for Windows and Android

The app is a static folder, so both wrappers use it unchanged.

**Tauri 2 (Windows .msi/.exe, and Android)**: install Node LTS, Rust (`rustup`), and for Android
also Android Studio (SDK + NDK). Then:

```powershell
npm create tauri-app@latest   # choose "vanilla", and point frontendDist at this folder
npx tauri build                # Windows installer
npx tauri android init
npx tauri android build        # Android APK/AAB
```

On Android, add `android.permission.CAMERA` to the manifest and grant the WebView camera
permission request (Tauri: handle `onPermissionRequest` in the generated `MainActivity`).

**Capacitor (Android alternative)**: `npm i @capacitor/core @capacitor/cli @capacitor/android`,
`npx cap init`, set `webDir` to this folder, `npx cap add android`, then add the CAMERA permission.

## Notes

- Face tracking pauses if the window is minimised. Keep the app open during a session.
- Beta heart rate and breathing need steady, even light and a still face. Treat them as rough indicators.
- Not a medical device. See Settings → About.
