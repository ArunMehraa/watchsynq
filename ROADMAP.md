# Synq roadmap

## Phase 5 — Pro enhancements

Implemented for desktop. Live tab audio, laser pointers, and Picture-in-Picture still need checks in supported browsers.

- **Tab and system audio.** Request screen capture with 60 fps video, `audio: true`, and `systemAudio: 'include'`. Add guidance for sharing a browser tab with audio and check the negotiated audio channels and frame rate on supported browsers.
- **Multiplayer laser pointers.** Send encrypted batches of normalized coordinates to trusted room devices. Render named cursors and join samples by stroke ID so delayed batches can still form a fading trail.
- **Image exhibition.** Let room members submit images from their devices. Queue submissions in timestamp order, with the host advancing one image at a time and the room seeing the same current image. Transfer photos directly between clients and retain them only in memory during the session.
- **Player and social tools.** Add synced SRT/VTT subtitles, video filters, ambient lighting, emoji reactions, polls, Document Picture-in-Picture, and timestamped bookmarks with Markdown export.

## Phase 6 — Hardening, mobile, and deployment

- Added dashboard connection warming, in-app room navigation, playback reconnects, and bounded direct screen-share retries.
- Added per-viewer adaptive bitrate, optional LiveKit SFU with simulcast, and optional Cloudflare TURN credentials.
- Added the mobile room layout, installable PWA, offline fallback, Media Session controls, and keyboard shortcuts.
- Added Vercel and Supabase deployment instructions in README.md.
- Relay operation across networks and mobile lock-screen audio still need checks with a configured provider and physical devices.
