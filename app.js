// ════════════════════════════════════════════════════════════════════════
//  Soundboard Zero — base application
//  A generic soundboard with Companion integration and an add-on platform.
//  Contains NO feature-specific code; everything extensible runs through SB_API.
// ════════════════════════════════════════════════════════════════════════

// ── Constants ──────────────────────────────────────────────────────────────
const COLS         = 5;    // default grid width  (a deck can override in Settings → Decks)
const ROWS         = 8;    // default grid height
const GRID_MAX     = 20;   // per-dimension cap for custom deck grids
const DB_NAME      = 'soundboard';
const STORE        = 'buttons';      // keyPath ['deck','index']
const MEDIA_STORE  = 'media';        // keyPath 'id'
const PENDING_STORE = 'pending';     // keyPath 'id' — survives a reload for two-phase import
const FADE_DURATION = 1.0;
const PAUSE_FADE    = 0.5;
const SWAP_FADE     = 0.5;   // fade applied to the outgoing track when a new one starts

function deckValue(name) { return (name || '').toLowerCase().replace(/\s+/g, '-'); }

// ── SB_API ─────────────────────────────────────────────────────────────────
// The add-on extension surface. Created first — before any other code — so
// add-on scripts loaded synchronously in <head> can register against it.
//
// Design: a small set of general primitives rather than many narrow hooks.
//   • on / off / emit (sync) and emitAsync (awaits async listeners in series)
//   • registerStore — extra IndexedDB stores
//   • addStrings    — contribute i18n strings
//   • inject        — drop HTML into a named region
//   • addSettingsItem / addContextItem / addPrefsSection / addModalField
//   • setStorageDeck / setDisplayName / addPlayingCheck / setDeckSideButton
//
// Collector-style extension (export, import, modal save, deck load/build) is
// expressed as events whose payload is mutated by listeners — no bespoke
// register* array per concern.
(function () {
  const listeners = {};

  function on(event, fn)  { (listeners[event] = listeners[event] || []).push(fn); return () => off(event, fn); }
  function off(event, fn) { const a = listeners[event]; if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  function emit(event, data) { (listeners[event] || []).forEach(fn => fn(data)); return data; }
  async function emitAsync(event, data) { for (const fn of (listeners[event] || [])) await fn(data); return data; }

  function whenBody(fn) {
    if (document.body) fn();
    else document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  const REGION = {
    'topbar-left':    () => document.querySelector('.topbar-left'),
    'topbar-right':   () => document.querySelector('.topbar-right'),
    'toolbar-center': () => document.querySelector('.toolbar-center'),
    'board-top':      () => document.querySelector('.board-area'),
    'body':           () => document.body,
  };

  window.SB_API = {
    on, off, emit, emitAsync,

    // ── Sticky app-ready hook ──────────────────────────────────────────────
    // Scripts loaded AFTER app.js (e.g. tour.js) may register too late to catch
    // the one-shot 'app:ready' emit. onReady() fires immediately if ready has
    // already happened, otherwise waits for it.
    _ready: false,
    onReady(fn) { if (this._ready) { try { fn(); } catch (_) {} } else this.on('app:ready', fn); },

    // ── IndexedDB stores ──────────────────────────────────────────────────
    _stores: [],
    registerStore({ name, keyPath }) { this._stores.push({ name, keyPath }); },

    // ── i18n ──────────────────────────────────────────────────────────────
    _strings: {},                       // { locale: { key: value } }
    addStrings(locale, map) {
      this._strings[locale] = Object.assign(this._strings[locale] || {}, map);
    },

    // ── DOM injection into a named region ─────────────────────────────────
    // 'topbar-left' / 'topbar-right' append; 'toolbar-center' appends;
    // 'board-top' prepends; 'body' appends. Returns the first inserted element.
    inject(target, html) {
      let first = null;
      whenBody(() => {
        const host = REGION[target] && REGION[target]();
        if (!host) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = html.trim();
        const nodes = Array.from(tmp.childNodes);
        first = nodes.find(n => n.nodeType === 1) || null;
        if (target === 'board-top') nodes.reverse().forEach(n => host.insertBefore(n, host.firstChild));
        else nodes.forEach(n => host.appendChild(n));
        applyLocale(host);
      });
      return { get el() { return first; } };
    },

    // ── Settings dropdown item ─────────────────────────────────────────────
    // Pass `addon` (the add-on's code) to group the item under a separated,
    // labelled section named after the add-on (label taken from its registry
    // entry). Omit `addon` to place the item in the base area, above all
    // add-on sections and before the export/import separator.
    addSettingsItem({ id, label, onClick, addon }) {
      whenBody(() => {
        const dd = document.getElementById('settingsDropdown');
        if (!dd) return;
        const li = document.createElement('li');
        if (id) li.id = id;
        li.textContent = label;
        li.setAttribute('role', 'menuitem');
        li.addEventListener('click', () => { closeAllTopbarMenus(); onClick(); });

        // The base export/import divider is the one separator with no add-on tag.
        const baseSep = dd.querySelector('.dropdown-separator:not([data-addon-section])');

        if (!addon) {
          // Base items belong above ALL add-on sections — insert before the first
          // add-on section divider if one exists, otherwise before the export divider.
          const boundary = dd.querySelector('.dropdown-separator[data-addon-section]') || baseSep;
          boundary ? dd.insertBefore(li, boundary) : dd.appendChild(li);
          return;
        }

        li.dataset.addonItem = addon;
        // Create the add-on's section (divider + header) the first time.
        let header = dd.querySelector(`.dropdown-section-label[data-addon-section="${addon}"]`);
        if (!header) {
          const sep = document.createElement('li');
          sep.className = 'dropdown-separator';
          sep.dataset.addonSection = addon;
          header = document.createElement('li');
          header.className = 'dropdown-section-label';
          header.dataset.addonSection = addon;
          header.textContent = window.SB_ADDON_REGISTRY?.[addon]?.name || addon;
          if (baseSep) { dd.insertBefore(sep, baseSep); dd.insertBefore(header, baseSep); }
          else { dd.appendChild(sep); dd.appendChild(header); }
        }
        // Append after the last item already in this add-on's section.
        let ref = header;
        while (ref.nextElementSibling && ref.nextElementSibling.dataset.addonItem === addon) ref = ref.nextElementSibling;
        dd.insertBefore(li, ref.nextSibling);
      });
    },

    // ── Cell context-menu item. mode: 'assigned' | 'empty' | 'both' ────────
    addContextItem({ id, label, mode = 'both', onClick }) {
      whenBody(() => {
        const menu = document.getElementById('cellContextMenu');
        if (!menu) return;
        const div = document.createElement('div');
        div.className = 'ccm-item sb-addon-ctx';
        if (id) div.id = id;
        div.textContent = label;
        div.dataset.mode = mode;
        div.addEventListener('click', () => { const i = ccmTargetIndex; hideCellContextMenu(); onClick(i); });
        menu.appendChild(div);
      });
    },

    // ── Preferences section (inserted above the action buttons) ────────────
    _prefsSections: [],
    addPrefsSection({ html, onOpen, onSave }) {
      const idx = this._prefsSections.push({ onOpen, onSave }) - 1;
      whenBody(() => {
        const modal = document.querySelector('#prefsBackdrop .modal');
        if (!modal) return;
        const div = document.createElement('div');
        div.className = 'prefs-section';
        div.dataset.prefsIdx = idx;
        div.innerHTML = html;
        const actions = modal.querySelector('.modal-actions');
        actions ? modal.insertBefore(div, actions) : modal.appendChild(div);
        applyLocale(div);
      });
    },

    // ── Insert a form group into the button modal after a named field ──────
    // afterField: 'name' | 'companion' | 'audio'
    addModalField({ afterField, html }) {
      const map = { name: 'fgName', companion: 'fgCompanion', audio: 'fgFile' };
      whenBody(() => {
        const after = document.getElementById(map[afterField]);
        if (!after) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = html.trim();
        const nodes = Array.from(tmp.childNodes);
        let ref = after;
        nodes.forEach(n => { ref.insertAdjacentElement ? ref.after(n) : after.after(n); if (n.nodeType === 1) ref = n; });
        applyLocale(after.parentElement);
      });
    },

    // ── Single-override hooks ──────────────────────────────────────────────
    // fn(index, defaultDeck, record?) — record is the in-flight record during a
    // save (before it is stored), so the deck can depend on add-on annotations.
    _storageDeck: (index, def) => def,
    setStorageDeck(fn) { this._storageDeck = fn; },
    getStorageDeck(index, record) { return this._storageDeck(index, currentDeck, record); },

    _displayName: null,
    setDisplayName(fn) { this._displayName = fn; },

    _playingChecks: [],
    addPlayingCheck(fn) { this._playingChecks.push(fn); },

    _deckSideButton: null,
    setDeckSideButton(fn) { this._deckSideButton = fn; },

    // fn(deck) → { cols, rows } to override the grid size for a deck (e.g. an
    // add-on-provided deck), or null/undefined to fall through to the deck's
    // own configured size.
    _gridSize: null,
    setGridSize(fn) { this._gridSize = fn; },

    // ── Core access for add-ons ────────────────────────────────────────────
    get db()          { return db; },
    get currentDeck() { return currentDeck; },
    get buttons()     { return buttons; },
    showToast, t, applyLocale,
    triggerCompanion,
    getCompanionIp:     ()          => localStorage.getItem('companionIp'),
    updateCell:         (i)         => updateCellDisplay(i),
    rebuildGrid:        ()          => buildGrid(),
    rebuildDeckSelect:  ()          => buildDeckSelect(),
    openButtonModal:    (i, mode)   => openModal(i, mode),
    ensureAudio:        ()          => ensureAudioContext(),
    get masterBus()     { ensureAudioContext(); return masterGain; },
    stopImmediate:      ()          => stopImmediate(),
    refreshTransport:   ()          => updateButtonStates(),
    deckValue,
    fitCellName:        (el)        => fitCellName(el),
    showProgress:       (m)         => showExportProgress(m),
    hideProgress:       ()          => hideExportProgress(),
    dbGetAllForDeck:    (deck)      => dbGetAllForDeck(deck),
    dbPut:              (rec)       => dbPut(rec),
    dbDelete:           (deck, i)   => dbDelete(deck, i),
    fileExt:            (fn)        => fileExt(fn),
    sanitizePath:       (s)         => sanitizePath(s),
  };

  // Flush add-on hooks queued before app.js ran, then make future pushes run now.
  (window.SB_ADDON_QUEUE || []).forEach(fn => fn(window.SB_API));
  window.SB_ADDON_QUEUE = { push: fn => fn(window.SB_API) };
})();

// ── State ──────────────────────────────────────────────────────────────────
let db        = null;
let audioCtx  = null;
let masterGain = null;   // master bus — every voice routes through here
let outputGain = null;   // speaker fader — sits AFTER the WebRTC Output tap
let outputVolume = 1;    // 0..1 fader position (see "Output volume")
const bufferCache          = new Map();
const buttons              = new Map();
const quickPlayBufferCache = new Map();
let mediaItems       = [];
let active           = null;
// Every audio source making sound that isn't the `active` voice — fade-outs
// released from `active`, plus "play over" overlay one-shots. Tracked so STOP
// (and each new normal play) can silence them too, and so rapid re-triggers
// can't pile up unstoppable audio.
const extraNodes    = new Set();   // entries: { source, gain, index, timeout }
let queue            = [];
let editLocked       = true;
let dragSrcIndex     = null;
let timerInterval    = null;
let modalTargetIndex = null;
let currentDeck      = '';

// ── IndexedDB ──────────────────────────────────────────────────────────────
// Probe the existing version, then only bump (+1) to create missing stores.
// This never requests a lower version, so removing an add-on (which drops a
// registered store) can never throw a VersionError on the next load.
function openDB() {
  return new Promise((resolve, reject) => {
    const probe = indexedDB.open(DB_NAME);
    probe.onerror = e => reject(e.target.error);
    probe.onsuccess = e => {
      const dbi  = e.target.result;
      const have = new Set(Array.from(dbi.objectStoreNames));
      const need = [
        { name: STORE,         keyPath: ['deck', 'index'] },
        { name: MEDIA_STORE,   keyPath: 'id' },
        { name: PENDING_STORE, keyPath: 'id' },
        ...SB_API._stores,
      ];
      const missing = need.filter(s => !have.has(s.name));
      if (!missing.length) { resolve(dbi); return; }

      const nextVersion = dbi.version + 1;
      dbi.close();
      const up = indexedDB.open(DB_NAME, nextVersion);
      up.onupgradeneeded = ev => {
        const d = ev.target.result;
        missing.forEach(s => {
          if (!d.objectStoreNames.contains(s.name)) d.createObjectStore(s.name, { keyPath: s.keyPath });
        });
      };
      up.onsuccess = ev => resolve(ev.target.result);
      up.onerror   = ev => reject(ev.target.error);
    };
  });
}

function dbPut(record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record).onsuccess = () => resolve();
    tx.onerror = e => reject(e.target.error);
  });
}
function dbDelete(deck, index) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete([deck, index]).onsuccess = () => resolve();
    tx.onerror = e => reject(e.target.error);
  });
}
function dbGetAllForDeck(deck) {
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = e => resolve(e.target.result.filter(r => r.deck === deck));
    req.onerror   = e => reject(e.target.error);
  });
}
function dbGetAll() {
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = e => reject(e.target.error);
  });
}
function dbPutAllButtons(records) {
  if (!records.length) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    records.forEach(r => store.put(r));
    tx.oncomplete = () => resolve();
    tx.onerror    = e => reject(e.target.error);
  });
}
function dbClearAll() {
  const addonStores = SB_API._stores.map(s => s.name).filter(n => db.objectStoreNames.contains(n));
  const all = [STORE, MEDIA_STORE, ...addonStores];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(all, 'readwrite');
    all.forEach(n => tx.objectStore(n).clear());
    tx.oncomplete = () => resolve();
    tx.onerror    = e => reject(e.target.error);
  });
}

function dbGetAllMedia() {
  return new Promise((resolve, reject) => {
    const req = db.transaction(MEDIA_STORE, 'readonly').objectStore(MEDIA_STORE).getAll();
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = e => reject(e.target.error);
  });
}
function dbGetMedia(id) {
  return new Promise((resolve, reject) => {
    const req = db.transaction(MEDIA_STORE, 'readonly').objectStore(MEDIA_STORE).get(id);
    req.onsuccess = e => resolve(e.target.result || null);
    req.onerror   = e => reject(e.target.error);
  });
}
function dbPutMedia(item) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).put(item).onsuccess = () => resolve();
    tx.onerror = e => reject(e.target.error);
  });
}
function dbDeleteMedia(id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).delete(id).onsuccess = () => resolve();
    tx.onerror = e => reject(e.target.error);
  });
}
function dbPutAllMedia(records) {
  if (!records.length) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    const store = tx.objectStore(MEDIA_STORE);
    records.forEach(r => store.put(r));
    tx.oncomplete = () => resolve();
    tx.onerror    = e => reject(e.target.error);
  });
}

async function loadMediaItems() {
  mediaItems = await dbGetAllMedia();
  mediaItems.sort((a, b) => a.name.localeCompare(b.name));
}

// Read a track's length from its metadata via an <audio> probe — no
// AudioContext (so no user-gesture requirement) and no full PCM decode.
function probeMediaDuration(blob) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(blob);
    const probe = new Audio();
    probe.preload = 'metadata';
    const done = d => { URL.revokeObjectURL(url); probe.removeAttribute('src'); resolve(d); };
    probe.onloadedmetadata = () => done(Number.isFinite(probe.duration) ? probe.duration : null);
    probe.onerror = () => done(null);
    probe.src = url;
  });
}

// Durations are probed once and persisted on the media record. Libraries saved
// before durations existed are filled in here, one file at a time in the
// background, so the badges appear without blocking boot.
async function backfillMediaDurations() {
  for (const item of mediaItems) {
    if (Number.isFinite(item.duration) || !item.audioBlob) continue;
    const d = await probeMediaDuration(item.audioBlob);
    if (!Number.isFinite(d)) continue;
    item.duration = d;
    await dbPutMedia(item);
    buttons.forEach((rec, i) => { if (rec.mediaId === item.id) updateCellDisplay(i); });
  }
}

