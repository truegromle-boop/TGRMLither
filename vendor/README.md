# Vendored runtime libraries

These files are bundled locally so TGRMLither stays offline-capable and works on GitHub Pages without a CDN.

- `mp4-muxer.js` — [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) v5.2.2 by Vanilagy, MIT License (see `LICENSE-mp4-muxer.txt`). Used for offline MP4 (H.264 / VP9 / AV1) export via WebCodecs.
- `webm-muxer.js` — [webm-muxer](https://github.com/Vanilagy/webm-muxer) v5.1.4 by Vanilagy, MIT License (see `LICENSE-webm-muxer.txt`). Used for offline WebM (VP9 / VP8) export via WebCodecs.

Both libraries are unmodified UMD builds from npm. If a future browser lacks WebCodecs or a supported codec, TGRMLither automatically falls back to MediaRecorder.

Fonts in `../assets/fonts/` are self-hosted under SIL Open Font License 1.1 (see license files there).
