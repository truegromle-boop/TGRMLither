TGRMLither Portable v2.13.0

QUICK START
1. Extract this folder anywhere.
2. Windows: double-click Launch-TGRMLither.bat.
3. macOS/Linux: run ./Launch-TGRMLither.sh.
4. The launcher checks port 8765, starts the local server, and waits until it responds before opening the browser.

REQUIREMENT
Python 3 is used only to serve the local files to the browser. No Python packages or app installation are needed.
If Python 3 is unavailable, open index.html directly. Most editing and export tools work, but browsers may restrict local-file storage or offline/PWA features.

HIGHLIGHTS IN 2.13
- Customizable hotkeys in 2.13: 13 actions can be rebound from the guide ("Настроить клавиши") or command palette; conflicts and browser-reserved combos are rejected, Escape cancels, Backspace clears, reset restores defaults; bindings live in tgrmlither-hotkeys-v1 (localStorage + IndexedDB mirror + backup) and the guide/command palette reflect custom values.
- Tours for every workspace in 2.13: Presets, Shape Lab, Script Slayer, Batch, Video Lab and Live Camera each have their own verified step sets alongside the 6-step Editor tour; tests/ui-contract.cjs checks geometry for all 7 workspaces.
- Tests in 2.13: tests/hotkeys.cjs covers rebinding, conflicts, reserved combos, clearing, persistence after reload, palette command, reset and backup round-trip; axe audits the hotkeys modal; PWA cache tgrmlither-v35.
- Build from src/ in 2.12: the shared renderer lives in src/engine/shared.js, app/styles in src/app/, worker shell in src/worker/; `node tools/build.cjs` produces index.html and processing-worker.js and CI/release verify `--check` freshness plus no duplicated engine functions.
- Storage in 2.12: user data is mirrored to IndexedDB `tgrmlither-storage-v1` after successful localStorage writes; missing or corrupted records are restored before startup reads (local last-known-good backup keeps priority when present); the theme menu shows storage status and buttons "Постоянное хранилище" (navigator.storage.persist) and "↺ Из IndexedDB" (confirmed manual restore + reload); without IndexedDB the app falls back to localStorage.
- Tests in 2.12: tests/storage-idb.cjs covers mirror writes, missing/corrupted workspace recovery, storage UI, persist request, manual restore and no-IndexedDB fallback; CI runs build --check and storage tests.
- Reliability in 2.11: What's New is triggered from a pre-autosave profile check (shows once for existing users even without older markers); if another dialog blocks auto-show, a news dot stays on the "?" button until the window is opened; desktop and mobile/landscape tour geometry is covered by tests/ui-contract.cjs.
- Live Camera in 2.11: a fifth 28% quality floor, faster reduction when FPS < 8 (1.3 s cooldown), and the badge keeps the last measured FPS across quality switches; tests/perf.cjs exercises demo, 4K and heavy halftone Live with budgets.
- Golden CI in 2.11: tests/golden-algorithms.cjs with GOLDEN_STRICT_BUILDS=1 requires exact pixel hashes for the 9 browser-rasterized pattern/CMYK modes on known Chromium builds; tolerant block means remain only as fallback for unknown builds.
- Editor: 71 algorithms (including Ostromoukhov, Riemersma Hilbert, Bayer 32x32, Blue Noise 64x64 Void-and-Cluster and Yliluoma Mix 1/2), 12 stackable effects with individual Advanced parameters, algorithm layers and Color Cat palette extraction.
- Presets: 24 curated looks with category filters, search, user presets and JSON sharing.
- Shape Lab, Script Slayer, Batch processing and Video Lab with keyframe animation and WebM recording.
- Live Camera workspace: dithered webcam preview, snapshot to Editor and WebM recording (camera permission is requested only when you click "Включить камеру").
- Speed in 2.2: cached pre-effect dithering base in main thread and Worker (fast effect toggles/sliders on 4K and halftone), plus fast pixel-row Ripple/Stress effects (up to 100x faster than the old per-row canvas draw calls).
- UI in 2.2: random style/settings buttons lead the toolbar as a highlighted creative group, inspector sections are foldable with workspace-aware numbering, palettes use three readable columns, Animation Studio can be folded.
- Offline video export in 2.3: Animation Studio encodes MP4 (H.264/VP9/AV1) or WebM (VP9/VP8) frame-by-frame via WebCodecs + bundled MIT muxers, with graceful fallback to MediaRecorder.
- Timeline v2 in 2.3: drag keyframes along lanes, clear individual tracks or the whole clip, and apply motion templates (threshold wave, brightness breathing, palette pulse, glitch rhythm, cell pulse).
- Self-hosted fonts (Onest + IBM Plex Mono, OFL-1.1), PWA update banner, project schema v3 with v1/v2 compatibility.
- Intuitive UI in 2.4: 3-step quick-start checklist (auto-completes and can be reopened from the guide), plain-language algorithm hints, export format chips, clearer workspace tooltips and Russian easing labels.
- Timeline history in 2.4: undo/redo buttons for timeline actions, template descriptions and live debounced duration editing.
- Batch 2.0 in 2.4: PNG/JPEG/WebP output, quality, 1x/2x/4x nearest-neighbour scale, filename prefix/suffix, worker pipeline parity and ZIP archive with chosen names.
- Command palette in 2.5: Ctrl+K (or the search icon in the header) finds actions, workspaces, presets, algorithms, palettes and effects with keyboard navigation.
- Share recipe links in 2.5: the "Ссылка" button copies a compressed link with the current style settings (no image included); opening it shows an Apply/Dismiss banner.
- Short GIF clips in 2.5: Video Lab records processed frames (up to 10 s, 8 fps) and Live Camera records a processed stream clip (up to 5 s, 10 fps) as GIF89a.
- Two more motion templates in 2.5: "Скан-дрейф" and "Глитч-шторм" (7 templates total), all covered by timeline undo/redo.
- New algorithms in 2.6: Ostromoukhov variable-coefficient diffusion, Riemersma Hilbert-curve dithering, Bayer 32x32, Yliluoma Mix 1 (palette pairs) and Yliluoma Mix 2 (three-color palette mixing), implemented identically in the main thread and Worker (25 shared functions checked in CI).
- Color science in 2.6: opt-in OKLab perceptual palette matching and linear-light (gamma 2.4) error diffusion in Advanced settings, included in the raster cache signature, projects and recipe links.
- Understandable animation in 2.7: inline "Как работает анимация? 3 шага" guide inside Animation Studio and a new "⤨ Случайная анимация" button that builds a ready clip from a random style (parameter wave, keyframes or both), random duration (1.5-5 s), FPS (12-30) and oscillator wave/parameters; undo/redo and command palette actions included.
- Print & embroidery in 2.8: exact-mm print PDF and raster SVG using DPI, embroidery stitch/thread estimator with isolated-stitch cleanup, and embroidery pattern export in SVG/PDF with symbols and legend.
- Timeline editing in 2.8: click / Ctrl+click keyframe selection, copy/paste/duplicate (Ctrl+C/V/D inside Animation Studio), easing edits for selected keyframes and a clickable visual easing-curve button.
- Batch in 2.8: 1/2/4 parallel file processing with ordered results, memory-friendly streaming ZIP assembly with progress and a downloadable TXT report covering every file and error.
- Offline Video Lab in 2.9: "↓ MP4/WebM" renders processed video frames at a fixed timeline and FPS through WebCodecs, muxes MP4 (H.264/VP9/AV1) or WebM (VP9/VP8) and encodes the source audio track as AAC or Opus when AudioEncoder is available; falls back honestly to video-only or the realtime WebM recorder.
- New algorithm in 2.9: Blue Noise 64x64 (Void-and-Cluster tile with uniform 256-level ranks and toroidal lookup), bringing the Editor to 71 modes.
- Tests in 2.9: golden FNV-1a pixel hashes for all 71 algorithms and OKLab/linear variants, blue-noise spectrum/rank unit tests, and browser coverage for offline Video Lab export with sound.
- Guided tour & What's New in 2.10: a six-step spotlight tour (from the guide or Ctrl+K) highlights canvas, algorithm picker, random-style buttons, Advanced tools, Animation Studio and export; the What's New modal summarizes 2.10-2.8 changes and appears once for returning users after an update.
- Live Camera pacing in 2.10: a real FPS/output-size badge and automatic quality scaling (100%/75%/55%/40%/28%) when frame rate drops below 15 fps, recovering at 21+ fps with a 2.2 s cooldown (1.3 s when FPS < 8) and clear "авто N%" disclosure.
- Tests in 2.10: smoke covers tour navigation/focus/spotlight/Esc, What's New from guide and command palette, returning-user auto-show once, adaptive-level thresholds, live FPS badge and scaled output; axe audits both new dialogs.
- Export: PNG, JPEG, WebP, 1x-8x nearest-neighbour raster scaling, SVG, black-vector SVG, CMYK plates, project JSON, PNG frame ZIP, deterministic animated GIF (GIF89a, up to 300 frames) and MP4/WebM where supported.

PRIVACY
Images, video, camera frames and microphone audio (only when recording with sound) are processed locally in your browser and are not uploaded to a TGRMLither server. All fonts are self-hosted in assets/fonts/ (OFL-1.1); the app makes no third-party font requests.

CONTENTS
- index.html: the complete application UI and still/video/camera renderer.
- processing-worker.js: optional background worker for large images and video frames.
- animation-engine.js: deterministic keyframe and oscillator engine for Animation Studio.
- gif-encoder.js: streaming GIF89a writer with exact/median-cut palettes and LZW compression.
- manifest.webmanifest, icon.svg, sw.js: application metadata, icon and service-worker cache.
- Launch-TGRMLither.bat / Launch-TGRMLither.sh: local launchers.
- vendor/: MIT-licensed mp4-muxer and webm-muxer builds with license files.
- assets/fonts/: self-hosted Onest and IBM Plex Mono woff2 subsets with OFL-1.1 licenses.
- LICENSE: project license (MIT).

To stop the local server on Windows, close the minimized terminal window named "TGRMLither Local Server". On macOS/Linux, use Ctrl+C.
