TGRMLither Portable v2.2.0

QUICK START
1. Extract this folder anywhere.
2. Windows: double-click Launch-TGRMLither.bat.
3. macOS/Linux: run ./Launch-TGRMLither.sh.
4. The launcher checks port 8765, starts the local server, and waits until it responds before opening the browser.

REQUIREMENT
Python 3 is used only to serve the local files to the browser. No Python packages or app installation are needed.
If Python 3 is unavailable, open index.html directly. Most editing and export tools work, but browsers may restrict local-file storage or offline/PWA features.

HIGHLIGHTS IN 2.2
- Editor: 65+ algorithms, 12 stackable effects with individual Advanced parameters, algorithm layers and Color Cat palette extraction.
- Presets: 24 curated looks with category filters, search, user presets and JSON sharing.
- Shape Lab, Script Slayer, Batch processing and Video Lab with keyframe animation and WebM recording.
- Live Camera workspace: dithered webcam preview, snapshot to Editor and WebM recording (camera permission is requested only when you click "Включить камеру").
- Speed in 2.2: cached pre-effect dithering base in main thread and Worker (fast effect toggles/sliders on 4K and halftone), plus fast pixel-row Ripple/Stress effects (up to 100x faster than the old per-row canvas draw calls).
- UI in 2.2: random style/settings buttons lead the toolbar as a highlighted creative group, inspector sections are foldable with workspace-aware numbering, palettes use three readable columns, Animation Studio can be folded.
- Export: PNG, JPEG, WebP, 1x-8x nearest-neighbour raster scaling, SVG, black-vector SVG, CMYK plates, project JSON, PNG frame ZIP, deterministic animated GIF (GIF89a, up to 300 frames) and MP4/WebM where supported.

PRIVACY
Images, video, camera frames and microphone audio (only when recording with sound) are processed locally in your browser and are not uploaded to a TGRMLither server. Web fonts are fetched from Google Fonts when online; offline use falls back to fonts installed on your computer.

CONTENTS
- index.html: the complete application UI and still/video/camera renderer.
- processing-worker.js: optional background worker for large images and video frames.
- animation-engine.js: deterministic keyframe and oscillator engine for Animation Studio.
- gif-encoder.js: streaming GIF89a writer with exact/median-cut palettes and LZW compression.
- manifest.webmanifest, icon.svg, sw.js: application metadata, icon and service-worker cache.
- Launch-TGRMLither.bat / Launch-TGRMLither.sh: local launchers.
- LICENSE: project license (MIT).

To stop the local server on Windows, close the minimized terminal window named "TGRMLither Local Server". On macOS/Linux, use Ctrl+C.
