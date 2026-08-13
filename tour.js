// ════════════════════════════════════════════════════════════════════════
//  First-run guided tour — base soundboard only.
//  Self-contained vanilla module: engine + injected styles, no dependencies.
//  Loaded after app.js; auto-starts once for new users, replayable from
//  Settings → Tour. Has ZERO add-on awareness (base features only).
// ════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  if (window.SOUNDBOARD_TOUR) return;          // singleton guard

  var SEEN_KEY = 'sbTourSeen';
  var PAD = 8, GAP = 14, MARGIN = 12;

  // i18n helper (falls back to the key if SB_API/locale missing)
  function T(key, vars) { try { return window.SB_API && SB_API.t ? SB_API.t(key, vars) : key; } catch (_) { return key; } }

  // Steps: target = CSS selector or 'center'. Titles/bodies are i18n keys.
  var STEPS = [
    { target: 'center',                title: 'tour_welcome_title',   body: 'tour_welcome_body',   placement: 'center' },
    { target: '#board',                title: 'tour_grid_title',      body: 'tour_grid_body',      placement: 'top' },
    { target: ".cell[data-index='0']", title: 'tour_edit_title',      body: 'tour_edit_body',      placement: 'bottom' },
    { target: '#deckSelect',           title: 'tour_decks_title',     body: 'tour_decks_body',     placement: 'bottom' },
    { target: '#lockBtn',              title: 'tour_lock_title',      body: 'tour_lock_body',      placement: 'bottom' },
    { target: '#mediaBtn',             title: 'tour_media_title',     body: 'tour_media_body',     placement: 'bottom' },
    { target: '#quickPlayBtn',         title: 'tour_quick_title',     body: 'tour_quick_body',     placement: 'bottom' },
    { target: '#nowPlaying',           title: 'tour_now_title',       body: 'tour_now_body',       placement: 'bottom' },
    { target: '.toolbar-right',        title: 'tour_transport_title', body: 'tour_transport_body', placement: 'left' },
    { target: '#queueBar',             title: 'tour_queue_title',     body: 'tour_queue_body',     placement: 'top' },
    { target: '#settingsBtn',          title: 'tour_settings_title',  body: 'tour_settings_body',  placement: 'bottom' },
    { target: 'center',                title: 'tour_done_title',      body: 'tour_done_body',      placement: 'center' },
  ];

  var steps = [];          // active (visible) steps for this run
  var idx = 0;
  var els = null;
  var running = false;
  var transitioning = false;
  var keyHandler = null, resizeHandler = null;
  var prevFocus = null;    // element focused before the tour opened

  function q(sel) { try { return document.querySelector(sel); } catch (_) { return null; } }
  function visible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  function targetEl(step) { return step.target === 'center' ? null : q(step.target); }
  function stepShowable(step) { return step.target === 'center' || visible(targetEl(step)); }

  // ── Styles (injected once) ─────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById('sbTourStyles')) return;
    var css =
      '.tour-root{position:fixed;inset:0;z-index:50000;pointer-events:none;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}' +
      '.tour-overlay{position:fixed;inset:0;pointer-events:auto;background:transparent;}' +
      '.tour-root.tour-center .tour-overlay{background:rgba(0,0,0,0.6);}' +
      'html.light-mode .tour-root.tour-center .tour-overlay,body.light-mode .tour-root.tour-center .tour-overlay{background:rgba(0,0,0,0.35);}' +
      '.tour-spotlight{position:fixed;border-radius:6px;border:2px solid var(--accent,#3a6ea8);' +
      'box-shadow:0 0 0 9999px rgba(0,0,0,0.6);pointer-events:none;' +
      'transition:left .25s ease,top .25s ease,width .25s ease,height .25s ease;}' +
      'html.light-mode .tour-spotlight,body.light-mode .tour-spotlight{box-shadow:0 0 0 9999px rgba(0,0,0,0.35);}' +
      '.tour-callout{position:fixed;pointer-events:auto;max-width:300px;width:max-content;' +
      'background:var(--bg-modal,#1e1e1e);color:var(--text,#e0e0e0);border:1px solid var(--border,#3a3a3a);' +
      'border-radius:10px;padding:16px 16px 12px;box-shadow:0 12px 40px rgba(0,0,0,.55);' +
      'transition:left .2s ease,top .2s ease;}' +
      '.tour-arrow{position:absolute;width:12px;height:12px;background:var(--bg-modal,#1e1e1e);transform:rotate(45deg);}' +
      '.tour-arrow-bottom{top:-7px;border-left:1px solid var(--border,#3a3a3a);border-top:1px solid var(--border,#3a3a3a);}' +
      '.tour-arrow-top{bottom:-7px;border-right:1px solid var(--border,#3a3a3a);border-bottom:1px solid var(--border,#3a3a3a);}' +
      '.tour-arrow-left{right:-7px;border-top:1px solid var(--border,#3a3a3a);border-right:1px solid var(--border,#3a3a3a);}' +
      '.tour-arrow-right{left:-7px;border-bottom:1px solid var(--border,#3a3a3a);border-left:1px solid var(--border,#3a3a3a);}' +
      '.tour-counter{font-size:.7rem;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--text-muted,#888);margin-bottom:6px;}' +
      '.tour-title{font-size:1rem;font-weight:700;margin:0 0 6px;color:var(--text,#e0e0e0);}' +
      '.tour-body{font-size:.85rem;line-height:1.5;margin:0 0 14px;color:var(--text,#e0e0e0);opacity:.9;}' +
      '.tour-actions{display:flex;align-items:center;gap:8px;}' +
      '.tour-spacer{flex:1;}' +
      '.tour-btn{font-family:inherit;font-size:.82rem;font-weight:600;border-radius:6px;cursor:pointer;' +
      'padding:8px 14px;min-height:40px;border:1px solid transparent;transition:background .12s,border-color .12s,color .12s;}' +
      '.tour-btn:focus-visible{outline:2px solid var(--accent,#3a6ea8);outline-offset:2px;}' +
      '.tour-btn-text{background:transparent;color:var(--text-muted,#888);border-color:transparent;padding:8px 10px;}' +
      '.tour-btn-text:hover{color:var(--text,#e0e0e0);}' +
      '.tour-btn-primary{background:var(--accent,#3a6ea8);color:#fff;}' +
      '.tour-btn-primary:hover{filter:brightness(1.1);}' +
      // Light-mode contrast: darker muted button text + a defined arrow edge.
      'html.light-mode .tour-btn-text,body.light-mode .tour-btn-text{color:#5a5a5a;}' +
      'html.light-mode .tour-btn-text:hover,body.light-mode .tour-btn-text:hover{color:#1a1a1a;}' +
      'html.light-mode .tour-arrow,body.light-mode .tour-arrow{border-color:#888888;}' +
      '@media (max-width:500px){.tour-callout{max-width:min(260px,90vw);padding:12px 12px 10px;}' +
      '.tour-title{font-size:.92rem;}.tour-body{font-size:.8rem;}.tour-btn{min-height:36px;}}';
    var style = document.createElement('style');
    style.id = 'sbTourStyles';
    style.textContent = css;
    document.head.appendChild(style);
  }

  // ── DOM ─────────────────────────────────────────────────────────────────
  function build() {
    var root = document.createElement('div');
    root.className = 'tour-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Guided tour');

    var overlay = document.createElement('div');
    overlay.className = 'tour-overlay';
    // Clicking the dim does nothing (explicit Skip/Done only); swallow clicks.
    overlay.addEventListener('click', function (e) { e.stopPropagation(); });

    var spotlight = document.createElement('div');
    spotlight.className = 'tour-spotlight';

    var callout = document.createElement('div');
    callout.className = 'tour-callout';

    var arrow = document.createElement('div');
    arrow.className = 'tour-arrow';

    var counter = document.createElement('div');
    counter.className = 'tour-counter';
    counter.setAttribute('aria-live', 'polite');

    var title = document.createElement('h2');
    title.className = 'tour-title';

    var body = document.createElement('p');
    body.className = 'tour-body';
    body.setAttribute('aria-live', 'polite');

    var actions = document.createElement('div');
    actions.className = 'tour-actions';

    var back = document.createElement('button');
    back.type = 'button';
    back.className = 'tour-btn tour-btn-text';
    back.textContent = T('tour_back');
    back.addEventListener('click', prev);

    var spacer = document.createElement('div');
    spacer.className = 'tour-spacer';

    var skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'tour-btn tour-btn-text';
    skip.textContent = T('tour_skip');
    skip.addEventListener('click', function () { end(true); });

    var next = document.createElement('button');
    next.type = 'button';
    next.className = 'tour-btn tour-btn-primary';
    next.addEventListener('click', nextStep);

    actions.appendChild(back);
    actions.appendChild(spacer);
    actions.appendChild(skip);
    actions.appendChild(next);

    callout.appendChild(arrow);
    callout.appendChild(counter);
    callout.appendChild(title);
    callout.appendChild(body);
    callout.appendChild(actions);

    root.appendChild(overlay);
    root.appendChild(spotlight);
    root.appendChild(callout);
    document.body.appendChild(root);

    els = { root: root, overlay: overlay, spotlight: spotlight, callout: callout, arrow: arrow,
            counter: counter, title: title, body: body, back: back, skip: skip, next: next };
  }

  // ── Layout (position spotlight + callout + arrow for the current step) ──
  function layout() {
    var step = steps[idx];
    var target = targetEl(step);
    if (step.target === 'center' || !visible(target)) {
      els.root.classList.add('tour-center');
      els.spotlight.style.display = 'none';
      els.arrow.style.display = 'none';
      var cw = els.callout.offsetWidth, ch = els.callout.offsetHeight;
      els.callout.style.left = Math.max(MARGIN, (window.innerWidth - cw) / 2) + 'px';
      els.callout.style.top = Math.max(MARGIN, (window.innerHeight - ch) / 2) + 'px';
      return;
    }
    els.root.classList.remove('tour-center');
    els.spotlight.style.display = '';
    els.arrow.style.display = '';

    var r = target.getBoundingClientRect();
    els.spotlight.style.left = (r.left - PAD) + 'px';
    els.spotlight.style.top = (r.top - PAD) + 'px';
    els.spotlight.style.width = (r.width + PAD * 2) + 'px';
    els.spotlight.style.height = (r.height + PAD * 2) + 'px';

    placeCallout(step.placement, r);
  }

  function placeCallout(placement, r) {
    var cw = els.callout.offsetWidth, ch = els.callout.offsetHeight;
    var vw = window.innerWidth, vh = window.innerHeight;
    var tcx = r.left + r.width / 2, tcy = r.top + r.height / 2;
    var opp = { bottom: 'top', top: 'bottom', left: 'right', right: 'left' };
    function room(p) {
      if (p === 'bottom') return vh - (r.bottom + PAD + GAP) >= ch + MARGIN;
      if (p === 'top')    return (r.top - PAD - GAP) >= ch + MARGIN;
      if (p === 'left')   return (r.left - PAD - GAP) >= cw + MARGIN;
      if (p === 'right')  return vw - (r.right + PAD + GAP) >= cw + MARGIN;
      return true;
    }
    var place = placement;
    if (place === 'center' || !opp[place]) place = 'bottom';
    if (!room(place) && room(opp[place])) place = opp[place];

    var left, top;
    if (place === 'bottom')      { top = r.bottom + PAD + GAP;       left = tcx - cw / 2; }
    else if (place === 'top')    { top = r.top - PAD - GAP - ch;     left = tcx - cw / 2; }
    else if (place === 'left')   { left = r.left - PAD - GAP - cw;   top = tcy - ch / 2; }
    else                         { left = r.right + PAD + GAP;       top = tcy - ch / 2; }

    left = Math.max(MARGIN, Math.min(left, vw - cw - MARGIN));
    top  = Math.max(MARGIN, Math.min(top, vh - ch - MARGIN));
    els.callout.style.left = left + 'px';
    els.callout.style.top = top + 'px';

    els.arrow.className = 'tour-arrow tour-arrow-' + place;
    if (place === 'top' || place === 'bottom') {
      var ax = Math.max(14, Math.min(tcx - left, cw - 14));
      els.arrow.style.left = ax + 'px';
      els.arrow.style.top = '';
    } else {
      var ay = Math.max(14, Math.min(tcy - top, ch - 14));
      els.arrow.style.top = ay + 'px';
      els.arrow.style.left = '';
    }
  }

  // ── Render the current step (text, buttons, then layout) ───────────────
  function render() {
    // Drop any step whose target vanished since the run started.
    while (steps.length && !stepShowable(steps[idx])) {
      steps.splice(idx, 1);
      if (idx >= steps.length) idx = steps.length - 1;
    }
    if (!steps.length) { end(true); return; }

    var step = steps[idx];
    var last = idx === steps.length - 1;
    els.counter.textContent = T('tour_step', { n: idx + 1, total: steps.length });
    els.title.textContent = T(step.title);
    els.body.textContent = T(step.body);
    var hideBack = idx === 0;
    els.back.style.visibility = hideBack ? 'hidden' : 'visible';
    els.back.setAttribute('aria-hidden', hideBack ? 'true' : 'false');
    els.back.tabIndex = hideBack ? -1 : 0;
    els.next.textContent = last ? T('tour_done') : T('tour_next');
    els.root.setAttribute('aria-label', T(step.title));

    var target = targetEl(step);
    if (target && step.placement !== 'center') {
      try { target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
    }
    layout();
    try { els.next.focus(); } catch (_) {}
  }

  // ── Navigation ──────────────────────────────────────────────────────────
  function nextStep() {
    if (transitioning) return;
    if (idx >= steps.length - 1) { end(true); return; }
    transitioning = true;
    idx++;
    render();
    setTimeout(function () { transitioning = false; }, 60);
  }
  function prev() {
    if (transitioning || idx <= 0) return;
    transitioning = true;
    idx--;
    render();
    setTimeout(function () { transitioning = false; }, 60);
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────
  function start() {
    if (running) return;
    prevFocus = document.activeElement;     // restore on close
    // Clear anything that could overlap the spotlight.
    try { if (typeof closeAllTopbarMenus === 'function') closeAllTopbarMenus(); } catch (_) {}
    try { document.querySelectorAll('.modal-backdrop.open').forEach(function (m) { m.classList.remove('open'); }); } catch (_) {}

    steps = STEPS.filter(stepShowable);
    if (!steps.length) return;
    idx = 0;
    running = true;
    window._tourRunning = true;
    injectStyles();
    build();
    bind();
    render();
  }

  function end(markSeen) {
    if (!running) return;
    running = false;
    window._tourRunning = false;
    if (markSeen) { try { localStorage.setItem(SEEN_KEY, 'true'); } catch (_) {} }
    unbind();
    if (els) { try { els.root.remove(); } catch (_) {} els = null; }
    restoreFocus();
  }

  // Return focus to where it was (a real, still-visible control), else the
  // Settings button. Body is excluded — focusing it is a no-op that would
  // silently leave keyboard focus nowhere.
  function restoreFocus() {
    try {
      if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) &&
          prevFocus.getClientRects().length && typeof prevFocus.focus === 'function') {
        prevFocus.focus();
        if (document.activeElement === prevFocus) return;
      }
    } catch (_) {}
    try { var sb = document.getElementById('settingsBtn'); if (sb && sb.focus) sb.focus(); } catch (_) {}
  }

  function bind() {
    keyHandler = function (e) {
      if (!running) return;
      if (e.key === 'Escape') { e.preventDefault(); end(true); }
      else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); nextStep(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
      else if (e.key === 'Tab') {
        // Soft focus trap across the callout buttons only.
        var btns = [els.back, els.skip, els.next].filter(function (b) { return b.style.visibility !== 'hidden'; });
        if (!btns.length) return;
        var i = btns.indexOf(document.activeElement);
        e.preventDefault();
        var nx = e.shiftKey ? (i <= 0 ? btns.length - 1 : i - 1) : (i === btns.length - 1 ? 0 : i + 1);
        try { btns[nx].focus(); } catch (_) {}
      }
    };
    var raf = 0;
    resizeHandler = function () {
      if (raf) return;
      raf = requestAnimationFrame(function () { raf = 0; if (running && els) layout(); });
    };
    document.addEventListener('keydown', keyHandler, true);
    window.addEventListener('resize', resizeHandler);
    window.addEventListener('scroll', resizeHandler, true);
  }
  function unbind() {
    if (keyHandler) document.removeEventListener('keydown', keyHandler, true);
    if (resizeHandler) { window.removeEventListener('resize', resizeHandler); window.removeEventListener('scroll', resizeHandler, true); }
    keyHandler = resizeHandler = null;
  }

  // ── Public API ──────────────────────────────────────────────────────────
  window.SOUNDBOARD_TOUR = {
    start: start,
    end: function () { end(false); },
    restart: function () { try { localStorage.removeItem(SEEN_KEY); } catch (_) {} end(false); start(); },
  };

  // ── Replay entry: Settings → Tour (base item, no add-on group) ─────────
  try {
    if (window.SB_API && SB_API.addSettingsItem) {
      SB_API.addSettingsItem({ id: 'menuTour', label: T('menu_tour'), onClick: function () { window.SOUNDBOARD_TOUR.restart(); } });
    }
  } catch (_) {}

  // ── First-run auto-start ────────────────────────────────────────────────
  function maybeAutoStart() {
    var seen = null;
    try { seen = localStorage.getItem(SEEN_KEY); } catch (_) {}
    if (seen) return;
    setTimeout(start, 250);     // let the grid + locale settle
  }
  try {
    if (window.SB_API && SB_API.onReady) SB_API.onReady(maybeAutoStart);   // fires even if app:ready already happened
    else window.addEventListener('load', maybeAutoStart);
  } catch (_) { window.addEventListener('load', maybeAutoStart); }
})();