// ── Pending import (two-phase, survives a reload) ──────────────────────────
function dbPutPending(blob) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PENDING_STORE, 'readwrite');
    tx.objectStore(PENDING_STORE).put({ id: 'import', blob }).onsuccess = () => resolve();
    tx.onerror = e => reject(e.target.error);
  });
}
function dbGetPending() {
  return new Promise((resolve, reject) => {
    const req = db.transaction(PENDING_STORE, 'readonly').objectStore(PENDING_STORE).get('import');
    req.onsuccess = e => resolve(e.target.result?.blob || null);
    req.onerror   = e => reject(e.target.error);
  });
}
function dbClearPending() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PENDING_STORE, 'readwrite');
    tx.objectStore(PENDING_STORE).clear().onsuccess = () => resolve();
    tx.onerror = e => reject(e.target.error);
  });
}

// ── Toast ──────────────────────────────────────────────────────────────────
function showToast(message, type = 'error') {
  let c = document.getElementById('toastContainer');
  if (!c) {
    c = document.createElement('div');
    c.id = 'toastContainer';
    c.className = 'toast-container';
    document.body.appendChild(c);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.textContent = message;
  c.appendChild(toast);
  setTimeout(() => toast.remove(), 4200);
}

// ── Localization ─────────────────────────────────────────────────────────
function t(key, vars = {}) {
  const locale = window.SB_LOCALE?.code || 'en-US';
  const str = window.SB_LOCALE?.strings?.[key]
    ?? SB_API._strings?.[locale]?.[key]
    ?? key;
  return String(str).replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : `{${k}}`));
}

// Localize a subtree (default: whole document).
function applyLocale(root = document) {
  root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  root.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
  root.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
}

// ── Add-on registry / state ────────────────────────────────────────────────
function loadInstalledAddons() { try { return JSON.parse(localStorage.getItem('sbInstalledAddons') || '[]'); } catch { return []; } }
function saveInstalledAddons(l) { localStorage.setItem('sbInstalledAddons', JSON.stringify(l)); }
function loadAddonStates()     { try { return JSON.parse(localStorage.getItem('sbAddons') || '{}'); } catch { return {}; } }
function saveAddonStates(s)    { localStorage.setItem('sbAddons', JSON.stringify(s)); }

let installedAddons = loadInstalledAddons();
let addons          = loadAddonStates();

// ── Audio ────────────────────────────────────────────────────────────────
function ensureAudioContext() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
    // Master bus: all voices connect here, and this is the one tap point for
    // outputs beyond the speakers (e.g. WebRTC Output).
    masterGain = audioCtx.createGain();
    // Speaker fader, deliberately DOWNSTREAM of that tap: turning the room
    // down must never change what a listener (or an OBS recording) receives.
    //   voices → masterGain ─┬→ outputGain → speakers
    //                        └→ WebRTC Output capture (full level, always)
    outputGain = audioCtx.createGain();
    outputGain.gain.setValueAtTime(volumeGain(outputVolume), audioCtx.currentTime);
    masterGain.connect(outputGain);
    outputGain.connect(audioCtx.destination);
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

// ── Output volume ──────────────────────────────────────────────────────────
// Speaker level only. Adjustable at the desk and from a phone remote, so the
// operator can walk the room; the stream is tapped ahead of it and never moves.
const VOLUME_KEY  = 'sbVolume';
const VOLUME_RAMP = 0.05;   // short ramp instead of a step, to avoid zipper noise
let volumePersistTimer = null;

// A linear fader bunches everything useful into the top of its travel; squaring
// the position spreads the usable range out the way a real fader does.
function volumeGain(v) { return v * v; }

function setOutputVolume(v, { persist = true, silent = false } = {}) {
  const next = Number(v);
  outputVolume = Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : 1;
  if (outputGain && audioCtx) {
    const now = audioCtx.currentTime;
    outputGain.gain.cancelScheduledValues(now);
    outputGain.gain.setValueAtTime(outputGain.gain.value, now);
    outputGain.gain.linearRampToValueAtTime(volumeGain(outputVolume), now + VOLUME_RAMP);
  }
  if (persist) {
    // Dragging a fader fires continuously — write storage once the drag settles.
    clearTimeout(volumePersistTimer);
    volumePersistTimer = setTimeout(() => localStorage.setItem(VOLUME_KEY, String(outputVolume)), 300);
  }
  updateVolumeUI();
  if (!silent) { rcPushState(); cvPush(); }
}

const volumeSlider = document.getElementById('volumeSlider');
const volumeValueEl = document.getElementById('volumeValue');
function updateVolumeUI() {
  const pct = Math.round(outputVolume * 100);
  if (volumeSlider && document.activeElement !== volumeSlider) volumeSlider.value = String(pct);
  if (volumeValueEl) volumeValueEl.textContent = pct + '%';
}
volumeSlider?.addEventListener('input', () => setOutputVolume(volumeSlider.value / 100));
(() => {
  const stored = parseFloat(localStorage.getItem(VOLUME_KEY));
  setOutputVolume(Number.isFinite(stored) ? stored : 1, { persist: false, silent: true });
  if (volumeSlider) volumeSlider.value = String(Math.round(outputVolume * 100));
})();

async function getBuffer(index) {
  if (bufferCache.has(index)) return bufferCache.get(index);
  const record = buttons.get(index);
  if (!record) return null;

  let blob = null;
  let name = record.name || `button ${index}`;
  if (record.mediaId) {
    const item = await dbGetMedia(record.mediaId);
    blob = item?.audioBlob || null;
    if (item) name = item.name || item.fileName || name;
  }
  if (!blob) return null;

  try {
    const decoded = await audioCtx.decodeAudioData(await blob.arrayBuffer());
    bufferCache.set(index, decoded);
    return decoded;
  } catch {
    showToast(t('toast_decode_error', { name }));
    return null;
  }
}

// ── Now-playing display ────────────────────────────────────────────────────
const npTrackEl    = document.getElementById('npTrack');
const npTimeEl     = document.getElementById('npTime');
const btnTbStop    = document.getElementById('btnTbStop');
const btnTbFadeOut = document.getElementById('btnTbFadeOut');
const btnTbPause   = document.getElementById('btnTbPause');

function formatRemaining(seconds) {
  const sign = seconds >= 0 ? '-' : '+';
  const abs  = Math.abs(seconds);
  const mm   = Math.floor(abs / 60).toString().padStart(2, '0');
  const ss   = Math.floor(abs % 60).toString().padStart(2, '0');
  const t10  = Math.floor((abs % 1) * 10).toString();
  return `${sign}${mm}:${ss}.${t10}`;
}

