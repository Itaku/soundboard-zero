# Architecture

How Soundboard Zero is built and how to extend it. For the feature overview and
data model see [PLAN.md](PLAN.md); this document is the technical design and the
add-on contract.

## Layering

```
┌──────────────────────────────────────────────────────────────┐
│  BASE (knows nothing about any add-on)                         │
│  index.html · style.css · app.js · tour.js · config.js · i18n  │
│                                                                │
│   ┌──────────────────────────────────────────────────────┐    │
│   │  window.SB_API  — the only extension surface          │    │
│   │  events · stores · i18n · DOM injection · hooks        │    │
│   └──────────────────────────────────────────────────────┘    │
└───────────────────────────▲──────────────────────────────────┘
                            │ (events + hooks only)
┌───────────────────────────┴──────────────────────────────────┐
│  ADD-ONS (private, optional, self-contained)                  │
│  addons/<code>/  addon.js · <code>.js · <code>.css            │
└──────────────────────────────────────────────────────────────┘
```

Two hard rules make this work:
1. **The base never references an add-on.** No imports, IDs, classes, strings, or
   conditionals. Verified by grep over the base files.
2. **Add-ons only touch the base through `SB_API`.** They never patch base
   functions or reach into private state directly.

## Boot & load order (why it's reliable)

`index.html` loads scripts in a deliberate order:

1. **`<head>` loader** (inline): applies the theme class, then for each installed
   add-on `document.write`s `addons/<code>/addon.js` (registry stub, always), and
   — if enabled — its `<code>.css` and `<code>.js`. Each add-on script pushes a
   registration function onto `window.SB_ADDON_QUEUE`. Then it loads the locale
   registry + active locale.
2. **End of `<body>`:** `jszip.min.js`, `config.js`, `app.js`, `tour.js`.
3. **`app.js` runs.** Its first act is the `SB_API` IIFE, which **flushes
   `SB_ADDON_QUEUE`** — so every add-on's `registerStore`, hooks, `addStrings`,
   and DOM injections happen *before* `openDB()` and `init()`. After flushing, the
   queue is replaced with `{ push: fn => fn(SB_API) }` so any later push runs
   immediately.
4. **`init()`** (async): `openDB()` → `loadMediaItems()` → `buildDeckSelect()`
   (emits `deck:build`) → pick `currentDeck` → `loadDeckButtons()` (emits
   `deck:load`) → `buildGrid()` → `setEditLock()` → set `SB_API._ready = true` →
   emit `app:ready` → `applyLocale()` again (localizes add-on-injected DOM).
5. **`tour.js`** loaded after `app.js` registers via `SB_API.onReady(...)`. Because
   `app:ready` is one-shot and `init()` is async, a late listener could miss it —
   `onReady` fires immediately if `_ready` is already set, otherwise subscribes.

Key consequence: an add-on registers its DB store **synchronously during the
queue flush**, which is guaranteed to be before `openDB()` opens the database.

## The SB_API contract

### Events (`on` / `off` / `emit` / `emitAsync`)
`emitAsync` awaits each listener (used where add-ons do async work). Collector-style
extension is "mutate the payload," not return values.

| Event | When | Payload | Add-on does |
|---|---|---|---|
| `app:ready` | after `init()` | `{}` | one-time setup (prefer `onReady`) |
| `deck:build` | building the deck `<select>` | `{ select, appendOption, beginGroup, endGroup }` | append its own decks/optgroups |
| `deck:load` *(async)* | after base loads a deck's buttons | `{ deck, buttons }` | add records to the `buttons` map |
| `deck:peek` *(async)* | a read-only listing of a deck that is **not** current | `{ deck, buttons }` | add records to the scratch map (never touch app state) |
| `deck:switch` | deck changed | `{ deck, previousDeck }` | refresh its panels |
| `cell:render` | drawing a cell | `{ index, el, record, nameHandled, companionHandled, timeHandled }` | draw into `el`; set flags to suppress base name/companion/track-time badge |
| `cell:play` | a cell fired | `{ index, record, hasAudio, overlay? }` (`overlay` present only on overlay/no-audio plays) | react to playback |
| `cell:click` | a cell clicked | `{ index, record }` | — |
| `modal:open` | button modal opened | `{ index, mode, record }` | populate injected fields |
| `modal:save` | saving a button | `{ index, existing, record }` | **mutate `record`** to add fields |
| `modal:clear` | clearing a button | `{ index }` | clean up |
| `transport:stop` / `transport:fadeout` | STOP / FADE OUT pressed | `{}` | stop/fade its own audio |
| `transport:stopaddon` | a *normal* play is about to start (not overlays) | `{}` | stop its own audio so the new track is clean |
| `export` *(async)* | building the export zip | `{ zip, config }` | add keys to `config`, files to `zip` |
| `import` *(async)* | restoring an export | `{ config, zip }` | restore its data |
| `topbar:closeall` | any top-bar menu toggles | `{}` | close its own panel |

