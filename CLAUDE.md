# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is
**Soundboard Zero** — a dependency-light (only `jszip.min.js` vendored), `file://`-capable web soundboard with Bitfocus Companion integration and an **add-on platform**. Plain HTML/CSS/JS: **no build step, no package manager, no test runner.** The authoritative design docs are **[ARCHITECTURE.md](ARCHITECTURE.md)** (the `SB_API` contract, boot order, playback engine) and **[PLAN.md](PLAN.md)** (features, data model).

**This repository is public and contains the base app only.** Add-ons are private and kept outside it: `addons/` is gitignored, as is `deploy/` (the release zips ship `addons/` and so must never be committed). Add-on-specific docs live with the add-ons, not here.

## Working in this repo
- **Syntax check** after editing JS: `node --check app.js` (also `tour.js`, add-on `*.js`). This is the only static check — there is no linter.
- **Verify behavior** by driving the app in a browser via the **Claude Preview MCP** against a local server: `python3 -m http.server <port>` (config in `.claude/launch.json`). There are no automated tests; verification is browser-driven.
  - **Cache gotcha:** the preview browser aggressively caches `app.js` / `style.css` / locale files. After editing them, **bump the port** in `.claude/launch.json` and restart the preview to force a clean load (or hot-load a single file with a `?cb=` query for a quick check).
  - Reset state between runs: `localStorage.clear()` + `indexedDB.deleteDatabase('soundboard')` + reload.
  - For playback work, instrument `AudioBufferSourceNode.prototype.start` to count live sources (the proven way to verify "STOP silences everything").

## Hard rules — do not violate
1. **Base purity.** The base (`index.html`, `style.css`, `app.js`, `tour.js`, `config.js`, `stream.html`, `mobile.html`, `qr.js`, `sw.js`, `localizations/en-US.js`) must contain **zero** references to any add-on — no names, ids, classes, strings, or domain terms. Grep base files after touching them. This is a privacy requirement, and this repo is public: anything add-on-specific committed here is published. `PLAN.md` / `ARCHITECTURE.md` / `README.md` must also stay add-on-free.
2. **Add-ons extend only through `window.SB_API`** — never patch base functions or reach into base internals.
3. **Never rename functional identifiers:** the IndexedDB name `'soundboard'`, and the globals `SOUNDBOARD_CONFIG` / `SOUNDBOARD_TOUR` / `SB_*`. Renaming the DB orphans all user data. "Soundboard Zero" is the **display name only** (title, logo alt, tour, export filename).
4. **Never commit `addons/` or `deploy/`,** and never remove their `.gitignore` entries. Deploy zips embed add-on files.

## Architecture that spans multiple files (read ARCHITECTURE.md for depth)
- **Boot order is load-bearing:** `index.html` → the `SB_API` IIFE at the top of `app.js` flushes `SB_ADDON_QUEUE` (so an add-on's `registerStore` runs *before* `openDB()`) → `init()`. Scripts loaded *after* `app.js` (e.g. `tour.js`) must use the sticky `SB_API.onReady()`, not `on('app:ready')`, or they miss the one-shot event.
- **Playback engine:** one `active` voice plus an `extraNodes` set (fade-outs + "play over" overlay one-shots). A source's `onended` clears `active` only if it *is* the active source (identity check); STOP and each new normal play kill all of `extraNodes`. These three rules are what fix the "mash the button → unstoppable audio" class of bug — don't loosen them.
- **`openDB()` is probe-then-upgrade** (open at current version, bump +1 only to add missing stores) so uninstalling an add-on that registered a store can't throw VersionError.
- **Import is two-phase** when a config enables an add-on not loaded on this machine: stash the file (a `pending` store) → reload to load the add-on → finish via `finishPendingImport()`. Don't collapse it back to single-phase — that silently loses the add-on's data.
- **Storage-deck routing:** a button's deck is resolved via `SB_API.getStorageDeck(index, record)` *after* the `modal:save` event, so an add-on can route a button to a different deck based on a field it just set.

## Standing rules (set by the user)
- **After any change to a runtime file** (anything served: `app.js`, `index.html`, `stream.html`, `mobile.html`, `style.css`, `tour.js`, `config.js`, `qr.js`, `sw.js`, a locale, or an add-on file), build a **versioned deploy zip** into `deploy/`: `deploy/soundboard-zero-vMAJOR.MINOR.PATCH.zip` (semver — patch = fix, minor = feature, major = breaking; determine the next version by reading `deploy/`). It contains only the runtime files via an explicit file list, with `index.html` at the zip root (excludes `*.md` docs, `logao.png`, `deploy/`, `.claude/`). Full recipe is in project memory (`deploy-zip`). These zips are build artifacts and are **not** committed.
- Deploy target is **Cloudflare Workers** (Static Assets). `addons/` is intentionally shipped but access-gated server-side by the Worker.