// Track length for the pad badge: M:SS (or H:MM:SS), sub-second clips round up
// so a real track never reads 0:00.
function formatTrackTime(seconds) {
  const total = Math.max(1, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = (total % 60).toString().padStart(2, '0');
  return h ? `${h}:${m.toString().padStart(2, '0')}:${s}` : `${m}:${s}`;
}

// The label the toolbar shows for the active voice, add-on override applied.
function activeDisplayName() {
  if (!active) return '';
  if (active.index === -1) return active.mediaName || t('cell_unknown');
  const record = active.record || buttons.get(active.index);
  let name = record ? (record.name || t('cell_untitled')) : t('cell_unknown');
  if (SB_API._displayName) {
    const override = SB_API._displayName({ index: active.index, record });
    if (override) name = override;
  }
  return name;
}

function activeRemaining() {
  if (!active) return 0;
  const elapsed = active.paused ? active.pausedOffset : (audioCtx.currentTime - active.startedAt);
  return active.buffer.duration - elapsed;
}

function updateDisplay() {
  if (!active) {
    npTrackEl.textContent  = '—';
    npTrackEl.style.fontSize = '';
    npTimeEl.textContent   = '—';
    npTimeEl.style.color   = '#555';
    return;
  }

  npTrackEl.textContent = activeDisplayName();

  const remaining = activeRemaining();
  npTimeEl.textContent = formatRemaining(remaining);
  npTimeEl.style.color = active.paused ? '#f59e0b' : '#00e676';
  fitNowPlayingText();
}

function fitNowPlayingText() {
  const el = npTrackEl;
  if (!el.textContent || el.textContent === '—') { el.style.fontSize = ''; return; }
  let lo = 10, hi = 48;
  while (hi - lo > 0.5) {
    const mid = (lo + hi) / 2;
    el.style.fontSize = mid + 'px';
    if (el.scrollWidth <= el.clientWidth) lo = mid; else hi = mid;
  }
  el.style.fontSize = Math.floor(lo) + 'px';
}

// Size a pad name to its cell. Height-aware (small cells on large grids get
// smaller text — or none, rather than clipped slivers) and measured with a
// canvas instead of a per-step layout binary search, so rebuilding a large
// board doesn't stall the main thread.
function fitCellName(el) {
  const text = el.textContent;
  const parent = el.parentElement;
  if (!text || !parent) return;
  const MAX = 22, MIN = 9, LINE = 1.2;
  let size = MAX;
  if (parent.classList.contains('cell')) {
    let avail = parent.clientHeight;
    // .cell-time is corner-anchored (absolute) — it takes no stacking height.
    parent.querySelectorAll(':scope > *').forEach(ch => { if (ch !== el && !ch.classList.contains('cell-time')) avail -= ch.offsetHeight; });
    if (avail < MIN * LINE) { el.style.display = 'none'; return; }  // no room for a legible name
    el.style.display = '';
    size = Math.min(size, Math.floor(avail / LINE));
  }
  const ctx = fitCellName._ctx || (fitCellName._ctx = document.createElement('canvas').getContext('2d'));
  const cs = getComputedStyle(el);
  ctx.font = `${cs.fontWeight} ${MAX}px ${cs.fontFamily}`;
  const wAtMax = ctx.measureText(text).width;
  const availW = el.clientWidth;
  if (availW > 0 && wAtMax > availW) size = Math.min(size, Math.floor(MAX * availW / wAtMax));
  el.style.fontSize = Math.max(MIN, size) + 'px';
}

function isAnythingPlaying() {
  return !!active || extraNodes.size > 0 || SB_API._playingChecks.some(fn => fn());
}

// Force-silence and forget every fading source (used by STOP and new plays).
function killExtraNodes() {
  extraNodes.forEach(n => {
    if (n.timeout) clearTimeout(n.timeout);
    try { n.gain.gain.cancelScheduledValues(audioCtx.currentTime); n.gain.gain.setValueAtTime(0, audioCtx.currentTime); } catch (_) {}
    try { n.source.stop(); } catch (_) {}
    cellEl(n.index)?.classList.remove('fading');
  });
  extraNodes.clear();
}

function updateButtonStates() {
  const on = isAnythingPlaying();
  btnTbStop.disabled    = !on;
  btnTbFadeOut.disabled = !on;
  btnTbPause.disabled   = !active;
  if (active?.paused) { btnTbPause.textContent = '▶'; btnTbPause.title = 'Resume'; }
  else                { btnTbPause.textContent = '⏸'; btnTbPause.title = 'Pause'; }
  updateQueueDisplay();
  rcOnTransport();
  cvOnTransport();
}

function startTimer() { clearInterval(timerInterval); timerInterval = setInterval(updateDisplay, 100); }
function stopTimer()  { clearInterval(timerInterval); timerInterval = null; }

// ── Playback ───────────────────────────────────────────────────────────────
function fadeOutActive(callback, duration = FADE_DURATION) {
  if (!active) { callback?.(); return; }
  if (active.paused) {
    cellEl(active.index)?.classList.remove('playing', 'fading');
    active = null; stopTimer(); updateDisplay(); updateButtonStates(); callback?.();
    return;
  }
  const { source, gain, fadeTimeout, index } = active;
  clearTimeout(fadeTimeout);
  const cell = cellEl(index);
  cell?.classList.remove('playing');
  cell?.classList.add('fading');
  gain.gain.cancelScheduledValues(audioCtx.currentTime);
  gain.gain.setValueAtTime(gain.gain.value, audioCtx.currentTime);
  gain.gain.linearRampToValueAtTime(0, audioCtx.currentTime + duration);
  // Release the source to fade independently, but keep tracking it so STOP /
  // the next play can still silence it (and so it counts as "playing").
  const node = { source, gain, index, timeout: null };
  node.timeout = setTimeout(() => {
    try { source.stop(); } catch (_) {}
    extraNodes.delete(node);
    cellEl(index)?.classList.remove('fading');
    if (!active) { stopTimer(); updateDisplay(); }
    updateButtonStates();
    callback?.();
  }, duration * 1000);
  extraNodes.add(node);
  active = null;
  updateButtonStates();
}

function stopImmediate() {
  if (!active && extraNodes.size === 0) return;
  if (active) {
    const { source, gain, fadeTimeout, index } = active;
    clearTimeout(fadeTimeout);
    try { gain.gain.cancelScheduledValues(audioCtx.currentTime); gain.gain.setValueAtTime(0, audioCtx.currentTime); } catch (_) {}
    try { source.stop(); } catch (_) {}
    cellEl(index)?.classList.remove('playing', 'fading');
    active = null;
  }
  killExtraNodes();
  stopTimer(); updateDisplay(); updateButtonStates();
}

function pauseResume() {
  if (!active) return;
  ensureAudioContext();
  if (active.paused) {
    const { buffer, gain, index, pausedOffset } = active;
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(gain);
    gain.gain.cancelScheduledValues(audioCtx.currentTime);
    gain.gain.setValueAtTime(0, audioCtx.currentTime);
    gain.gain.linearRampToValueAtTime(1, audioCtx.currentTime + PAUSE_FADE);
    src.start(0, pausedOffset);
    src.onended = () => {
      if (active && active.source === src && !active.paused) {
        cellEl(index)?.classList.remove('playing');
        active = null; stopTimer(); advanceQueue();
      }
    };
    active.source = src;
    active.startedAt = audioCtx.currentTime - pausedOffset;
    active.paused = false;
    cellEl(index)?.classList.remove('fading');
    cellEl(index)?.classList.add('playing');
    startTimer(); updateButtonStates();
  } else {
    const { source, gain, index, fadeTimeout } = active;
    clearTimeout(fadeTimeout);
    const pauseAt = (audioCtx.currentTime + PAUSE_FADE) - active.startedAt;
    gain.gain.cancelScheduledValues(audioCtx.currentTime);
    gain.gain.setValueAtTime(gain.gain.value, audioCtx.currentTime);
    gain.gain.linearRampToValueAtTime(0, audioCtx.currentTime + PAUSE_FADE);
    cellEl(index)?.classList.remove('playing');
    cellEl(index)?.classList.add('fading');
    const timeout = setTimeout(() => {
      try { source.stop(); } catch (_) {}
      if (active && active.index === index) {
        cellEl(index)?.classList.remove('fading');
        active.paused = true;
        active.pausedOffset = pauseAt;
        active.fadeTimeout = null;
        stopTimer(); updateDisplay(); updateButtonStates();
      }
    }, PAUSE_FADE * 1000);
    active.fadeTimeout = timeout;
    updateButtonStates();
  }
}

async function playCell(index) {
  ensureAudioContext();
  // "Play over" buttons layer on top of current playback — they must NOT stop
  // the active track, add-on audio, or interrupt the queue.
  const isOverlay = !!buttons.get(index)?.overlay;
  if (!isOverlay) SB_API.emit('transport:stopaddon', {});   // tell add-ons to stop their audio

  const buffer = await getBuffer(index);
  if (!buffer) {
    const record = buttons.get(index);
    if (record?.companion) triggerCompanion(record.companion);
    SB_API.emit('cell:play', { index, record, hasAudio: false, overlay: isOverlay });
    if (!isOverlay) advanceQueue();
    return;
  }

  if (isOverlay) { playOverlay(index, buffer); return; }

  const isActive = active && active.index === index;
  if (isActive && !active.paused) { fadeOutActive(); return; }
  if (isActive && active.paused)  { pauseResume(); return; }

  // Ease the outgoing track out instead of hard-cutting it. Prior fades and
  // overlays are still killed first, so rapid triggers can't pile up audio.
  killExtraNodes();
  fadeOutActive(null, SWAP_FADE);

  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(1, audioCtx.currentTime);
  gain.connect(masterGain);

  const source = audioCtx.createBufferSource();
  source.buffer = buffer;
  source.connect(gain);
  source.start();

  cellEl(index)?.classList.add('playing');
  source.onended = () => {
    // Only act if THIS source is still the active one. A stale source ending
    // (e.g. a fade-out completing after a re-trigger) must not clear the new
    // active voice — that was the "can't stop it" bug.
    if (active && active.source === source && !active.paused) {
      cellEl(index)?.classList.remove('playing');
      active = null; stopTimer(); advanceQueue();
    }
  };

  const record = buttons.get(index);
  active = {
    index, source, gain, fadeTimeout: null,
    buffer, startedAt: audioCtx.currentTime, paused: false, pausedOffset: 0,
    // Snapshot so playback survives deck switches (name + highlight must not
    // depend on the now-possibly-different current deck).
    record, storageDeck: SB_API.getStorageDeck(index),
  };
  startTimer(); updateDisplay(); updateButtonStates();

  if (record?.companion) triggerCompanion(record.companion);
  SB_API.emit('cell:play', { index, record, hasAudio: true });
}

// Play a one-shot layered over current playback without disturbing it. The
// source is tracked in extraNodes so STOP / FADE OUT can still silence it, but
// it never becomes the `active` voice and doesn't touch the now-playing/queue.
function playOverlay(index, buffer) {
  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(1, audioCtx.currentTime);
  gain.connect(masterGain);

  const source = audioCtx.createBufferSource();
  source.buffer = buffer;
  source.connect(gain);
  source.start();

  const node = { source, gain, index, timeout: null };
  extraNodes.add(node);
  source.onended = () => { extraNodes.delete(node); updateButtonStates(); };
  updateButtonStates();

  const record = buttons.get(index);
  if (record?.companion) triggerCompanion(record.companion);
  SB_API.emit('cell:play', { index, record, hasAudio: true, overlay: true });
}

async function playMediaDirect(item) {
  ensureAudioContext();
  SB_API.emit('transport:stopaddon', {});

  if (active && active.index === -1 && active.mediaId === item.mediaId && !active.paused) { fadeOutActive(); return; }
  killExtraNodes();
  fadeOutActive(null, SWAP_FADE);

  let buffer = quickPlayBufferCache.get(item.mediaId);
  if (!buffer) {
    const record = await dbGetMedia(item.mediaId);
    if (!record?.audioBlob) { advanceQueue(); return; }
    try {
      buffer = await audioCtx.decodeAudioData(await record.audioBlob.arrayBuffer());
      quickPlayBufferCache.set(item.mediaId, buffer);
    } catch { showToast(t('toast_decode_error', { name: item.name })); advanceQueue(); return; }
  }

  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(1, audioCtx.currentTime);
  gain.connect(masterGain);
  const source = audioCtx.createBufferSource();
  source.buffer = buffer;
  source.connect(gain);
  source.start();
  source.onended = () => {
    if (active && active.source === source && !active.paused) {
      active = null; stopTimer(); advanceQueue(); buildQuickPlayPanel();
    }
  };

  active = {
    index: -1, mediaId: item.mediaId, mediaName: item.name,
    source, gain, fadeTimeout: null, buffer,
    startedAt: audioCtx.currentTime, paused: false, pausedOffset: 0,
  };
  startTimer(); updateDisplay(); updateButtonStates(); buildQuickPlayPanel();
}

// ── Queue ──────────────────────────────────────────────────────────────────
function updateQueueDisplay() {
  const bar = document.getElementById('queueBar');
  bar.innerHTML = '';
  if (!queue.length) { bar.classList.remove('visible'); cvPush(); return; }
  bar.classList.add('visible');

  if (!isAnythingPlaying()) {
    const play = document.createElement('button');
    play.className = 'queue-play-btn';
    play.title = t('queue_start_title');
    play.innerHTML = '<svg width="9" height="11" viewBox="0 0 9 11" fill="currentColor"><polygon points="0,0 9,5.5 0,11"/></svg>';
    play.addEventListener('click', () => advanceQueue());
    bar.appendChild(play);
  }

  const label = document.createElement('span');
  label.className = 'queue-bar-label';
  label.textContent = t('queue_up_next');
  bar.appendChild(label);

  queue.forEach((item, qi) => {
    const name = queueItemInfo(item).name;
    const chip = document.createElement('div');
    chip.className = 'queue-chip';
    const rm = document.createElement('button');
    rm.className = 'queue-chip-remove';
    rm.textContent = '×';
    rm.title = t('queue_remove_title');
    rm.addEventListener('click', e => { e.stopPropagation(); queue.splice(qi, 1); updateQueueDisplay(); });
    const span = document.createElement('span');
    span.textContent = name;
    chip.appendChild(rm); chip.appendChild(span);
    bar.appendChild(chip);
  });
  cvPush();
}

// Label + track length for a queue entry (a button index on the current deck,
// or a Quick Play media reference).
function queueItemInfo(item) {
  if (typeof item === 'number') {
    const record = buttons.get(item);
    const media  = record?.mediaId ? mediaItems.find(m => m.id === record.mediaId) : null;
    return { name: record?.name || t('cell_untitled'), dur: media?.duration || 0 };
  }
  const media = mediaItems.find(m => m.id === item.mediaId);
  return { name: item.name || t('cell_untitled'), dur: media?.duration || 0 };
}

function advanceQueue() {
  if (!queue.length) { updateDisplay(); updateButtonStates(); return; }
  const next = queue.shift();
  updateQueueDisplay();
  if (typeof next === 'number') playCell(next);
  else playMediaDirect(next);
}

// ── Grid ───────────────────────────────────────────────────────────────────
function cellEl(index) { return document.querySelector(`.cell[data-index="${index}"]`); }

function updateCellDisplay(index) {
  const el = cellEl(index);
  if (!el) return;
  const record = buttons.get(index);

  el.innerHTML = '';
  el.classList.remove('assigned', 'session-played');

  if (!record) {
    const hint = document.createElement('span');
    hint.className = 'cell-empty-hint';
    hint.textContent = t('cell_empty');
    el.appendChild(hint);
    return;
  }

  el.classList.add('assigned');
  if (sessionHas(index, record)) el.classList.add('session-played');

  // Add-ons render first. They can set render.nameHandled / render.companionHandled /
  // render.timeHandled to tell the base to skip its default name / companion
  // label / track-time badge for this cell.
  const render = { index, el, record, nameHandled: false, companionHandled: false, timeHandled: false };
  SB_API.emit('cell:render', render);

  let nameEl = null;
  if (!render.nameHandled && !el.querySelector('.cell-name')) {
    nameEl = document.createElement('span');
    nameEl.className = 'cell-name';
    nameEl.textContent = record.name || '—';
    el.appendChild(nameEl);
  }
  if (record.companion && !render.companionHandled) {
    const comp = document.createElement('span');
    comp.className = 'cell-companion';
    comp.textContent = record.companion;
    el.appendChild(comp);
  }
  const media = record.mediaId ? mediaItems.find(m => m.id === record.mediaId) : null;
  if (media?.duration > 0 && !render.timeHandled) {
    const time = document.createElement('span');
    time.className = 'cell-time';
    time.textContent = formatTrackTime(media.duration);
    el.appendChild(time);
  }
  // Fit after the companion label exists — the fit is height-aware and must
  // see the cell's final contents.
  if (nameEl) fitCellName(nameEl);
  rcInvalidatePads();
}

function clampGridDim(v, def) {
  if (v === '' || v == null) return def;
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return def;
  return Math.min(GRID_MAX, Math.max(1, n));
}

// Grid size for a deck: an add-on override wins, then the deck's configured
// size from Settings → Decks, then the 5×8 default (covers add-on decks and
// configs saved before sizes existed).
function gridSizeForDeck(deck) {
  const custom = SB_API._gridSize?.(deck);
  if (custom) return { cols: clampGridDim(custom.cols, COLS), rows: clampGridDim(custom.rows, ROWS) };
  const entry = deckConfig.find(it => it.type === 'deck' && deckValue(it.name) === deck);
  return { cols: clampGridDim(entry?.cols, COLS), rows: clampGridDim(entry?.rows, ROWS) };
}

// Dense boards shed chrome (gap, padding, secondary labels via .dense/.tight)
// as per-pad space shrinks, so even a 20×20 deck in a small window keeps every
// pad inside the viewport — the fixed spacing would otherwise outgrow it.
let gridDims = { cols: COLS, rows: ROWS };
function applyBoardDensity() {
  const board = document.getElementById('board');
  const area = board.parentElement;
  const unit = Math.min(area.clientHeight / gridDims.rows, area.clientWidth / gridDims.cols);
  board.classList.toggle('dense', unit >= 16 && unit < 30);
  board.classList.toggle('tight', unit < 16);
}

function buildGrid() {
  const board = document.getElementById('board');
  const { cols, rows } = gridSizeForDeck(currentDeck);
  gridDims = { cols, rows };
  board.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  // No row floor: every pad must fit the window without scrolling, so tall
  // decks compress their rows instead of overflowing the board-area.
  board.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
  applyBoardDensity();
  board.innerHTML = '';
  // Records with an index beyond the visible grid are NOT deleted — they stay
  // in storage and reappear if the deck is grown again.
  for (let i = 0; i < cols * rows; i++) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.dataset.index = i;

    cell.addEventListener('click', () => activateCell(i));

    cell.addEventListener('contextmenu', e => {
      e.preventDefault();
      showCellContextMenu(e.clientX, e.clientY, i, buttons.get(i) ? 'assigned' : 'empty');
    });

    cell.draggable = true;
    cell.addEventListener('dragstart', e => {
      if (editLocked) { e.preventDefault(); return; }
      dragSrcIndex = i;
      e.dataTransfer.effectAllowed = 'move';
      requestAnimationFrame(() => cell.classList.add('dragging'));
    });
    cell.addEventListener('dragend', () => { cell.classList.remove('dragging'); clearDragOverCells(); dragSrcIndex = null; });
    cell.addEventListener('dragover', e => {
      if (editLocked || dragSrcIndex === null || dragSrcIndex === i) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (!cell.classList.contains('drag-over')) { clearDragOverCells(); cell.classList.add('drag-over'); }
    });
    cell.addEventListener('dragleave', e => { if (!cell.contains(e.relatedTarget)) cell.classList.remove('drag-over'); });
    cell.addEventListener('drop', async e => {
      if (editLocked || dragSrcIndex === null) return;
      e.preventDefault();
      const src = dragSrcIndex; dragSrcIndex = null; clearDragOverCells();
      if (src !== i) await swapButtons(src, i);
    });

    board.appendChild(cell);
    updateCellDisplay(i);

    // Restore the playing highlight after a rebuild (e.g. deck switch). The
    // storageDeck match keeps it correct for add-on buttons shared across decks.
    if (active && !active.paused && active.index === i && SB_API.getStorageDeck(i) === active.storageDeck) {
      cell.classList.add('playing');
    }
  }
}

// Fire a pad exactly as clicking it does. The single entry point for local
// clicks and for remote presses, so the two can never drift apart.
function activateCell(index) {
  const record = buttons.get(index);
  if (!record) return;
  if (record.mediaId) playCell(index);
  else if (record.companion) { triggerCompanion(record.companion); SB_API.emit('cell:play', { index, record, hasAudio: false }); }
  SB_API.emit('cell:click', { index, record });
}

// ── Cell context menu ──────────────────────────────────────────────────────
const cellContextMenu = document.getElementById('cellContextMenu');
let ccmTargetIndex = null;

function showCellContextMenu(x, y, index, mode = 'empty') {
  ccmTargetIndex = index;
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
  show('ccmEdit',       mode === 'assigned');
  show('ccmAddToQueue', mode === 'assigned');
  show('ccmClear',      mode === 'assigned');
  show('ccmAddFile',    mode === 'empty');
  cellContextMenu.querySelectorAll('.sb-addon-ctx').forEach(item => {
    const m = item.dataset.mode || 'both';
    item.style.display = (m === 'both' || m === mode) ? '' : 'none';
  });
  cellContextMenu.classList.add('open');
  const menuW = 160, menuH = 140;
  cellContextMenu.style.left = Math.min(x, window.innerWidth  - menuW - 8) + 'px';
  cellContextMenu.style.top  = Math.min(y, window.innerHeight - menuH - 8) + 'px';
}
function hideCellContextMenu() { cellContextMenu.classList.remove('open'); ccmTargetIndex = null; }

document.getElementById('ccmEdit').addEventListener('click', () => { const i = ccmTargetIndex; hideCellContextMenu(); openModal(i); });
document.getElementById('ccmAddToQueue').addEventListener('click', () => {
  const i = ccmTargetIndex; hideCellContextMenu();
  if (buttons.get(i)) { queue.push(i); updateQueueDisplay(); }
});
document.getElementById('ccmClear').addEventListener('click', async () => {
  const i = ccmTargetIndex; hideCellContextMenu();
  if (active && active.index === i) fadeOutActive();
  await dbDelete(SB_API.getStorageDeck(i), i);
  buttons.delete(i); bufferCache.delete(i);
  queue = queue.filter(q => q !== i); updateQueueDisplay();
  updateCellDisplay(i);
});
document.getElementById('ccmAddFile').addEventListener('click', () => { const i = ccmTargetIndex; hideCellContextMenu(); openModal(i, 'file'); });
document.addEventListener('click', e => { if (!cellContextMenu.contains(e.target)) hideCellContextMenu(); });

// ── Button-properties modal ────────────────────────────────────────────────
const backdrop       = document.getElementById('modalBackdrop');
const modalTitle     = document.getElementById('modalTitle');
const inputName      = document.getElementById('inputName');
const inputCompanion = document.getElementById('inputCompanion');
const inputMedia     = document.getElementById('inputMedia');
const inputOverlay   = document.getElementById('inputOverlay');
const btnSave        = document.getElementById('btnSave');
const btnClear       = document.getElementById('btnClear');
const btnCancel      = document.getElementById('btnCancel');
// Last value the Name field was autofilled with from a track. Autofill only
// ever replaces an empty name or this value — never a user-typed name.
let modalNameAutofill = null;

async function openModal(index, mode = 'full') {
  modalTargetIndex = index;
  await loadMediaItems();

  const record = buttons.get(index);
  inputName.value = record?.name || '';
  inputCompanion.value = record?.companion || '';
  inputCompanion.classList.remove('invalid');

  inputMedia.innerHTML = `<option value="">${t('field_none')}</option>`;
  mediaItems.forEach(item => {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = item.name;
    if (record?.mediaId === item.id) opt.selected = true;
    inputMedia.appendChild(opt);
  });
  if (inputOverlay) inputOverlay.checked = !!record?.overlay;

  // If the saved name matches the assigned track's name, treat it as an
  // autofill so switching tracks keeps the name in sync.
  const assigned = mediaItems.find(m => m.id === record?.mediaId);
  modalNameAutofill = (assigned && record?.name === assigned.name.trim()) ? assigned.name.trim() : null;

  modalTitle.textContent = mode === 'file' ? t('modal_add_file') : t('modal_btn_props');
  btnClear.style.display = mode === 'file' ? 'none' : '';

  SB_API.emit('modal:open', { index, mode, record });
  backdrop.classList.add('open');
  inputName.focus();
}

function closeModal() { backdrop.classList.remove('open'); modalTargetIndex = null; }

inputCompanion.addEventListener('input', () => {
  const val = inputCompanion.value.trim();
  inputCompanion.classList.toggle('invalid', !(val === '' || /^\d+\/\d+\/\d+$/.test(val)));
});

inputMedia.addEventListener('change', () => {
  const current = inputName.value.trim();
  if (current !== '' && current !== modalNameAutofill) return;
  const track = mediaItems.find(m => m.id === inputMedia.value);
  modalNameAutofill = track ? track.name.trim() : null;
  inputName.value = modalNameAutofill || '';
});