### DOM / UI surfaces
- `inject(target, html)` — `target` ∈ `topbar-left|topbar-right|toolbar-center|board-top|body`; returns `{ get el() }`; auto-localizes injected DOM.
- `addSettingsItem({ id, label, onClick, addon? })` — with `addon` (a code) the item is grouped under a labelled, separated section named from the registry; without it the item joins the base section *above* all add-on sections.
- `addContextItem({ id, label, mode, onClick })` — cell context menu (`mode`: `assigned|empty|both`).
- `addPrefsSection({ html, onOpen, onSave })` — a section in Preferences.
- `addModalField({ afterField, html })` — insert a field after `name|companion|audio` in the button modal.

### Single-override hooks
- `setStorageDeck(fn(index, defaultDeck, record?))` — decide which deck key a button stores under. Called with the in-flight `record` during save (so a just-added field can route it), and without elsewhere (falls back to the stored record).
- `setDisplayName(fn({ index, record }))` — override the now-playing name.
- `addPlayingCheck(fn())` — contribute to `isAnythingPlaying()` (e.g. add-on audio).
- `setDeckSideButton(fn(deck, { el, PLAY_ICON }))` — own the deck-bar side button for certain decks.
- `setGridSize(fn(deck) → { cols, rows } | null)` — override the grid size for a
  deck (e.g. an add-on-provided deck); null falls through to the deck's own
  configured size, then the 5×8 default. Clamped to 1–20 per dimension.

### Stores, i18n, helpers
- `registerStore({ name, keyPath })` — extra IndexedDB store (created during boot).
- `addStrings(locale, map)` / `t(key, vars)` / `applyLocale(root?)`.
- Core: `db`, `buttons`, `currentDeck`, `showToast`, `triggerCompanion`,
  `getCompanionIp`, `updateCell`, `rebuildGrid`, `rebuildDeckSelect`,
  `openButtonModal`, `ensureAudio`, `stopImmediate`, `refreshTransport`,
  `dbGetAllForDeck`, `dbPut`, `dbDelete`, `fileExt`, `sanitizePath`,
  `showProgress`/`hideProgress`, `deckValue`, `fitCellName` (plus `t` /
  `applyLocale`, above).
- `masterBus` — the master `GainNode` every base voice routes through
  (self-initializing: reading it creates the AudioContext if needed). Add-ons
  that produce their own audio should connect output nodes here — using
  `masterBus.context` — so master-level features (the WebRTC Output stream tap
  and the speaker fader) see their audio too. Never connect to `destination`
  directly, and never touch `masterGain.gain` — that is the shared bus, not a
  volume control.

## Output graph & the speaker fader

```
every voice ─→ masterGain ─┬─→ outputGain ─→ destination   (speakers, faded)
                           └─→ MediaStreamDestination      (WebRTC Output, always full level)
```

`masterGain` is the bus and the single tap point; `outputGain` is the **speaker
fader** and sits deliberately *downstream* of the tap. That ordering is the
whole feature: the operator can walk the venue and pull the room level to zero
while a listener page or an OBS recording keeps receiving full-level audio.
**Never implement volume by changing `masterGain.gain`** — that is upstream of
the tap and would move the stream with it.

The fader position lives in `outputVolume` (0–1, `localStorage.sbVolume`,
debounced write) and is applied through `volumeGain(v) = v * v` — a linear
fader bunches everything useful into the top of its travel. `setOutputVolume()`
ramps over 50 ms rather than stepping (zipper noise) and is the only writer;
the toolbar strip, a phone remote (`{k:'vol'}`) and the restore-on-boot path
all go through it. Reading or showing the fader never opens an AudioContext —
the value is just stored until `ensureAudioContext()` builds the node.

## Playback engine

State is two things:
- **`active`** — the single primary voice: `{ index, source, gain, fadeTimeout,
  buffer, startedAt, paused, pausedOffset, record, storageDeck }` (quick-play uses
  `index: -1` + `mediaId/mediaName`).
