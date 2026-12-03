# WatchSynq

WatchSynq brings friends and family into invite-only rooms to watch videos in sync, listen to music, sing karaoke, and share a screen while talking or chatting.

## What you can do

- **Watch together.** Start a video from a supported link, share a screen or a local video, or sync playback when everyone has the same file. The room keeps a shared queue and watch history.
- **Listen together.** Queue tracks from a shared library or supported music services, pass control to another listener, and follow timed lyrics when available.
- **Sing together.** Queue backing tracks, follow synced lyrics, and sing solo or as a duet.
- **Stay in the room.** Invite friends by link, QR code, or short code. Hosts approve new guests and can hand over playback controls. Rooms also support voice, chat, reactions, and shared photo galleries.

## Try it with two accounts

1. Run WatchSynq using the setup below, then sign in with Google and create a room.
2. Open the invite in a separate browser profile, sign in with a second account, and approve that guest from the host session.
3. Open **Watch a video**, paste a supported video link, then pause or seek in the host window to see the guest player follow. Add another video to the shared queue or switch to screen sharing.

## Run locally

Use Node.js 22.12 or later and the pnpm version pinned in [package.json](package.json).

1. Create a Supabase project and apply the SQL files in [supabase/migrations](supabase/migrations) in filename order.
2. Enable Google as an Auth provider in that project. Set the local site URL to `http://127.0.0.1:5175` and allow local redirects under `http://127.0.0.1:5175/**`. Use your project's Supabase callback URL in your Google OAuth settings.
3. Install dependencies and copy the environment template.

   ```sh
   pnpm install --frozen-lockfile
   cp .env.example .env.local
   ```

4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`, then run `pnpm dev`. Open [localhost on port 5175](http://127.0.0.1:5175).

Vite exposes `VITE_` values to the browser. Store service-role keys, provider API keys, and storage credentials in server-side environment variables or Supabase Edge Function secrets.

### Optional integrations

| Feature | Setup |
| --- | --- |
| YouTube search | Deploy `youtube-metadata`, set `YOUTUBE_DATA_API_KEY` in Supabase Edge Function secrets, and enable `VITE_YOUTUBE_METADATA`. |
| Music and karaoke uploads | Deploy `b2-grant` and configure your own Backblaze B2 buckets and credentials in Supabase. Adapt the [CORS example](supabase/backblaze-music-cors.json) to your own app origin. |
| Live media relay | Deploy `room-network` and configure your own TURN or LiveKit credentials. Enable the corresponding option in [.env.example](.env.example). |
| Streaming watch parties | Load the [browser companion](extensions/synq-live-sync) as an unpacked extension in Chrome or Edge. Each participant opens the same title through their own provider account. |

## Deploy

The repository includes [Vercel configuration](vercel.json) for the Vite build and media-link resolver. Set the frontend environment variables in Vercel and allow redirects to the deployed origin and room paths in Supabase Auth. If you use Backblaze or the browser companion on a deployed site, replace `https://watchsynq.example` with your exact HTTPS origin in the [CORS configuration](supabase/backblaze-music-cors.json) and the [companion manifest](extensions/synq-live-sync/manifest.json) and [background script](extensions/synq-live-sync/background.js).

## How it works

- React, TypeScript, and Vite power the web app. Supabase handles authentication, room membership, and Realtime updates.
- The player shares playback state and control events across the room. WebRTC carries voice and screen sharing. Web Audio handles music visualization and audio processing.
- Supabase migrations and Edge Functions are in [supabase/](supabase). The browser companion lives in [extensions/](extensions), and playback tests are in [tests/](tests).

## Copyright

Copyright © 2026 Arun Mehra. All rights reserved for the original WatchSynq code. Third-party components and assets are governed by their own licenses.