btnSave.addEventListener('click', async () => {
  const companion = inputCompanion.value.trim();
  if (companion !== '' && !/^\d+\/\d+\/\d+$/.test(companion)) {
    inputCompanion.classList.add('invalid'); inputCompanion.focus(); return;
  }
  const index = modalTargetIndex;
  const existing = buttons.get(index) || {};
  const mediaId = inputMedia.value || null;
  if ((existing.mediaId || null) !== mediaId) bufferCache.delete(index);

  const record = {
    index,
    name:      inputName.value.trim(),
    companion,
    mediaId,
    fileName:  mediaId ? (mediaItems.find(m => m.id === mediaId)?.name || null) : null,
    overlay:   !!(inputOverlay && inputOverlay.checked),
  };
  // Add-ons contribute extra fields by mutating record.
  SB_API.emit('modal:save', { index, existing, record });
  // Resolve the storage deck AFTER add-ons annotate the record — an add-on may
  // route the button to a different storage deck based on a field it just set.
  record.deck = SB_API.getStorageDeck(index, record);
  // If the storage deck moved, drop the old entry so it isn't orphaned.
  if (existing.deck !== undefined && existing.deck !== record.deck) await dbDelete(existing.deck, index);

  await dbPut(record);
  buttons.set(index, record);
  if (active && active.index === index) { active.record = record; active.storageDeck = record.deck; }
  updateCellDisplay(index);
  closeModal();
});

btnClear.addEventListener('click', async () => {
  const index = modalTargetIndex;
  if (active && active.index === index) fadeOutActive();
  SB_API.emit('modal:clear', { index });
  await dbDelete(SB_API.getStorageDeck(index), index);
  buttons.delete(index); bufferCache.delete(index);
  updateCellDisplay(index);
  closeModal();
});

btnCancel.addEventListener('click', closeModal);
backdrop.addEventListener('click', e => { if (e.target === backdrop) closeModal(); });

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (backdrop.classList.contains('open'))      closeModal();
  if (decksBackdrop.classList.contains('open')) closeDecksModal();
  if (ipBackdrop.classList.contains('open'))    closeIpModal();
  document.getElementById('addonsBackdrop')?.classList.contains('open')   && closeAddonsModal();
  document.getElementById('languageBackdrop')?.classList.contains('open') && closeLanguageModal();
  document.getElementById('prefsBackdrop')?.classList.contains('open')    && closePrefsModal();
  document.getElementById('mediaBackdrop')?.classList.contains('open')    && closeMediaModal();
  document.getElementById('whatsNewBackdrop')?.classList.contains('open') && closeWhatsNewModal();
  document.getElementById('webrtcOutBackdrop')?.classList.contains('open') && closeWoModal();
});

// ── Transport ──────────────────────────────────────────────────────────────
btnTbStop.addEventListener('click', () => { stopImmediate(); SB_API.emit('transport:stop', {}); });
btnTbFadeOut.addEventListener('click', () => { if (active) fadeOutActive(); SB_API.emit('transport:fadeout', {}); });
btnTbPause.addEventListener('click', pauseResume);

// ── Companion trigger ──────────────────────────────────────────────────────
function companionApi(path) {
  const ip = localStorage.getItem('companionIp');
  return ip ? `http://${ip}:8000/api/${path}` : null;
}

function triggerCompanion(companion) {
  const url = companionApi(`location/${companion}/press`);
  if (url) fetch(url, { method: 'POST' }).catch(() => {});
}

// ── Companion status variables ─────────────────────────────────────────────
// Board status mirrored into Companion custom variables, so a surface button
// can show what is playing without anyone looking at this screen. Same HTTP
// API as a trigger, different endpoint:
//     POST /api/custom-variable/<name>/value?value=<value>
// Written one variable per request (that is the shape of the API), so every
// value is cached and only re-sent when it actually changes — a 1 Hz tick
// while a track runs then costs three small requests a second, not eight.
const CV_KEY    = 'sbCompanionVars';
const CV_PREFIX = 'sbz_';
const CV_PUSH_DEBOUNCE = 80;    // collapse the burst of calls one transport change makes

// Suffix order here is the order the Companion IP modal lists them in.
const CV_VARS = [
  { name: 'current_track',   label: 'cv_current_track'   },
  { name: 'next_track',      label: 'cv_next_track'      },
  { name: 'elapsed',         label: 'cv_elapsed'         },
  { name: 'remaining',       label: 'cv_remaining'       },
  { name: 'remaining_queue', label: 'cv_remaining_queue' },
  { name: 'status',          label: 'cv_status'          },
  { name: 'tracks_queued',   label: 'cv_tracks_queued'   },
  { name: 'volume',          label: 'cv_volume'          },
];

let cvEnabled = localStorage.getItem(CV_KEY) === '1';
const cvLast  = new Map();    // suffix → last value sent, so unchanged values cost nothing
let cvTicker  = null;
let cvTimer   = null;

// MM:SS, growing to H:MM:SS only when it has to — a Companion button is small.
function cvClock(seconds) {
  const s  = Math.max(0, Math.round(Number(seconds) || 0));
  const h  = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function cvVolume() { return String(Math.round(outputVolume * 100)); }

// Nothing playing, nothing queued. Used when the feature is switched off and
// when the page goes away, so a surface is never left frozen mid-track.
function cvIdleSnapshot() {
  return {
    current_track: '', next_track: '',
    elapsed: cvClock(0), remaining: cvClock(0), remaining_queue: cvClock(0),
    status: 'stopped', tracks_queued: '0', volume: cvVolume(),
  };
}

function cvSnapshot() {
  const items = queue.map(queueItemInfo);
  const qDur  = items.reduce((sum, x) => sum + x.dur, 0);
  const rem   = active ? Math.max(0, activeRemaining()) : 0;
  return {
    current_track:   active ? activeDisplayName() : '',
    next_track:      items.length ? items[0].name : '',
    elapsed:         cvClock(active ? active.buffer.duration - rem : 0),
    remaining:       cvClock(rem),
    // Time until the board falls silent — what is left of the current track
    // plus everything queued behind it. Matches the phone remote's queue clock.
    remaining_queue: cvClock(qDur + rem),
    status:          active ? (active.paused ? 'paused' : 'playing') : 'stopped',
    tracks_queued:   String(items.length),
    volume:          cvVolume(),
  };
}

function cvSend(name, value) {
  const url = companionApi(`custom-variable/${CV_PREFIX}${name}/value?value=${encodeURIComponent(value)}`);
  if (url) fetch(url, { method: 'POST' }).catch(() => {});
}

function cvFlush(snapshot, { force = false } = {}) {
  if (!cvEnabled || !localStorage.getItem('companionIp')) return;
  for (const { name } of CV_VARS) {
    const value = snapshot[name];
    if (!force && cvLast.get(name) === value) continue;
    cvLast.set(name, value);
    cvSend(name, value);
  }
}

function cvPush() {
  if (!cvEnabled) return;
  clearTimeout(cvTimer);
  cvTimer = setTimeout(() => cvFlush(cvSnapshot()), CV_PUSH_DEBOUNCE);
}

// Only the running clocks need a heartbeat; everything else changes on an event.
function cvSyncTicker() {
  const want = cvEnabled && !!active && !active.paused;
  if (want && !cvTicker) cvTicker = setInterval(() => cvFlush(cvSnapshot()), 1000);
  else if (!want && cvTicker) { clearInterval(cvTicker); cvTicker = null; }
}

// Called from updateButtonStates() — the one place every transport change lands.
function cvOnTransport() { cvSyncTicker(); cvPush(); }

function setCompanionVars(on) {
  const was = cvEnabled;
  cvEnabled = !!on;
  if (cvEnabled) localStorage.setItem(CV_KEY, '1'); else localStorage.removeItem(CV_KEY);
  clearTimeout(cvTimer);
  cvSyncTicker();
  if (cvEnabled) {
    // Companion has no idea what it missed (or which address it missed it at) —
    // send the lot, not just the diff.
    cvLast.clear();
    cvFlush(cvSnapshot(), { force: true });
  } else if (was) {
    cvEnabled = true;                                   // one last write, then stop
    cvFlush(cvIdleSnapshot(), { force: true });
    cvEnabled = false;
    cvLast.clear();
  }
}

// Closing the tab leaves the variables wherever they stopped, which reads as
// "still playing" on the surface. sendBeacon survives the teardown that a
// fetch() started here would not.
window.addEventListener('pagehide', () => {
  if (!cvEnabled) return;
  const idle = cvIdleSnapshot();
  for (const { name } of CV_VARS) {
    const url = companionApi(`custom-variable/${CV_PREFIX}${name}/value?value=${encodeURIComponent(idle[name])}`);
    if (url) try { navigator.sendBeacon(url); } catch (_) {}
  }
});

// …and undo that if the page comes back out of the bfcache still running.
window.addEventListener('pageshow', e => {
  if (!e.persisted || !cvEnabled) return;
  cvLast.clear();
  cvFlush(cvSnapshot(), { force: true });
  cvSyncTicker();
});

// ── Settings dropdown ──────────────────────────────────────────────────────
const settingsBtn      = document.getElementById('settingsBtn');
const settingsDropdown = document.getElementById('settingsDropdown');

function closeAllTopbarMenus() {
  settingsDropdown.classList.remove('open');
  settingsBtn.classList.remove('active');
  settingsBtn.setAttribute('aria-expanded', false);
  document.getElementById('quickPlayPanel')?.classList.remove('open');
  document.getElementById('quickPlayBtn')?.classList.remove('active');
  SB_API.emit('topbar:closeall', {});
}

settingsBtn.addEventListener('click', e => {
  e.stopPropagation();
  const opening = !settingsDropdown.classList.contains('open');
  closeAllTopbarMenus();
  if (opening) {
    settingsDropdown.classList.add('open');
    settingsBtn.classList.add('active');
    settingsBtn.setAttribute('aria-expanded', true);
  }
});
document.addEventListener('click', closeAllTopbarMenus);

document.getElementById('menuSetIp').addEventListener('click', () => { closeAllTopbarMenus(); openIpModal(); });

// ── Deck configuration ─────────────────────────────────────────────────────
const DEFAULT_DECKS = [{ type: 'deck', name: 'Deck 1' }];

function loadDecks() {
  try { const s = localStorage.getItem('sbDecks'); return s ? JSON.parse(s) : DEFAULT_DECKS.map(d => ({ ...d })); }
  catch { return DEFAULT_DECKS.map(d => ({ ...d })); }
}
function saveDecks(list) { localStorage.setItem('sbDecks', JSON.stringify(list)); }

let deckConfig = loadDecks();

function buildDeckSelect() {
  const select = document.getElementById('deckSelect');
  const prev = select.value || currentDeck;
  select.innerHTML = '';

  let group = null;
  const appendOption = (value, text) => {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = text;
    (group || select).appendChild(opt);
  };
  const beginGroup = name => { group = document.createElement('optgroup'); group.label = name; select.appendChild(group); };
  const endGroup   = () => { group = null; };

  deckConfig.forEach(item => {
    if (item.type === 'category') beginGroup(item.name);
    else if (item.type === 'deck') appendOption(deckValue(item.name), item.name);
  });

  // Add-ons append their own decks here.
  endGroup();
  SB_API.emit('deck:build', { select, appendOption, beginGroup, endGroup });

  if (Array.from(select.options).some(o => o.value === prev)) select.value = prev;
}

// A read-only button map for an arbitrary deck: the live map when it is the
// current deck, otherwise straight from storage plus whatever add-ons
// contribute for that deck via 'deck:peek'. Never touches app state.
async function peekDeckButtons(deck) {
  if (deck === currentDeck) return buttons;
  const map = new Map();
  for (const r of await dbGetAllForDeck(deck)) map.set(r.index, r);
  await SB_API.emitAsync('deck:peek', { deck, buttons: map });
  return map;
}

async function loadDeckButtons(deck) {
  buttons.clear();
  bufferCache.clear();
  const records = await dbGetAllForDeck(deck);
  for (const r of records) buttons.set(r.index, r);
  await SB_API.emitAsync('deck:load', { deck, buttons });
}

// ── Decks modal ────────────────────────────────────────────────────────────
const decksBackdrop  = document.getElementById('decksBackdrop');
const decksListEl    = document.getElementById('decksList');
let deckDragSrc = null;

function clearDeckDragOver() {
  decksListEl.querySelectorAll('.drag-over-top, .drag-over-bottom').forEach(r => r.classList.remove('drag-over-top', 'drag-over-bottom'));
}

function createDeckConfigRow(item) {
  const row = document.createElement('div');
  row.className = 'deck-config-row deck-config-row--' + item.type;
  row.draggable = true;
  row.dataset.type = item.type;

  const handle = document.createElement('span');
  handle.className = 'deck-row-handle';
  handle.textContent = '⠿';
  handle.title = t('deck_row_handle_title');
  row.appendChild(handle);

  const badge = document.createElement('span');
  badge.className = 'deck-row-badge deck-row-badge--' + item.type;
  badge.textContent = item.type === 'category' ? t('deck_badge_cat') : t('deck_badge_deck');
  row.appendChild(badge);

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'deck-row-input';
  input.value = item.name || '';
  input.placeholder = item.type === 'category' ? t('deck_cat_placeholder') : t('deck_deck_placeholder');
  row.appendChild(input);

  if (item.type === 'deck') {
    const size = document.createElement('span');
    size.className = 'deck-row-size';
    const mkDim = (cls, val, def, title) => {
      const n = document.createElement('input');
      n.type = 'number';
      n.min = '1';
      n.max = String(GRID_MAX);
      n.className = cls;
      n.value = clampGridDim(val, def);
      n.dataset.prev = n.value;
      n.title = title;
      // Re-clamp on every edit (change fires on blur, so also just before
      // Save): an emptied or junk field snaps back to its last good value
      // instead of silently resetting the deck to the default size.
      n.addEventListener('change', () => {
        n.value = clampGridDim(n.value, Number(n.dataset.prev));
        n.dataset.prev = n.value;
      });
      return n;
    };
    size.appendChild(mkDim('deck-row-cols', item.cols, COLS, t('deck_cols_title')));
    const x = document.createElement('span');
    x.className = 'deck-row-size-x';
    x.textContent = '×';
    size.appendChild(x);
    size.appendChild(mkDim('deck-row-rows', item.rows, ROWS, t('deck_rows_title')));
    row.appendChild(size);
  }

  const rm = document.createElement('button');
  rm.className = 'deck-row-remove';
  rm.textContent = '×';
  rm.type = 'button';
  rm.addEventListener('click', () => row.remove());
  row.appendChild(rm);

  row.addEventListener('dragstart', e => { deckDragSrc = row; e.dataTransfer.effectAllowed = 'move'; requestAnimationFrame(() => row.classList.add('dragging')); });
  row.addEventListener('dragend', () => { row.classList.remove('dragging'); clearDeckDragOver(); deckDragSrc = null; });
  row.addEventListener('dragover', e => {
    e.preventDefault();
    if (row === deckDragSrc) return;
    clearDeckDragOver();
    const mid = row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
    row.classList.add(e.clientY < mid ? 'drag-over-top' : 'drag-over-bottom');
  });
  row.addEventListener('dragleave', e => { if (!row.contains(e.relatedTarget)) row.classList.remove('drag-over-top', 'drag-over-bottom'); });
  row.addEventListener('drop', e => {
    e.preventDefault();
    if (!deckDragSrc || row === deckDragSrc) return;
    clearDeckDragOver();
    const mid = row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
    if (e.clientY < mid) decksListEl.insertBefore(deckDragSrc, row);
    else decksListEl.insertBefore(deckDragSrc, row.nextSibling);
  });
  return row;
}

function openDecksModal() {
  decksListEl.innerHTML = '';
  deckConfig.forEach(item => {
    if (item.type === 'deck' || item.type === 'category') decksListEl.appendChild(createDeckConfigRow(item));
  });
  decksBackdrop.classList.add('open');
}
function closeDecksModal() { decksBackdrop.classList.remove('open'); }

document.getElementById('decksAddCategory').addEventListener('click', () => {
  const row = createDeckConfigRow({ type: 'category', name: '' });
  decksListEl.appendChild(row); row.querySelector('.deck-row-input')?.focus();
});
document.getElementById('decksAddDeck').addEventListener('click', () => {
  const row = createDeckConfigRow({ type: 'deck', name: '' });
  decksListEl.appendChild(row); row.querySelector('.deck-row-input')?.focus();
});
document.getElementById('btnDecksSave').addEventListener('click', () => {
  const rows = decksListEl.querySelectorAll('.deck-config-row');
  deckConfig = Array.from(rows).map(row => {
    const type = row.dataset.type;
    const name = row.querySelector('.deck-row-input')?.value.trim() || '';
    if (!name) return null;
    const entry = { type, name };
    if (type === 'deck') {
      entry.cols = clampGridDim(row.querySelector('.deck-row-cols')?.value, COLS);
      entry.rows = clampGridDim(row.querySelector('.deck-row-rows')?.value, ROWS);
    }
    return entry;
  }).filter(Boolean);
  saveDecks(deckConfig);
  buildDeckSelect();
  const sel = document.getElementById('deckSelect');
  if (!Array.from(sel.options).some(o => o.value === currentDeck)) {
    const first = sel.options[0]?.value;
    if (first) switchDeck(first);
  } else {
    buildGrid();   // the current deck's grid size may have changed
  }
  closeDecksModal();
});
document.getElementById('btnDecksCancel').addEventListener('click', closeDecksModal);
decksBackdrop.addEventListener('click', e => { if (e.target === decksBackdrop) closeDecksModal(); });
document.getElementById('menuDecks').addEventListener('click', () => { closeAllTopbarMenus(); openDecksModal(); });

// ── Deck navigation ────────────────────────────────────────────────────────
const deckSideBtnEl = document.getElementById('deckSideBtn');
const lockBtnEl     = document.getElementById('lockBtn');
const PLAY_ICON   = `<svg width="10" height="12" viewBox="0 0 10 12" fill="currentColor"><polygon points="0,0 10,6 0,12"/></svg>`;
const LOCK_ICON   = `<svg width="12" height="14" viewBox="0 0 12 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="6.5" width="10" height="7" rx="1.5" fill="currentColor" stroke="none"/><path d="M3.5 6.5V4a2.5 2.5 0 0 1 5 0v2.5"/></svg>`;
const UNLOCK_ICON = `<svg width="12" height="14" viewBox="0 0 12 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="6.5" width="10" height="7" rx="1.5" fill="currentColor" stroke="none"/><path d="M3.5 6.5V4a2.5 2.5 0 0 1 5 0" opacity="0.3"/></svg>`;

function setEditLock(locked) {
  editLocked = locked;
  document.getElementById('board').classList.toggle('unlocked', !locked);
  lockBtnEl.classList.toggle('unlocked', !locked);
  lockBtnEl.innerHTML = locked ? LOCK_ICON : UNLOCK_ICON;
  lockBtnEl.title = locked ? t('lock_btn_title') : t('unlock_btn_title');
}
lockBtnEl.addEventListener('click', () => setEditLock(!editLocked));

function clearDragOverCells() { document.querySelectorAll('.cell.drag-over').forEach(c => c.classList.remove('drag-over')); }

async function swapButtons(srcIdx, tgtIdx) {
  const srcRec = buttons.get(srcIdx) || null;
  const tgtRec = buttons.get(tgtIdx) || null;
  if (srcRec) await dbDelete(srcRec.deck, srcIdx);
  if (tgtRec) await dbDelete(tgtRec.deck, tgtIdx);
  if (srcRec) { const r = { ...srcRec, deck: SB_API.getStorageDeck(tgtIdx), index: tgtIdx }; await dbPut(r); buttons.set(tgtIdx, r); }
  else buttons.delete(tgtIdx);
  if (tgtRec) { const r = { ...tgtRec, deck: SB_API.getStorageDeck(srcIdx), index: srcIdx }; await dbPut(r); buttons.set(srcIdx, r); }
  else buttons.delete(srcIdx);
  bufferCache.delete(srcIdx); bufferCache.delete(tgtIdx);
  updateCellDisplay(srcIdx); updateCellDisplay(tgtIdx);
}

function updateDeckSideButton(deck) {
  if (SB_API._deckSideButton && SB_API._deckSideButton(deck, { el: deckSideBtnEl, PLAY_ICON })) return;
  const cfg = window.SOUNDBOARD_CONFIG?.deckSideButtons?.[deck];
  if (cfg) {
    deckSideBtnEl.innerHTML = PLAY_ICON;
    deckSideBtnEl.title = cfg.label || '';
    deckSideBtnEl.classList.add('visible');
    deckSideBtnEl._companion = cfg.companion;
  } else {
    deckSideBtnEl.classList.remove('visible');
    deckSideBtnEl._companion = '';
  }
}
deckSideBtnEl.addEventListener('click', () => { if (deckSideBtnEl._companion) triggerCompanion(deckSideBtnEl._companion); });

async function switchDeck(deck) {
  const previousDeck = currentDeck;
  currentDeck = deck;
  // Playback intentionally continues across deck switches; only the queue
  // resets (queued button indices are relative to the deck they came from).
  queue = [];
  updateQueueDisplay();
  SB_API.emit('deck:switch', { deck, previousDeck });
  const deckCompanion = window.SOUNDBOARD_CONFIG?.deckCompanions?.[deck];
  if (deckCompanion) triggerCompanion(deckCompanion);
  updateDeckSideButton(deck);
  await loadDeckButtons(deck);
  buildGrid();
  rcPushState();
}

// ── Quick Play panel ───────────────────────────────────────────────────────
const quickPlayBtn   = document.getElementById('quickPlayBtn');
const quickPlayPanel = document.getElementById('quickPlayPanel');

function buildQuickPlayPanel() {
  quickPlayPanel.innerHTML = '';
  if (!mediaItems.length) {
    const empty = document.createElement('div');
    empty.className = 'qp-empty';
    empty.textContent = t('qp_empty');
    quickPlayPanel.appendChild(empty);
    return;
  }
  mediaItems.forEach(item => {
    const isPlaying = active?.index === -1 && active?.mediaId === item.id;
    const row = document.createElement('div');
    row.className = 'qp-item' + (isPlaying ? ' playing' : '');
    row.title = t('qp_item_title');
    const name = document.createElement('span');
    name.className = 'qp-item-name';
    name.textContent = item.name;
    row.appendChild(name);
    row.addEventListener('click', () => { playMediaDirect({ mediaId: item.id, name: item.name }); buildQuickPlayPanel(); });
    row.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); queue.push({ mediaId: item.id, name: item.name }); updateQueueDisplay(); });
    quickPlayPanel.appendChild(row);
  });
}