- **`extraNodes`** — a `Set` of every *other* live source: fade-outs released from
  `active`, and "play over" overlay one-shots. Entries: `{ source, gain, index,
  timeout }`.

Rules that keep it correct (these were hard-won — see the "mash → unstoppable
audio" bug):
- **Identity `onended`:** a source's `ended` handler only clears `active` when it
  *is* the active source (`active.source === source`). A stale fade ending after a
  re-trigger must never null the new `active`.
- **STOP** calls `stopImmediate()`, which kills `active` **and** every node in
  `extraNodes`. **Each new normal play** first kills every node in `extraNodes`,
  then releases the old `active` into a short fade (`fadeOutActive(null,
  SWAP_FADE)`, 0.5 s) instead of hard-cutting it. Either way nothing is ever
  orphaned and rapid taps can't pile up overlapping audio — at most one fading
  tail exists, and the next play kills it.
- **`isAnythingPlaying()`** = `active || extraNodes.size > 0 || addon checks`, so
  STOP/FADE stay enabled while any sound — including a fade tail — is audible.

Operations:
- `playCell(i)`: overlay button → `playOverlay` (layer, don't touch `active`).
  Same active index → toggle fade or resume. Else → `killExtraNodes()` +
  `fadeOutActive(null, SWAP_FADE)` then start and set `active`. Async
  (`await getBuffer`); the overlay/identity rules absorb the re-entrancy.
- `playOverlay(i, buffer)`: start, add to `extraNodes`, never set `active`, never
  advance the queue or stop add-on audio.
- `fadeOutActive()`: ramp `active`'s gain to 0, move it to `extraNodes` with a
  stop `timeout`, set `active = null`.
- `pauseResume()`, `playMediaDirect(item)` (Quick Play), `advanceQueue()`.

Now-playing snapshots `record` + `storageDeck` onto `active` so the display and
the grid highlight survive a deck switch (they don't re-resolve against the new
deck's `buttons` map).

## Decks & storage routing

- Deck config (`sbDecks`) holds `deck` and `category` items; `deck` items may
  also carry `cols`/`rows` (1–20, default 5×8). The deck `<select>`
  is base items + whatever `deck:build` listeners append. An add-on can therefore
  add its own decks (e.g. derived from add-on data) without persisting them in
  `sbDecks`.
- A button's **storage deck** is resolved through `SB_API.getStorageDeck(index,
  record?)`. Base default = `currentDeck`. An add-on can override this (e.g. route
  certain buttons to a shared deck key so they appear on every deck, loading them
  via a `deck:load` listener).
- On save, the deck is resolved **after** `modal:save` so an add-on's freshly-set
  field can change the routing; if the deck moved, the old `[deck,index]` record
  is deleted to avoid orphans.

## Persistence

- **IndexedDB `soundboard`**, opened with **probe-then-upgrade**: open with no
  version, compare existing stores to required (`buttons`, `media`, + registered
  add-on stores), and if any are missing reopen at `version + 1` to create them.
  Never requests a lower version → removing an add-on can't throw `VersionError`
  (its store is simply left orphaned).
- **Export** (`export` event, async): base writes `config.json` (v3) + media files
  into a JSZip; add-ons append their keys/files. Download name
  `soundboard-zero-config-<date>.zip`.
- **Import** restores base data (localStorage + `buttons`/`media`) and fires the
  `import` event so add-ons restore theirs. Because an add-on's `import` listener
  only runs when the add-on is loaded, importing a config that **enables an add-on
  not loaded here** is two-phase: stash the file (a `pending` store), enable those
  add-ons, reload, then finish the restore on the next boot via
  `finishPendingImport()` once they're loaded — otherwise their data would be
  silently lost. When the needed add-ons are already loaded it restores inline. A
  deck-selector fallback guarantees the app never boots with zero decks.

## Add-on lifecycle

- **Install:** user types a `code` → the app `<script>`-loads
  `addons/<code>/addon.js`; success requires it to populate
  `SB_ADDON_REGISTRY[code]`. Then `code` is added to `sbInstalledAddons`, enabled
  in `sbAddons`, and the page reloads.
- **Enable/disable** (`sbAddons[code]`): the head loader loads `<code>.css/js`
  only when enabled; `addon.js` always loads for installed add-ons so the registry
  knows it.
- **Uninstall:** removed from both lists; reload. Any DB store it registered is
  orphaned but harmless (probe-then-upgrade).

## Writing an add-on

```
addons/<code>/
  addon.js   →  window.SB_ADDON_REGISTRY = window.SB_ADDON_REGISTRY || {};
                window.SB_ADDON_REGISTRY['<code>'] = { id:'<code>', name:'…', description:'…' };

  <code>.js  →  (window.SB_ADDON_QUEUE = window.SB_ADDON_QUEUE || []).push(function (api) {
                  api.registerStore({ name:'…', keyPath:'…' });   // before openDB
                  api.addStrings('en-US', { my_key:'…' });
                  api.on('cell:render', r => { /* draw into r.el; r.nameHandled = true */ });
                  api.on('modal:save',  ({ record }) => { record.myField = …; });
                  api.setStorageDeck((i, def, rec) => (rec||api.buttons.get(i))?.myField ? '__my_deck__' : def);
                  api.inject('toolbar-center', '<div id="myPanel">…</div>');
                  api.addSettingsItem({ id:'myMenu', label: api.t('my_key'), onClick: openMyModal, addon:'<code>' });
                  api.on('app:ready', () => { /* build UI from persisted data */ });
                });

  <code>.css →  styles; use theme tokens var(--bg-modal|--text|--text-muted|--border|--accent)
```

An add-on's own `PLAN.md` / `ARCHITECTURE.md` (kept inside its folder) document
its specifics. Add-on docs may reference this file for the SB_API surface.

## i18n

`t(key, vars)` reads `window.SB_LOCALE.strings[key]`, falling back to add-on
strings registered via `addStrings(locale, …)`, then the key itself.
`applyLocale(root)` resolves `data-i18n` / `-placeholder` / `-html` / `-title`
attributes; `inject()` and modal helpers call it on what they insert. Changing
language reloads the page.

## Companion integration

Two one-way HTTP calls to Companion's HTTP API at `http://<companionIp>:8000`,
both fire-and-forget (`.catch(() => {})`) — the board never waits on Companion
and never surfaces its errors mid-show. `companionApi(path)` builds the URL and
returns `null` when no IP is set, which is what gates both features.

- **Triggers** — `triggerCompanion('<page>/<row>/<col>')` →
  `POST /api/location/<page/row/col>/press`, on every pad fire.
- **Status variables** — opt-in (`localStorage.sbCompanionVars === '1'`, tickbox
  in the Companion IP modal). The board mirrors its state into eight Companion
  *custom variables*, one `POST /api/custom-variable/sbz_<name>/value?value=…`
  per variable (that is the shape of the API — there is no batch form).

`CV_VARS` is the single source of truth for the eight suffixes; the modal's
reference list is rendered from it, so the names shown to the operator can't
drift from the names sent. `cvSnapshot()` builds all eight values from live
state, and `cvFlush()` sends only the ones whose value changed since the last
send (`cvLast`). That caching is what makes the design affordable:

- `cvOnTransport()` hangs off `updateButtonStates()` — the one place every
  transport change already lands — and `updateQueueDisplay()` calls `cvPush()`
  for queue edits that never touch the transport. Both debounce 80 ms.
- A 1 Hz ticker runs **only** while a track is actually running
  (`active && !active.paused`), because only the clocks tick. With the cache in
  front of it that is three requests a second, not eight.
- Turning the feature off, and `pagehide`, write one final idle snapshot
  (`cvIdleSnapshot()` — empty names, `00:00`, `stopped`) so a surface is never
  left frozen showing a track that stopped. The unload path uses
  `navigator.sendBeacon`; a `fetch()` started there would not survive teardown.

`sbz_remaining_queue` is time-until-silence — what is left of the current track
plus every queued duration — matching the phone remote's queue clock, not the
bare sum of the queue. Both calls are plain-HTTP and LAN-only, so they are
blocked as mixed content on an HTTPS deployment; that is inherent to Companion's
API and the same for triggers, which have always worked this way.

## Relay link — WebRTC Output & Remote Control

Both features key off one **session ID** (`localStorage.sbWebrtcOut.session`,
editable from either modal) and share **one WebSocket** to the relay, opened by
`woStart()` whenever `linkWanted()` — i.e. either feature is enabled and a
session ID exists. One Cloudflare Durable Object per session
(`cf-deploy/src/relay.js`) with three roles: `player` (the board, at most one —
a new one closes the old with code 4000), `listener` (≤16), `remote` (≤8).

- **WebRTC Output** relays only signaling (`offer` / `answer` / `ice`, routed by
  peer id); the audio is a direct P2P connection to `/stream/<id>`
  (`stream.html`). The capture node is built only when streaming is enabled, so
  a remote-only link never creates an AudioContext.
- **Remote Control** genuinely relays, but only tiny JSON, routed **by role**:
  `{t:'rc'}` remote→player (commands), `{t:'rcs'}` player→remote (state, either
  broadcast with `to:'*'` or addressed to one remote id). The relay enforces the
  direction, so a listener cannot inject commands and a remote cannot push state
  to other remotes.

The remote page (`mobile.html`, served at `/mobile` and `/mobile/<id>`) holds no
board data of its own. The player answers `hello` with the deck list, `deck`
with that deck's assigned pads (chunked at 120 per message, well under the
relay's 64 KB cap), and pushes `state` on every transport change plus a 1 Hz
heartbeat while audio runs — the phone interpolates the countdown locally
between pushes. `invalidate` tells it a deck's pad list went stale.

Two rules keep the board and the remote from drifting apart:

- **A remote press goes through `activateCell(index)`** — the same function the
  local click handler calls, so Companion triggers, `cell:play` / `cell:click`
  and session marking are identical by construction. Session start/end likewise
  goes through `setSessionActive()`, shared with the topbar button. Pressing a pad on a deck
  the board is not showing **switches the board to that deck first**; the board
  follows the remote.
- **Queue entries are indices into the current deck** (a deck switch clears the
  queue), so `rcQueue` refuses cross-deck adds and the phone hides its `＋`
  buttons whenever it is browsing a deck the board is not on.

Anyone who knows the session ID can press buttons — there is no pairing step.
The Remote Control modal says so; pick a long session ID.

The modal also renders the remote URL as a QR code so a phone can scan it
rather than have the session ID typed in. `qr.js` (`SB_QR`) is a self-contained
byte-mode encoder, EC level M, versions 1–10 — written out rather than pulled
from a library or an image service because the board has to work from `file://`
and offline, and the session ID must not travel to a third party. It returns
null above version 10 and the modal simply hides the code, so an over-long URL
degrades to the printed link instead of an unscannable image.

## Offline mode (`sw.js`)

On HTTPS deployments `app.js` registers `sw.js`, a service worker that
pre-caches the app shell (`./`, `app.js`, `style.css`, `tour.js`, `config.js`,
`jszip.min.js`, `logo.png`, the locale registry + `en-US`) and serves every
same-origin GET **stale-while-revalidate**: cached copy immediately, background
network fetch updates the cache. After one online visit the board works with no
connection — user audio already lives in IndexedDB.

Design points that must hold:

- **Base purity is preserved by runtime caching.** The worker never names an
  add-on; add-on files get cached only because `index.html` fetches them on an
  installed machine. The Cloudflare gate's `Cache-Control: no-store` on
  `/addons/*` doesn't block this — that header governs HTTP caches, not the
  Cache API (and the gate check already ran on the original request).
- **`/api/*` is never intercepted** (health checks, signaling and remote-control
  traffic must reflect
  real connectivity) and only plain 200, non-redirected, same-origin responses
  are cached (a stored redirect breaks later offline navigations).
- **Offline notice:** a pill above the now-playing display (`#offlineNotice`),
  shown by `checkConnectivity()` in `app.js`. `navigator.onLine === false` is
  trusted, but "online" is confirmed by probing `api/rt/health` (uninterceptable
  by design, any HTTP response counts — a 404 on relay-less hosts still means
  reachable); while offline it re-probes every 30s so the notice self-clears.
- **Registration is HTTPS-only** (`location.protocol === 'https:'`): `file://`
  has no service workers (and is already local), and skipping plain-http
  localhost keeps dev servers uncached.
- **Updates:** the cache name embeds a `VERSION` constant that must be bumped in
  sync with `APP_VERSION` — the byte change is what triggers the browser to
  install the new worker (which re-pre-caches, `skipWaiting`s, and deletes old
  caches). `app.js` watches `updatefound` and shows a persistent "new version
  ready" toast with a Reload button; nothing auto-reloads mid-show.

## Conventions & gotchas

- **Display name vs functional ids:** "Soundboard Zero" is display-only. The DB
  name `'soundboard'` and globals `SOUNDBOARD_CONFIG` / `SOUNDBOARD_TOUR` / `SB_*`
  must not be renamed (renaming the DB orphans all data).
- **Local preview caching:** when verifying via a static server, bump the port
  after edits — browsers aggressively cache `app.js`/`style.css`/locale files.
