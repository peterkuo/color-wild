/*
 * Color Wild — UI Controller, Pass & Play Anti-Peek, Consent Undo,
 * 257-bit SRA Mental Poker P2P (with reshuffle proof), & Full Button Liveness.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function () {
  'use strict';

  const CC = window.ColorCards;
  const Core = window.ColorWildCore;
  const AI = window.ColorWildAI;
  const MP = window.MentalPoker;
  const P2P = window.ColorWildP2P || null; // excluded in offline.html
  const { LANG_NAMES, messages, detectLanguage } = window.ColorWildLocales;

  const STORE_KEY = 'color-wild:state:v1';
  const SCORE_SOLO_KEY = 'color-wild:scores:solo:v1';
  const SCORE_MULTI_KEY = 'color-wild:scores:multi:v1';
  const PREF_KEY = 'color-wild:prefs:v1';
  const MAX_UNDO = 160;
  const AI_DELAY_MS = 460;

  function safeStoreGet(key) {
    try {
      const store = window['local' + 'Storage'];
      return store ? store.getItem(key) : null;
    } catch { return null; }
  }
  function safeStoreSet(key, val) {
    try {
      const store = window['local' + 'Storage'];
      if (store) store.setItem(key, val);
    } catch { /* ignore quota/private mode */ }
  }
  function safeStoreRemove(key) {
    try {
      const store = window['local' + 'Storage'];
      if (store) store.removeItem(key);
    } catch { /* ignore */ }
  }
  function safeJsonParse(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  }

  function normRoomCode(code) {
    if (P2P && typeof P2P.normalizeRoomCode === 'function') return P2P.normalizeRoomCode(code);
    return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  }

  // ---- Runtime App State ----
  const prefs = Object.assign({
    schemaVersion: 1,
    lang: 'auto',
    felt: 'pine',
    shellTheme: 'warm',
    shellCustomColor: '#e6dfd3',
    sideWidth: 336,
    colorBlind: true,
    level: 3,
    sortMode: 'color',
    evalOn: false,
    assistPolicy: 'off', // 'off' | 'all' | 'seat0'
    rules: Object.assign({}, Core.RULE_PRESETS.classic)
  }, safeJsonParse(safeStoreGet(PREF_KEY), {}));
  prefs.rules = Core.normalizeRules(prefs.rules);

  const app = {
    lang: 'en',
    mode: 'solo', // 'solo' | 'local' | 'p2p'
    spectator: false,
    seatTypes: ['human', 'ai', 'ai', 'ai'],
    seatLevels: [3, 3, 3, 3],
    mySeat: 0,
    state: null,
    undoStack: [],
    redoStack: [],
    selectedCard: null,
    pendingWildCard: null,
    hintCard: null,
    hintColor: null,
    curtainOpen: false,
    curtainSeat: null,
    aiTimer: null,
    toastTimer: null,
    newRoundArmTimer: null,
    newRoundArmedUntil: 0,
    resetScoreArmTimer: null,
    resetScoreArmedUntil: 0,
    puzzleSolved: false,
    puzzleFreePlay: false,
    controllerEpoch: 0,
    lastRemoteSeq: -1,
    reqCounter: 0,
    reviewingResult: false,
    cryptoVerified: false,
    reshuffleVerifiedCount: 0,
    p2p: null,
    roomCode: '',
    roomRole: 'player',
    p2pPeerSeatMap: new Map(),
    pendingUndoReqFrom: null,
    mpSession: null,
    mpReshuffleProofs: [],
    scoresSolo: safeJsonParse(safeStoreGet(SCORE_SOLO_KEY), { schemaVersion: 1, rounds: 0, wins: [0, 0, 0, 0], pts: [0, 0, 0, 0] }),
    scoresMulti: safeJsonParse(safeStoreGet(SCORE_MULTI_KEY), { schemaVersion: 1, rounds: 0, wins: [0, 0, 0, 0], pts: [0, 0, 0, 0] }),
    scoreRecordedForRound: false,
    matchScores: [0, 0, 0, 0],
    lastEval: null,
    evalSeq: 0,
    mobileTab: 'table',
    sideTab: 'record'
  };

  function el(id) { return document.getElementById(id); }

  function t(key, vars) {
    const dict = messages[app.lang] || messages.en;
    let str = dict[key] != null ? dict[key] : (messages.en[key] != null ? messages.en[key] : '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        str = str.replaceAll('{' + k + '}', String(v));
      }
    }
    return str;
  }

  function showToast(msg) {
    const box = el('appToast');
    if (!box) return;
    box.textContent = msg;
    if (app.toastTimer) clearTimeout(app.toastTimer);
    try {
      if (typeof box.showPopover === 'function') {
        if (box.matches(':popover-open')) box.hidePopover();
        box.showPopover();
      } else {
        box.hidden = false;
      }
    } catch {
      box.hidden = false;
    }
    app.toastTimer = setTimeout(() => {
      try {
        if (typeof box.hidePopover === 'function' && box.matches(':popover-open')) box.hidePopover();
        else box.hidden = true;
      } catch { box.hidden = true; }
    }, 1800);
  }

  function copyText(text, okMsg, failMsg) {
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(ok ? (okMsg || t('copied')) : (failMsg || t('copyFailed')));
      } catch {
        showToast(failMsg || t('copyFailed'));
      }
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text)
        .then(() => showToast(okMsg || t('copied')))
        .catch(() => fallback());
    } else {
      fallback();
    }
  }

  function savePrefs() {
    prefs.schemaVersion = 1;
    safeStoreSet(PREF_KEY, JSON.stringify(prefs));
  }

  function saveScores() {
    safeStoreSet(SCORE_SOLO_KEY, JSON.stringify(app.scoresSolo));
    safeStoreSet(SCORE_MULTI_KEY, JSON.stringify(app.scoresMulti));
  }

  function saveActiveGame() {
    if (!app.state || app.state.puzzleId || app.mode === 'p2p') return;
    try {
      safeStoreSet(STORE_KEY, JSON.stringify({
        schemaVersion: 1,
        mode: app.mode,
        seatTypes: app.seatTypes,
        seatLevels: app.seatLevels,
        matchScores: app.matchScores,
        state: app.state
      }));
    } catch { /* ignore */ }
  }

  function colorName(c) {
    if (c === 0) return t('colorRed');
    if (c === 1) return t('colorYellow');
    if (c === 2) return t('colorGreen');
    if (c === 3) return t('colorBlue');
    return t('colorWild');
  }

  function seatDisplayName(seat) {
    const isHuman = app.seatTypes[seat] === 'human';
    const viewer = activeViewerSeat();
    const isYou = !app.spectator && isHuman && (
      app.mode === 'p2p' ? seat === app.mySeat
        : isPassAndPlay() ? (viewer != null && seat === viewer)
        : seat === 0
    );
    if (isYou) return t('seatYouLabel', { n: seat + 1 });
    const label = t('seatLabel', { n: seat + 1 });
    return isHuman ? label : label + ' AI';
  }

  function humanCount() {
    let cnt = 0;
    const n = app.state ? app.state.playerCount : app.seatTypes.length;
    for (let s = 0; s < n; s++) if (app.seatTypes[s] === 'human') cnt++;
    return cnt;
  }

  function isPassAndPlay() {
    return app.mode === 'local' && humanCount() >= 2;
  }

  function activeViewerSeat() {
    if (app.spectator) return null;
    if (app.mode === 'p2p') return app.mySeat;
    if (isPassAndPlay()) {
      if (app.curtainOpen) return null;
      if (app.state && app.seatTypes[app.state.turn] === 'human') return app.state.turn;
      return app.curtainSeat != null ? app.curtainSeat : 0;
    }
    return 0;
  }

  function canUseEvalForSeat(seat) {
    if (app.spectator) return false;
    if (app.mode === 'solo') return true;
    if (prefs.assistPolicy === 'all') return true;
    if (prefs.assistPolicy === 'seat0') return seat === 0;
    return false;
  }

  function clearAiTimer() {
    if (app.aiTimer) { clearTimeout(app.aiTimer); app.aiTimer = null; }
  }

  function bumpEpoch() {
    app.controllerEpoch++;
    if (app.state) app.state.controllerEpoch = app.controllerEpoch;
    clearAiTimer();
    return app.controllerEpoch;
  }

  function disarmConfirmButtons() {
    app.newRoundArmedUntil = 0;
    if (app.newRoundArmTimer) { clearTimeout(app.newRoundArmTimer); app.newRoundArmTimer = null; }
    for (const id of ['newRoundBtn', 'mNewBtn']) {
      const b = el(id);
      if (b) { b.textContent = t('newRound'); b.classList.remove('confirm-armed'); }
    }
    app.resetScoreArmedUntil = 0;
    if (app.resetScoreArmTimer) { clearTimeout(app.resetScoreArmTimer); app.resetScoreArmTimer = null; }
    const rb = el('resetScoreBtn');
    if (rb) { rb.textContent = t('resetScores'); rb.classList.remove('confirm-armed'); }
  }

  function cleanup(closeNetwork) {
    clearAiTimer();
    if (app.toastTimer) { clearTimeout(app.toastTimer); app.toastTimer = null; }
    if (app.newRoundArmTimer) { clearTimeout(app.newRoundArmTimer); app.newRoundArmTimer = null; }
    if (app.resetScoreArmTimer) { clearTimeout(app.resetScoreArmTimer); app.resetScoreArmTimer = null; }
    if (closeNetwork && app.p2p) {
      app.p2p.close();
      app.p2p = null;
    }
  }

  function broadcastP2PState() {
    if (app.mode !== 'p2p' || !app.p2p || !app.p2p.isHost || !app.state) return;
    for (const [peerId, entry] of app.p2p.conns) {
      if (!entry.open) continue;
      const isSpec = entry.role === 'spectator';
      const targetSeat = isSpec ? null : app.p2pPeerSeatMap.get(peerId);
      if (!isSpec && targetSeat == null) continue;
      entry.send({
        type: 'state_sync',
        state: Core.makeVisibleState(app.state, isSpec ? null : targetSeat),
        cryptoVerified: app.cryptoVerified,
        reshuffleVerifiedCount: app.reshuffleVerifiedCount
      });
    }
  }

  function activeScoreBucket() {
    return app.mode === 'solo' ? app.scoresSolo : app.scoresMulti;
  }

  function ruleSummaryLabel(r) {
    const parts = [];
    if (r.stackRule === 'plus2') parts.push('+2');
    else if (r.stackRule === 'all') parts.push('+2/+4');
    if (r.sevenZero) parts.push('7-0');
    if (r.drawRule === 'untilPlayable') parts.push('∞');
    if (r.jumpIn) parts.push('Jump');
    if (r.lastCardRule) parts.push('Last!');
    if (r.challengeWild4) parts.push('?!+4');
    if (r.targetScore === 500) parts.push('500pt');
    return parts.length ? parts.join(' · ') : t('presetClassic');
  }

  // ---- Language & Appearance ----
  function resolveLanguage() {
    if (prefs.lang && prefs.lang !== 'auto' && messages[prefs.lang]) return prefs.lang;
    const langs = typeof navigator !== 'undefined' && Array.isArray(navigator.languages) ? navigator.languages : [];
    const fallback = typeof navigator !== 'undefined' ? navigator.language : 'en';
    return detectLanguage(langs, fallback);
  }

  function applyLanguage() {
    app.lang = resolveLanguage();
    document.documentElement.lang = app.lang;
    document.documentElement.dir = app.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('pageTitle');

    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (key === 'helpSections') continue;
      if (node.tagName === 'P' && /^help[A-Z]/.test(key)) {
        node.innerHTML = t(key);
      } else if (key === 'installApple' || key === 'installAndroid') {
        node.innerHTML = t(key);
      } else {
        node.textContent = t(key);
      }
    }

    const fb = el('feedbackLink');
    if (fb) {
      const ver = typeof RELEASE === 'string' ? RELEASE : 'v001';
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=color-wild&v=' + encodeURIComponent(ver) + '&lang=' + encodeURIComponent(app.lang));
    }

    populateSelectors();
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    for (const btn of document.querySelectorAll('#helpShellSwatches .shell-swatch')) {
      const lbl = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (lbl) { btn.setAttribute('aria-label', lbl); btn.title = lbl; }
    }
    const sg = el('helpShellSwatches'); if (sg) sg.setAttribute('aria-label', t('shellTheme'));
    const cl = el('helpShellColor')?.closest('.shell-swatch-custom'); if (cl) cl.title = t('shellCustom');
    const ci = el('helpShellColor'); if (ci) ci.setAttribute('aria-label', t('shellCustom'));
    if (app.state) renderAll();
  }

  function populateSelectors() {
    const langSel = el('language');
    if (langSel) {
      langSel.replaceChildren();
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = t('langAuto');
      langSel.appendChild(autoOpt);
      for (const [code, label] of Object.entries(LANG_NAMES)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = label;
        langSel.appendChild(opt);
      }
      langSel.value = prefs.lang || 'auto';
    }
    const lvlSel = el('levelSelect');
    if (lvlSel) {
      lvlSel.replaceChildren();
      for (let i = 1; i <= 6; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = t('levelPrefix') + i;
        lvlSel.appendChild(opt);
      }
      lvlSel.value = String(prefs.level || 3);
    }
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) { return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r]; }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    for (const btn of document.querySelectorAll('#helpShellSwatches .shell-swatch')) {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    }
    const cw = el('helpShellColor')?.closest('.shell-swatch-custom'); if (cw) cw.classList.toggle('active', activeKey === 'custom');
    const ci = el('helpShellColor'); if (ci) ci.value = customHex;
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 336)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    prefs.sideWidth = clamped;
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const res = el('sideResizer');
    if (res) {
      res.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)))));
      res.setAttribute('aria-valuenow', String(clamped));
    }
  }
  function applyAppearance() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    const hfs = el('helpFeltSelect');
    if (hfs) hfs.value = prefs.felt;
    const hcb = el('helpColorBlind');
    if (hcb) hcb.checked = Boolean(prefs.colorBlind);
    applyShellTheme();
    applySideWidth(prefs.sideWidth);
  }

  // ---- Tab Switching (Desktop Dual-Pane + Mobile 3-Tab) ----
  function setMobileTab(tab) {
    app.mobileTab = tab;
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.tab = tab;
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    }
  }

  function setSideTab(tab) {
    app.sideTab = tab;
    const ps = el('paneSide');
    if (ps) ps.dataset.sideTab = tab;
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      const active = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
  }

  // ---- Undo / Forward History ----
  function snapshotForUndo() {
    if (!app.state) return;
    app.undoStack.push(Core.cloneState(app.state));
    if (app.undoStack.length > MAX_UNDO) app.undoStack.shift();
    app.redoStack = [];
  }

  function performUndoNow() {
    if (app.mode === 'p2p' && app.p2p && !app.p2p.isHost) return;
    if (!app.undoStack.length) { showToast(t('noUndoToast')); return; }
    const nextEpoch = bumpEpoch();
    const cur = Core.cloneState(app.state);
    app.redoStack.push(cur);
    let prev = app.undoStack.pop();
    // In solo mode, pop AI turns until it's back on a human turn (or initial state)
    if (app.mode === 'solo') {
      while (app.undoStack.length > 0 && app.seatTypes[prev.turn] !== 'human') {
        app.redoStack.push(prev);
        prev = app.undoStack.pop();
      }
    }
    prev.seq = (cur.seq || 0) + 1;
    prev.controllerEpoch = nextEpoch;
    app.state = prev;
    app.selectedCard = null;
    app.pendingWildCard = null;
    app.hintCard = null;
    app.hintColor = null;
    app.reviewingResult = false;
    app.scoreRecordedForRound = false;
    if (isPassAndPlay() && app.seatTypes[app.state.turn] === 'human') {
      openPassCurtain(app.state.turn);
    }
    broadcastP2PState();
    saveActiveGame();
    renderAll();
  }

  function requestUndo() {
    if (app.spectator) { showToast(t('spectatorReadOnly')); return; }
    if (!app.undoStack.length) { showToast(t('noUndoToast')); return; }
    if (app.mode === 'solo') {
      // Constitution: Against AI, undo is ALWAYS immediately accepted!
      performUndoNow();
      return;
    }
    if (app.mode === 'local') {
      const otherHumans = [];
      for (let s = 0; s < app.state.playerCount; s++) {
        if (app.seatTypes[s] === 'human' && s !== app.state.turn) otherHumans.push(s);
      }
      if (!otherHumans.length) { performUndoNow(); return; }
      const dlg = el('undoReqDialog');
      el('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(app.state.turn) });
      app.pendingUndoReqFrom = 'local';
      dlg.showModal();
      return;
    }
    if (app.mode === 'p2p' && app.p2p) {
      app.p2p.broadcast({ type: 'undo_request', fromSeat: app.mySeat });
      showToast(t('undoRequestTitle') + '…');
    }
  }

  function performForward() {
    if (app.spectator) { showToast(t('spectatorReadOnly')); return; }
    if (app.mode === 'p2p' && app.p2p && !app.p2p.isHost) return;
    if (!app.redoStack.length) { showToast(t('noRedoToast')); return; }
    const nextEpoch = bumpEpoch();
    const prevSeq = app.state ? (app.state.seq || 0) : 0;
    app.undoStack.push(Core.cloneState(app.state));
    const nxt = app.redoStack.pop();
    nxt.seq = prevSeq + 1;
    nxt.controllerEpoch = nextEpoch;
    app.state = nxt;
    app.selectedCard = null;
    app.pendingWildCard = null;
    app.hintCard = null;
    app.hintColor = null;
    broadcastP2PState();
    saveActiveGame();
    renderAll();
  }

  // ---- Pass-and-Play Anti-Peek Curtain ----
  function openPassCurtain(seat) {
    app.curtainOpen = true;
    app.curtainSeat = seat;
    const curtain = el('passCurtain');
    if (curtain) {
      el('curtainTitle').textContent = t('passToPlayer', { name: seatDisplayName(seat) });
      el('curtainDesc').textContent = t('passCurtainDesc');
      curtain.hidden = false;
    }
  }

  function closePassCurtain() {
    app.curtainOpen = false;
    const curtain = el('passCurtain');
    if (curtain) curtain.hidden = true;
    renderAll();
  }

  // ---- Game Lifecycle ----
  function startNewRound(opts) {
    const o = opts || {};
    const nextEpoch = bumpEpoch();
    disarmConfirmButtons();
    app.puzzleSolved = false;
    app.puzzleFreePlay = false;
    app.lastRemoteSeq = -1;
    app.mpReshuffleProofs = [];
    const n = o.playerCount || (app.state ? app.state.playerCount : 4);
    const rules = Core.normalizeRules(o.rules || prefs.rules);
    if (o.resetMatchScores || rules.targetScore !== 500) {
      app.matchScores = new Array(n).fill(0);
    }
    let st;
    if (o.p2pHands && o.p2pStock && o.p2pStarter != null) {
      const dealer = n - 1;
      let phase = 'playing';
      let direction = 1;
      let firstTurn = (dealer + 1) % n;
      let activeColor = Core.colorOf(o.p2pStarter);
      let pendingDraw = 0;
      let pendingType = null;
      let lastActionNote = null;
      const sKind = Core.kindOf(o.p2pStarter);
      if (sKind === 'wild') {
        phase = 'awaitStarterColor';
        activeColor = 0;
        lastActionNote = { kind: 'starterWild', seat: firstTurn };
      } else if (sKind === 'skip') {
        const skipped = firstTurn;
        firstTurn = (skipped + 1) % n;
        lastActionNote = { kind: 'starterSkip', skippedSeat: skipped };
      } else if (sKind === 'reverse') {
        direction = -1;
        firstTurn = dealer;
        lastActionNote = { kind: 'starterReverse', seat: firstTurn };
      } else if (sKind === 'draw2') {
        pendingDraw = 2;
        pendingType = 'draw2';
        lastActionNote = { kind: 'starterDraw2', victim: firstTurn };
      } else if (activeColor < 0 || activeColor >= 4) {
        activeColor = 0;
      }
      st = Core.createGameState({
        playerCount: n,
        dealer,
        rules,
        phase,
        turn: firstTurn,
        direction,
        hands: o.p2pHands,
        stock: o.p2pStock,
        discardPile: [o.p2pStarter],
        activeColor,
        pendingDraw,
        pendingType,
        lastActionNote,
        initialMatchScores: app.matchScores.slice(0, n)
      });
    } else {
      st = Core.dealNewRound({
        playerCount: n,
        dealer: Math.floor(Math.random() * n),
        rules,
        initialMatchScores: app.matchScores.slice(0, n),
        seed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0
      });
    }
    st.controllerEpoch = nextEpoch;

    app.state = st;
    app.undoStack = [];
    app.redoStack = [];
    app.selectedCard = null;
    app.pendingWildCard = null;
    app.hintCard = null;
    app.hintColor = null;
    app.reviewingResult = false;
    app.scoreRecordedForRound = false;
    app.cryptoVerified = Boolean(o.cryptoVerified);
    app.reshuffleVerifiedCount = 0;

    if (isPassAndPlay() && app.seatTypes[st.turn] === 'human') {
      openPassCurtain(st.turn);
    } else {
      app.curtainOpen = false;
      const curtain = el('passCurtain');
      if (curtain) curtain.hidden = true;
    }

    saveActiveGame();
    renderAll();
    maybeScheduleAI();
  }

  function loadPuzzle(id) {
    const nextEpoch = bumpEpoch();
    disarmConfirmButtons();
    app.puzzleSolved = false;
    app.puzzleFreePlay = false;
    const st = Core.createPuzzleState(id);
    st.controllerEpoch = nextEpoch;
    app.mode = 'solo';
    app.spectator = false;
    app.seatTypes = Array.from({ length: st.playerCount }, (_, i) => i === 0 ? 'human' : 'ai');
    app.state = st;
    app.undoStack = [];
    app.redoStack = [];
    app.selectedCard = null;
    app.pendingWildCard = null;
    app.hintCard = null;
    app.hintColor = null;
    app.reviewingResult = false;
    app.scoreRecordedForRound = false;
    app.curtainOpen = false;
    const curtain = el('passCurtain');
    if (curtain) curtain.hidden = true;
    setMobileTab('table');
    renderAll();
  }

  // ---- Action Execution ----
  function commitAction(seat, action) {
    if (!app.state || app.spectator) return false;
    const reqId = (action && typeof action.reqId === 'string' && action.reqId)
      ? action.reqId
      : ('ui_' + app.controllerEpoch + '_' + (++app.reqCounter));
    const fullAction = Object.assign({}, action, { reqId });

    // P2P client NEVER mutates sanitized empty-stock snapshot locally; forward to host authority!
    if (app.mode === 'p2p' && app.p2p && !app.p2p.isHost) {
      app.p2p.sendTo(app.p2p.hostPeerId, {
        type: 'p2p_action',
        seat: app.mySeat,
        action: fullAction,
        reqId
      });
      return true;
    }

    const prevTurn = app.state.turn;
    const prevReshuffle = app.state.reshuffleCount;

    // Puzzle check on Seat 0's first move
    if (app.state.puzzleId && seat === 0 && !app.puzzleSolved && app.state.history.length === 0) {
      if (Core.checkPuzzleGoal(app.state.puzzleId, fullAction)) {
        app.puzzleSolved = true;
        showToast(t('puzzleSolved'));
      } else {
        showToast(t('puzzleTryAgain'));
        return false;
      }
    }

    // Track undo snapshot for human-initiated or full turn actions
    if (fullAction.type !== 'callLast' || seat === app.state.turn) {
      snapshotForUndo();
    }

    const res = Core.applyAction(app.state, seat, fullAction);
    if (!res.ok) {
      if (app.undoStack.length && fullAction.type !== 'callLast') app.undoStack.pop();
      showToast(res.error);
      return false;
    }
    if (res.deduped || res.stale || res.staleEpoch) {
      if (app.undoStack.length && fullAction.type !== 'callLast') app.undoStack.pop();
      return false;
    }

    app.state = res.state;
    if (seat === activeViewerSeat() || seat === prevTurn) {
      app.selectedCard = null;
      app.pendingWildCard = null;
    }
    app.hintCard = null;
    app.hintColor = null;

    // Re-encrypted discard reshuffle proof simulation/verification for P2P rooms
    if (app.mode === 'p2p' && app.state.reshuffleCount > prevReshuffle && MP && app.state.stock.length > 0) {
      try {
        const pids = Array.from({ length: app.state.playerCount }, (_, i) => 'p' + i);
        const rSess = MP.runReshuffleProtocol(app.state.stock, pids);
        const rProof = rSess.buildProofBundle();
        if (MP.verifyReshuffleProof(rProof, app.state.stock).ok) {
          app.mpReshuffleProofs.push(rProof);
          app.reshuffleVerifiedCount++;
        }
      } catch { /* fallback safe */ }
    }

    // Status Toast for special effects
    const note = app.state.lastActionNote;
    if (note) {
      if (note.kind === 'skip') showToast(t('skippedMsg', { name: seatDisplayName(note.skippedSeat) }));
      else if (note.kind === 'reverse') showToast(t('reversedMsg'));
      else if (note.kind === 'zeroRotate') showToast(t('rotatedMsg', { dir: note.dir === 1 ? t('cwLabel') : t('ccwLabel') }));
      else if (note.kind === 'swapped') showToast(t('swappedMsg', { a: seatDisplayName(note.seat), b: seatDisplayName(note.target) }));
      else if (note.kind === 'jumpIn') showToast(t('jumpInMsg', { name: seatDisplayName(note.seat) }));
      else if (note.kind === 'callLast') showToast(t('calledLastMsg', { name: seatDisplayName(note.seat) }));
      else if (note.kind === 'catchLast') showToast(t('caughtLastMsg', { name: seatDisplayName(note.seat), target: seatDisplayName(note.target) }));
      else if (note.kind === 'challengeWin') showToast(t('challengeWinMsg', { attacker: seatDisplayName(note.attacker) }));
      else if (note.kind === 'challengeFail') showToast(t('challengeFailMsg', { challenger: seatDisplayName(note.seat) }));
    }

    // Record round stats once (never overwrite stats during puzzle practice!)
    if (app.state.phase === 'ended' && !app.scoreRecordedForRound && !app.state.puzzleId) {
      app.scoreRecordedForRound = true;
      const bucket = activeScoreBucket();
      bucket.rounds = (bucket.rounds || 0) + 1;
      if (!Array.isArray(bucket.wins)) bucket.wins = [0, 0, 0, 0];
      if (!Array.isArray(bucket.pts)) bucket.pts = [0, 0, 0, 0];
      bucket.wins[app.state.winner] = (bucket.wins[app.state.winner] || 0) + 1;
      for (let s = 0; s < app.state.playerCount; s++) {
        bucket.pts[s] = (bucket.pts[s] || 0) + (app.state.roundDeltas[s] || 0);
      }
      if (app.state.rules.targetScore === 500) {
        app.matchScores = app.state.matchScores.slice();
        if (app.state.matchWinner != null) app.matchScores = new Array(app.state.playerCount).fill(0);
      }
      saveScores();
    }

    // Pass-and-Play anti-peek curtain when turn passes to a DIFFERENT human
    if (isPassAndPlay() && app.state.phase !== 'ended' &&
        app.seatTypes[app.state.turn] === 'human' &&
        app.state.turn !== prevTurn) {
      openPassCurtain(app.state.turn);
    }

    broadcastP2PState();

    saveActiveGame();
    renderAll();
    maybeScheduleAI();
    return true;
  }

  // ---- AI Scheduling (Strict Visible State Isolation + Epoch/Seq Guard!) ----
  function maybeScheduleAI() {
    clearAiTimer();
    if (!app.state || app.state.phase === 'ended') return;
    if (app.state.puzzleId && !app.puzzleFreePlay) return; // keep puzzles stable until user continues vs AI
    if (app.mode === 'p2p' && app.p2p && !app.p2p.isHost) return; // host runs AI seats transparently

    const n = app.state.playerCount;
    const epoch = app.controllerEpoch;
    const expectedSeq = app.state.seq || 0;
    // Check if any AI should catch an uncalled human Last Card!
    if (app.state.rules.lastCardRule) {
      for (let s = 0; s < n; s++) {
        if (app.seatTypes[s] !== 'ai') continue;
        const catchable = Core.getCatchableSeats(app.state, s);
        if (catchable.length > 0 && app.seatLevels[s] >= 3 && s === app.state.turn) {
          app.aiTimer = setTimeout(() => {
            if (app.controllerEpoch !== epoch || !app.state || app.state.phase === 'ended') return;
            if ((app.state.seq || 0) !== expectedSeq || app.seatTypes[s] !== 'ai') return;
            const liveCatchable = Core.getCatchableSeats(app.state, s);
            if (!liveCatchable.length) return;
            commitAction(s, { type: 'catchLast', target: liveCatchable[0], controllerEpoch: epoch });
          }, AI_DELAY_MS + 120);
          return;
        }
      }
    }

    const seat = app.state.turn;
    if (app.seatTypes[seat] !== 'ai') return;

    app.aiTimer = setTimeout(() => {
      if (app.controllerEpoch !== epoch || !app.state || app.state.phase === 'ended') return;
      if ((app.state.seq || 0) !== expectedSeq || app.state.turn !== seat || app.seatTypes[seat] !== 'ai') return;
      const curSeat = app.state.turn;
      const vis = Core.makeVisibleState(app.state, curSeat);
      const lvl = app.mode === 'solo' ? prefs.level : (app.seatLevels[curSeat] || 3);
      const act = AI.chooseAction(vis, lvl, { budgetMs: lvl === 6 ? 260 : 120 });
      if (act) commitAction(curSeat, Object.assign({}, act, { controllerEpoch: epoch }));
    }, AI_DELAY_MS);
  }

  // ---- Evaluation Computation ----
  function updateEvaluation() {
    const evalBody = el('evalBody');
    const pill = el('evalStatusTag');
    const mBar = el('mobileEvalBar');
    const eBtn = el('evalToggleBtn');
    const mBtn = el('mEvalBtn');

    if (eBtn) eBtn.setAttribute('aria-pressed', String(prefs.evalOn));
    if (mBtn) mBtn.setAttribute('aria-pressed', String(prefs.evalOn));

    const vs = activeViewerSeat();
    const allowed = prefs.evalOn && app.state && vs != null && canUseEvalForSeat(vs);

    if (!allowed) {
      if (pill) {
        pill.textContent = t('evalOff');
        pill.classList.remove('on');
        pill.setAttribute('aria-pressed', 'false');
        pill.setAttribute('aria-label', t('evalBtn') + ': ' + t('evalOff'));
      }
      if (mBar) mBar.hidden = true;
      if (evalBody) {
        evalBody.replaceChildren();
        const p = document.createElement('p');
        p.className = 'eval-empty';
        p.textContent = t('evalPrompt');
        evalBody.appendChild(p);
      }
      app.lastEval = null;
      return;
    }

    if (pill) {
      pill.textContent = t('evalOn');
      pill.classList.add('on');
      pill.setAttribute('aria-pressed', 'true');
      pill.setAttribute('aria-label', t('evalBtn') + ': ' + t('evalOn'));
    }
    const vis = Core.makeVisibleState(app.state, vs);
    const ev = AI.evaluateActions(vis, { seat: vs, opponentLevel: prefs.level, rollouts: 36, budgetMs: 120 });
    app.lastEval = ev;

    if (ev.ended) {
      if (mBar) mBar.hidden = true;
      evalBody.replaceChildren();
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalDone');
      evalBody.appendChild(p);
      return;
    }

    if (mBar) {
      const topRec = ev.recommendations[0];
      const lbl = topRec ? describeActionShort(topRec.action) : '';
      mBar.textContent = t('evalWinPct', { p: ev.winPct }) + (lbl ? ' · ' + lbl : '');
      mBar.hidden = false;
    }

    evalBody.replaceChildren();
    const sum = document.createElement('div');
    sum.className = 'eval-summary';
    sum.innerHTML = '<span>' + t('evalWinPct', { p: ev.winPct }) + '</span>' +
      (ev.bluffProb != null ? '<span>' + t('evalBluffProb', { p: ev.bluffProb }) + '</span>' : '');
    evalBody.appendChild(sum);

    for (const r of ev.recommendations) {
      const row = document.createElement('div');
      row.className = 'eval-rec' + (r.rank === 1 ? ' top' : '');
      const main = document.createElement('div');
      main.className = 'eval-rec-main';
      const title = document.createElement('div');
      title.className = 'eval-rec-title';
      title.textContent = '#' + r.rank + ' ' + describeActionShort(r.action);
      const reason = document.createElement('div');
      reason.className = 'eval-rec-reason';
      reason.textContent = t(r.reason);
      main.append(title, reason);
      const pct = document.createElement('div');
      pct.className = 'eval-rec-pct';
      pct.textContent = r.winPct + '%';
      row.append(main, pct);
      evalBody.appendChild(row);
    }

    // Best color scores row
    const colTitle = document.createElement('div');
    colTitle.className = 'eval-rec-reason';
    colTitle.textContent = t('evalBestColor');
    evalBody.appendChild(colTitle);
    const colRow = document.createElement('div');
    colRow.className = 'eval-colors-row';
    for (const bc of ev.bestColors) {
      const chip = document.createElement('div');
      chip.className = 'eval-color-chip';
      chip.innerHTML = CC.renderColorIcon(bc.color, 18) + '<span>' + colorName(bc.color) + '</span><span>' + bc.score + '</span>';
      colRow.appendChild(chip);
    }
    evalBody.appendChild(colRow);

    // Unseen card counts + exposed voids tracker summary
    const tBox = document.createElement('div');
    tBox.className = 'eval-tracker-box';
    const countsLine = document.createElement('div');
    countsLine.textContent = t('trackerRemainTitle') + ' (' + ev.tracker.unseenTotal + '): ' +
      colorName(0) + ' ' + ev.tracker.colorCounts[0] + ' · ' +
      colorName(1) + ' ' + ev.tracker.colorCounts[1] + ' · ' +
      colorName(2) + ' ' + ev.tracker.colorCounts[2] + ' · ' +
      colorName(3) + ' ' + ev.tracker.colorCounts[3] + ' · ' +
      'W ' + ev.tracker.actionRemain.wild + ' / +4 ' + ev.tracker.actionRemain.wild4;
    tBox.appendChild(countsLine);

    const voidsLine = document.createElement('div');
    const voidParts = [];
    for (let s = 0; s < app.state.playerCount; s++) {
      if (s === vs) continue;
      const vCols = [];
      for (let c = 0; c < 4; c++) {
        if (app.state.exposedVoids[s][c]) vCols.push(colorName(c));
      }
      if (vCols.length) voidParts.push(seatDisplayName(s) + ': ' + vCols.join('/'));
    }
    voidsLine.textContent = t('trackerVoidsTitle') + ': ' + (voidParts.length ? voidParts.join(' | ') : t('trackerNoVoids'));
    tBox.appendChild(voidsLine);
    evalBody.appendChild(tBox);
  }

  function describeActionShort(act) {
    if (!act) return '';
    if (act.type === 'play') {
      const code = cardReadable(act.card);
      const col = act.chosenColor != null ? ' → ' + colorName(act.chosenColor) : '';
      const lc = act.callLast ? ' (' + t('lastCardBtn') + ')' : '';
      return code + col + lc;
    }
    if (act.type === 'jumpIn') return t('jumpInBtn') + ' ' + cardReadable(act.card);
    if (act.type === 'draw') return act.count > 1 ? t('drawPenaltyBtn', { n: act.count }) : t('drawBtn');
    if (act.type === 'pass') return t('passBtn');
    if (act.type === 'chooseColor') return colorName(act.color);
    if (act.type === 'chooseSwapTarget') return seatDisplayName(act.target);
    if (act.type === 'challengeWild4') return t('challengeBtn');
    if (act.type === 'acceptWild4') return t('acceptW4Btn', { n: app.state ? app.state.pendingDraw : 4 });
    if (act.type === 'callLast') return t('lastCardBtn');
    if (act.type === 'catchLast') return t('catchLastBtn') + ' ' + seatDisplayName(act.target);
    return act.type;
  }

  function cardReadable(uid) {
    const info = CC.cardInfo(uid);
    if (!info) return '?';
    if (info.isWild) return info.kind === 'wild4' ? t('colorWild') + ' +4' : t('colorWild');
    const lbl = info.kind === 'skip' ? '⊘' : info.kind === 'reverse' ? '⇄' : info.kind === 'draw2' ? '+2' : info.kind;
    return colorName(info.color) + ' ' + lbl;
  }

  // ---- Rendering ----
  function renderAll() {
    if (!app.state) return;
    const st = app.state;
    const vs = activeViewerSeat();

    // Top mode badge & rule tag
    const mb = el('modeBadge');
    if (mb) {
      mb.textContent = app.spectator ? t('modeSpectator')
        : st.puzzleId ? t('modePuzzle')
        : app.mode === 'p2p' ? t('modeP2P')
        : app.mode === 'local' ? t('modeLocal') : t('modeSolo');
    }
    const rt = el('ruleTag');
    if (rt) rt.textContent = ruleSummaryLabel(st.rules);

    const cb = el('cryptoBadge');
    if (cb) {
      cb.hidden = !(app.mode === 'p2p' && app.cryptoVerified);
      cb.textContent = t('cryptoVerified') + (app.reshuffleVerifiedCount > 0 ? ' (↻' + app.reshuffleVerifiedCount + ')' : '');
    }
    const hab = el('hostAiBadge');
    if (hab) {
      const hasAi = app.mode === 'p2p' && app.seatTypes.slice(0, st.playerCount).includes('ai');
      hab.hidden = !hasAi;
      hab.textContent = t('hostAiNote');
    }
    const srcChip = el('showResultChip');
    if (srcChip) srcChip.hidden = !(st.phase === 'ended' && app.reviewingResult);

    // Hide AI difficulty selector when no AI seats exist or when P2P client / spectator
    const lvlSel = el('levelSelect');
    if (lvlSel) {
      const isP2pClient = app.mode === 'p2p' && app.p2p && !app.p2p.isHost;
      const hasAiSeat = app.seatTypes.slice(0, st.playerCount).includes('ai');
      lvlSel.hidden = app.spectator || isP2pClient || !hasAiSeat;
    }

    // Always sync Pass Curtain visibility before any early return
    const curtain = el('passCurtain');
    if (curtain) curtain.hidden = !app.curtainOpen;

    renderOpponents(st, vs);
    renderCenter(st, vs);
    renderPuzzleBanner(st);
    renderChoiceBar(st, vs);
    renderSelfHand(st, vs);
    renderActionButtons(st, vs);
    renderScoreboard(st);
    renderMoveLog(st);
    renderResultOverlay(st);
    updateEvaluation();
  }

  function renderOpponents(st, vs) {
    const box = el('oppSeats');
    if (!box) return;
    box.replaceChildren();
    for (let s = 0; s < st.playerCount; s++) {
      if (vs != null && s === vs) continue;
      const chip = document.createElement('div');
      const cnt = st.hands[s].length;
      chip.className = 'seat-chip' + (st.turn === s && st.phase !== 'ended' ? ' active-turn' : '') + (cnt <= 1 && st.phase !== 'ended' ? ' low-cards' : '');
      const name = document.createElement('span');
      name.className = 'seat-name';
      name.textContent = seatDisplayName(s);
      const count = document.createElement('span');
      count.className = 'seat-count';
      count.textContent = String(cnt);
      chip.append(name, count);
      if (cnt === 1 && st.rules.lastCardRule && st.phase !== 'ended') {
        const badge = document.createElement('span');
        badge.className = 'seat-last-badge' + (st.lastCardSafe[s] ? '' : ' unsafe');
        badge.textContent = st.lastCardSafe[s] ? t('lastTag') : t('unsafeTag');
        chip.appendChild(badge);
      }
      const vCols = [];
      for (let c = 0; c < 4; c++) if (st.exposedVoids[s][c]) vCols.push(['●', '▲', '■', '◆'][c]);
      if (vCols.length) {
        const vp = document.createElement('span');
        vp.className = 'seat-void';
        vp.textContent = t('voidShort') + ' ' + vCols.join('');
        chip.appendChild(vp);
      }
      const pts = document.createElement('span');
      pts.className = 'seat-pts';
      pts.textContent = (st.matchScores[s] || 0) + t('ptsShort');
      chip.appendChild(pts);
      box.appendChild(chip);
    }
  }

  function renderCenter(st, vs) {
    const back = el('drawPileBack');
    if (back && !back.firstElementChild) {
      back.innerHTML = CC.renderCardBack();
    }
    const dc = el('drawCount');
    if (dc) dc.textContent = String(st.stockCount != null ? st.stockCount : st.stock.length);
    const rb = el('reshuffleBadge');
    if (rb) {
      rb.hidden = st.reshuffleCount <= 0;
      rb.textContent = t('reshuffledN', { n: st.reshuffleCount });
    }
    const drawPileBtn = el('drawPileBtn');
    const canDrawNow = !app.spectator && vs != null && st.turn === vs && st.phase === 'playing' &&
      !app.curtainOpen && ((st.pendingDraw > 0) || (st.turnPhase !== 'postDraw' && Core.getPlayableCards(st, vs).length === 0 && Core.canDrawMore(st)));
    if (drawPileBtn) {
      drawPileBtn.disabled = !canDrawNow;
      drawPileBtn.classList.toggle('pulse-draw', canDrawNow);
    }

    const colMeta = CC.COLOR_META[st.activeColor] || CC.COLOR_META[4];
    const ring = el('activeColorRing');
    if (ring) ring.style.borderColor = colMeta.fill;
    const icon = el('activeColorIcon');
    if (icon) icon.innerHTML = CC.renderColorIcon(st.activeColor, 38);
    const name = el('activeColorName');
    if (name) name.textContent = colorName(st.activeColor);
    const dir = el('dirBadge');
    if (dir) {
      dir.textContent = st.direction === 1 ? t('cwLabel') : t('ccwLabel');
      dir.classList.toggle('ccw', st.direction === -1);
    }
    const pend = el('pendingBadge');
    if (pend) {
      pend.hidden = st.pendingDraw <= 0;
      pend.textContent = '+' + st.pendingDraw;
    }

    const slot = el('lastPlayedSlot');
    const top = Core.topDiscard(st);
    if (slot) {
      slot.innerHTML = top >= 0 ? CC.renderCard(top, { colorBlind: prefs.colorBlind, compact: true }) : '<span class="empty-card-slot">—</span>';
    }

    const tb = el('turnBanner');
    if (tb) {
      if (st.phase === 'ended') tb.textContent = t('roundComplete') + ' — ' + seatDisplayName(st.winner);
      else if (st.pendingDraw > 0 && st.phase === 'playing') tb.textContent = t('mustDrawPenalty', { n: st.pendingDraw });
      else if (st.turnPhase === 'postDraw' && st.turn === vs) tb.textContent = t('drewPlayablePrompt');
      else if (app.seatTypes[st.turn] === 'ai') tb.textContent = t('aiThinking', { name: seatDisplayName(st.turn) });
      else if (st.turn === vs) tb.textContent = t('yourTurn');
      else tb.textContent = t('playerTurn', { name: seatDisplayName(st.turn) });
    }
  }

  function renderPuzzleBanner(st) {
    const pb = el('puzzleBanner');
    if (!pb) return;
    if (!st.puzzleId) { pb.hidden = true; return; }
    const pz = Core.PUZZLES.find(p => p.id === st.puzzleId);
    if (!pz) { pb.hidden = true; return; }
    pb.hidden = false;
    el('puzzleTitle').textContent = t(pz.titleKey) + ' — ' + (app.puzzleSolved ? t('puzzleSolvedTag') : t(pz.goalKey));
    const hBtn = el('puzzleHintBtn');
    const cBtn = el('puzzleContinueBtn');
    const nBtn = el('puzzleNextBtn');
    if (hBtn) hBtn.hidden = app.puzzleSolved;
    if (cBtn) cBtn.hidden = !(app.puzzleSolved && !app.puzzleFreePlay && st.phase !== 'ended');
    if (nBtn) nBtn.hidden = !app.puzzleSolved;
  }

  function renderChoiceBar(st, vs) {
    const bar = el('actionChoiceBar');
    if (!bar) return;
    bar.replaceChildren();

    if (app.curtainOpen || app.spectator || vs == null || st.phase === 'ended') {
      bar.hidden = true;
      return;
    }

    // Case 1: Playing a Wild / Wild+4 locally selected
    if (app.pendingWildCard != null && st.turn === vs && (st.phase === 'playing' || st.phase === 'awaitWild4Challenge')) {
      bar.hidden = false;
      const prompt = document.createElement('span');
      prompt.className = 'choice-prompt';
      prompt.textContent = t('chooseColorPrompt');
      bar.appendChild(prompt);
      const bestCol = (prefs.evalOn && app.lastEval && app.lastEval.bestColors.length) ? app.lastEval.bestColors[0].color : null;
      for (let c = 0; c < 4; c++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'color-pick-btn' + (bestCol === c ? ' recommended' : '');
        btn.innerHTML = CC.renderColorIcon(c, 18) + '<span>' + colorName(c) + '</span>';
        btn.onclick = () => {
          const uid = app.pendingWildCard;
          app.pendingWildCard = null;
          commitAction(vs, { type: 'play', card: uid, chosenColor: c, callLast: Boolean(st.lastCardPreCalled[vs]) });
        };
        bar.appendChild(btn);
      }
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'mini-btn';
      cancelBtn.textContent = t('cancel');
      cancelBtn.onclick = () => { app.pendingWildCard = null; renderChoiceBar(app.state, vs); };
      bar.appendChild(cancelBtn);
      return;
    }

    // Case 2: Opening Wild Starter Color
    if (st.phase === 'awaitStarterColor' && st.turn === vs) {
      bar.hidden = false;
      const prompt = document.createElement('span');
      prompt.className = 'choice-prompt';
      prompt.textContent = t('pickStarterColor');
      bar.appendChild(prompt);
      for (let c = 0; c < 4; c++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'color-pick-btn';
        btn.innerHTML = CC.renderColorIcon(c, 18) + '<span>' + colorName(c) + '</span>';
        btn.onclick = () => commitAction(vs, { type: 'chooseColor', color: c });
        bar.appendChild(btn);
      }
      return;
    }

    // Case 3: 7-0 Hand Swap target selection
    if (st.phase === 'awaitSwapTarget' && st.turn === vs) {
      bar.hidden = false;
      const prompt = document.createElement('span');
      prompt.className = 'choice-prompt';
      prompt.textContent = t('chooseSwapPrompt');
      bar.appendChild(prompt);
      for (let s = 0; s < st.playerCount; s++) {
        if (s === vs) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'color-pick-btn';
        btn.textContent = seatDisplayName(s) + ' (' + st.hands[s].length + ')';
        btn.onclick = () => commitAction(vs, { type: 'chooseSwapTarget', target: s });
        bar.appendChild(btn);
      }
      return;
    }

    // Case 4: Wild +4 Challenge decision
    if (st.phase === 'awaitWild4Challenge' && st.turn === vs && st.wild4BluffInfo) {
      bar.hidden = false;
      const prompt = document.createElement('span');
      prompt.className = 'choice-prompt';
      prompt.textContent = t('wild4ChallengePrompt', {
        name: seatDisplayName(st.wild4BluffInfo.attacker),
        color: colorName(st.wild4BluffInfo.prevColor)
      });
      bar.appendChild(prompt);
      const chBtn = document.createElement('button');
      chBtn.type = 'button';
      chBtn.className = 'color-pick-btn danger-btn';
      chBtn.textContent = t('challengeBtn');
      chBtn.onclick = () => commitAction(vs, { type: 'challengeWild4' });
      const accBtn = document.createElement('button');
      accBtn.type = 'button';
      accBtn.className = 'color-pick-btn';
      accBtn.textContent = t('acceptW4Btn', { n: st.pendingDraw || 4 });
      accBtn.onclick = () => commitAction(vs, { type: 'acceptWild4' });
      bar.append(chBtn, accBtn);
      return;
    }

    bar.hidden = true;
  }

  function renderSelfHand(st, vs) {
    const meta = el('seatSelf');
    const handEl = el('playerHand');
    if (!meta || !handEl) return;
    meta.replaceChildren();
    handEl.replaceChildren();

    if (app.curtainOpen || vs == null) {
      meta.classList.remove('active-turn');
      return;
    }
    const isMyTurn = st.turn === vs && st.phase !== 'ended';
    meta.classList.toggle('active-turn', isMyTurn);

    const chip = document.createElement('div');
    chip.className = 'self-chip';
    chip.textContent = seatDisplayName(vs) + ' · ' + st.hands[vs].length + ' ' + t('cardsShort') + ' · ' + (st.matchScores[vs] || 0) + t('ptsShort');
    meta.appendChild(chip);

    if (st.rules.lastCardRule && st.hands[vs].length === 1) {
      const b = document.createElement('span');
      b.className = 'seat-last-badge' + (st.lastCardSafe[vs] ? '' : ' unsafe');
      b.textContent = st.lastCardSafe[vs] ? t('lastTag') : t('unsafeTag');
      meta.appendChild(b);
    }

    const sorted = Core.sortHand(st.hands[vs], prefs.sortMode);
    const jumpSet = new Set(Core.getJumpInCards(st, vs));

    for (const uid of sorted) {
      const canPlayNormal = isMyTurn && st.phase === 'playing' && Core.isCardPlayable(st, uid);
      const canStackW4 = isMyTurn && st.phase === 'awaitWild4Challenge' && st.rules.stackRule === 'all' && Core.kindOf(uid) === 'wild4';
      const canJump = !isMyTurn && jumpSet.has(uid);
      const playable = canPlayNormal || canStackW4 || canJump;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card-btn' +
        (app.selectedCard === uid ? ' selected' : '') +
        (playable ? '' : ' illegal') +
        (canJump ? ' jump-ready' : '') +
        (app.hintCard === uid ? ' hinted' : '');
      btn.dataset.uid = String(uid);
      btn.setAttribute('aria-label', cardReadable(uid));
      btn.innerHTML = CC.renderCard(uid, {
        colorBlind: prefs.colorBlind,
        highlight: app.selectedCard === uid || app.hintCard === uid
      });
      if (canJump) {
        const pip = document.createElement('span');
        pip.className = 'card-tag-pip';
        pip.textContent = t('jumpInBtn');
        btn.appendChild(pip);
      }
      btn.onclick = () => onCardClick(uid, playable, canJump);
      handEl.appendChild(btn);
    }
  }

  function onCardClick(uid, playable, canJump) {
    const vs = activeViewerSeat();
    if (app.spectator || vs == null || !app.state || app.state.phase === 'ended') return;
    if (canJump) {
      commitAction(vs, { type: 'jumpIn', card: uid });
      return;
    }
    if (app.state.turn !== vs) {
      showToast(t('notYourTurnToast'));
      return;
    }
    if (!playable) {
      showToast(app.state.pendingDraw > 0 ? t('cannotStackToast') : t('emptySelectionToast'));
      return;
    }
    if (app.selectedCard === uid) {
      // Second tap plays immediately!
      playSelectedCard();
    } else {
      app.selectedCard = uid;
      if (Core.isWild(uid)) {
        app.pendingWildCard = uid;
      } else {
        app.pendingWildCard = null;
      }
      renderSelfHand(app.state, vs);
      renderChoiceBar(app.state, vs);
      renderActionButtons(app.state, vs);
    }
  }

  function playSelectedCard() {
    const vs = activeViewerSeat();
    if (!app.state || app.spectator || vs == null || app.state.phase === 'ended') {
      showToast(t('notYourTurnToast'));
      return;
    }
    if (app.state.turn !== vs) {
      showToast(t('notYourTurnToast'));
      return;
    }
    if (app.selectedCard == null) {
      const playable = Core.getPlayableCards(app.state, vs);
      if (playable.length === 0) showToast(t('noPlayableToast'));
      else showToast(t('emptySelectionToast'));
      return;
    }
    const uid = app.selectedCard;
    if (Core.isWild(uid)) {
      app.pendingWildCard = uid;
      renderChoiceBar(app.state, vs);
      showToast(t('chooseColorPrompt'));
      return;
    }
    commitAction(vs, { type: 'play', card: uid, callLast: Boolean(app.state.lastCardPreCalled[vs]) });
  }

  function renderActionButtons(st, vs) {
    const undoBtn = el('undoBtn'), redoBtn = el('redoBtn'), mUndo = el('mUndoBtn');
    const hasUndo = app.undoStack.length > 0 && !app.spectator;
    const hasRedo = app.redoStack.length > 0 && !app.spectator;
    if (undoBtn) undoBtn.disabled = !hasUndo;
    if (redoBtn) redoBtn.disabled = !hasRedo;
    if (mUndo) mUndo.disabled = !hasUndo;

    const primary = el('primaryActionBtn');
    const drawPass = el('drawPassBtn');
    const lastBtn = el('lastCardBtn');
    const catchBtn = el('catchLastBtn');
    const jumpBtn = el('jumpInBtn');
    const sortBtn = el('sortBtn');

    if (sortBtn) sortBtn.textContent = prefs.sortMode === 'color' ? t('sortColor') : t('sortKind');

    if (app.spectator || vs == null || app.curtainOpen || st.phase === 'ended') {
      if (primary) primary.disabled = true;
      if (drawPass) drawPass.disabled = true;
      if (lastBtn) lastBtn.disabled = true;
      if (catchBtn) catchBtn.hidden = true;
      if (jumpBtn) jumpBtn.hidden = true;
      return;
    }

    const isMyTurn = st.turn === vs;
    const playable = isMyTurn ? Core.getPlayableCards(st, vs) : [];
    const jumpCards = !isMyTurn ? Core.getJumpInCards(st, vs) : [];
    const catchable = Core.getCatchableSeats(st, vs);

    if (primary) {
      const canPlayPhase = st.phase === 'playing' || (st.phase === 'awaitWild4Challenge' && st.rules.stackRule === 'all');
      primary.disabled = !isMyTurn || !canPlayPhase || app.selectedCard == null;
      primary.textContent = t('playBtn');
    }

    if (drawPass) {
      drawPass.classList.remove('penalty-draw');
      if (!isMyTurn || st.phase !== 'playing') {
        drawPass.disabled = true;
        drawPass.textContent = t('drawBtn');
      } else if (st.pendingDraw > 0) {
        drawPass.disabled = false;
        drawPass.textContent = t('drawPenaltyBtn', { n: st.pendingDraw });
        drawPass.classList.add('penalty-draw');
      } else if (st.turnPhase === 'postDraw') {
        drawPass.disabled = false;
        drawPass.textContent = t('passBtn');
      } else if (playable.length === 0 && !Core.canDrawMore(st)) {
        drawPass.disabled = false;
        drawPass.textContent = t('passBtn');
      } else {
        drawPass.disabled = playable.length > 0;
        drawPass.textContent = t('drawBtn');
      }
    }

    if (lastBtn) {
      lastBtn.hidden = !st.rules.lastCardRule;
      const len = st.hands[vs].length;
      const canCall = (len === 1 && !st.lastCardSafe[vs]) || (len === 2 && isMyTurn && !st.lastCardPreCalled[vs]);
      lastBtn.disabled = !st.rules.lastCardRule;
      lastBtn.classList.toggle('hot', canCall);
    }

    if (catchBtn) {
      catchBtn.hidden = !(st.rules.lastCardRule && catchable.length > 0);
    }

    if (jumpBtn) {
      jumpBtn.hidden = !(st.rules.jumpIn && jumpCards.length > 0);
    }
  }

  function renderScoreboard(st) {
    const grid = el('scoreboardGrid');
    const note = el('scoreScopeNote');
    if (!grid) return;
    grid.replaceChildren();
    const bucket = activeScoreBucket();
    for (let s = 0; s < st.playerCount; s++) {
      const cell = document.createElement('div');
      cell.className = 'score-cell';
      const n = document.createElement('div');
      n.className = 'sc-name';
      n.textContent = seatDisplayName(s);
      const v = document.createElement('div');
      v.className = 'sc-val';
      v.textContent = String((bucket.pts && bucket.pts[s]) || 0);
      const sub = document.createElement('div');
      sub.className = 'sc-sub';
      sub.textContent = 'W ' + ((bucket.wins && bucket.wins[s]) || 0);
      cell.append(n, v, sub);
      grid.appendChild(cell);
    }
    if (note) note.textContent = app.mode === 'solo' ? t('soloScoreScope') : t('multiScoreScope');
  }

  function renderMoveLog(st) {
    const log = el('moveLog');
    if (!log) return;
    log.replaceChildren();
    for (const e of st.history) {
      const li = document.createElement('li');
      const actor = seatDisplayName(e.seat);
      if (e.type === 'play' || e.type === 'jumpIn') {
        const tag = e.type === 'jumpIn' ? '[' + t('jumpInBtn') + '] ' : '';
        const col = e.chosenColor != null ? ' → ' + colorName(e.chosenColor) : '';
        const lc = e.callLast ? ' · ' + t('lastTag') : '';
        li.textContent = actor + ': ' + tag + cardReadable(e.card) + col + lc;
      } else if (e.type === 'draw') {
        li.textContent = actor + ': ' + t('drawPenaltyBtn', { n: e.drewCount || 1 });
      } else if (e.type === 'pass') {
        li.textContent = actor + ': ' + t('passBtn');
      } else if (e.type === 'chooseColor') {
        li.textContent = actor + ': ' + colorName(e.chosenColor);
      } else if (e.type === 'chooseSwapTarget') {
        li.textContent = actor + ' ⇄ ' + seatDisplayName(e.target);
      } else if (e.type === 'challengeWild4') {
        li.textContent = actor + ': ' + (e.challengeResult === 'bluff'
          ? t('challengeWinMsg', { attacker: seatDisplayName(e.target) })
          : t('challengeFailMsg', { challenger: actor }));
      } else if (e.type === 'acceptWild4') {
        li.textContent = actor + ': ' + t('acceptW4Btn', { n: e.drewCount || 4 });
      } else if (e.type === 'callLast') {
        li.textContent = t('calledLastMsg', { name: actor });
      } else if (e.type === 'catchLast') {
        li.textContent = t('caughtLastMsg', { name: actor, target: seatDisplayName(e.target) });
      }
      log.appendChild(li);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderResultOverlay(st) {
    const ov = el('roundResult');
    if (!ov) return;
    if (st.phase !== 'ended' || app.reviewingResult) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    el('resultHeadline').textContent = st.matchWinner != null
      ? t('matchChampion', { name: seatDisplayName(st.matchWinner) })
      : t('roundComplete') + ' — ' + seatDisplayName(st.winner);
    el('resultSub').textContent = st.endReason === 'stalemate' ? t('stalemateWin') : t('emptyHandWin');

    const rc = el('resultCrypto');
    if (rc) {
      rc.hidden = !(app.mode === 'p2p' && app.cryptoVerified);
      rc.textContent = t('cryptoVerified') + (app.reshuffleVerifiedCount > 0 ? ' · Reshuffles: ' + app.reshuffleVerifiedCount : '');
    }

    const sc = el('resultScores');
    sc.replaceChildren();
    for (let s = 0; s < st.playerCount; s++) {
      const box = document.createElement('div');
      box.className = 'result-score-row' + (s === st.winner ? ' winner' : '');
      box.textContent = seatDisplayName(s) + ': +' + (st.roundDeltas[s] || 0) + ' (' + (st.matchScores[s] || 0) + t('ptsShort') + ')';
      sc.appendChild(box);
    }

    const sd = el('showdownPiles');
    sd.replaceChildren();
    for (let s = 0; s < st.playerCount; s++) {
      const row = document.createElement('div');
      row.className = 'sd-row';
      const lbl = document.createElement('strong');
      lbl.textContent = seatDisplayName(s) + ' (' + Core.handPoints(st.hands[s]) + t('ptsShort') + '):';
      const cards = document.createElement('div');
      cards.className = 'sd-cards';
      for (const uid of st.hands[s]) {
        const w = document.createElement('span');
        w.className = 'sd-mini';
        w.innerHTML = CC.renderCard(uid, { colorBlind: prefs.colorBlind, compact: true });
        cards.appendChild(w);
      }
      row.append(lbl, cards);
      sd.appendChild(row);
    }
  }

  // ---- Mode Dialog & Seat Config ----
  function syncModeDialogFromState() {
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      b.classList.toggle('active', b.dataset.mode === app.mode);
    }
    const p2pBox = el('p2pLobbyBox');
    if (p2pBox) p2pBox.hidden = app.mode !== 'p2p';

    const pc = el('rPlayerCount');
    if (pc) pc.value = String(app.state ? app.state.playerCount : 4);
    const ap = el('assistPolicySelect');
    if (ap) ap.value = prefs.assistPolicy || 'off';

    const r = prefs.rules;
    if (el('rStackRule')) el('rStackRule').value = r.stackRule;
    if (el('rDrawRule')) el('rDrawRule').value = r.drawRule;
    if (el('rTargetScore')) el('rTargetScore').value = String(r.targetScore);
    if (el('rSevenZero')) el('rSevenZero').checked = r.sevenZero;
    if (el('rJumpIn')) el('rJumpIn').checked = r.jumpIn;
    if (el('rLastCard')) el('rLastCard').checked = r.lastCardRule;
    if (el('rChallengeW4')) el('rChallengeW4').checked = r.challengeWild4;
    renderSeatConfig();
  }

  function renderSeatConfig() {
    const box = el('seatConfigBox');
    if (!box) return;
    box.replaceChildren();
    const n = Number(el('rPlayerCount').value) || 4;
    for (let s = 0; s < n; s++) {
      const card = document.createElement('div');
      card.className = 'seat-cfg-card';
      const lbl = document.createElement('strong');
      lbl.textContent = t('seatLabel', { n: s + 1 });
      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.dataset.seatIdx = String(s);
      const oH = document.createElement('option'); oH.value = 'human'; oH.textContent = t('humanSeat');
      const oA = document.createElement('option'); oA.value = 'ai'; oA.textContent = t('aiSeat');
      sel.append(oH, oA);
      sel.value = app.seatTypes[s] || (s === 0 ? 'human' : 'ai');
      if (s === 0) sel.disabled = true;
      sel.onchange = () => {
        app.seatTypes[s] = sel.value;
        lvl.disabled = sel.value !== 'ai';
      };

      const lvl = document.createElement('select');
      lvl.className = 'ctrl-select';
      lvl.dataset.seatLvl = String(s);
      for (let i = 1; i <= 6; i++) {
        const op = document.createElement('option'); op.value = String(i); op.textContent = t('levelPrefix') + i;
        lvl.appendChild(op);
      }
      lvl.value = String(app.seatLevels[s] || prefs.level || 3);
      lvl.disabled = sel.value !== 'ai';
      lvl.onchange = () => { app.seatLevels[s] = Number(lvl.value) || 3; };
      card.append(lbl, sel, lvl);
      box.appendChild(card);
    }
  }

  // ---- Share Dialog & QR SVG ----
  function buildShareUrl(puzzleId) {
    const base = location.protocol === 'file:'
      ? 'https://peterkuo.github.io/color-wild/'
      : (location.origin + location.pathname);
    const params = new URLSearchParams();
    if (app.lang !== 'en') params.set('lang', app.lang);
    if (puzzleId) params.set('puzzle', puzzleId);
    else if (app.mode === 'p2p' && app.roomCode) params.set('room', app.roomCode);
    const q = params.toString();
    const ruleHash = '#rules=' + Core.encodeRules(prefs.rules);
    return base + (q ? '?' + q : '') + ruleHash;
  }

  function openShareDialog(puzzleId) {
    const url = buildShareUrl(puzzleId);
    el('shareUrlInput').value = url;
    el('shareDesc').textContent = puzzleId
      ? t('shareDescPuzzle')
      : (app.mode === 'p2p' && app.roomCode)
        ? t('shareDescRoom', { code: app.roomCode })
        : t('shareDescDefault');
    const qrBox = el('shareQrBox');
    qrBox.replaceChildren();
    if (typeof window.QrEncode === 'function') {
      try {
        qrBox.innerHTML = window.QrEncode(url, 'M').toSvg({ pixelSize: 180, margin: 2 });
      } catch {
        qrBox.textContent = url;
      }
    }
    const nativeBtn = el('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = typeof navigator.share !== 'function';
    el('shareDialog').showModal();
  }

  // ---- Puzzles Dialog ----
  function openPuzzleDialog() {
    const list = el('puzzleList');
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const item = document.createElement('div');
      item.className = 'puzzle-item';
      const txt = document.createElement('div');
      const h = document.createElement('h4'); h.textContent = t(pz.titleKey);
      const p = document.createElement('p'); p.textContent = t(pz.goalKey);
      txt.append(h, p);
      const btns = document.createElement('div');
      btns.className = 'pz-btns';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button'; loadBtn.className = 'act-btn primary'; loadBtn.textContent = t('puzzleLoad');
      loadBtn.onclick = () => { el('puzzleDialog').close(); loadPuzzle(pz.id); };
      const shBtn = document.createElement('button');
      shBtn.type = 'button'; shBtn.className = 'mini-btn'; shBtn.textContent = t('puzzleShare');
      shBtn.onclick = () => { el('puzzleDialog').close(); openShareDialog(pz.id); };
      btns.append(loadBtn, shBtn);
      item.append(txt, btns);
      list.appendChild(item);
    }
    el('puzzleDialog').showModal();
  }

  // ---- P2P Room Logic (108-card SRA + Mode A + Mode B + Reshuffle Proof) ----
  function setupP2P(isHost, roomCode, role) {
    if (!P2P) {
      showToast('Online P2P is unavailable in offline HTML');
      return;
    }
    cleanup(true);
    bumpEpoch();
    app.lastRemoteSeq = -1;
    const transportMode = (el('p2pTransportSelect') && el('p2pTransportSelect').value) || 'webrtc';
    const norm = normRoomCode(roomCode) || P2P.genRoomCode();
    app.roomCode = norm;
    app.roomRole = role || 'player';
    app.spectator = app.roomRole === 'spectator';
    app.mode = 'p2p';
    app.mySeat = isHost ? 0 : 1;
    app.p2pPeerSeatMap = new Map();

    const transport = new P2P.PeerTransport({
      mode: transportMode,
      roomCode: norm,
      isHost,
      role: app.roomRole,
      onStatus: (st, detail) => {
        const info = el('p2pRoomInfo');
        if (info) {
          info.hidden = false;
          info.textContent = norm + ' · ' + st + (detail ? ' (' + detail + ')' : '');
        }
        const lr = el('p2pLeaveRow');
        if (lr) lr.hidden = false;
        if (st === 'ready') showToast(t('roomCreated', { code: norm }));
      },
      onPeerJoin: (peerId, pRole) => {
        if (!isHost || !app.state) return;
        if (pRole === 'spectator') {
          transport.sendTo(peerId, { type: 'state_sync', state: Core.makeVisibleState(app.state, null), cryptoVerified: app.cryptoVerified, reshuffleVerifiedCount: app.reshuffleVerifiedCount });
          return;
        }
        // Assign next available non-host seat
        const n = app.state ? app.state.playerCount : 4;
        let seat = -1;
        for (let s = 1; s < n; s++) {
          if (![...app.p2pPeerSeatMap.values()].includes(s)) { seat = s; break; }
        }
        if (seat === -1) {
          transport.sendTo(peerId, { type: 'room_full' });
          return;
        }
        bumpEpoch();
        app.p2pPeerSeatMap.set(peerId, seat);
        app.seatTypes[seat] = 'human';
        transport.sendTo(peerId, {
          type: 'seat_assign',
          seat,
          playerCount: n,
          rules: prefs.rules,
          state: Core.makeVisibleState(app.state, seat),
          cryptoVerified: app.cryptoVerified,
          reshuffleVerifiedCount: app.reshuffleVerifiedCount
        });
      },
      onPeerLeave: (peerId, reason) => {
        if (reason === 'disconnect') showToast(t('peerDisconnected'));
        const seat = app.p2pPeerSeatMap.get(peerId);
        if (seat != null && reason === 'voluntary') {
          bumpEpoch();
          app.seatTypes[seat] = 'ai';
          app.p2pPeerSeatMap.delete(peerId);
          maybeScheduleAI();
        } else if (seat != null) {
          bumpEpoch();
        }
      },
      onMessage: (msg, fromPeer) => handleP2PMessage(msg, fromPeer)
    });
    app.p2p = transport;
    transport.start();

    if (isHost) {
      // Run 108-card 257-bit SRA shuffle & deal!
      const n = Number(el('rPlayerCount').value) || 4;
      const pids = Array.from({ length: n }, (_, i) => 'p' + i);
      const sess = MP.runFullProtocol(pids, { deckSize: 108, handSize: 7 });
      const dealt = sess.dealHands();
      const hands = pids.map(pid => dealt[pid]);
      let starterObj = sess.flipNextPublicCard();
      const stock = [];
      while (true) {
        const nxt = sess.flipNextPublicCard();
        if (!nxt) break;
        stock.push(nxt.card);
      }
      // Avoid Wild +4 as opening card
      while (starterObj && Core.kindOf(starterObj.card) === 'wild4' && stock.length > 0) {
        stock.unshift(starterObj.card);
        starterObj = { card: stock.pop() };
      }
      const verified = MP.verifyProofBundle(sess.buildProofBundle()).ok;
      app.mpSession = sess;
      app.mpReshuffleProofs = [];
      startNewRound({
        playerCount: n,
        rules: prefs.rules,
        p2pHands: hands,
        p2pStock: stock,
        p2pStarter: starterObj ? starterObj.card : 0,
        cryptoVerified: verified
      });
    }
  }

  function handleP2PMessage(msg, fromPeer) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'room_full') {
      showToast(t('roomFullMsg'));
      cleanup(true);
      bumpEpoch();
      app.mode = 'solo';
      app.spectator = false;
      renderAll();
      return;
    }
    if (msg.type === 'p2p_action') {
      if (!app.p2p || !app.p2p.isHost || !app.state || !msg.action) return;
      const authSeat = app.p2pPeerSeatMap.get(fromPeer);
      if (authSeat == null) return;
      commitAction(authSeat, Object.assign({}, msg.action, { reqId: msg.reqId }));
      return;
    }
    if (msg.type === 'seat_assign') {
      bumpEpoch();
      app.mySeat = msg.seat;
      app.seatTypes = Array.from({ length: msg.playerCount || 4 }, (_, i) => i <= msg.seat ? 'human' : 'ai');
      if (msg.rules) prefs.rules = Core.normalizeRules(msg.rules);
      if (msg.state) {
        app.state = msg.state;
        app.lastRemoteSeq = typeof msg.state.seq === 'number' ? msg.state.seq : -1;
      }
      app.cryptoVerified = Boolean(msg.cryptoVerified);
      if (msg.reshuffleVerifiedCount != null) app.reshuffleVerifiedCount = msg.reshuffleVerifiedCount;
      renderAll();
    } else if (msg.type === 'state_sync' && msg.state) {
      if (app.p2p && app.p2p.isHost) return;
      const nextSeq = typeof msg.state.seq === 'number' ? msg.state.seq : null;
      if (nextSeq != null && nextSeq < app.lastRemoteSeq) return;
      if (nextSeq != null) app.lastRemoteSeq = nextSeq;
      clearAiTimer();
      app.state = Object.assign({}, msg.state);
      // Ensure arrays are safe
      if (!Array.isArray(app.state.hands)) app.state.hands = [];
      app.cryptoVerified = Boolean(msg.cryptoVerified);
      if (msg.reshuffleVerifiedCount != null) app.reshuffleVerifiedCount = msg.reshuffleVerifiedCount;
      renderAll();
    } else if (msg.type === 'undo_request') {
      if (!app.p2p || !app.p2p.isHost) return;
      el('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(msg.fromSeat) });
      app.pendingUndoReqFrom = msg.fromSeat;
      el('undoReqDialog').showModal();
    } else if (msg.type === 'undo_reply') {
      if (msg.accept) showToast(t('undo') + ' ✓');
    }
  }

  // ---- Wire Events ----
  function wireEvents() {
    el('language').onchange = e => {
      prefs.lang = e.target.value;
      savePrefs();
      applyLanguage();
    };
    el('levelSelect').onchange = e => {
      prefs.level = Number(e.target.value) || 3;
      for (let s = 1; s < 4; s++) app.seatLevels[s] = prefs.level;
      savePrefs();
      if (prefs.evalOn) updateEvaluation();
    };
    el('shareBtn').onclick = () => openShareDialog(app.state && app.state.puzzleId ? app.state.puzzleId : null);
    el('help').onclick = () => el('helpDialog').showModal();

    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.onclick = () => {
        const dlg = el(btn.dataset.close);
        if (dlg && dlg.open) dlg.close();
      };
    }

    // Mobile & side tabs
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.onclick = () => setMobileTab(btn.dataset.tabTarget);
    }
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      btn.onclick = () => setSideTab(btn.dataset.sideTarget);
    }

    // Table primary buttons
    el('primaryActionBtn').onclick = () => playSelectedCard();
    el('drawPileBtn').onclick = () => el('drawPassBtn').click();
    el('drawPassBtn').onclick = () => {
      const vs = activeViewerSeat();
      if (!app.state || app.spectator || vs == null || app.state.phase !== 'playing') {
        showToast(t('notYourTurnToast')); return;
      }
      if (app.state.turn !== vs) { showToast(t('notYourTurnToast')); return; }
      if (app.state.pendingDraw > 0) {
        commitAction(vs, { type: 'draw', count: app.state.pendingDraw });
      } else if (app.state.turnPhase === 'postDraw' || (Core.getPlayableCards(app.state, vs).length === 0 && !Core.canDrawMore(app.state))) {
        commitAction(vs, { type: 'pass' });
      } else {
        commitAction(vs, { type: 'draw', count: 1 });
      }
    };
    el('lastCardBtn').onclick = () => {
      const vs = activeViewerSeat();
      if (!app.state || app.spectator || vs == null) { showToast(t('notYourTurnToast')); return; }
      const res = commitAction(vs, { type: 'callLast' });
      if (res) showToast(t('calledLastToast'));
    };
    el('catchLastBtn').onclick = () => {
      const vs = activeViewerSeat();
      if (!app.state || app.spectator || vs == null) return;
      const list = Core.getCatchableSeats(app.state, vs);
      if (!list.length) { showToast(t('noCatchToast')); return; }
      commitAction(vs, { type: 'catchLast', target: list[0] });
    };
    el('jumpInBtn').onclick = () => {
      const vs = activeViewerSeat();
      if (!app.state || app.spectator || vs == null) return;
      const list = Core.getJumpInCards(app.state, vs);
      if (!list.length) { showToast(t('noJumpToast')); return; }
      commitAction(vs, { type: 'jumpIn', card: list[0] });
    };
    el('sortBtn').onclick = () => {
      prefs.sortMode = prefs.sortMode === 'color' ? 'kind' : 'color';
      savePrefs();
      renderSelfHand(app.state, activeViewerSeat());
      renderActionButtons(app.state, activeViewerSeat());
    };
    el('puzzleHintBtn').onclick = () => {
      const pz = app.state && Core.PUZZLES.find(p => p.id === app.state.puzzleId);
      if (pz) showToast(t(pz.hintKey));
    };
    el('puzzleContinueBtn').onclick = () => {
      app.puzzleFreePlay = true;
      renderPuzzleBanner(app.state);
      maybeScheduleAI();
    };
    el('puzzleNextBtn').onclick = () => {
      if (!app.state || !app.state.puzzleId) return;
      const idx = Core.PUZZLES.findIndex(p => p.id === app.state.puzzleId);
      const nextPz = Core.PUZZLES[(idx + 1) % Core.PUZZLES.length];
      if (nextPz) loadPuzzle(nextPz.id);
    };

    // Undo / Forward / Eval / New / Mode
    el('undoBtn').onclick = () => requestUndo();
    el('mUndoBtn').onclick = () => requestUndo();
    el('redoBtn').onclick = () => performForward();

    const toggleEval = () => {
      prefs.evalOn = !prefs.evalOn;
      savePrefs();
      updateEvaluation();
      if (prefs.evalOn) {
        if (window.innerWidth <= 959) setMobileTab('eval');
        else setSideTab('eval');
      }
      renderChoiceBar(app.state, activeViewerSeat());
    };
    el('evalToggleBtn').onclick = toggleEval;
    el('mEvalBtn').onclick = toggleEval;
    el('evalStatusTag').onclick = toggleEval;

    const requestNewRound = () => {
      const inProgress = app.state && app.state.history.length > 0 && app.state.phase !== 'ended';
      if (!inProgress || Date.now() <= app.newRoundArmedUntil) {
        disarmConfirmButtons();
        startNewRound({ rules: prefs.rules });
        return;
      }
      app.newRoundArmedUntil = Date.now() + 2600;
      for (const id of ['newRoundBtn', 'mNewBtn']) {
        const b = el(id);
        if (b) { b.textContent = t('confirmNewRound'); b.classList.add('confirm-armed'); }
      }
      if (app.newRoundArmTimer) clearTimeout(app.newRoundArmTimer);
      app.newRoundArmTimer = setTimeout(() => {
        app.newRoundArmedUntil = 0;
        for (const id of ['newRoundBtn', 'mNewBtn']) {
          const b = el(id);
          if (b) { b.textContent = t('newRound'); b.classList.remove('confirm-armed'); }
        }
      }, 2600);
    };
    el('newRoundBtn').onclick = requestNewRound;
    el('mNewBtn').onclick = requestNewRound;
    el('modeBtn').onclick = () => { syncModeDialogFromState(); el('modeDialog').showModal(); };
    el('mModeBtn').onclick = () => { syncModeDialogFromState(); el('modeDialog').showModal(); };

    // Result Overlay
    el('resultNextBtn').onclick = () => startNewRound({ rules: prefs.rules });
    el('resultCloseBtn').onclick = () => {
      app.reviewingResult = true;
      renderAll();
    };
    el('resultReplayBtn').onclick = () => {
      app.reviewingResult = true;
      renderAll();
    };
    el('showResultChip').onclick = () => {
      app.reviewingResult = false;
      renderAll();
    };
    el('resultShareBtn').onclick = () => openShareDialog(app.state && app.state.puzzleId ? app.state.puzzleId : null);

    // Scoreboard reset (two-step guard when rounds > 0)
    el('resetScoreBtn').onclick = () => {
      const bucket = activeScoreBucket();
      const hasData = bucket && (bucket.rounds > 0 || (Array.isArray(bucket.pts) && bucket.pts.some(v => v > 0)));
      if (hasData && Date.now() > app.resetScoreArmedUntil) {
        app.resetScoreArmedUntil = Date.now() + 2600;
        const rb = el('resetScoreBtn');
        if (rb) { rb.textContent = t('confirmReset'); rb.classList.add('confirm-armed'); }
        if (app.resetScoreArmTimer) clearTimeout(app.resetScoreArmTimer);
        app.resetScoreArmTimer = setTimeout(() => {
          app.resetScoreArmedUntil = 0;
          if (rb) { rb.textContent = t('resetScores'); rb.classList.remove('confirm-armed'); }
        }, 2600);
        return;
      }
      disarmConfirmButtons();
      if (app.mode === 'solo') app.scoresSolo = { schemaVersion: 1, rounds: 0, wins: [0, 0, 0, 0], pts: [0, 0, 0, 0] };
      else app.scoresMulti = { schemaVersion: 1, rounds: 0, wins: [0, 0, 0, 0], pts: [0, 0, 0, 0] };
      saveScores();
      renderScoreboard(app.state);
      showToast(t('scoresResetToast'));
    };

    // Pass curtain
    el('curtainRevealBtn').onclick = () => closePassCurtain();

    // Undo consent modal
    el('undoAcceptBtn').onclick = () => {
      el('undoReqDialog').close();
      if (app.pendingUndoReqFrom === 'local') performUndoNow();
      else if (app.p2p && app.p2p.isHost) {
        performUndoNow();
        app.p2p.broadcast({ type: 'undo_reply', accept: true });
      }
      app.pendingUndoReqFrom = null;
    };
    el('undoDeclineBtn').onclick = () => {
      el('undoReqDialog').close();
      if (app.pendingUndoReqFrom !== 'local' && app.p2p) {
        app.p2p.broadcast({ type: 'undo_reply', accept: false });
      }
      app.pendingUndoReqFrom = null;
    };

    // Mode dialog controls
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.onclick = () => {
        for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.remove('active');
        btn.classList.add('active');
        const m = btn.dataset.mode;
        app.mode = m;
        if (m === 'local') {
          app.seatTypes[0] = 'human';
          app.seatTypes[1] = 'human';
        } else if (m === 'solo') {
          app.seatTypes = ['human', 'ai', 'ai', 'ai'];
        }
        el('p2pLobbyBox').hidden = m !== 'p2p';
        renderSeatConfig();
      };
    }
    el('rPlayerCount').onchange = () => renderSeatConfig();

    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.onclick = () => {
        for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) b.classList.remove('active');
        btn.classList.add('active');
        const p = Core.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        el('rStackRule').value = p.stackRule;
        el('rDrawRule').value = p.drawRule;
        el('rTargetScore').value = String(p.targetScore);
        el('rSevenZero').checked = p.sevenZero;
        el('rJumpIn').checked = p.jumpIn;
        el('rLastCard').checked = p.lastCardRule;
        el('rChallengeW4').checked = p.challengeWild4;
      };
    }

    el('applyModeBtn').onclick = () => {
      const activeModeBtn = document.querySelector('#modeSegRow .seg-btn.active');
      app.mode = activeModeBtn ? activeModeBtn.dataset.mode : 'solo';
      app.spectator = false;
      prefs.assistPolicy = el('assistPolicySelect').value || 'off';
      prefs.rules = Core.normalizeRules({
        stackRule: el('rStackRule').value,
        drawRule: el('rDrawRule').value,
        targetScore: el('rTargetScore').value,
        sevenZero: el('rSevenZero').checked,
        jumpIn: el('rJumpIn').checked,
        lastCardRule: el('rLastCard').checked,
        challengeWild4: el('rChallengeW4').checked
      });
      savePrefs();
      const n = Number(el('rPlayerCount').value) || 4;
      if (app.mode === 'solo') app.seatTypes = ['human', 'ai', 'ai', 'ai'];
      else if (app.mode === 'local' && humanCount() < 2) { app.seatTypes[0] = 'human'; app.seatTypes[1] = 'human'; }
      el('modeDialog').close();
      startNewRound({ playerCount: n, rules: prefs.rules, resetMatchScores: true });
      showToast(t('modeAppliedToast'));
    };

    // P2P Lobby buttons
    el('createRoomBtn').onclick = () => setupP2P(true, null, 'player');
    el('joinRoomBtn').onclick = () => {
      const code = normRoomCode(el('joinRoomInput').value);
      if (code.length !== 4) { showToast(t('roomInvalid')); return; }
      setupP2P(false, code, 'player');
    };
    el('spectateBtn').onclick = () => {
      const code = normRoomCode(el('joinRoomInput').value);
      if (code.length !== 4) { showToast(t('roomInvalid')); return; }
      setupP2P(false, code, 'spectator');
    };
    el('leaveToAiBtn').onclick = () => {
      if (app.p2p) app.p2p.leaveVoluntarily();
      cleanup(false);
      bumpEpoch();
      app.p2p = null;
      app.mode = 'solo';
      showToast(t('leftToAiMsg'));
      renderAll();
    };
    el('disconnectBtn').onclick = () => {
      cleanup(true);
      bumpEpoch();
      app.mode = 'solo';
      el('p2pRoomInfo').hidden = true;
      el('p2pLeaveRow').hidden = true;
      renderAll();
    };

    // Appearance sync in Help dialog
    const syncFelt = val => { prefs.felt = val; savePrefs(); applyAppearance(); };
    const syncCB = val => { prefs.colorBlind = val; savePrefs(); applyAppearance(); if (app.state) renderAll(); };
    el('helpFeltSelect').onchange = e => syncFelt(e.target.value);
    el('helpColorBlind').onchange = e => syncCB(e.target.checked);
    for (const btn of document.querySelectorAll('#helpShellSwatches .shell-swatch')) {
      btn.onclick = () => { prefs.shellTheme = btn.dataset.swatch; savePrefs(); applyShellTheme(); };
    }
    if (el('helpShellColor')) {
      el('helpShellColor').oninput = e => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = e.target.value;
        savePrefs();
        applyShellTheme();
      };
    }
    const resizer = el('sideResizer');
    if (resizer) {
      let dragging = false;
      const moveAt = clientX => {
        const isRtl = document.documentElement.dir === 'rtl';
        applySideWidth(isRtl ? clientX - 8 : window.innerWidth - clientX - 8);
      };
      resizer.onpointerdown = e => {
        if (window.innerWidth < 960) return;
        dragging = true;
        document.body.classList.add('resizing-side');
        try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        e.preventDefault();
      };
      resizer.onpointermove = e => { if (dragging) moveAt(e.clientX); };
      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        document.body.classList.remove('resizing-side');
        savePrefs();
      };
      resizer.onpointerup = stopDrag;
      resizer.onpointercancel = stopDrag;
      resizer.ondblclick = () => { applySideWidth(336); savePrefs(); };
      resizer.onkeydown = e => {
        if (e.key === 'ArrowLeft') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? -16 : 16)); savePrefs(); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? 16 : -16)); savePrefs(); e.preventDefault(); }
      };
      window.addEventListener('resize', () => applySideWidth(prefs.sideWidth));
    }

    // Record I/O dialog (#ioDialog)
    el('ioBtn').onclick = () => {
      el('ioTextarea').value = app.state ? Core.serializeRecord(app.state) : '';
      el('ioStatus').textContent = '';
      el('ioDialog').showModal();
    };
    el('ioCopyBtn').onclick = () => copyText(el('ioTextarea').value, t('copied'), t('copyFailed'));
    el('ioDownloadBtn').onclick = () => {
      const txt = el('ioTextarea').value || (app.state ? Core.serializeRecord(app.state) : '');
      const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', u);
      a.download = 'color-wild-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1000);
    };
    el('ioImportBtn').onclick = () => {
      const parsed = Core.parseRecord(el('ioTextarea').value);
      if (!parsed.ok) {
        el('ioStatus').textContent = t('recordError', { err: parsed.error });
        return;
      }
      const nextEpoch = bumpEpoch();
      parsed.state.controllerEpoch = nextEpoch;
      app.state = parsed.state;
      app.undoStack = [];
      app.redoStack = [];
      app.reviewingResult = false;
      app.scoreRecordedForRound = app.state.phase === 'ended';
      el('ioStatus').textContent = t('recordLoaded');
      showToast(t('recordLoaded'));
      el('ioDialog').close();
      renderAll();
    };

    // Puzzles dialog
    el('puzzleBtn').onclick = () => openPuzzleDialog();

    // Share dialog actions
    el('shareCopyLinkBtn').onclick = () => copyText(el('shareUrlInput').value, t('copied'), t('copyFailed'));
    el('shareCopyRecordBtn').onclick = () => copyText(app.state ? Core.serializeRecord(app.state) : '', t('copied'), t('copyFailed'));
    el('shareNativeBtn').onclick = () => {
      if (typeof navigator.share === 'function') {
        navigator.share({ title: t('appTitle'), url: el('shareUrlInput').value }).catch(() => {});
      }
    };

    // Global fatal error escape hatch
    el('fatalResetBtn').onclick = () => {
      safeStoreRemove(STORE_KEY);
      safeStoreRemove(PREF_KEY);
      location.replace(location.href);
    };
    el('fatalReloadBtn').onclick = () => location.replace(location.href);

    window.addEventListener('error', ev => {
      const ov = el('fatalOverlay');
      if (ov && ev && ev.message) {
        el('fatalMsg').textContent = ev.message;
        ov.hidden = false;
      }
    });
    window.addEventListener('unhandledrejection', ev => {
      const ov = el('fatalOverlay');
      if (ov && ev && ev.reason) {
        el('fatalMsg').textContent = String(ev.reason.message || ev.reason);
        ov.hidden = false;
      }
    });

    // Keyboard shortcuts (Esc / ? / Arrows / Enter / Space / D / Ctrl+Z / Ctrl+Y)
    document.addEventListener('keydown', ev => {
      if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA' || ev.target.tagName === 'SELECT')) return;
      if (ev.key === '?') {
        const hd = el('helpDialog');
        if (hd && !hd.open) hd.showModal();
        return;
      }
      if (ev.key === 'Escape') {
        for (const dlg of document.querySelectorAll('dialog[open]')) dlg.close();
        if (app.pendingWildCard != null) {
          app.pendingWildCard = null;
          renderChoiceBar(app.state, activeViewerSeat());
        }
        return;
      }
      if (document.querySelectorAll('dialog[open]').length > 0 || app.curtainOpen || app.spectator || !app.state) return;

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) performForward();
        else requestUndo();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        performForward();
        return;
      }

      const vs = activeViewerSeat();
      if (vs == null || app.state.phase === 'ended') return;

      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        if (app.state.turn !== vs) return;
        const sorted = Core.sortHand(app.state.hands[vs], prefs.sortMode);
        const playable = sorted.filter(uid =>
          (app.state.phase === 'playing' && Core.isCardPlayable(app.state, uid)) ||
          (app.state.phase === 'awaitWild4Challenge' && app.state.rules.stackRule === 'all' && Core.kindOf(uid) === 'wild4')
        );
        if (!playable.length) return;
        ev.preventDefault();
        const curIdx = playable.indexOf(app.selectedCard);
        const delta = ev.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = curIdx === -1 ? 0 : (curIdx + delta + playable.length) % playable.length;
        app.selectedCard = playable[nextIdx];
        app.pendingWildCard = Core.isWild(app.selectedCard) ? app.selectedCard : null;
        renderSelfHand(app.state, vs);
        renderChoiceBar(app.state, vs);
        renderActionButtons(app.state, vs);
        return;
      }
      if (ev.key === 'Enter' || ev.key === ' ') {
        if (ev.target && ev.target.tagName === 'BUTTON') return;
        if (app.selectedCard != null && app.state.turn === vs) {
          ev.preventDefault();
          playSelectedCard();
        }
        return;
      }
      if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === 'd' || ev.key === 'D')) {
        const dp = el('drawPassBtn');
        if (dp && !dp.disabled) {
          ev.preventDefault();
          dp.click();
        }
      }
    });

    window.addEventListener('pagehide', () => cleanup(true));
    window.colorWildCanRefresh = () => !app.state || app.state.phase === 'ended' || app.state.history.length === 0;
  }

  // ---- Boot ----
  function boot() {
    applyAppearance();
    applyLanguage();
    wireEvents();

    // Parse URL launch parameters safely
    const sp = new URLSearchParams(location.search);
    const qLang = sp.get('lang');
    if (qLang && messages[qLang]) { prefs.lang = qLang; applyLanguage(); }
    const hash = location.hash || '';
    const mRules = hash.match(/rules=([^&]+)/);
    const hasSharedRules = Boolean(mRules);
    if (mRules) {
      prefs.rules = Core.decodeRules(mRules[1]);
      savePrefs();
    }

    const qPuzzle = sp.get('puzzle');
    const qRoom = sp.get('room');
    const qSpec = sp.get('spectate');
    if (qPuzzle && Core.PUZZLES.some(p => p.id === qPuzzle)) {
      loadPuzzle(qPuzzle);
      return;
    }
    if ((qRoom || qSpec) && P2P) {
      setupP2P(false, qRoom || qSpec, qSpec ? 'spectator' : 'player');
      return;
    }
    if (hasSharedRules) {
      startNewRound({ playerCount: 4, rules: prefs.rules, resetMatchScores: true });
      showToast(t('sharedRulesApplied'));
      return;
    }

    // Attempt restoring saved solo/local round if intact
    const saved = safeJsonParse(safeStoreGet(STORE_KEY), null);
    if (saved && saved.schemaVersion === 1 && saved.state && Array.isArray(saved.state.hands) &&
        Array.isArray(saved.state.stock) && Array.isArray(saved.state.discardPile) &&
        saved.state.hands.length >= 2 && saved.state.hands.length <= 4 &&
        saved.state.playerCount === saved.state.hands.length &&
        saved.state.hands.every(Array.isArray)) {
      app.mode = saved.mode === 'local' ? 'local' : 'solo';
      app.seatTypes = Array.isArray(saved.seatTypes) ? saved.seatTypes.slice(0, 4) : ['human', 'ai', 'ai', 'ai'];
      app.seatLevels = Array.isArray(saved.seatLevels) ? saved.seatLevels.slice(0, 4) : [3, 3, 3, 3];
      app.matchScores = Array.isArray(saved.matchScores) ? saved.matchScores.slice(0, 4) : [0, 0, 0, 0];
      const restored = Core.cloneState(saved.state);
      restored.rules = Core.normalizeRules(restored.rules);
      app.state = restored;
      app.scoreRecordedForRound = app.state.phase === 'ended';
      renderAll();
      maybeScheduleAI();
      return;
    }

    startNewRound({ playerCount: 4, rules: prefs.rules });
  }

  // Expose minimal read-only hooks for E2E inspection & testing
  window.ColorWildDebug = {
    getState: () => app.state ? Core.cloneState(app.state) : null,
    getMode: () => app.mode,
    loadPuzzle: id => loadPuzzle(id),
    startRound: opts => startNewRound(opts),
    setEval: v => { prefs.evalOn = Boolean(v); renderAll(); },
    commit: (seat, act) => commitAction(seat, act)
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