quickPlayBtn.addEventListener('click', e => {
  e.stopPropagation();
  const opening = !quickPlayPanel.classList.contains('open');
  closeAllTopbarMenus();
  if (opening) { buildQuickPlayPanel(); quickPlayPanel.classList.add('open'); quickPlayBtn.classList.add('active'); }
});
quickPlayPanel.addEventListener('click', e => e.stopPropagation());

// ── Session ────────────────────────────────────────────────────────────────
// Tracks which pads have been fired since "Start Session" so the operator can
// see at a glance what already went out. Marks are keyed by storage deck +
// index (so they follow the button across deck switches) and persisted, so an
// accidental mid-show reload doesn't lose them. Ending the session unmarks all.
const SESSION_KEY = 'sbSession';
let sessionActive = false;
let sessionPlayed = new Set();          // entries: '<storageDeck>::<index>'
try {
  const savedSession = JSON.parse(localStorage.getItem(SESSION_KEY));
  if (savedSession?.active) { sessionActive = true; sessionPlayed = new Set(savedSession.played || []); }
} catch (_) {}

function saveSession() {
  if (sessionActive) localStorage.setItem(SESSION_KEY, JSON.stringify({ active: true, played: [...sessionPlayed] }));
  else localStorage.removeItem(SESSION_KEY);
}
function sessionKeyFor(index, record) {
  return (record?.deck ?? SB_API.getStorageDeck(index, record)) + '::' + index;
}
function sessionHas(index, record) {
  return sessionActive && sessionPlayed.has(sessionKeyFor(index, record));
}

const sessionBtn = document.getElementById('sessionBtn');
function updateSessionBtn() {
  sessionBtn.textContent = t(sessionActive ? 'nav_session_end' : 'nav_session_start');
  sessionBtn.title       = t(sessionActive ? 'session_end_title' : 'session_start_title');
  sessionBtn.classList.toggle('session-on', sessionActive);
}
// Single entry point for the topbar button and for a phone remote, so the two
// can't drift apart.
function setSessionActive(on) {
  sessionActive = !!on;
  sessionPlayed.clear();                // start fresh; end = unmark everything
  saveSession();
  document.querySelectorAll('#board .cell.session-played').forEach(c => c.classList.remove('session-played'));
  updateSessionBtn();
  rcPushState();
}
sessionBtn.addEventListener('click', () => setSessionActive(!sessionActive));
updateSessionBtn();

// Every play path — audio, overlay, companion-only, queue — emits 'cell:play'.
SB_API.on('cell:play', ({ index, record }) => {
  if (!sessionActive || !(index >= 0)) return;
  const key = sessionKeyFor(index, record);
  if (sessionPlayed.has(key)) return;
  sessionPlayed.add(key);
  saveSession();
  cellEl(index)?.classList.add('session-played');
  rcPushState();
});

// ── Companion IP modal ─────────────────────────────────────────────────────
const ipBackdrop = document.getElementById('ipBackdrop');
const inputIp    = document.getElementById('inputIp');
const inputCvOn  = document.getElementById('inputCompanionVars');

// The list of variable names doubles as the reference the operator copies into
// Companion, so it is generated from CV_VARS rather than written out in HTML —
// one place defines the names.
function renderCvVarList() {
  const host = document.getElementById('cvVarList');
  if (!host) return;
  host.innerHTML = '';
  CV_VARS.forEach(v => {
    const row = document.createElement('div');
    row.className = 'cv-var';
    const code = document.createElement('code');
    code.textContent = `$(custom:${CV_PREFIX}${v.name})`;
    const desc = document.createElement('span');
    desc.textContent = t(v.label);
    row.appendChild(code); row.appendChild(desc);
    host.appendChild(row);
  });
}

function openIpModal()  {
  inputIp.value = localStorage.getItem('companionIp') || '';
  if (inputCvOn) inputCvOn.checked = cvEnabled;
  renderCvVarList();
  ipBackdrop.classList.add('open'); inputIp.focus(); inputIp.select();
}
function closeIpModal() { ipBackdrop.classList.remove('open'); }
document.getElementById('btnIpSave').addEventListener('click', () => {
  const val = inputIp.value.trim();
  if (val) localStorage.setItem('companionIp', val); else localStorage.removeItem('companionIp');
  // After the IP, so a first-time setup writes to the address just entered.
  setCompanionVars(inputCvOn ? inputCvOn.checked : cvEnabled);
  closeIpModal();
});
document.getElementById('btnIpCancel').addEventListener('click', closeIpModal);
ipBackdrop.addEventListener('click', e => { if (e.target === ipBackdrop) closeIpModal(); });

// ── Relay link (WebRTC Output + Remote Control) ────────────────────────────
// One WebSocket to the relay, shared by two independent features that key off
// the same session ID:
//   • WebRTC Output streams the master bus to listener pages at
//     <relay>/stream/<session id>. Only signaling crosses the relay — the
//     audio is a direct peer-to-peer connection (LAN when possible).
//   • Remote Control serves phone remotes at <relay>/mobile/<session id>.
//     Those messages really do relay, but they are tiny JSON.
// The link runs whenever either feature is on. SOUNDBOARD_CONFIG.streamRelay
// overrides the relay origin so a file:// copy can still reach a hosted relay.
const WO_KEY  = 'sbWebrtcOut';
const RC_KEY  = 'sbRemote';
const WO_STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }];
let woCfg = (() => { try { return JSON.parse(localStorage.getItem(WO_KEY)) || {}; } catch { return {}; } })();
let rcCfg = (() => { try { return JSON.parse(localStorage.getItem(RC_KEY)) || {}; } catch { return {}; } })();
let woSocket = null, woStreamDest = null, woRetry = null, woPingTimer = null;
let woBackoff = 500, woStopped = true, woReplaced = false;
const woPeers = new Map();
const rcPeers = new Set();
let rcTicker = null, rcStateTimer = null, rcPadsTimer = null;

function woRelayOrigin() {
  const cfg = (window.SOUNDBOARD_CONFIG?.streamRelay || '').trim().replace(/\/+$/, '');
  if (cfg) return cfg;
  return /^https?:$/.test(location.protocol) ? location.origin : null;
}
function woCleanSession(s) { return (s || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64); }

// The link is worth holding open if either feature wants it.
function linkWanted() { return !!woCleanSession(woCfg.session) && (!!woCfg.enabled || !!rcCfg.enabled); }

// Opus defaults to mono at voice bitrate; force full-band stereo. Parse the
// parameter list properly — substring checks confuse 'sprop-stereo=1' with
// 'stereo=1' and skip lines that still need fixing.
function woStereoSdp(sdp) {
  return sdp.replace(/a=fmtp:(\d+) ([^\r\n]*)/g, (m, pt, params) => {
    if (!params.includes('useinbandfec')) return m;   // only Opus lines
    const kv = {};
    params.split(';').forEach(p => {
      const i = p.indexOf('=');
      const k = (i < 0 ? p : p.slice(0, i)).trim();
      if (k) kv[k] = i < 0 ? '' : p.slice(i + 1).trim();
    });
    kv['stereo'] = '1';
    kv['sprop-stereo'] = '1';
    kv['maxaveragebitrate'] = '256000';
    return `a=fmtp:${pt} ` + Object.keys(kv).map(k => (kv[k] === '' ? k : `${k}=${kv[k]}`)).join(';');
  });
}

function woSend(obj) { if (woSocket?.readyState === 1) woSocket.send(JSON.stringify(obj)); }

function woStart() {
  const origin = woRelayOrigin();
  const session = woCleanSession(woCfg.session);
  if (!origin || !session || !linkWanted()) return;
  woStopped = false;
  woReplaced = false;
  // Audio capture only when streaming is actually on — a remote-only link
  // must not build (or wake) an AudioContext the board never asked for.
  if (woCfg.enabled) {
    ensureAudioContext();
    if (audioCtx.state !== 'running') {
      // No user gesture yet (e.g. autostart at page load): the context is
      // suspended and the stream would carry silence. Arm on first interaction.
      const unlock = () => {
        document.removeEventListener('pointerdown', unlock, true);
        document.removeEventListener('keydown', unlock, true);
        audioCtx.resume().catch(() => {}).then(() => woUpdateStatus());
      };
      document.addEventListener('pointerdown', unlock, true);
      document.addEventListener('keydown', unlock, true);
    }
    if (!woStreamDest) {
      woStreamDest = audioCtx.createMediaStreamDestination();
      masterGain.connect(woStreamDest);
    }
  }
  woConnect(origin, session);
  clearInterval(woPingTimer);
  // The relay answers 'ping' without waking; keeps idle sockets alive.
  woPingTimer = setInterval(() => { if (woSocket?.readyState === 1) woSocket.send('ping'); }, 30000);
}

