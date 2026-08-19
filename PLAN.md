# Soundboard Zero

A dependency-light web soundboard (only JSZip is vendored) that runs from
`file://` or any static host. The app is a complete, generic soundboard plus an
extension API (`window.SB_API`) that lets optional, self-contained **add-ons**
extend it without the base knowing anything about them. The app is branded
"Soundboard Zero" (display name only — functional identifiers keep the bare word
`soundboard`; see Conventions).

> Started as a basic 5×8 audio grid; evolved into a generic soundboard + add-on
> platform with Bitfocus Companion integration.

## File structure
```
Soundboard x Companion/
  index.html          base shell (markup + head loader for locale/add-ons)
  style.css           base styles + theme tokens (:root / .light-mode CSS vars)
  app.js              base logic + the SB_API add-on platform (~1700 lines)
  tour.js             self-contained first-run guided tour
  config.js           optional static per-deck Companion triggers (empty by default)
  stream.html         standalone WebRTC Output listener page (/stream/<session id>)
  mobile.html         standalone phone remote page (/mobile, /mobile/<session id>)
  qr.js               SB_QR — self-contained QR encoder (no dependency, works offline)
  sw.js               service worker: offline shell cache (HTTPS deployments only)
  jszip.min.js        vendored, for ZIP export/import
  logo.png            toolbar logo
  localizations/
    index.js          locale registry (window.SB_LOCALES)
    en-US.js          base strings (add-ons contribute their own at runtime)
  addons/
    <code>/           one folder per add-on (private; see Add-ons)
      addon.js        registry stub (metadata only)
      <code>.js       the add-on, built entirely on SB_API
      <code>.css      add-on styles
```

## Features
- **Grid:** per-deck size, default 5×8 (columns × rows set in Settings → Decks,
  1–20 each; the board always fits the window — pads shrink rather than scroll).
  Click an assigned cell to play its audio and/or fire
  its Companion trigger. Right-click for the context menu (Edit / Add to Queue /
  Clear / Add file).
- **Playback (Web Audio):** 1s fade on same-button toggle and on FADE OUT;
  hard-cut when switching to a different button; pause/resume with a 0.5s fade.
  Now-playing display shows the current track + a counting-down timer, and
  **survives deck switches** (the playing voice is snapshotted, not re-resolved
  against the new deck).
- **Play-over / overlay buttons:** a per-button "Play over current audio"
  checkbox (under the Audio dropdown). When set, the button plays a one-shot
  *layered on top* of whatever's playing without stopping it, the queue, or
  add-on audio — and STOP still silences it.
- **Decks:** addable decks + categories, a deck selector, and a Decks modal with
  drag-reorder. Optional per-deck Companion trigger (deck side button) from
  `config.js`.
- **Media Library:** upload (multi), rename, delete (with usage check). Audio is
  stored once and referenced by buttons via `mediaId`.
- **Quick Play** panel (play any library item instantly; right-click → queue) and
  a **Queue** bar (sequential playback).
- **Sessions:** a topbar Start/End Session toggle. While a session is active,
  every pad fired (audio, overlay, or Companion-only — anything that emits
  `cell:play`) gets a corner check mark. Marks are keyed by storage deck +
  index, survive deck switches and reloads (`localStorage.sbSession`), and
  End Session unmarks everything.
- **Companion integration:** `POST /api/location/<page/row/col>/press` on click;
  Companion IP set in a modal (`localStorage.companionIp`). The same modal has an
  opt-in **status variables** tickbox (`localStorage.sbCompanionVars`): the board
  keeps eight Companion custom variables current — `sbz_current_track`,
  `sbz_next_track`, `sbz_elapsed`, `sbz_remaining`, `sbz_remaining_queue`,
  `sbz_status`, `sbz_tracks_queued`, `sbz_volume` — so a surface button can show
  the show state without anyone looking at the screen.
