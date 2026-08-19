# Soundboard Zero

A dependency-light web soundboard with Bitfocus Companion integration. Runs from
`file://` or any static host — **no build step, no package manager, no
framework.** Plain HTML/CSS/JS with a single vendored dependency (JSZip, for
ZIP export/import).

Live at **[soundboard.itaku.pro](https://soundboard.itaku.pro)**.

## Features

- **Grid** — per-deck size (default 5×8, 1–20 each way). The board always fits
  the window; pads shrink rather than scroll.
- **Playback (Web Audio)** — 1s fade on same-button toggle and FADE OUT, hard cut
  when switching buttons, pause/resume with a 0.5s fade. Now-playing readout with
  a counting-down timer that survives deck switches. Per-button "play over"
  overlay one-shots layer on top of whatever is playing.
- **Decks & categories** — addable decks, drag-reorder, optional per-deck
  Companion trigger.
- **Media Library** — multi-upload, rename, delete with usage check. Audio is
  stored once in IndexedDB and referenced by `mediaId`.
- **Quick Play & Queue** — play any library item instantly; sequential queue bar.
- **Sessions** — Start/End Session marks every pad fired during a show; marks
  survive deck switches and reloads.
- **Companion integration** — `POST /api/location/<page/row/col>/press` on click.
  Opt-in status variables keep eight Companion custom variables current
  (`sbz_current_track`, `sbz_next_track`, `sbz_elapsed`, `sbz_remaining`,
  `sbz_remaining_queue`, `sbz_status`, `sbz_tracks_queued`, `sbz_volume`) so a
  surface button can show show-state at a glance.
- **Phone remote** (`mobile.html`) — drive the board from a phone over WebRTC,
  paired by on-screen QR code.
- **WebRTC Output** (`stream.html`) — send board audio to a standalone listener page.
- **Offline mode** — on HTTPS, `sw.js` caches the app shell, so after one online
  visit the board loads and plays with no connection.
- Drag-to-rearrange, light/dark theme, preferences, localization, ZIP
  export/import, and a replayable first-run guided tour.

## Add-on platform

The base exposes `window.SB_API`, a general extension surface created before
anything else so add-on scripts loaded in `<head>` can register against it.
Add-ons can register IndexedDB stores, contribute i18n strings, inject UI into
named regions, add Settings / context-menu / preferences / button-modal fields,
listen to lifecycle events, and override a few hooks.

Add-ons are self-contained and optional: each lives in `addons/<code>/`, the base
contains **zero** references to any of them, and a visitor without one installed
never requests `addons/*`. Install by typing an add-on's `code` in
Settings → Add-ons.

## Layout

```
index.html          base shell (markup + head loader for locales/add-ons)
style.css           base styles + theme tokens (:root / .light-mode)
app.js              base logic + the SB_API add-on platform
tour.js             first-run guided tour
config.js           optional static per-deck Companion triggers
stream.html         WebRTC Output listener page
mobile.html         phone remote page
qr.js               SB_QR — self-contained QR encoder
sw.js               service worker (offline shell cache)
jszip.min.js        vendored, for ZIP export/import
localizations/      locale registry + en-US strings
addons/<code>/      one folder per add-on (optional; not tracked here)
cf-deploy/          Cloudflare Workers deployment (worker + relay Durable Object)
```

## Running it

Open `index.html` directly, or serve the directory:

```sh
python3 -m http.server 8747
```

Some features need a secure context (HTTPS or `localhost`): the service worker,
WebRTC Output, and the phone remote.

## Deploying

Production runs on Cloudflare Workers (Static Assets). After any runtime-file
change, build a versioned zip into `deploy/` (a build artifact — not tracked in
git), then:

```sh
cf-deploy/deploy.sh
```

That unzips the newest `deploy/soundboard-zero-v*.zip` into `cf-deploy/public`
and runs `wrangler deploy`. The Worker gates `/addons/*` to same-origin requests
and runs WebRTC signaling on `/api/rt/*`, `/stream/*`, and `/mobile/*` via the
`Relay` Durable Object.

## Docs

- **[ARCHITECTURE.md](ARCHITECTURE.md)** — the `SB_API` contract, boot order, playback engine
- **[PLAN.md](PLAN.md)** — features and data model
- **[CLAUDE.md](CLAUDE.md)** — working conventions and hard rules