function woConnect(origin, session) {
  if (woStopped) return;
  clearTimeout(woRetry);
  try { woSocket?.close(); } catch (_e) {}
  const ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/api/rt/ws?session=${encodeURIComponent(session)}&role=player`);
  woSocket = ws;
  ws.onopen = () => { woBackoff = 500; woUpdateStatus(); rcUpdateStatus(); };
  ws.onmessage = async e => {
    let msg; try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.t === 'join') { if (msg.role === 'remote') rcJoin(msg.id); else woOffer(msg.id); }
    else if (msg.t === 'leave') { if (msg.role === 'remote') rcLeave(msg.id); else if (msg.role === 'listener') woSignalLeave(msg.id); }
    else if (msg.t === 'rc') rcHandle(msg.from, msg.d);
    else if (msg.t === 'answer') {
      const pc = woPeers.get(msg.from);
      if (pc) { try { await pc.setRemoteDescription(msg.d); } catch (_e) { woDrop(msg.from); } }
    } else if (msg.t === 'ice') {
      const pc = woPeers.get(msg.from);
      if (pc && msg.d) { try { await pc.addIceCandidate(msg.d); } catch (_e) {} }
    }
  };
  ws.onclose = e => {
    if (woSocket !== ws) return;
    if (e.code === 4000) {
      // Another player claimed this session id. Do NOT reconnect — that would
      // start an endless takeover fight between the two players.
      woStopped = true;
      woReplaced = true;
      clearInterval(woPingTimer);
      [...woPeers.keys()].forEach(woDrop);
      rcReset();
      return;
    }
    if (woStopped) return;
    // Remotes re-announce themselves when the link comes back; drop the stale
    // roster so the count can't drift upward across reconnects.
    rcReset();
    woUpdateStatus();
    woRetry = setTimeout(() => woConnect(origin, session), woBackoff);
    woBackoff = Math.min(woBackoff * 2, 8000);
  };
  ws.onerror = () => { try { ws.close(); } catch (_e) {} };
}

// A listener's *signaling* socket going away is not an audio event — the
// media path is P2P and may still be healthy (idle-timeout, Wi-Fi blip, relay
// redeploy). Only reap peers that are actually dead; onconnectionstatechange
// handles real failures.
function woSignalLeave(id) {
  const pc = woPeers.get(id);
  if (!pc) return;
  const st = pc.connectionState;
  if (st === 'connected' || st === 'connecting') { woUpdateStatus(); return; }
  woDrop(id);
}

async function woOffer(peerId) {
  if (!woCfg.enabled || !woStreamDest) return;   // remote-only link: nothing to stream
  // A player signaling reconnect re-announces listeners we may already be
  // streaming to. Their audio is P2P and unaffected — leave healthy peers
  // alone instead of forcing an audible renegotiation.
  const existing = woPeers.get(peerId);
  if (existing && (existing.connectionState === 'connected' || existing.connectionState === 'connecting')) {
    woUpdateStatus();
    return;
  }
  woDrop(peerId);
  const pc = new RTCPeerConnection({ iceServers: WO_STUN });
  woPeers.set(peerId, pc);
  woStreamDest.stream.getAudioTracks().forEach(tr => pc.addTrack(tr, woStreamDest.stream));
  pc.getSenders().forEach(sn => {
    try {
      const p = sn.getParameters();
      p.encodings = [{ maxBitrate: 256000 }];
      sn.setParameters(p).catch(() => {});
    } catch (_e) {}
  });
  pc.onicecandidate = e => { if (e.candidate) woSend({ t: 'ice', to: peerId, d: e.candidate }); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') woDrop(peerId);
    woUpdateStatus();
  };
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription({ type: 'offer', sdp: woStereoSdp(offer.sdp) });
    woSend({ t: 'offer', to: peerId, d: pc.localDescription });
    // Watchdog: a peer whose answer never lands stays 'new' forever and fires
    // no state-change event — reap it so dead entries can't accumulate.
    setTimeout(() => {
      if (woPeers.get(peerId) === pc && pc.connectionState === 'new') woDrop(peerId);
    }, 15000);
  } catch (e) {
    console.warn('WebRTC Output: offer failed', e);
    woDrop(peerId);
  }
}

function woDrop(id) {
  const pc = woPeers.get(id);
  if (pc) { try { pc.close(); } catch (_e) {} woPeers.delete(id); }
  woUpdateStatus();
}

function woStop() {
  woStopped = true;
  woReplaced = false;
  clearTimeout(woRetry);
  clearInterval(woPingTimer);
  const s = woSocket; woSocket = null;
  try { s?.close(); } catch (_e) {}
  [...woPeers.keys()].forEach(woDrop);
  rcReset();
  woUpdateStatus();
}

// ── WebRTC Output modal ────────────────────────────────────────────────────
const woBackdrop = document.getElementById('webrtcOutBackdrop');

function woUpdateStatus() {
  const el = document.getElementById('woStatus');
  if (!el) return;
  if (woReplaced) { el.textContent = t('wo_status_replaced'); return; }
  // The link may be up purely for Remote Control — that is not "streaming".
  if (woStopped || !woCfg.enabled) { el.textContent = t('wo_status_off'); return; }
  if (!woSocket || woSocket.readyState !== 1) { el.textContent = t('wo_status_connecting'); return; }
  if (audioCtx && audioCtx.state !== 'running') { el.textContent = t('wo_status_arm'); return; }
  const n = [...woPeers.values()].filter(pc => pc.connectionState === 'connected').length;
  el.textContent = n ? t('wo_status_listeners', { count: n }) : t('wo_status_waiting');
}

function woRefreshHint() {
  const el = document.getElementById('woHint');
  if (!el) return;
  const origin = woRelayOrigin();
  if (!origin) { el.textContent = t('wo_hint_no_relay'); return; }
  const s = woCleanSession(document.getElementById('woSession').value);
  el.textContent = s ? t('wo_hint_url', { url: `${origin}/stream/${s}` }) : t('wo_hint_pick');
}

function openWoModal() {
  document.getElementById('woEnable').checked = !!woCfg.enabled;
  document.getElementById('woSession').value = woCfg.session || '';
  woRefreshHint();
  woUpdateStatus();
  woBackdrop.classList.add('open');
}
function closeWoModal() { woBackdrop.classList.remove('open'); }

document.getElementById('woSession').addEventListener('input', woRefreshHint);
document.getElementById('btnWoSave').addEventListener('click', () => {
  const enabled = document.getElementById('woEnable').checked;
  const session = woCleanSession(document.getElementById('woSession').value);
  document.getElementById('woSession').value = session;   // echo back the cleaned value
  if (enabled && !session) {
    document.getElementById('woHint').textContent = t('wo_session_invalid');
    return;
  }
  const changed = !!woCfg.enabled !== enabled || (woCfg.session || '') !== session;
  woCfg = { enabled, session };
  localStorage.setItem(WO_KEY, JSON.stringify(woCfg));
  // Don't restart (and drop every listener) when nothing actually changed.
  if (changed || (linkWanted() && woStopped)) {
    woStop();
    woStart();
  }
  woUpdateStatus();
  closeWoModal();
});
document.getElementById('btnWoCancel').addEventListener('click', closeWoModal);
woBackdrop.addEventListener('click', e => { if (e.target === woBackdrop) closeWoModal(); });
document.getElementById('menuWebrtcOut').addEventListener('click', () => { closeAllTopbarMenus(); openWoModal(); });

// ── Remote Control ─────────────────────────────────────────────────────────
// A phone at <relay>/mobile/<session id> becomes a one-column remote for this
// board: every assigned pad of every deck, fired here exactly as a click
// would be (Companion presses included), plus a live now-playing / queue
// readout. Only JSON crosses the wire — the remote never handles audio.
//
// Pressing a pad on a deck the board is not showing switches the board to that
// deck first, so what happens locally is indistinguishable from a local click.
const RC_PADS_PER_MSG = 120;   // keeps every push far under the relay's 64 KB cap

function rcSend(to, d) { woSend({ t: 'rcs', to, d }); }
function rcLive()      { return !!rcCfg.enabled && rcPeers.size > 0; }

function rcReset() {
  rcPeers.clear();
  clearInterval(rcTicker); rcTicker = null;
  clearTimeout(rcStateTimer); rcStateTimer = null;
  clearTimeout(rcPadsTimer); rcPadsTimer = null;
  rcUpdateStatus();
}

function rcJoin(id) {
  if (!rcCfg.enabled) { rcSend(id, { k: 'denied' }); return; }
  rcPeers.add(id);
  rcSendDecks(id);
  rcSendState(id);
  rcOnTransport();
  rcUpdateStatus();
}

function rcLeave(id) {
  if (!rcPeers.delete(id)) return;
  rcOnTransport();
  rcUpdateStatus();
}

// A 1 Hz heartbeat while audio is running; the remote counts down locally
// between pushes, so this stays cheap no matter how many remotes are on.
function rcSyncTicker() {
  const want = rcLive() && isAnythingPlaying();
  if (want && !rcTicker) rcTicker = setInterval(() => rcSendState('*'), 1000);
  else if (!want && rcTicker) { clearInterval(rcTicker); rcTicker = null; }
}

function rcPushState() {
  if (!rcLive()) return;
  clearTimeout(rcStateTimer);
  rcStateTimer = setTimeout(() => rcSendState('*'), 80);
}

// Called from updateButtonStates() — the one place every transport change lands.
function rcOnTransport() { rcSyncTicker(); rcPushState(); }

// A repainted cell means the remote's pad list for this deck may be stale.
function rcInvalidatePads() {
  if (!rcLive()) return;
  const deck = currentDeck;
  clearTimeout(rcPadsTimer);
  rcPadsTimer = setTimeout(() => rcSend('*', { k: 'invalidate', deck }), 300);
}

// Read the deck list off the live <select> so add-on decks and categories come
// along for free.
function rcDeckList() {
  const sel = document.getElementById('deckSelect');
  if (!sel) return [];
  return Array.from(sel.options).map(o => ({
    v: o.value,
    n: o.textContent,
    g: o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : '',
  }));
}

function rcSendDecks(to) {
  rcSend(to, { k: 'decks', decks: rcDeckList(), deck: currentDeck, version: APP_VERSION });
}

async function rcSendPads(to, deck) {
  if (!rcDeckList().some(d => d.v === deck)) { rcSend(to, { k: 'pads', deck, part: 0, parts: 1, pads: [] }); return; }
  const map = await peekDeckButtons(deck);
  const { cols, rows } = gridSizeForDeck(deck);
  const limit = cols * rows;
  const pads = [];
  for (const [i, record] of map) {
    // Only assigned pads inside the deck's visible grid — a phone list of
    // empty slots would be noise, and off-grid records aren't reachable.
    if (!record || !(i >= 0) || i >= limit) continue;
    const media = record.mediaId ? mediaItems.find(m => m.id === record.mediaId) : null;
    pads.push({
      i,
      n: record.name || '',
      c: record.companion || '',
      a: record.mediaId ? 1 : 0,
      o: record.overlay ? 1 : 0,
      d: media?.duration > 0 ? Math.round(media.duration) : 0,
      s: sessionKeyFor(i, record),
    });
  }
  pads.sort((a, b) => a.i - b.i);
  const parts = Math.max(1, Math.ceil(pads.length / RC_PADS_PER_MSG));
  for (let part = 0; part < parts; part++) {
    rcSend(to, { k: 'pads', deck, part, parts, pads: pads.slice(part * RC_PADS_PER_MSG, (part + 1) * RC_PADS_PER_MSG) });
  }
}

function rcSendState(to) {
  if (!rcCfg.enabled) return;
  const items = queue.map(queueItemInfo);
  rcSend(to, {
    k: 'state',
    deck: currentDeck,
    playing: active ? {
      name:      activeDisplayName(),
      remaining: activeRemaining(),
      duration:  active.buffer.duration,
      paused:    !!active.paused,
      index:     active.index,
      deck:      active.storageDeck || '',
    } : null,
    busy:    isAnythingPlaying(),
    vol:     outputVolume,
    queue:   items.map(x => ({ n: x.name, d: Math.round(x.dur) })),
    qtotal:  Math.round(items.reduce((sum, x) => sum + x.dur, 0)),
    session: sessionActive,
    played:  sessionActive ? [...sessionPlayed] : [],
  });
}

async function rcPress(deck, index) {
  if (!(index >= 0)) return;
  if (deck && deck !== currentDeck) {
    const sel = document.getElementById('deckSelect');
    if (!Array.from(sel.options).some(o => o.value === deck)) return;
    sel.value = deck;
    await switchDeck(deck);
  }
  activateCell(index);
}

function rcQueue(deck, index) {
  // Queue entries are indices into the current deck (a deck switch clears the
  // queue), so a remote can only queue from the deck the board is showing.
  if (deck && deck !== currentDeck) return;
  if (!buttons.get(index)) return;
  queue.push(index);
  updateQueueDisplay();
  rcPushState();
}

async function rcHandle(from, d) {
  if (!d || typeof d.k !== 'string' || typeof from !== 'string') return;
  if (!rcCfg.enabled) { rcSend(from, { k: 'denied' }); return; }
  // A command from a remote we never saw join (its join raced a link
  // reconnect) still counts as presence.
  if (!rcPeers.has(from)) { rcPeers.add(from); rcUpdateStatus(); }
  switch (d.k) {
    case 'hello':   rcSendDecks(from); rcSendState(from); rcOnTransport(); break;
    case 'deck':    await rcSendPads(from, String(d.deck || '')); break;
    case 'press':   await rcPress(d.deck, d.index); break;
    case 'queue':   rcQueue(d.deck, d.index); break;
    case 'unqueue': if (d.at >= 0 && d.at < queue.length) { queue.splice(d.at, 1); updateQueueDisplay(); rcPushState(); } break;
    case 'vol':     setOutputVolume(d.v); break;
    case 'session': setSessionActive(d.on); break;
    case 'qstart':  if (!isAnythingPlaying()) advanceQueue(); break;
    case 'stop':    stopImmediate(); break;
    case 'fade':    fadeOutActive(); break;
    case 'pause':   pauseResume(); break;
  }
}

// ── Remote Control modal ───────────────────────────────────────────────────
const rcBackdrop = document.getElementById('remoteBackdrop');

function rcUpdateStatus() {
  const el = document.getElementById('rcStatus');
  if (!el) return;
  if (!rcCfg.enabled) { el.textContent = t('rc_status_off'); return; }
  if (woReplaced) { el.textContent = t('wo_status_replaced'); return; }
  if (!woSocket || woSocket.readyState !== 1) { el.textContent = t('rc_status_connecting'); return; }
  el.textContent = rcPeers.size ? t('rc_status_remotes', { count: rcPeers.size }) : t('rc_status_waiting');
}

// The remote URL for whatever is currently typed in the modal, or null when
// there is nothing to link to yet.
function rcRemoteUrl() {
  const origin = woRelayOrigin();
  const session = woCleanSession(document.getElementById('rcSession')?.value);
  return origin && session ? `${origin}/mobile/${session}` : null;
}

// Scanning beats typing a session ID into a phone. Generated locally (SB_QR)
// rather than by an image service — the board must work offline, and a session
// ID is not something to hand to a third party.
function rcRefreshQr(url) {
  const wrap = document.getElementById('rcQr');
  const canvas = document.getElementById('rcQrCanvas');
  if (!wrap || !canvas) return;
  let drawn = false;
  try { drawn = !!url && !!window.SB_QR && SB_QR.draw(canvas, url, { targetPx: 208 }); }
  catch (_e) { drawn = false; }   // a missing/failed QR must never break the modal
  wrap.hidden = !drawn;
}

function rcRefreshHint() {
  const el = document.getElementById('rcHint');
  if (!el) return;
  const origin = woRelayOrigin();
  const url = rcRemoteUrl();
  rcRefreshQr(url);
  if (!origin) { el.textContent = t('wo_hint_no_relay'); return; }
  el.textContent = url ? t('rc_hint_url', { url }) : t('rc_hint_pick');
}

function openRemoteModal() {
  document.getElementById('rcEnable').checked = !!rcCfg.enabled;
  document.getElementById('rcSession').value = woCfg.session || '';
  rcRefreshHint();
  rcUpdateStatus();
  rcBackdrop.classList.add('open');
}
function closeRemoteModal() { rcBackdrop.classList.remove('open'); }

document.getElementById('rcSession').addEventListener('input', rcRefreshHint);
document.getElementById('btnRcSave').addEventListener('click', () => {
  const enabled = document.getElementById('rcEnable').checked;
  const session = woCleanSession(document.getElementById('rcSession').value);
  document.getElementById('rcSession').value = session;   // echo back the cleaned value
  if (enabled && !session) {
    document.getElementById('rcHint').textContent = t('wo_session_invalid');
    return;
  }
  const changed = !!rcCfg.enabled !== enabled || (woCfg.session || '') !== session;
  rcCfg = { enabled };
  localStorage.setItem(RC_KEY, JSON.stringify(rcCfg));
  if ((woCfg.session || '') !== session) {
    // One session ID per board — the WebRTC Output modal edits the same value.
    woCfg = { ...woCfg, session };
    localStorage.setItem(WO_KEY, JSON.stringify(woCfg));
  }
  if (changed || (linkWanted() && woStopped)) {
    woStop();
    woStart();
  }
  rcUpdateStatus();
  closeRemoteModal();
});
document.getElementById('btnRcCancel').addEventListener('click', closeRemoteModal);
rcBackdrop.addEventListener('click', e => { if (e.target === rcBackdrop) closeRemoteModal(); });
document.getElementById('menuRemote').addEventListener('click', () => { closeAllTopbarMenus(); openRemoteModal(); });

try {
  if (linkWanted()) woStart();
} catch (e) {
  // Autostart must never abort the rest of the app's boot.
  console.warn('Relay link autostart failed:', e);
  try { woStop(); } catch (_e) {}
}

// ── Preferences ────────────────────────────────────────────────────────────
const prefsBackdrop = document.getElementById('prefsBackdrop');
function loadPrefs() {
  try { return JSON.parse(localStorage.getItem('sbPrefs') || '{}') || {}; } catch (_e) { return {}; }
}
const playedRedToggle = document.getElementById('playedRedToggle');
function applyPlayedRed() {
  document.body.classList.toggle('played-red', !!loadPrefs().playedRed);
}
applyPlayedRed();
function openPrefsModal() {
  themeToggleInput.checked = localStorage.getItem('sbTheme') === 'light';
  playedRedToggle.checked  = !!loadPrefs().playedRed;
  SB_API._prefsSections.forEach((s, idx) => {
    const el = document.querySelector(`[data-prefs-idx="${idx}"]`);
    if (el && s.onOpen) s.onOpen(el);
  });
  prefsBackdrop.classList.add('open');
}
function closePrefsModal() { prefsBackdrop.classList.remove('open'); }
document.getElementById('btnPrefsSave').addEventListener('click', () => {
  const prefs = loadPrefs();                 // read-modify-write: keep add-on keys
  prefs.playedRed = playedRedToggle.checked;
  localStorage.setItem('sbPrefs', JSON.stringify(prefs));
  applyPlayedRed();
  SB_API._prefsSections.forEach((s, idx) => {
    const el = document.querySelector(`[data-prefs-idx="${idx}"]`);
    if (el && s.onSave) s.onSave(el);
  });
  closePrefsModal();
  buttons.forEach((_, index) => updateCellDisplay(index));
});
document.getElementById('btnPrefsCancel').addEventListener('click', closePrefsModal);
prefsBackdrop.addEventListener('click', e => { if (e.target === prefsBackdrop) closePrefsModal(); });
document.getElementById('menuPrefs').addEventListener('click', () => { closeAllTopbarMenus(); openPrefsModal(); });

// ── Theme ──────────────────────────────────────────────────────────────────
const themeToggleInput = document.getElementById('themeToggle');
function applyTheme(light) {
  document.documentElement.classList.toggle('light-mode', light);
  document.body.classList.toggle('light-mode', light);
  themeToggleInput.checked = light;
  localStorage.setItem('sbTheme', light ? 'light' : 'dark');
}
themeToggleInput.addEventListener('change', () => applyTheme(themeToggleInput.checked));
themeToggleInput.checked = localStorage.getItem('sbTheme') === 'light';

// ── Media library ──────────────────────────────────────────────────────────
const mediaBackdrop  = document.getElementById('mediaBackdrop');
const mediaListEl    = document.getElementById('mediaList');
const mediaFileInput = document.getElementById('mediaFileInput');

async function openMediaModal() { await loadMediaItems(); buildMediaList(); mediaBackdrop.classList.add('open'); }
function closeMediaModal() { mediaBackdrop.classList.remove('open'); }

function buildMediaList() {
  mediaListEl.innerHTML = '';
  if (!mediaItems.length) {
    const empty = document.createElement('p');
    empty.className = 'media-empty';
    empty.textContent = t('media_empty');
    mediaListEl.appendChild(empty);
    return;
  }
  mediaItems.forEach(item => {
    const row = document.createElement('div');
    row.className = 'media-row';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'media-name-input';
    nameInput.value = item.name;
    nameInput.addEventListener('change', async () => {
      const trimmed = nameInput.value.trim();
      if (!trimmed) { nameInput.value = item.name; return; }
      item.name = trimmed; await dbPutMedia(item);
      const idx = mediaItems.findIndex(m => m.id === item.id);
      if (idx >= 0) mediaItems[idx] = item;
    });
    const fileSpan = document.createElement('span');
    fileSpan.className = 'media-file-name';
    fileSpan.textContent = item.fileName;
    fileSpan.title = item.fileName;
    const del = document.createElement('button');
    del.className = 'media-delete-btn';
    del.textContent = '×';
    del.title = t('media_delete_title');
    del.addEventListener('click', async () => {
      const all = await dbGetAll();
      const usedBy = all.filter(b => b.mediaId === item.id);
      if (usedBy.length && !confirm(t('media_delete_confirm', { count: usedBy.length }))) return;
      for (const b of usedBy) {
        const updated = { ...b, mediaId: null, fileName: null };
        await dbPut(updated);
        buttons.set(b.index, updated);
        bufferCache.delete(b.index);
        updateCellDisplay(b.index);
      }
      await dbDeleteMedia(item.id);
      mediaItems = mediaItems.filter(m => m.id !== item.id);
      buildMediaList(); buildQuickPlayPanel();
    });
    row.appendChild(nameInput); row.appendChild(fileSpan); row.appendChild(del);
    mediaListEl.appendChild(row);
  });
}

mediaFileInput.addEventListener('change', async () => {
  const files = Array.from(mediaFileInput.files);
  if (!files.length) return;
  for (const file of files) {
    const id = crypto.randomUUID();
    const name = file.name.replace(/\.[^.]+$/, '');
    const duration = await probeMediaDuration(file);
    const item = { id, name, fileName: file.name, audioBlob: file };
    if (Number.isFinite(duration)) item.duration = duration;
    await dbPutMedia(item);
    mediaItems.push(item);
  }
  mediaItems.sort((a, b) => a.name.localeCompare(b.name));
  buildMediaList(); buildQuickPlayPanel();
  mediaFileInput.value = '';
});

document.getElementById('btnMediaClose').addEventListener('click', closeMediaModal);
mediaBackdrop.addEventListener('click', e => { if (e.target === mediaBackdrop) closeMediaModal(); });
document.getElementById('mediaBtn').addEventListener('click', openMediaModal);

// ── Add-ons modal ──────────────────────────────────────────────────────────
const addonsBackdrop = document.getElementById('addonsBackdrop');

function buildAddonsList() {
  const list = document.getElementById('addonsInstalledList');
  list.innerHTML = '';
  const registry = window.SB_ADDON_REGISTRY || {};
  if (!installedAddons.length) {
    const empty = document.createElement('p');
    empty.className = 'addons-empty';
    empty.textContent = t('addons_no_addons');
    list.appendChild(empty);
    return;
  }
  installedAddons.forEach(code => {
    const info = registry[code];
    const name = info?.name || code;
    const desc = info?.description || '';
    const item = document.createElement('div');
    item.className = 'addon-item';
    const header = document.createElement('div');
    header.className = 'addon-header';
    const nameRow = document.createElement('div');
    nameRow.className = 'addon-name-row';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'addon-name';
    nameSpan.textContent = name;
    const codeBadge = document.createElement('span');
    codeBadge.className = 'addon-code-badge';
    codeBadge.textContent = code;
    nameRow.appendChild(nameSpan); nameRow.appendChild(codeBadge);
    const controls = document.createElement('div');
    controls.className = 'addon-controls';
    const select = document.createElement('select');
    select.className = 'addon-select';
    select.dataset.code = code;
    const optE = document.createElement('option');
    optE.value = 'enabled'; optE.textContent = t('addon_enabled');
    if (addons[code] !== false) optE.selected = true;
    const optD = document.createElement('option');
    optD.value = 'disabled'; optD.textContent = t('addon_disabled');
    if (addons[code] === false) optD.selected = true;
    select.appendChild(optE); select.appendChild(optD);
    const rm = document.createElement('button');
    rm.className = 'addon-remove-btn';
    rm.textContent = t('addons_remove');
    rm.type = 'button';
    rm.addEventListener('click', () => {
      if (!confirm(t('addons_remove_confirm', { name }))) return;
      installedAddons = installedAddons.filter(c => c !== code);
      delete addons[code];
      saveInstalledAddons(installedAddons); saveAddonStates(addons);
      location.reload();
    });
    controls.appendChild(select); controls.appendChild(rm);
    header.appendChild(nameRow); header.appendChild(controls);
    item.appendChild(header);
    if (desc) { const d = document.createElement('p'); d.className = 'addon-desc'; d.textContent = desc; item.appendChild(d); }
    list.appendChild(item);
  });
}

function openAddonsModal() { buildAddonsList(); const i = document.getElementById('addonCodeInput'); if (i) i.value = ''; addonsBackdrop.classList.add('open'); }
function closeAddonsModal() { addonsBackdrop.classList.remove('open'); }

document.getElementById('btnAddonAdd').addEventListener('click', async () => {
  const input = document.getElementById('addonCodeInput');
  const code = (input?.value || '').trim().toLowerCase().replace(/[^a-zA-Z0-9_\-]/g, '');
  if (!code) return;
  if (installedAddons.includes(code)) { showToast(t('addons_already_installed', { code })); return; }
  showExportProgress(t('addons_installing', { code }));
  try {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `addons/${code}/addon.js`;
      script.onload  = () => window.SB_ADDON_REGISTRY?.[code] ? resolve() : reject(new Error('no register'));
      script.onerror = () => reject(new Error('not found'));
      document.head.appendChild(script);
    });
    installedAddons = [...installedAddons, code];
    addons[code] = true;
    saveInstalledAddons(installedAddons); saveAddonStates(addons);
    hideExportProgress(); location.reload();
  } catch { hideExportProgress(); showToast(t('addons_install_error', { code })); }
});
document.getElementById('btnAddonsSave').addEventListener('click', () => {
  document.querySelectorAll('#addonsInstalledList .addon-select').forEach(sel => { addons[sel.dataset.code] = sel.value === 'enabled'; });
  saveAddonStates(addons); closeAddonsModal(); location.reload();
});
document.getElementById('btnAddonsCancel').addEventListener('click', closeAddonsModal);
addonsBackdrop.addEventListener('click', e => { if (e.target === addonsBackdrop) closeAddonsModal(); });
document.getElementById('menuAddons').addEventListener('click', () => { closeAllTopbarMenus(); openAddonsModal(); });

// ── Language modal ─────────────────────────────────────────────────────────
const languageBackdrop = document.getElementById('languageBackdrop');
function openLanguageModal() {
  const select = document.getElementById('languageSelect');
  if (!select) return;
  select.innerHTML = '';
  const locales = window.SB_LOCALES || [{ code: 'en-US', name: 'English (US)' }];
  const current = localStorage.getItem('sbLocale') || 'en-US';
  locales.forEach(loc => {
    const opt = document.createElement('option');
    opt.value = loc.code; opt.textContent = loc.name;
    if (loc.code === current) opt.selected = true;
    select.appendChild(opt);
  });
  languageBackdrop.classList.add('open');
}
function closeLanguageModal() { languageBackdrop.classList.remove('open'); }
document.getElementById('btnLanguageSave').addEventListener('click', () => {
  const select = document.getElementById('languageSelect');
  localStorage.setItem('sbLocale', select?.value || 'en-US');
  location.reload();
});
document.getElementById('btnLanguageCancel').addEventListener('click', closeLanguageModal);
languageBackdrop.addEventListener('click', e => { if (e.target === languageBackdrop) closeLanguageModal(); });
document.getElementById('menuLanguage').addEventListener('click', () => { closeAllTopbarMenus(); openLanguageModal(); });

// ── What's New ─────────────────────────────────────────────────────────────
const APP_VERSION = '1.13.0';
// Public changelog, newest first. `added` = new features, `improved` =
// enhancements, `fixed` = bug fixes. Base-only — no add-on details here.
const CHANGELOG = [
  {
    version: '1.13.0',
    date: '2026-08-19',
    added: [
      'Companion status variables — tick “Write status to Companion variables” in Settings → Set Companion IP and the board keeps eight custom variables up to date: what is playing, what is next, elapsed and remaining time, time left in the queue, stopped/paused/playing, how many tracks are queued, and the speaker volume. Put them on a surface button and the operator can run the show without looking at this screen. The modal lists the exact variable names to create in Companion.',
    ],
  },
  {
    version: '1.12.2',
    date: '2026-08-17',
    added: [
      'Phone remote: the queue chip in the top bar now shows the running time as well as the count — how long until the queue is finished, counting down live, without opening the drop-down.',
    ],
  },
  {
    version: '1.12.1',
    date: '2026-08-17',
    fixed: [
      'Phone remote: the “+” button now confirms a queue add — it flashes to a check mark, buzzes, and a queue count appears in the top bar. It previously gave no feedback at all.',
      'Phone remote: a long queue no longer squeezes the pad buttons off screen. The list is more compact, capped at about four rows before it scrolls, and the whole queue can be collapsed by tapping its header.',
    ],
    added: [
      'Phone remote: session state is now visible and controllable — a lamp in the top bar while a session is running, plus Start/End Session in the drop-down panel.',
    ],
  },
  {
    version: '1.12.0',
    date: '2026-08-17',
    added: [
      'Settings → Remote Control now shows a QR code for the remote link — point a phone camera at it instead of typing the session ID. It is generated on your machine, so it works offline and the session ID never leaves the board.',
    ],
  },
  {
    version: '1.11.0',
    date: '2026-08-17',
    added: [
      'Speaker volume fader, next to the transport buttons and on the phone remote — walk the room and set the level from where the audience is sitting. It moves the speakers only: WebRTC Output is tapped ahead of the fader, so a listener or an OBS recording always gets full level no matter where you leave it.',
    ],
  },
  {
    version: '1.10.0',
    date: '2026-08-17',
    added: [
      'Mobile remote control — turn it on in Settings → Remote Control and open /mobile/<session id> on a phone. You get every deck as one scrollable column of buttons; tapping one fires it on the computer exactly like clicking it there, Companion presses included. A drop-down tab at the top shows the current song, time left, STOP / FADE OUT / pause, and the queue with its total running time.',
    ],
  },
  {
    version: '1.9.3',
    date: '2026-08-15',
    fixed: [
      '“Turn played songs red” now shows the right light-red shade in Light Mode — reloading in Light Mode used to paint played pads nearly black.',
    ],
  },
  {
    version: '1.9.2',
    date: '2026-08-15',
    added: [
      'New preference: turn played songs red. Enable it in Preferences → Display and every pad already played this session turns red — much easier to spot from across a booth than the corner check mark alone.',
    ],
  },
  {
    version: '1.9.1',
    date: '2026-08-13',
    fixed: [
      'The offline warning is more dependable — it now checks real reachability, so it also appears when your Wi-Fi is up but the internet behind it is down, and clears itself once the connection returns.',
    ],
  },
  {
    version: '1.9.0',
    date: '2026-08-13',
    improved: [
      'The now-playing display shows a small warning whenever your connection drops, so you always know you’re running offline.',
    ],
  },
  {
    version: '1.8.0',
    date: '2026-08-13',
    added: [
      'Offline mode — after one normal visit, the board loads and plays with no internet connection. When a new version ships, a toast offers a one-click reload to update. (WebRTC Output still needs a connection.)',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-08-13',
    added: [
      'Sessions — press Start Session and every pad you fire gets a corner check mark, so you can see at a glance what has already been played. Marks follow their buttons across decks and survive a reload; End Session clears them all.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-08-13',
    improved: [
      'The board now always fits your window — pads scale down so every button stays visible without scrolling, whatever the grid size or window shape.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-08-13',
    improved: [
      'Starting a new song while another is playing now fades the previous track out over half a second instead of cutting it off — track changes sound smooth on air.',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-08-13',
    added: [
      'Button names autofill from the assigned track — pick an audio file and the name fills in for you. Type your own name and it stays put; autofilled names follow along when you switch tracks.',
      'Track times on pads — every pad with audio shows the track’s length in its corner, so you can see how long a clip runs before you fire it.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-07-29',
    added: [
      'Custom grid sizes — each of your decks can be any size. Set columns × rows per deck in Settings → Decks (up to 20×20; tall boards scroll). Shrinking a grid hides pads outside it without deleting them; grow the grid back and they return.',
    ],
  },
  {
    version: '1.2.1',
    date: '2026-07-26',
    fixed: [
      'Stream listener pages start playing automatically wherever the browser allows it (OBS browser sources never need a click), and when a browser does require a gesture, any click or key press on the page now starts the audio.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-07-26',
    added: [
      'WebRTC Output — stream the board’s live audio to another device or an OBS browser source. Enable it in Settings → WebRTC Output, pick a session ID, and listeners tune in at /stream/<session id>.',
    ],
    improved: [
      'The audio engine now routes through a master bus, powering the new streaming output.',
    ],
  },
  {
    version: '1.1.1',
    date: '2026-06-22',
    improved: [
      'Improvements and bug fixes under the hood.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-06-22',
    added: [
      'What’s New: this changelog — every release’s features and fixes, right here in Settings.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-06-22',
    added: [
      'Button grid soundboard — tap a pad to play its audio or fire a Bitfocus Companion trigger.',
      'Decks: organize pads into separate boards for different scenes or shows, grouped by category.',
      'Media Library to upload, rename, and manage your audio files, then assign them to any pad.',
      'Quick Play and a play Queue for cueing tracks back-to-back.',
      'Transport controls: STOP, FADE OUT, and Pause/Resume.',
      '“Play over” pads that layer on top without stopping what’s already playing.',
      'Bitfocus Companion integration — fire buttons by location, e.g. 40/2/5.',
      'Import and export your entire setup as a single .zip.',
      'Light and dark themes, multi-language support, and a guided tour.',
      'Runs fully offline — even straight from a local file.',
    ],
  },
];

function renderWhatsNew() {
  const cur = document.getElementById('whatsNewCurrent');
  if (cur) cur.textContent = t('whats_new_current', { version: APP_VERSION });

  const body = document.getElementById('whatsNewBody');
  if (!body) return;
  body.innerHTML = '';

  const groups = [
    { key: 'added',    label: t('whats_new_added'),    cls: 'wn-added' },
    { key: 'improved', label: t('whats_new_improved'), cls: 'wn-improved' },
    { key: 'fixed',    label: t('whats_new_fixed'),    cls: 'wn-fixed' },
  ];

  CHANGELOG.forEach(rel => {
    const block = document.createElement('div');
    block.className = 'wn-release';

    const head = document.createElement('div');
    head.className = 'wn-release-head';
    const ver = document.createElement('span');
    ver.className = 'wn-version';
    ver.textContent = 'v' + rel.version;
    head.appendChild(ver);
    if (rel.date) {
      const date = document.createElement('span');
      date.className = 'wn-date';
      date.textContent = rel.date;
      head.appendChild(date);
    }
    block.appendChild(head);

    groups.forEach(g => {
      const items = rel[g.key];
      if (!items || !items.length) return;
      const tag = document.createElement('span');
      tag.className = 'wn-tag ' + g.cls;
      tag.textContent = g.label;
      block.appendChild(tag);
      const ul = document.createElement('ul');
      ul.className = 'wn-list';
      items.forEach(text => {
        const li = document.createElement('li');
        li.textContent = text;
        ul.appendChild(li);
      });
      block.appendChild(ul);
    });

    body.appendChild(block);
  });
}

const whatsNewBackdrop = document.getElementById('whatsNewBackdrop');
function openWhatsNewModal()  { renderWhatsNew(); whatsNewBackdrop.classList.add('open'); }
function closeWhatsNewModal() { whatsNewBackdrop.classList.remove('open'); }
document.getElementById('btnWhatsNewClose').addEventListener('click', closeWhatsNewModal);
whatsNewBackdrop.addEventListener('click', e => { if (e.target === whatsNewBackdrop) closeWhatsNewModal(); });
document.getElementById('menuWhatsNew').addEventListener('click', () => { closeAllTopbarMenus(); openWhatsNewModal(); });

// ── Offline mode ───────────────────────────────────────────────────────────
// sw.js caches the app shell so the board loads with no connection. HTTPS
// only: on file:// the files are already local, and skipping plain-http hosts
// (local dev servers) keeps development uncached.
function showUpdateToast() {
  if (document.getElementById('updateToast')) return;
  let c = document.getElementById('toastContainer');
  if (!c) {
    c = document.createElement('div');
    c.id = 'toastContainer';
    c.className = 'toast-container';
    document.body.appendChild(c);
  }
  const toast = document.createElement('div');
  toast.id = 'updateToast';
  toast.className = 'toast toast--update';
  const label = document.createElement('span');
  label.textContent = t('update_ready');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-update-btn';
  btn.textContent = t('update_reload');
  btn.addEventListener('click', () => location.reload());
  toast.append(label, btn);
  c.appendChild(toast);
}

// Offline warning above the now-playing display. navigator.onLine alone isn't
// trustworthy (it can stay true when only the LAN is up, or in a fresh
// document), so when it claims "online" we confirm with a tiny probe of
// api/rt/health — a path the service worker never intercepts, so it always
// reflects real reachability (any HTTP response counts, even a 404 on hosts
// without the relay). While offline, re-check every 30s so the notice clears
// itself even if no 'online' event ever fires.
const offlineNotice = document.getElementById('offlineNotice');
let offlineRecheckTimer = null;
async function checkConnectivity() {
  clearTimeout(offlineRecheckTimer);
  offlineRecheckTimer = null;
  let offline;
  if (!/^https?:$/.test(location.protocol)) {
    offline = !navigator.onLine;              // file:// — nothing to probe
  } else if (!navigator.onLine) {
    offline = true;                           // the browser is sure — trust it
  } else {
    try { await fetch('api/rt/health', { cache: 'no-store' }); offline = false; }
    catch (_e) { offline = true; }
  }
  if (offlineNotice) offlineNotice.hidden = !offline;
  if (offline) offlineRecheckTimer = setTimeout(checkConnectivity, 30000);
}
window.addEventListener('online', checkConnectivity);
window.addEventListener('offline', checkConnectivity);
checkConnectivity();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        if (!sw) return;
        sw.addEventListener('statechange', () => {
          // 'installed' while a controller exists = an update, not first install.
          if (sw.state === 'installed' && navigator.serviceWorker.controller) showUpdateToast();
        });
      });
    }).catch(() => {});
  });
}

// ── Export / Import ────────────────────────────────────────────────────────
function fileExt(fileName) { const m = (fileName || '').match(/\.([^.]+)$/); return m ? m[1].toLowerCase() : 'mp3'; }
function sanitizePath(s)   { return (s || 'unknown').replace(/[^a-zA-Z0-9_\-]/g, '_'); }

function showExportProgress(message) {
  let el = document.getElementById('exportProgressPopup');
  if (!el) { el = document.createElement('div'); el.id = 'exportProgressPopup'; el.className = 'export-progress-popup'; document.body.appendChild(el); }
  el.innerHTML = '<div class="export-progress-card"><span class="export-progress-spinner"></span><span>' + (message ?? t('menu_export_in_progress')) + '</span></div>';
  el.classList.add('visible');
}
function hideExportProgress() { document.getElementById('exportProgressPopup')?.classList.remove('visible'); }

async function exportConfig() {
  const menuExportEl = document.getElementById('menuExport');
  menuExportEl.textContent = t('menu_export_in_progress');
  menuExportEl.style.pointerEvents = 'none';
  showExportProgress();
  try {
    const [allButtons, allMedia] = await Promise.all([dbGetAll(), dbGetAllMedia()]);
    const zip = new JSZip();

    const mediaConfig = [];
    for (const item of allMedia) {
      const zipPath = `media/${item.id}.${fileExt(item.fileName)}`;
      if (item.audioBlob) zip.file(zipPath, item.audioBlob);
      mediaConfig.push({ id: item.id, name: item.name, fileName: item.fileName, duration: item.duration, zipPath });
    }
    const buttonsConfig = allButtons.map(r => ({ ...r }));

    const config = {
      version:         3,
      exportedAt:      new Date().toISOString(),
      companionIp:     localStorage.getItem('companionIp') || '',
      companionVars:   localStorage.getItem(CV_KEY) || '',
      decks:           JSON.parse(localStorage.getItem('sbDecks')  || 'null'),
      prefs:           JSON.parse(localStorage.getItem('sbPrefs')  || '{}'),
      theme:           localStorage.getItem('sbTheme') || 'dark',
      installedAddons,
      addons,
      locale:          localStorage.getItem('sbLocale') || 'en-US',
      buttons:         buttonsConfig,
      media:           mediaConfig,
    };
    // Add-ons add their data by mutating config / adding zip files.
    await SB_API.emitAsync('export', { zip, config });

    zip.file('config.json', JSON.stringify(config, null, 2));
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.download = `soundboard-zero-config-${new Date().toISOString().slice(0, 10)}.zip`;
    a.href = url; a.click(); URL.revokeObjectURL(url);
  } finally {
    menuExportEl.textContent = t('menu_export');
    menuExportEl.style.pointerEvents = '';
    hideExportProgress();
  }
}

// Write all base + add-on state from a parsed config (no reload). Used inline
// when the needed add-ons are already loaded, and on the next boot to finish a
// deferred import. Add-on data is restored via the `import` event, which only
// reaches add-ons that are currently loaded.
async function applyImport(config, zip) {
  if (config.companionIp) localStorage.setItem('companionIp', config.companionIp); else localStorage.removeItem('companionIp');
  if (config.companionVars) localStorage.setItem(CV_KEY, '1'); else localStorage.removeItem(CV_KEY);
  if (config.decks !== undefined && config.decks !== null) localStorage.setItem('sbDecks', JSON.stringify(config.decks));
  if (config.prefs  !== undefined) localStorage.setItem('sbPrefs',  JSON.stringify(config.prefs));
  if (config.theme  !== undefined) localStorage.setItem('sbTheme',  config.theme);
  if (config.installedAddons !== undefined) localStorage.setItem('sbInstalledAddons', JSON.stringify(config.installedAddons));
  if (config.addons !== undefined) localStorage.setItem('sbAddons', JSON.stringify(config.addons));
  if (config.locale !== undefined) localStorage.setItem('sbLocale', config.locale);

  await dbClearAll();

  const mediaRecords = await Promise.all((config.media || []).map(async item => {
    const record = { id: item.id, name: item.name, fileName: item.fileName };
    if (Number.isFinite(item.duration)) record.duration = item.duration;
    const entry = item.zipPath && zip.file(item.zipPath);
    if (entry) record.audioBlob = new Blob([await entry.async('arraybuffer')], { type: `audio/${fileExt(item.fileName)}` });
    return record;
  }));
  const buttonRecords = (config.buttons || []).map(r => ({ ...r }));
  await Promise.all([dbPutAllButtons(buttonRecords), dbPutAllMedia(mediaRecords)]);

  await SB_API.emitAsync('import', { config, zip });
}

// Finish a deferred import on boot — the add-ons it needs are now loaded.
async function finishPendingImport() {
  if (!localStorage.getItem('sbPendingImport')) return;
  localStorage.removeItem('sbPendingImport');           // clear first so a failure can't loop
  try {
    const blob = await dbGetPending();
    await dbClearPending();
    if (!blob) return;
    const zip = await JSZip.loadAsync(blob);
    const cfgFile = zip.file('config.json');
    if (!cfgFile) return;
    const config = JSON.parse(await cfgFile.async('text'));
    await applyImport(config, zip);
    deckConfig = loadDecks();                            // applyImport rewrote sbDecks
    applyPlayedRed();                                    // …and sbPrefs
  } catch (_) { /* best effort — never block boot */ }
}

async function importConfig(file) {
  let zip, config;
  try {
    zip = await JSZip.loadAsync(file);
    const cfg = zip.file('config.json');
    if (!cfg) throw new Error('config.json not found inside the zip');
    config = JSON.parse(await cfg.async('text'));
  } catch (err) { alert(t('confirm_import_bad_zip', { message: err.message })); return; }

  if (!config.version) { alert(t('confirm_import_bad_format')); return; }
  if (!confirm(t('confirm_import'))) return;

  showExportProgress(t('menu_import_in_progress'));
  try {
    // Add-ons restore their own data via the `import` event — but only if they're
    // loaded. If the config enables add-ons that aren't loaded here, restoring now
    // would silently lose their data. Instead: enable them for the next boot,
    // stash the file, reload, and finish the import once they're loaded.
    // (An add-on is "loaded" iff it was installed + enabled at boot time.)
    const wantEnabled = (config.installedAddons || []).filter(c => (config.addons || {})[c] !== false);
    const notLoaded   = wantEnabled.filter(c => !(installedAddons.includes(c) && addons[c] !== false));
    if (notLoaded.length) {
      localStorage.setItem('sbInstalledAddons', JSON.stringify(config.installedAddons || []));
      localStorage.setItem('sbAddons', JSON.stringify(config.addons || {}));
      if (config.locale !== undefined) localStorage.setItem('sbLocale', config.locale);   // boot with the right locale
      if (config.theme  !== undefined) localStorage.setItem('sbTheme',  config.theme);     // …and theme
      await dbPutPending(file);
      localStorage.setItem('sbPendingImport', '1');
      location.reload();
      return;
    }
    await applyImport(config, zip);
    location.reload();
  } catch (err) { hideExportProgress(); alert(t('confirm_import_bad_zip', { message: err.message })); }
}

document.getElementById('menuExport').addEventListener('click', () => { closeAllTopbarMenus(); exportConfig(); });
const importFileInput = document.getElementById('importFileInput');
document.getElementById('menuImport').addEventListener('click', () => { closeAllTopbarMenus(); importFileInput.click(); });
importFileInput.addEventListener('change', () => { const f = importFileInput.files[0]; if (f) importConfig(f); importFileInput.value = ''; });

// ── Unload guard ───────────────────────────────────────────────────────────
window.addEventListener('beforeunload', e => { if (isAnythingPlaying()) { e.preventDefault(); e.returnValue = ''; } });

// Pads scale with the window (the board never scrolls), so density and name
// fit go stale on resize — re-run them once the resize settles.
let nameRefitTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(nameRefitTimer);
  nameRefitTimer = setTimeout(() => {
    applyBoardDensity();
    document.querySelectorAll('#board .cell-name').forEach(fitCellName);
  }, 120);
});

// ── Init ───────────────────────────────────────────────────────────────────
async function init() {
  db = await openDB();
  await finishPendingImport();     // phase 2 of a deferred import (add-ons now loaded)
  await loadMediaItems();
  buildDeckSelect();

  const sel = document.getElementById('deckSelect');
  // Never leave the app with no decks — e.g. a config whose only decks came from
  // an add-on that isn't present here. Fall back to the default deck.
  if (!sel.options.length) {
    deckConfig = DEFAULT_DECKS.map(d => ({ ...d }));
    saveDecks(deckConfig);
    buildDeckSelect();
  }

  currentDeck = sel.options[0]?.value || '';
  if (sel.options.length) sel.value = currentDeck;
  updateDeckSideButton(currentDeck);
  sel.addEventListener('change', () => switchDeck(sel.value));

  await loadDeckButtons(currentDeck);
  buildGrid();
  setEditLock(true);
  updateDisplay();
  updateButtonStates();

  SB_API._ready = true;
  SB_API.emit('app:ready', {});
  applyLocale();      // localize anything add-ons injected

  backfillMediaDurations();   // deliberately not awaited — badges fill in as probed
}

applyLocale();
init();