- **Drag-to-rearrange** buttons (lock/unlock), **Light/Dark** theme, **Preferences**,
  **Add-ons** manager, **Language**, and **Export/Import** (ZIP).
- **First-run Guided Tour** (see below), replayable from Settings → Guided Tour.
- **Offline mode:** on HTTPS deployments, `sw.js` caches the app shell
  (stale-while-revalidate), so after one online visit the board loads and plays
  with no connection — audio is already local (IndexedDB). A warning pill above
  the now-playing display appears while the connection is down, and a
  persistent toast offers a one-click reload when a new deploy is ready. WebRTC Output is the
  only feature that needs the internet; Companion triggers are LAN-only and
  keep working.

## Add-on platform (SB_API)
The base exposes `window.SB_API` — a small, general extension surface created
before anything else, so add-on scripts loaded in `<head>` can register against
it. Add-ons can register extra IndexedDB stores, contribute i18n strings, inject
UI into named regions, add Settings/context-menu/Preferences items and button
modal fields, listen to lifecycle events (playback, deck build/load/switch, cell
render, modal save, export/import), and override a few hooks (storage deck,
display name, "is playing" checks, the deck side button). The full contract is in
[ARCHITECTURE.md](ARCHITECTURE.md).

Add-ons are **self-contained and optional**: each lives in `addons/<code>/`, the
base contains zero references to any of them, and a clean (non-installed) visitor
never requests `addons/*`. Add-ons are installed by typing their `code` in
Settings → Add-ons, can be enabled/disabled, and uninstalled cleanly (see
Persistence for why removing one can't break the database).

## Guided tour (tour.js)
Self-contained vanilla engine (no CDN): spotlight cutout + arrow callout,
Next/Back/Skip, step counter, ESC, dark/light, a11y. Steps are filtered to
currently-visible targets at start (e.g. the empty Queue step drops). Auto-starts
once (`localStorage.sbTourSeen`); replay from Settings → Guided Tour. The tour
covers base features only.

## Key architecture decisions & invariants
- **Base purity:** the base (`index.html`, `style.css`, `app.js`, `tour.js`,
  `config.js`, `stream.html`, `mobile.html`, `qr.js`, `en-US.js`) contains **zero** add-on
  references —
  verified by grep.
- **Per-deck grid size:** deck entries in `localStorage.sbDecks` may carry
  `cols`/`rows` (1–20 each, default 5×8), edited inline in Settings → Decks.
  Shrinking hides (never deletes) records whose index falls outside the grid.
  Add-ons can override per deck via `SB_API.setGridSize(fn)`.
- **WebRTC Output:** Settings → WebRTC Output (enable + session ID,
  `localStorage.sbWebrtcOut`) streams the master bus peer-to-peer to listener
  pages at `/stream/<session id>` (`stream.html`); signaling rides a Cloudflare
  Durable Object relay (`cf-deploy/src/relay.js`), audio stays P2P.
- **Speaker volume:** a fader in the transport toolbar (`localStorage.sbVolume`,
  squared taper) and on the phone remote, on an `outputGain` node placed *after*
  the WebRTC Output tap — the room level moves, the stream/recording never does.
- **Remote control:** Settings → Remote Control (enable, `localStorage.sbRemote`)
  shares that same session ID. A phone at `/mobile/<session id>` (`mobile.html`,
  or `/mobile` to be prompted) lists every assigned pad of every deck as one
  scrollable column; a tap fires it on the board through the same code path a
  local click uses, Companion press included, switching the board's deck when
  needed. A drop-down tab carries now-playing, time left, STOP / FADE OUT /
  pause, the speaker fader, session start/end and the queue with its total
  running time. The queue box is a fixed height and collapsible so a deep queue
  never pushes pads off screen; session state and the queue's depth + remaining
  run time show in the always-visible bar, so the show's time left is readable
  without opening the drop-down. The settings modal shows a QR code of that link
  (generated locally by `qr.js`) so a phone can scan it instead of typing the
  session ID. Both features share one relay
  socket; no audio ever reaches the phone. Anyone with the session ID can press
  buttons — there is no pairing step.
  A clean visitor's Sources/Network/config reveal nothing about any add-on; the
  install textbox is the only discovery surface (obscurity by design, per the
  privacy model).
- **IndexedDB versioning — probe-then-upgrade:** `openDB()` opens with no version,
  then bumps +1 only to create missing stores. It never requests a *lower*
  version, so uninstalling an add-on that registered a store can't throw
  VersionError (orphaned store stays, harmless).
- **Playback engine correctness:** a single `active` voice plus an `extraNodes`
  set holding every *other* live source (fade-outs and overlay one-shots). Each
  source's `onended` only mutates `active` when it *is* the active source
  (identity check), and STOP/new-plays silence all of `extraNodes`. This fixes
  the "mash the button → unstoppable audio" race and prevents pile-up.
- **Storage-deck resolution** happens *after* add-ons annotate a record on save,
  so an add-on can route a button to a different deck based on a field it just
  set; the old entry is deleted if the deck moved.

## Persistence & data model
- **IndexedDB `soundboard`:** `buttons` (keyPath `['deck','index']`), `media`
  (keyPath `'id'`), plus any stores add-ons register.
- **Button record:** `{ deck, index, name, companion, mediaId, fileName, overlay }`
  (add-ons may add their own fields).
- **Media record:** `{ id, name, fileName, audioBlob, duration }` — `duration`
  (seconds) is probed from metadata on upload and backfilled in the background
  for older libraries; it feeds the track-time badge on pads.
- **localStorage:** `companionIp`, `sbDecks`, `sbPrefs`, `sbTheme`, `sbAddons`,
  `sbInstalledAddons`, `sbLocale`, `sbTourSeen`, `sbSession` (add-ons may use
  their own keys).
- **Export/Import:** v3 ZIP (`config.json` + media/audio files). Clean break — no
  legacy-JSON import or inline-audio migration. Add-ons add their data via the
  `export`/`import` events. Importing a config that enables an add-on not loaded
  on this machine is two-phase (stash → reload to load the add-on → finish the
  restore), so the add-on's data isn't lost. Download name:
  `soundboard-zero-config-<date>.zip`.

## Privacy / deployment model
Add-ons can be private (e.g. client work) and are intentionally served from
`addons/<code>/`. The base leaks nothing about them; a non-installed visitor never
requests `/addons/*`. Recommended hardening when published behind Cloudflare:
serve the files but 403 direct browsing/listing (allow `Sec-Fetch-Dest:
script|style` so the app can still load them), or gate `/addons/*` behind
Cloudflare Access. The install textbox is a 200-vs-404 oracle (acceptable
obscurity).

## Conventions
- **Display name** "Soundboard Zero" appears in the page title, logo alt, tour,
  and export filename. **Functional identifiers keep the bare word:** DB name
  `'soundboard'`, globals `SOUNDBOARD_CONFIG` / `SOUNDBOARD_TOUR` / `SB_*`. Do
  NOT rename those (renaming the DB orphans all data).
- All user-facing strings go through `t(key)` with keys in `localizations/en-US.js`;
  add-ons contribute via `SB_API.addStrings`.

## Verification approach
Driven through the Claude Preview MCP against a local `python -m http.server`
(bump the port to defeat the browser's HTTP cache after edits). Each change is
verified live: playback/transport, decks, queue, export/import round-trip, theme,
add-on install/enable/uninstall (no VersionError), tour flows, and the playback
race (instrument `AudioBufferSourceNode.start` to assert live-source count → 0
after STOP). Console must be error-free.

## Out of scope / known edges
- Queuing an *overlay* button doesn't auto-advance the queue (overlays are
  fire-and-forget one-shots).
- The project directory is not renamed; only the display name changed.
- Producing audio/art assets; Companion-side button/variable configuration.
