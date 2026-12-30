/* ============================================================
   F.R.I.D.A.Y — MARK 85
   FPS-optimized · upgraded nano armor · helmet interior
   ============================================================ */
(function () {
  'use strict';

  /* ===== ELEMENTS ===== */
  const $ = id => document.getElementById(id);
  const stage = $('stage');
  const video = $('cam');
  const canvas = $('fx');
  const ctx = canvas.getContext('2d', { desynchronized: true, alpha: true });
  ctx.imageSmoothingEnabled = true;

  const startScreen = $('startScreen');
  const startBtn = $('startBtn');
  const subEl = $('subtitle');
  const subText = $('subText');
  const statusChip = $('statusChip');
  const statusText = $('statusText');
  const hudClock = $('hudClock');
  const hudFps = $('hudFps');
  const hudPower = $('hudPower');
  const hudArmor = $('hudArmor');
  const scanBtn = $('scanBtn');
  const shieldBtn = $('shieldBtn');
  const flipBtn = $('flipBtn');
  const hitBtn = $('hitBtn');

  /* ===== TUNABLES ===== */
  const HANDS_INTERVAL_HIGH = 50;   // 20 Hz — cukup untuk gesture
  const HANDS_INTERVAL_LOW  = 90;   // 11 Hz saat low quality
  const HANDS_INPUT_W = 512;
  const HANDS_INPUT_H = 288;
  const SMOOTHING = 0.6;
  const SCAN_INTERVAL = 600;
  const IDLE_INTERVAL = 1500;

  /* ===== STATE ===== */
  let facingMode = 'user';        // default depan — tangan langsung terlihat
  let smoothLandmarks = null;
  let handLandmarks = [];
  let landmarks = null;
  let handSeen = false;
  let lastSeen = 0;
  let gesture = 'none';
  let gestureSince = 0;
  let lastFireAt = 0;
  let lastRocketAt = 0;
  let chargeLevel = 0;
  let aimLevel = 0;
  let fx = [];
  let started = false;
  let handsReady = false;
  let detector = null;
  let detections = [];
  let detectionsBusy = false;
  let scanMode = false;
  let shieldActive = false;
  let shieldHoldStart = 0;
  let shieldLastHeld = 0;
  let shieldRipple = 0;
  let prevClassCounts = {};
  let lastAnnounce = 0;
  let lastDetectRun = 0;
  let hadContent = false;

  let suitDamage = 0;
  let alertLevel = 0;
  let lastRepairTick = 0;
  let lastSparkAt = 0;

  let crackPoints = [];
  let layout = { ox: 0, oy: 0, dw: 0, dh: 0 };

  /* ===== ADAPTIVE QUALITY ===== */
  let lowQuality = false;
  let lowQualityFrames = 0;

  /* ===== CRACKS (per hand) ===== */
  function generateCracks() {
    crackPoints = [];
    for (let i = 0; i < 24; i++) {
      const threshold = Math.random() * 95;
      const pts = [];
      let x = Math.random(), y = Math.random();
      pts.push({ x, y });
      const segs = 3 + Math.floor(Math.random() * 4);
      for (let s = 0; s < segs; s++) {
        x += (Math.random() - 0.5) * 0.18;
        y += (Math.random() - 0.5) * 0.18;
        pts.push({ x, y });
      }
      crackPoints.push({ threshold, pts });
    }
    crackPoints.sort((a, b) => a.threshold - b.threshold);
  }
  generateCracks();

  /* ===== SPRITE CACHES ===== */
  const SPARK_SPRITES = {};
  function getSparkSprite(colorKey) {
    if (SPARK_SPRITES[colorKey]) return SPARK_SPRITES[colorKey];
    const c = document.createElement('canvas');
    c.width = 32; c.height = 32;
    const sctx = c.getContext('2d');
    const rgbs = colorKey === 'orange' ? '255,180,60' : '255,80,60';
    const grad = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.4, 'rgba(' + rgbs + ',0.8)');
    grad.addColorStop(1, 'rgba(' + rgbs + ',0)');
    sctx.fillStyle = grad;
    sctx.beginPath(); sctx.arc(16, 16, 16, 0, Math.PI * 2); sctx.fill();
    SPARK_SPRITES[colorKey] = c;
    return c;
  }

  /* ===== REACTOR + PALM GLOW SPRITES (biggest FPS win) ===== */
  let reactorSprite = null;
  function getReactorSprite() {
    if (reactorSprite) return reactorSprite;
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const sctx = c.getContext('2d');
    const g = sctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    g.addColorStop(0,    'rgba(255, 255, 255, 1)');
    g.addColorStop(0.14, 'rgba(200, 250, 255, 1)');
    g.addColorStop(0.40, 'rgba(80, 230, 255, 0.85)');
    g.addColorStop(0.70, 'rgba(20, 160, 220, 0.35)');
    g.addColorStop(1,    'rgba(0, 100, 160, 0)');
    sctx.fillStyle = g;
    sctx.fillRect(0, 0, 128, 128);
    reactorSprite = c;
    return c;
  }

  let palmGlowSprite = null;
  function getPalmGlowSprite() {
    if (palmGlowSprite) return palmGlowSprite;
    const c = document.createElement('canvas');
    c.width = 96; c.height = 96;
    const sctx = c.getContext('2d');
    const g = sctx.createRadialGradient(48, 48, 0, 48, 48, 48);
    g.addColorStop(0,   'rgba(60, 230, 255, 0.40)');
    g.addColorStop(0.6, 'rgba(30, 180, 220, 0.18)');
    g.addColorStop(1,   'rgba(0, 120, 160, 0)');
    sctx.fillStyle = g;
    sctx.fillRect(0, 0, 96, 96);
    palmGlowSprite = c;
    return c;
  }

  /* ===== HEX PATTERN (shield) ===== */
  let hexTile = null;
  let hexTileSize = 0;
  function getHexPattern(hexSize) {
    if (hexTile && hexTileSize === hexSize) return hexTile;
    const dx = hexSize * 1.5;
    const dy = hexSize * 1.732;
    const tile = document.createElement('canvas');
    tile.width = Math.ceil(dx * 2);
    tile.height = Math.ceil(dy * 2);
    const tctx = tile.getContext('2d');
    tctx.strokeStyle = 'rgba(0, 220, 255, 0.45)';
    tctx.lineWidth = 1.2;
    tctx.lineJoin = 'round';
    for (let r = 0; r < 2; r++) {
      for (let cc = 0; cc < 2; cc++) {
        const off = (r % 2) * (dx / 2);
        const hx = cc * dx + off;
        const hy = r * dy;
        tctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
          const px = hx + Math.cos(a) * hexSize * 0.5;
          const py = hy + Math.sin(a) * hexSize * 0.5;
          if (i === 0) tctx.moveTo(px, py); else tctx.lineTo(px, py);
        }
        tctx.closePath();
        tctx.stroke();
      }
    }
    hexTile = ctx.createPattern(tile, 'repeat');
    hexTileSize = hexSize;
    return hexTile;
  }

  /* ===== CRACK PATHS + ARMOR COLORS CACHE ===== */
  let crackPathsCache = [];
  let crackPathsDamage = -1;
  let crackPathsBBox = null;

  function getCrackPaths(bbox, dmg) {
    if (crackPathsBBox &&
        Math.abs(crackPathsBBox.x - bbox.x) < 6 &&
        Math.abs(crackPathsBBox.y - bbox.y) < 6 &&
        Math.abs(crackPathsBBox.w - bbox.w) < 6 &&
        Math.abs(crackPathsBBox.h - bbox.h) < 6 &&
        crackPathsDamage === dmg) {
      return crackPathsCache;
    }
    crackPathsCache = [];
    for (const crack of crackPoints) {
      if (crack.threshold > dmg) continue;
      const path = new Path2D();
      for (let i = 0; i < crack.pts.length; i++) {
        const p = crack.pts[i];
        const px = bbox.x + p.x * bbox.w;
        const py = bbox.y + p.y * bbox.h;
        if (i === 0) path.moveTo(px, py); else path.lineTo(px, py);
      }
      crackPathsCache.push(path);
    }
    crackPathsBBox = { x: bbox.x, y: bbox.y, w: bbox.w, h: bbox.h };
    crackPathsDamage = dmg;
    return crackPathsCache;
  }

  let armorColorsCache = null;
  let armorColorsDamage = -1;
  function computeArmorColors(dmg) {
    const darken = 1 - dmg * 0.55;
    const redBias = dmg * 0.3;
    function c(r, g, b) {
      const nr = Math.min(255, Math.round(r * darken + 120 * redBias));
      const ng = Math.min(255, Math.round(g * darken));
      const nb = Math.min(255, Math.round(b * darken * (1 - redBias * 0.5)));
      return 'rgb(' + nr + ',' + ng + ',' + nb + ')';
    }
    return {
      forearm:  c(0xc0, 0x10, 0x2a),
      forearm2: c(0x7a, 0x0a, 0x1c),
      palm:     c(0x8a, 0x12, 0x24),
      palm2:    c(0xa8, 0x10, 0x28),
      finger:   c(0xd2, 0x12, 0x2e),
      finger2:  c(0x9c, 0x0d, 0x22),
      joint:    c(0xff, 0xd2, 0x4a)
    };
  }
  function getArmorColors(dmg) {
    if (armorColorsCache && armorColorsDamage === dmg) return armorColorsCache;
    armorColorsCache = computeArmorColors(dmg);
    armorColorsDamage = dmg;
    return armorColorsCache;
  }

  /* ===== AUDIO ===== */
  let actx = null;
  function ac() {
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { actx = null; }
    }
    return actx;
  }
  function noiseBuffer(a, dur) {
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    return buf;
  }
  function chargeSound() {
    const a = ac(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(140, a.currentTime);
    o.frequency.exponentialRampToValueAtTime(920, a.currentTime + 0.38);
    g.gain.setValueAtTime(0.0001, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.10, a.currentTime + 0.30);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.48);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + 0.5);
  }
  function fireSound() {
    const a = ac(); if (!a) return;
    const n = a.createBufferSource(); n.buffer = noiseBuffer(a, 0.5);
    const bp = a.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, a.currentTime);
    bp.frequency.exponentialRampToValueAtTime(300, a.currentTime + 0.45);
    const ng = a.createGain();
    ng.gain.setValueAtTime(0.30, a.currentTime);
    ng.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.5);
    n.connect(bp).connect(ng).connect(a.destination); n.start();
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(220, a.currentTime);
    o.frequency.exponentialRampToValueAtTime(40, a.currentTime + 0.4);
    g.gain.setValueAtTime(0.25, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.45);
    o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.5);
  }
  function rocketSound() {
    const a = ac(); if (!a) return;
    const n = a.createBufferSource(); n.buffer = noiseBuffer(a, 0.7);
    const bp = a.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(500, a.currentTime);
    bp.frequency.exponentialRampToValueAtTime(2400, a.currentTime + 0.6);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.22, a.currentTime + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.7);
    n.connect(bp).connect(g).connect(a.destination); n.start();
  }
  function boomSound() {
    const a = ac(); if (!a) return;
    const n = a.createBufferSource(); n.buffer = noiseBuffer(a, 0.6);
    const lp = a.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, a.currentTime);
    lp.frequency.exponentialRampToValueAtTime(60, a.currentTime + 0.5);
    const g = a.createGain();
    g.gain.setValueAtTime(0.35, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.6);
    n.connect(lp).connect(g).connect(a.destination); n.start();
  }
  function shieldOnSound() {
    const a = ac(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(80, a.currentTime);
    o.frequency.exponentialRampToValueAtTime(420, a.currentTime + 0.9);
    g.gain.setValueAtTime(0.0001, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.16, a.currentTime + 0.4);
    g.gain.exponentialRampToValueAtTime(0.06, a.currentTime + 0.9);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + 1.1);
  }
  function shieldOffSound() {
    const a = ac(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(420, a.currentTime);
    o.frequency.exponentialRampToValueAtTime(60, a.currentTime + 0.5);
    g.gain.setValueAtTime(0.12, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.6);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + 0.7);
  }
  function scanBeep() {
    const a = ac(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(880, a.currentTime);
    o.frequency.setValueAtTime(1320, a.currentTime + 0.08);
    g.gain.setValueAtTime(0.06, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.22);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + 0.25);
  }
  function pingSound() {
    const a = ac(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1700, a.currentTime);
    g.gain.setValueAtTime(0.09, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.4);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + 0.45);
  }
  function aimBeep() {
    const a = ac(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1200, a.currentTime);
    g.gain.setValueAtTime(0.04, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.12);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + 0.14);
  }
  function hitSound() {
    const a = ac(); if (!a) return;
    const n = a.createBufferSource(); n.buffer = noiseBuffer(a, 0.35);
    const bp = a.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(220, a.currentTime);
    bp.Q.value = 2.0;
    const g = a.createGain();
    g.gain.setValueAtTime(0.4, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.35);
    n.connect(bp).connect(g).connect(a.destination); n.start();
    const o = a.createOscillator(), og = a.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(160, a.currentTime);
    o.frequency.exponentialRampToValueAtTime(60, a.currentTime + 0.25);
    og.gain.setValueAtTime(0.2, a.currentTime);
    og.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.3);
    o.connect(og).connect(a.destination); o.start(); o.stop(a.currentTime + 0.35);
  }
  function alertSound() {
    const a = ac(); if (!a) return;
    for (let i = 0; i < 3; i++) {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'square';
      const t0 = a.currentTime + i * 0.16;
      o.frequency.setValueAtTime(880, t0);
      o.frequency.setValueAtTime(660, t0 + 0.06);
      g.gain.setValueAtTime(0.08, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      o.connect(g).connect(a.destination);
      o.start(t0); o.stop(t0 + 0.15);
    }
  }
  function repairSound() {
    const a = ac(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(300, a.currentTime);
    o.frequency.exponentialRampToValueAtTime(900, a.currentTime + 0.5);
    g.gain.setValueAtTime(0.05, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.55);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + 0.6);
  }

  /* ===== TTS ===== */
  let voices = [], fridayVoice = null;
  function loadVoices() {
    try {
      voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
      const pats = [/google uk english female/i, /serena/i, /kate/i, /martha/i, /sonia/i, /libby/i, /female/i];
      fridayVoice = null;
      for (const p of pats) {
        fridayVoice = voices.find(v => p.test(v.name) && /en/i.test(v.lang));
        if (fridayVoice) break;
      }
      if (!fridayVoice) fridayVoice = voices.find(v => /en-GB/i.test(v.lang)) || null;
    } catch (e) {}
  }
  if (window.speechSynthesis) {
    speechSynthesis.onvoiceschanged = loadVoices;
    loadVoices();
  }
  function friday(text, priority) {
    if (priority) {
      try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) {}
    }
    subText.textContent = text;
    subEl.classList.add('show');
    clearTimeout(friday._t);
    friday._t = setTimeout(() => subEl.classList.remove('show'), 4200);
    if (!window.speechSynthesis) return;
    try {
      if (priority) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-GB';
      u.pitch = 1.15;
      u.rate = 1.0;
      if (fridayVoice) u.voice = fridayVoice;
      speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* ===== HUD TICKS ===== */
  function tickClock() {
    const d = new Date();
    hudClock.textContent =
      String(d.getHours()).padStart(2, '0') + ':' +
      String(d.getMinutes()).padStart(2, '0') + ':' +
      String(d.getSeconds()).padStart(2, '0');
  }
  setInterval(tickClock, 1000);
  tickClock();

  if (navigator.getBattery) {
    navigator.getBattery().then(b => {
      const upd = () => {
        hudPower.textContent = 'PWR ' + Math.round(b.level * 100) + '%' + (b.charging ? ' ⚡' : '');
      };
      upd();
      b.addEventListener('levelchange', upd);
      b.addEventListener('chargingchange', upd);
    }).catch(() => {});
  }

  let fpsAcc = 0, fpsCount = 0, fpsLast = performance.now(), currentFps = 60;
  function tickFps(now) {
    fpsAcc += now - fpsLast;
    fpsCount++;
    fpsLast = now;
    if (fpsAcc > 500) {
      currentFps = Math.round(1000 / (fpsAcc / fpsCount));
      hudFps.textContent = currentFps + ' FPS';
      // adaptive quality
      if (currentFps < 42) {
        lowQualityFrames++;
        if (lowQualityFrames > 2 && !lowQuality) lowQuality = true;
      } else if (currentFps > 54) {
        lowQualityFrames = Math.max(0, lowQualityFrames - 1);
        if (lowQualityFrames === 0 && lowQuality) lowQuality = false;
      }
      fpsAcc = 0;
      fpsCount = 0;
    }
  }

  function updateArmorHud() {
    const integ = Math.max(0, 100 - Math.round(suitDamage));
    hudArmor.textContent = 'ARM ' + integ + '%';
    hudArmor.className = '';
    if (integ < 25) hudArmor.className = 'critical';
    else if (integ < 60) hudArmor.className = 'warn';
  }

  function setStatus(mode) {
    statusChip.classList.remove('hot', 'live', 'scan', 'shield');
    if (mode === 'scan') { statusText.textContent = 'SCANNING'; statusChip.classList.add('scan'); }
    else if (mode === 'shield') { statusText.textContent = 'SHIELD ONLINE'; statusChip.classList.add('shield'); }
    else if (mode === 'aim') { statusText.textContent = 'TARGET LOCK'; statusChip.classList.add('live'); }
    else if (mode === 'lock') { statusText.textContent = 'HAND LOCKED'; statusChip.classList.add('live'); }
    else if (mode === 'hot') { statusText.textContent = 'WEAPON HOT'; statusChip.classList.add('hot'); }
    else { statusText.textContent = 'STANDBY'; }
  }
  setStatus('standby');

  /* ===== CANVAS / LAYOUT ===== */
  function resizeCanvas() {
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, lowQuality ? 1 : 1.5);
    canvas.width = Math.floor(r.width * dpr);
    canvas.height = Math.floor(r.height * dpr);
    canvas.style.width = r.width + 'px';
    canvas.style.height = r.height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    updateLayout();
  }
  function updateLayout() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const sw = canvas.width, sh = canvas.height;
    if (!vw || !vh) { layout = { ox: 0, oy: 0, dw: sw, dh: sh }; return; }
    // object-fit: cover → use Math.max
    const scale = Math.max(sw / vw, sh / vh);
    const dw = vw * scale, dh = vh * scale;
    layout = { ox: (sw - dw) / 2, oy: (sh - dh) / 2, dw, dh };
  }
  window.addEventListener('resize', resizeCanvas);
  video.addEventListener('loadedmetadata', () => { updateLayout(); resizeCanvas(); });

  /* ===== MIRROR ===== */
  function updateMirror() {
    video.style.transform = facingMode === 'user' ? 'scaleX(-1)' : 'none';
  }
  function flipX(x) {
    return facingMode === 'user' ? 1 - x : x;
  }
  function flipBoxX(bx, bw, vw) {
    return facingMode === 'user' ? vw - bx - bw : bx;
  }

  /* ===== ML DOWNSCALE CANVAS ===== */
  const mlCanvas = document.createElement('canvas');
  mlCanvas.width = HANDS_INPUT_W;
  mlCanvas.height = HANDS_INPUT_H;
  const mlCtx = mlCanvas.getContext('2d', { alpha: false });

  /* ===== MEDIAPIPE ===== */
  let hands = null;
  let sending = false;
  let lastHandsRun = 0;

  async function initHands() {
    if (typeof Hands === 'undefined') {
      friday('Nanotech sensors offline.');
      return false;
    }
    try {
      hands = new Hands({
        locateFile: file => 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/' + file
      });
      hands.setOptions({
        maxNumHands: 2,
        modelComplexity: 0,
        minDetectionConfidence: 0.6,
        minTrackingConfidence: 0.55
      });
      hands.onResults(onResults);
      handsReady = true;
      return true;
    } catch (e) {
      friday('Nanotech sensors offline.');
      return false;
    }
  }

  async function initCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 }
        },
        audio: false
      });
      video.srcObject = stream;
      await video.play();
      updateMirror();
      updateLayout();
      return true;
    } catch (e) {
      friday('Camera access denied.');
      return false;
    }
  }

  async function flipCamera() {
    facingMode = facingMode === 'user' ? 'environment' : 'user';
    landmarks = null;
    smoothLandmarks = null;
    handLandmarks = [];
    handSeen = false;
    gesture = 'none';
    chargeLevel = 0;
    aimLevel = 0;
    if (video.srcObject) {
      try { video.srcObject.getTracks().forEach(t => t.stop()); } catch (e) {}
      video.srcObject = null;
    }
    updateMirror();
    friday('Switching to ' + (facingMode === 'user' ? 'front' : 'rear') + ' camera.', true);
    await initCamera();
    updateLayout();
  }

  /* ===== SMOOTHING + RESULTS ===== */
  function smoothPoint(prev, curr) {
    if (!prev) return { x: curr.x, y: curr.y, z: curr.z };
    return {
      x: prev.x + (curr.x - prev.x) * SMOOTHING,
      y: prev.y + (curr.y - prev.y) * SMOOTHING,
      z: (prev.z || 0) + ((curr.z || 0) - (prev.z || 0)) * SMOOTHING
    };
  }
  function smoothHand(prev, curr) {
    if (!prev || prev.length !== curr.length) {
      return curr.map(p => ({ x: p.x, y: p.y, z: p.z }));
    }
    return curr.map((p, i) => smoothPoint(prev[i], p));
  }

  function onResults(results) {
    if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
      const smoothed = [];
      for (let i = 0; i < results.multiHandLandmarks.length; i++) {
        const prev = smoothLandmarks && smoothLandmarks[i] ? smoothLandmarks[i] : null;
        smoothed.push(smoothHand(prev, results.multiHandLandmarks[i]));
      }
      smoothLandmarks = smoothed;
      handLandmarks = smoothed;
      landmarks = smoothed[0];
      if (!handSeen) {
        handSeen = true;
        spawnNanoAssemble(landmarks);
        friday('Hand detected. Nanotech assembling.');
      }
      lastSeen = performance.now();
    } else {
      if (handSeen && performance.now() - lastSeen > 500) {
        handSeen = false;
        landmarks = null;
        smoothLandmarks = null;
        handLandmarks = [];
        gesture = 'none';
        chargeLevel = 0;
        aimLevel = 0;
      }
    }
  }

  /* ===== COCO-SSD ===== */
  async function initDetector() {
    try {
      if (typeof cocoSsd === 'undefined') return false;
      detector = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      return true;
    } catch (e) { return false; }
  }

  async function runDetection() {
    if (!detector || detectionsBusy || !video.videoWidth) return;
    detectionsBusy = true;
    try {
      const results = await detector.detect(video);
      detections = results || [];
      processDetections(detections);
    } catch (e) {}
    detectionsBusy = false;
  }

  const CLASS_COLORS = {
    person: '#ff3366',
    car: '#ffb300', truck: '#ffb300', bus: '#ffb300', motorcycle: '#ffb300', bicycle: '#ffb300',
    dog: '#00ff88', cat: '#00ff88', bird: '#00ff88', horse: '#00ff88', cow: '#00ff88', sheep: '#00ff88',
    default: '#00e5ff'
  };
  function classColor(name) { return CLASS_COLORS[name] || CLASS_COLORS.default; }

  function processDetections(list) {
    if (!scanMode) return;
    const now = performance.now();
    const cur = {};
    let persons = 0;
    for (const d of list) {
      cur[d.class] = (cur[d.class] || 0) + 1;
      if (d.class === 'person') persons++;
    }
    if (now - lastAnnounce > 3500) {
      const newClasses = Object.keys(cur).filter(k => !prevClassCounts[k]);
      if (newClasses.length > 0) {
        const names = newClasses.map(k => k === 'person' ? 'human' : k).join(', ');
        friday('Detected: ' + names + '.');
        pingSound();
        lastAnnounce = now;
      } else {
        const prevPersons = prevClassCounts.person || 0;
        if (persons > prevPersons && persons > 0) {
          friday(persons + ' human' + (persons > 1 ? 's' : '') + ' in range.');
          pingSound();
          lastAnnounce = now;
        }
      }
    }
    prevClassCounts = cur;
  }

  /* ===== GESTURE ANALYSIS ===== */
  function dist3(a, b) {
    const dx = a.x - b.x, dy = a.y - b.y, dz = (a.z || 0) - (b.z || 0);
    return Math.hypot(dx, dy, dz);
  }
  function analyzeGesture(lm) {
    const wrist = lm[0];
    const palm = dist3(lm[0], lm[9]);
    if (palm < 0.03) return 'none';
    const fingers = [[5, 8], [9, 12], [13, 16], [17, 20]];
    const ext = [];
    for (const [mcp, tip] of fingers) {
      const tipD = dist3(wrist, lm[tip]);
      const mcpD = dist3(wrist, lm[mcp]);
      ext.push(tipD > mcpD * 1.35);
    }
    const extendedCount = ext.filter(Boolean).length;
    const curledCount = ext.filter(x => !x).length;
    if (curledCount >= 3) return 'fist';
    if (extendedCount >= 4) return 'open';
    if (ext[0] && !ext[1] && !ext[2]) return 'point';
    return 'none';
  }

  /* ===== LANDMARK → SCREEN ===== */
  function pt(lm) {
    return {
      x: layout.ox + flipX(lm.x) * layout.dw,
      y: layout.oy + lm.y * layout.dh
    };
  }
  function palmPointOf(lm) {
    const p0 = pt(lm[0]), p9 = pt(lm[9]);
    return { x: (p0.x + p9.x) / 2, y: (p0.y + p9.y) / 2 };
  }
  function palmPoint() {
    return landmarks ? palmPointOf(landmarks) : null;
  }
  function handBBox(lm) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < lm.length; i++) {
      const p = pt(lm[i]);
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  /* ===== DAMAGE ===== */
  function takeHit() {
    const amount = 20 + Math.random() * 10;
    suitDamage = Math.min(100, suitDamage + amount);
    hitSound();
    if (landmarks) {
      const c = palmPoint();
      if (c) spawnHitBurst(c);
    }
    stage.classList.add('damage-critical');
    setTimeout(() => {
      if (suitDamage < 75) stage.classList.remove('damage-critical');
    }, 400);
    checkDamageAlerts();
  }

  function spawnHitBurst(pos) {
    const count = lowQuality ? 8 : 16;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 8;
      fx.push({
        type: 'spark',
        t0: performance.now(),
        dur: 400 + Math.random() * 300,
        x: pos.x, y: pos.y,
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        color: Math.random() > 0.5 ? 'orange' : 'red'
      });
    }
  }

  function spawnAmbientSpark(lm) {
    const bbox = handBBox(lm);
    const x = bbox.x + Math.random() * bbox.w;
    const y = bbox.y + Math.random() * bbox.h;
    for (let i = 0; i < 3; i++) {
      const ang = Math.random() * Math.PI * 2;
      fx.push({
        type: 'spark',
        t0: performance.now(),
        dur: 300 + Math.random() * 200,
        x, y,
        vx: Math.cos(ang) * (1 + Math.random() * 3),
        vy: Math.sin(ang) * (1 + Math.random() * 3) - 1,
        color: 'orange'
      });
    }
  }

  function checkDamageAlerts() {
    if (suitDamage >= 90 && alertLevel < 4) {
      alertLevel = 4;
      friday('Warning! Armor failing! Recommend immediate disengagement!', true);
      alertSound();
      stage.classList.add('damage-critical');
    } else if (suitDamage >= 75 && alertLevel < 3) {
      alertLevel = 3;
      friday('Warning! Armor integrity critical!', true);
      alertSound();
      stage.classList.add('damage-critical');
    } else if (suitDamage >= 50 && alertLevel < 2) {
      alertLevel = 2;
      friday('Armor integrity compromised.', true);
      stage.classList.add('damage-heavy');
    } else if (suitDamage >= 25 && alertLevel < 1) {
      alertLevel = 1;
      friday('Armor taking damage.');
      stage.classList.add('damage-heavy');
    }
    if (suitDamage < 85 && alertLevel >= 4) alertLevel = 3;
    if (suitDamage < 70 && alertLevel >= 3) alertLevel = 2;
    if (suitDamage < 45 && alertLevel >= 2) alertLevel = 1;
    if (suitDamage < 20 && alertLevel >= 1) {
      alertLevel = 0;
      friday('Armor integrity restored.', true);
      repairSound();
      stage.classList.remove('damage-critical', 'damage-heavy');
    }
    updateArmorHud();
  }

  /* ===== SPAWNERS ===== */
  function spawnNanoAssemble(lm) {
    const c = palmPointOf(lm);
    const parts = [];
    const N = lowQuality ? 14 : 26;
    for (let i = 0; i < N; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 60 + Math.random() * 90;
      parts.push({
        x: c.x + Math.cos(ang) * r,
        y: c.y + Math.sin(ang) * r,
        tx: c.x + (Math.random() - 0.5) * 20,
        ty: c.y + (Math.random() - 0.5) * 20
      });
    }
    fx.push({ type: 'nano', t0: performance.now(), dur: 650, cx: c.x, cy: c.y, parts });
  }

  function spawnBeam() {
    const c = palmPoint(); if (!c) return;
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 0.24;
    fx.push({ type: 'beam', t0: performance.now(), dur: 520, x: c.x, y: c.y, ang });
    fireSound();
  }

  function spawnRockets() {
    const c = palmPoint(); if (!c) return;
    for (let i = 0; i < 3; i++) {
      const targetX = c.x + (Math.random() - 0.5) * canvas.width * 0.9;
      const targetY = Math.max(30, c.y - canvas.height * (0.35 + Math.random() * 0.35));
      fx.push({
        type: 'rocket',
        t0: performance.now() + i * 90,
        dur: 850,
        sx: c.x, sy: c.y,
        tx: targetX, ty: targetY
      });
    }
    rocketSound();
  }

  /* ===== MAIN LOOP ===== */
  let prevT = performance.now();

  function loop(now) {
    requestAnimationFrame(loop);
    tickFps(now);
    const dt = Math.min(0.05, (now - prevT) / 1000);
    prevT = now;
    if (!started) return;

    /* throttle MediaPipe — adaptive */
    const handsInterval = lowQuality ? HANDS_INTERVAL_LOW : HANDS_INTERVAL_HIGH;
    if (handsReady && hands && !sending && video.videoWidth &&
        now - lastHandsRun > handsInterval) {
      lastHandsRun = now;
      sending = true;
      try {
        mlCtx.drawImage(video, 0, 0, HANDS_INPUT_W, HANDS_INPUT_H);
        hands.send({ image: mlCanvas }).then(() => { sending = false; })
             .catch(() => { sending = false; });
      } catch (e) { sending = false; }
    }

    /* nanotech self-repair */
    if (now - lastRepairTick > 1000 && suitDamage > 0) {
      lastRepairTick = now;
      suitDamage = Math.max(0, suitDamage - 1);
      checkDamageAlerts();
      updateArmorHud();
    }

    /* idle skip */
    const hasContent = handLandmarks.length > 0 || fx.length > 0 ||
                       detections.length > 0 || scanMode || shieldActive ||
                       suitDamage > 35;
    if (!hasContent && hadContent) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      hadContent = false;
      return;
    }
    if (hasContent) {
      hadContent = true;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    } else {
      return;
    }

    /* detection throttle */
    const detectInterval = scanMode ? SCAN_INTERVAL : IDLE_INTERVAL;
    if (detector && now - lastDetectRun > detectInterval) {
      lastDetectRun = now;
      runDetection();
    }

    /* two-hand shield */
    let bothOpen = false;
    if (handLandmarks.length >= 2) {
      const g1 = analyzeGesture(handLandmarks[0]);
      const g2 = analyzeGesture(handLandmarks[1]);
      bothOpen = (g1 === 'open' && g2 === 'open');
    }
    if (bothOpen) {
      if (!shieldHoldStart) shieldHoldStart = now;
      if (now - shieldHoldStart > 400 && !shieldActive) {
        shieldActive = true;
        shieldBtn.classList.add('active');
        friday('Nanotech shield engaged.');
        shieldOnSound();
        shieldRipple = now;
      }
      if (shieldActive) shieldLastHeld = now;
    } else {
      shieldHoldStart = 0;
      if (shieldActive && now - shieldLastHeld > 1500) {
        shieldActive = false;
        shieldBtn.classList.remove('active');
        friday('Shield disengaged.');
        shieldOffSound();
      }
    }

    /* single hand gesture */
    if (landmarks && handSeen) {
      let activeGesture = analyzeGesture(landmarks);
      if (bothOpen) activeGesture = 'shield';

      if (activeGesture !== gesture) {
        gesture = activeGesture;
        gestureSince = now;
        if (gesture === 'fist' && !shieldActive) {
          chargeLevel = 0;
          chargeSound();
          friday('Repulsor charging.');
        } else if (gesture === 'open' && !shieldActive) {
          aimBeep();
          friday('Target lock. Open palm aims only.');
        }
      }

      const held = now - gestureSince;

      if (!shieldActive) {
        if (gesture === 'fist') {
          chargeLevel = Math.min(1, chargeLevel + dt * 3.2);
          aimLevel += (0.15 - aimLevel) * Math.min(1, dt * 6);
          if (held > 260 && now - lastFireAt > 900) {
            lastFireAt = now;
            spawnBeam();
            friday('Firing repulsor.');
            chargeLevel = 0;
          }
        } else if (gesture === 'open') {
          chargeLevel += (0 - chargeLevel) * Math.min(1, dt * 8);
          aimLevel += (0.85 - aimLevel) * Math.min(1, dt * 3.5);
        } else if (gesture === 'point') {
          chargeLevel += (0 - chargeLevel) * Math.min(1, dt * 8);
          aimLevel += (0.25 - aimLevel) * Math.min(1, dt * 5);
          if (held > 260 && now - lastRocketAt > 1500) {
            lastRocketAt = now;
            spawnRockets();
            friday('Rockets away.');
          }
        } else {
          chargeLevel += (0 - chargeLevel) * Math.min(1, dt * 8);
          aimLevel += (0 - aimLevel) * Math.min(1, dt * 6);
        }
      } else {
        chargeLevel += (0 - chargeLevel) * Math.min(1, dt * 8);
        aimLevel += (0.2 - aimLevel) * Math.min(1, dt * 5);
      }

      if (suitDamage > 60 && now - lastSparkAt > 400) {
        lastSparkAt = now;
        spawnAmbientSpark(landmarks);
      }
    } else {
      chargeLevel = 0;
      aimLevel = 0;
    }

    /* status chip */
    if (scanMode) setStatus('scan');
    else if (shieldActive) setStatus('shield');
    else if (landmarks && handSeen) {
      if (gesture === 'fist') setStatus('hot');
      else if (gesture === 'open') setStatus('aim');
      else setStatus('lock');
    } else setStatus('standby');

    /* draw order: shield → armor → reticle → scan → effects → visor cracks */
    if (shieldActive) drawShield(now);
    for (let i = 0; i < handLandmarks.length; i++) {
      drawArmor(handLandmarks[i], now, i === 0 ? chargeLevel : 0, i === 0 ? aimLevel : 0);
    }
    if (landmarks && handSeen && !shieldActive) drawReticle(landmarks, now);
    if (scanMode) {
      drawScanSweep(now);
      drawDetections(now);
    }
    drawEffects(now);
    if (suitDamage > 35) drawVisorCracks(now);
  }

  /* ============================================================
     ARMOR DRAW — upgraded, sprite-based, no per-frame gradients
     ============================================================ */
  const FINGER_CHAINS = [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20]
  ];

  function drawArmor(lm, now, charge, aim) {
    const P = i => pt(lm[i]);
    const palmSize = Math.hypot(P(0).x - P(9).x, P(0).y - P(9).y);
    if (palmSize < 10) return;
    const pulse = 0.5 + 0.5 * Math.sin(now / 240);
    const dmgInt = Math.round(suitDamage);
    const dmg = dmgInt / 100;
    const colors = getArmorColors(dmgInt);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    /* ---------- FOREARM (3 segments) ---------- */
    const w0 = P(0);
    const wdx = P(9).x - P(0).x, wdy = P(9).y - P(0).y;
    const len = Math.hypot(wdx, wdy) || 1;
    const ux = wdx / len, uy = wdy / len;
    const perpX = -uy, perpY = ux;

    const armLen = palmSize * 1.35;
    const armW = palmSize * 0.44;
    const armEndX = w0.x - ux * armLen;
    const armEndY = w0.y - uy * armLen;

    // main plate
    ctx.strokeStyle = colors.forearm;
    ctx.lineWidth = armW;
    ctx.beginPath();
    ctx.moveTo(w0.x, w0.y);
    ctx.lineTo(armEndX, armEndY);
    ctx.stroke();

    // top bevel highlight
    ctx.strokeStyle = 'rgba(255, 220, 130, ' + (0.55 - dmg * 0.4) + ')';
    ctx.lineWidth = Math.max(1.5, armW * 0.09);
    ctx.beginPath();
    ctx.moveTo(w0.x + perpX * armW * 0.46, w0.y + perpY * armW * 0.46);
    ctx.lineTo(armEndX + perpX * armW * 0.46, armEndY + perpY * armW * 0.46);
    ctx.stroke();

    // bottom bevel shadow
    ctx.strokeStyle = 'rgba(40, 5, 12, ' + (0.5 - dmg * 0.2) + ')';
    ctx.lineWidth = Math.max(1.5, armW * 0.08);
    ctx.beginPath();
    ctx.moveTo(w0.x - perpX * armW * 0.46, w0.y - perpY * armW * 0.46);
    ctx.lineTo(armEndX - perpX * armW * 0.46, armEndY - perpY * armW * 0.46);
    ctx.stroke();

    // gold cuffs
    ctx.strokeStyle = colors.joint;
    ctx.lineWidth = armW * 0.16;
    for (let b = 0; b < 2; b++) {
      const t = 0.25 + b * 0.5;
      const cx = w0.x - ux * armLen * t;
      const cy = w0.y - uy * armLen * t;
      ctx.beginPath();
      ctx.moveTo(cx - perpX * armW * 0.48, cy - perpY * armW * 0.48);
      ctx.lineTo(cx + perpX * armW * 0.48, cy + perpY * armW * 0.48);
      ctx.stroke();
    }

    /* ---------- PALM PLATE ---------- */
    ctx.beginPath();
    ctx.moveTo(P(0).x, P(0).y);
    ctx.lineTo(P(1).x, P(1).y);
    ctx.lineTo(P(5).x, P(5).y);
    ctx.lineTo(P(9).x, P(9).y);
    ctx.lineTo(P(13).x, P(13).y);
    ctx.lineTo(P(17).x, P(17).y);
    ctx.closePath();
    ctx.fillStyle = colors.palm;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 210, 80, ' + (0.85 - dmg * 0.4) + ')';
    ctx.lineWidth = Math.max(1.5, palmSize * 0.045);
    ctx.stroke();

    // dark recessed panel
    const pcx = (P(0).x + P(9).x) / 2;
    const pcy = (P(0).y + P(9).y) / 2;
    ctx.fillStyle = 'rgba(40, 6, 12, ' + (0.55 - dmg * 0.2) + ')';
    ctx.beginPath(); ctx.arc(pcx, pcy, palmSize * 0.42, 0, Math.PI * 2); ctx.fill();

    // palm glow sprite (replaces radial gradient)
    const glowSize = palmSize * 2.2;
    ctx.drawImage(getPalmGlowSprite(), pcx - glowSize / 2, pcy - glowSize / 2, glowSize, glowSize);

    /* ---------- FINGERS ---------- */
    for (const chain of FINGER_CHAINS) {
      const isThumb = chain[0] === 1;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = P(chain[i]), b = P(chain[i + 1]);

        // outer glow
        ctx.strokeStyle = 'rgba(255, 180, 50, ' + (0.22 * (1 - dmg * 0.5)) + ')';
        ctx.lineWidth = palmSize * (isThumb ? 0.22 : 0.18);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();

        // main plate (alternating shade per segment)
        ctx.strokeStyle = i === 0 ? colors.finger : colors.finger2;
        ctx.lineWidth = palmSize * (isThumb ? 0.15 : 0.12);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();

        // highlight
        ctx.strokeStyle = 'rgba(255, 240, 200, ' + (0.25 * (1 - dmg * 0.6)) + ')';
        ctx.lineWidth = Math.max(1, palmSize * 0.025);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      // joints (skip first — that's the knuckle row)
      for (let j = 1; j < chain.length; j++) {
        const q = P(chain[j]);
        const r = Math.max(2.2, palmSize * 0.048);
        ctx.fillStyle = colors.joint;
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(30, 8, 10, 0.85)';
        ctx.beginPath(); ctx.arc(q.x, q.y, r * 0.42, 0, Math.PI * 2); ctx.fill();
      }
    }

    /* ---------- KNUCKLE GUARDS (only when fist) ---------- */
    if (gesture === 'fist') {
      // gold bar across knuckles
      ctx.strokeStyle = 'rgba(255, 210, 80, ' + (0.70 + 0.30 * pulse) + ')';
      ctx.lineWidth = palmSize * 0.09;
      ctx.beginPath();
      ctx.moveTo(P(5).x, P(5).y);
      ctx.lineTo(P(9).x, P(9).y);
      ctx.lineTo(P(13).x, P(13).y);
      ctx.lineTo(P(17).x, P(17).y);
      ctx.stroke();
      // knuckle plates
      for (const kn of [5, 9, 13, 17]) {
        const q = P(kn);
        const kr = palmSize * 0.075;
        ctx.fillStyle = 'rgba(255, 220, 90, ' + (0.9 - dmg * 0.4) + ')';
        ctx.beginPath(); ctx.arc(q.x, q.y, kr, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.beginPath(); ctx.arc(q.x - 1, q.y - 1, kr * 0.4, 0, Math.PI * 2); ctx.fill();
      }
    }

    /* ---------- REPULSOR REACTOR ---------- */
    const R = palmSize * 0.26;
    const t = now / 1000;
    const glowR = R * (2.0 + 0.45 * charge + 0.15 * pulse + 0.30 * aim);

    // reactor sprite glow (replaces 3 radial gradients)
    ctx.drawImage(getReactorSprite(), pcx - glowR, pcy - glowR, glowR * 2, glowR * 2);

    // outer ring
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.95)';
    ctx.lineWidth = Math.max(1.5, R * 0.12);
    ctx.beginPath(); ctx.arc(pcx, pcy, R, 0, Math.PI * 2); ctx.stroke();

    // inner ring
    ctx.strokeStyle = 'rgba(190, 250, 255, ' + (0.55 + 0.35 * charge + 0.2 * aim) + ')';
    ctx.lineWidth = Math.max(1, R * 0.08);
    ctx.beginPath(); ctx.arc(pcx, pcy, R * 0.62, 0, Math.PI * 2); ctx.stroke();

    // core
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(pcx, pcy, R * (0.35 + 0.06 * aim), 0, Math.PI * 2); ctx.fill();

    // rotating spokes
    ctx.strokeStyle = 'rgba(255, 210, 80, 0.9)';
    ctx.lineWidth = Math.max(1, R * 0.07);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + t * (0.8 + charge * 3.0 + aim * 1.2);
      const x1 = pcx + Math.cos(a) * R * 1.28;
      const y1 = pcy + Math.sin(a) * R * 1.28;
      const x2 = pcx + Math.cos(a) * R * 1.55;
      const y2 = pcy + Math.sin(a) * R * 1.55;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    // charge rings
    if (charge > 0.05) {
      for (let i = 0; i < 3; i++) {
        const ph = ((t * 2.2 + i * 0.33) % 1);
        const rr = R * (2.4 - ph * 1.4);
        ctx.strokeStyle = 'rgba(120, 240, 255, ' + ((1 - ph) * 0.8 * charge) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(pcx, pcy, rr, 0, Math.PI * 2); ctx.stroke();
      }
    }

    // aim ring
    if (aim > 0.1) {
      ctx.strokeStyle = 'rgba(0, 255, 136, ' + (0.35 + 0.25 * aim) + ')';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(pcx, pcy, R * 2.6, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }

    // damage cracks on hand
    if (suitDamage > 5) {
      drawCracks(lm, dmg, now);
    }
  }

  /* ===== HAND CRACKS ===== */
  function drawCracks(lm, dmg, now) {
    const bbox = handBBox(lm);
    if (bbox.w < 10 || bbox.h < 10) return;

    let cr = 220, cg = 220, cb = 240;
    if (suitDamage > 75) { cr = 255; cg = 100; cb = 60; }
    else if (suitDamage > 50) { cr = 255; cg = 180; cb = 60; }

    const alpha = 0.4 + 0.5 * dmg;
    const dmgInt = Math.round(suitDamage);
    const paths = getCrackPaths(bbox, dmgInt);

    for (let p = 0; p < paths.length; p++) {
      const pulse = 0.7 + 0.3 * Math.sin(now / 200 + p * 1.3);
      ctx.strokeStyle = 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (alpha * pulse) + ')';
      ctx.lineWidth = 1.2 + 2.4 * dmg;
      ctx.stroke(paths[p]);

      if (suitDamage > 75) {
        ctx.strokeStyle = 'rgba(255, 255, 200, ' + (alpha * pulse * 0.6) + ')';
        ctx.lineWidth = Math.max(0.5, 0.8 * dmg);
        ctx.stroke(paths[p]);
      }
    }

    if (suitDamage > 40) {
      const glowA = (suitDamage - 40) / 60 * 0.3;
      const cx = bbox.x + bbox.w / 2;
      const cy = bbox.y + bbox.h / 2;
      const gr = Math.max(bbox.w, bbox.h) * 0.75;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, gr);
      g.addColorStop(0, 'rgba(255, 60, 40, ' + glowA + ')');
      g.addColorStop(1, 'rgba(255, 60, 40, 0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, gr, 0, Math.PI * 2); ctx.fill();
    }
  }

  /* ===== VISOR CRACKS (screen-space, "inside helmet") ===== */
  let visorCracks = null;
  let visorCracksDamage = -1;

  function getVisorCracks(dmgLevel) {
    if (visorCracks && visorCracksDamage === dmgLevel) return visorCracks;
    visorCracks = [];
    const cw = canvas.width, ch = canvas.height;
    const count = Math.floor(dmgLevel / 10);
    for (let i = 0; i < count; i++) {
      const side = Math.floor(Math.random() * 4);
      let x, y, dirX, dirY;
      if (side === 0)      { x = Math.random() * cw; y = 0;  dirX = (Math.random() - 0.5) * 0.5; dirY = 1; }
      else if (side === 1) { x = cw; y = Math.random() * ch; dirX = -1; dirY = (Math.random() - 0.5) * 0.5; }
      else if (side === 2) { x = Math.random() * cw; y = ch; dirX = (Math.random() - 0.5) * 0.5; dirY = -1; }
      else                 { x = 0;  y = Math.random() * ch; dirX = 1; dirY = (Math.random() - 0.5) * 0.5; }

      const pts = [{ x, y }];
      const segs = 4 + Math.floor(Math.random() * 4);
      let cx = x, cy = y;
      for (let s = 0; s < segs; s++) {
        const ang = Math.atan2(dirY, dirX) + (Math.random() - 0.5) * 0.6;
        const step = 25 + Math.random() * 60;
        cx += Math.cos(ang) * step;
        cy += Math.sin(ang) * step;
        pts.push({ x: cx, y: cy });
      }
      visorCracks.push(pts);
    }
    visorCracksDamage = dmgLevel;
    return visorCracks;
  }

  function drawVisorCracks(now) {
    if (suitDamage < 35) return;
    const dmgLevel = Math.floor(suitDamage / 10);
    const cracks = getVisorCracks(dmgLevel);
    const alpha = Math.min(0.85, (suitDamage - 35) / 65 * 0.8);
    const hot = suitDamage > 70;
    const col = hot ? '255, 120, 90' : '200, 230, 255';

    ctx.lineCap = 'round';
    for (const pts of cracks) {
      const flicker = 0.85 + 0.15 * Math.sin(now / 150 + pts[0].x);
      ctx.strokeStyle = 'rgba(' + col + ', ' + (alpha * flicker) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, ' + (alpha * flicker * 0.5) + ')';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
  }

  /* ===== SHIELD ===== */
  function drawShield(now) {
    let cx, cy, radius;
    if (handLandmarks.length >= 2) {
      const p1 = palmPointOf(handLandmarks[0]);
      const p2 = palmPointOf(handLandmarks[1]);
      cx = (p1.x + p2.x) / 2;
      cy = (p1.y + p2.y) / 2;
      radius = Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.85;
    } else if (landmarks) {
      const p = palmPoint();
      cx = p.x; cy = p.y; radius = 160;
    } else {
      cx = canvas.width / 2;
      cy = canvas.height / 2;
      radius = Math.min(canvas.width, canvas.height) * 0.42;
    }

    radius = Math.max(130, Math.min(radius, Math.min(canvas.width, canvas.height) * 0.58));
    const t = now / 1000;

    const gg = ctx.createRadialGradient(cx, cy, radius * 0.5, cx, cy, radius * 1.35);
    gg.addColorStop(0, 'rgba(0, 200, 255, 0)');
    gg.addColorStop(0.55, 'rgba(80, 200, 255, 0.18)');
    gg.addColorStop(1, 'rgba(0, 120, 180, 0)');
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(cx, cy, radius * 1.35, 0, Math.PI * 2); ctx.fill();

    // hex pattern
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.clip();
    const pattern = getHexPattern(26);
    if (pattern) {
      const offsetX = (t * 8) % 39;
      const offsetY = (t * 5) % 45;
      ctx.translate(offsetX, offsetY);
      ctx.fillStyle = pattern;
      ctx.beginPath();
      ctx.arc(cx - offsetX, cy - offsetY, radius + 40, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.strokeStyle = 'rgba(0, 229, 255, 0.95)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.stroke();

    ctx.strokeStyle = 'rgba(160, 250, 255, 0.75)';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(cx, cy, radius * 0.94, 0, Math.PI * 2); ctx.stroke();

    for (let i = 0; i < 3; i++) {
      const a = (t * 0.7 + i * 2.1) % (Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * (0.86 + i * 0.035), a, a + 0.42);
      ctx.stroke();
    }

    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2 - t * 0.3;
      const r1 = radius * 1.05;
      const r2 = radius * (i % 5 === 0 ? 1.14 : 1.10);
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }

    if (shieldRipple && now - shieldRipple < 700) {
      const rt = (now - shieldRipple) / 700;
      ctx.strokeStyle = 'rgba(150, 250, 255, ' + (1 - rt) + ')';
      ctx.lineWidth = 5 * (1 - rt) + 1;
      ctx.beginPath(); ctx.arc(cx, cy, radius * (0.4 + rt * 0.6), 0, Math.PI * 2); ctx.stroke();
    }

    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = 'rgba(120, 220, 255, 0.9)';
    ctx.fillText('NANOTECH SHIELD', cx - 54, cy - radius - 10);
  }

  /* ===== DETECTIONS ===== */
  function drawDetections(now) {
    if (!detections.length) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;

    for (const d of detections) {
      const b = d.bbox;
      const bx = b[0], by = b[1], bw = b[2], bh = b[3];
      const mx = flipBoxX(bx, bw, vw);
      const sx = layout.ox + (mx / vw) * layout.dw;
      const sy = layout.oy + (by / vh) * layout.dh;
      const sw = (bw / vw) * layout.dw;
      const sh = (bh / vh) * layout.dh;

      const col = classColor(d.class);
      const isPerson = d.class === 'person';
      const c = Math.max(10, Math.min(28, sw * 0.16));
      ctx.strokeStyle = col;
      ctx.lineWidth = isPerson ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy + c); ctx.lineTo(sx, sy); ctx.lineTo(sx + c, sy);
      ctx.moveTo(sx + sw - c, sy); ctx.lineTo(sx + sw, sy); ctx.lineTo(sx + sw, sy + c);
      ctx.moveTo(sx, sy + sh - c); ctx.lineTo(sx, sy + sh); ctx.lineTo(sx + c, sy + sh);
      ctx.moveTo(sx + sw - c, sy + sh); ctx.lineTo(sx + sw, sy + sh); ctx.lineTo(sx + sw, sy + sh - c);
      ctx.stroke();

      const label = (isPerson ? 'HUMAN' : d.class.toUpperCase()) + ' · ' + Math.round(d.score * 100) + '%';
      ctx.font = 'bold 11px "Courier New", monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillRect(sx, sy - 19, tw + 10, 18);
      ctx.fillStyle = col;
      ctx.fillRect(sx, sy - 19, 2, 18);
      ctx.fillText(label, sx + 8, sy - 6);

      if (isPerson) {
        const px = sx + sw / 2, py = sy + sh / 2;
        const rr = Math.min(sw, sh) * 0.32;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(px, py, rr, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(px - rr * 1.3, py); ctx.lineTo(px - rr * 0.7, py);
        ctx.moveTo(px + rr * 0.7, py); ctx.lineTo(px + rr * 1.3, py);
        ctx.moveTo(px, py - rr * 1.3); ctx.lineTo(px, py - rr * 0.7);
        ctx.moveTo(px, py + rr * 0.7); ctx.lineTo(px, py + rr * 1.3);
        ctx.stroke();
      }
    }
  }

  /* ===== SCAN SWEEP ===== */
  function drawScanSweep(now) {
    const cycle = 2.4;
    const t = ((now / 1000) % cycle) / cycle;
    const y = t * canvas.height;
    const g = ctx.createLinearGradient(0, y - 40, 0, y + 40);
    g.addColorStop(0, 'rgba(0, 229, 255, 0)');
    g.addColorStop(0.5, 'rgba(0, 229, 255, 0.55)');
    g.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - 40, canvas.width, 80);
    ctx.fillStyle = 'rgba(180, 250, 255, 0.95)';
    ctx.fillRect(0, y - 1, canvas.width, 2);
    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = 'rgba(0, 229, 255, 0.85)';
    ctx.fillText('ENV SCAN · ACTIVE', 10, y - 8);
    ctx.fillStyle = 'rgba(0, 229, 255, 0.65)';
    ctx.fillText('SCAN', canvas.width - 46, y - 8);
  }

  /* ===== RETICLE ===== */
  function drawReticle(lm, now) {
    const bbox = handBBox(lm);
    const pad = 22;
    const minX = bbox.x - pad;
    const minY = bbox.y - pad;
    const maxX = bbox.x + bbox.w + pad;
    const maxY = bbox.y + bbox.h + pad;
    const hot = gesture === 'fist';
    const aiming = gesture === 'open';
    const col = hot ? 'rgba(255, 70, 100, 0.95)'
              : aiming ? 'rgba(0, 255, 136, 0.95)'
              : 'rgba(0, 229, 255, 0.85)';
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    const c = 16;
    ctx.beginPath();
    ctx.moveTo(minX, minY + c); ctx.lineTo(minX, minY); ctx.lineTo(minX + c, minY);
    ctx.moveTo(maxX - c, minY); ctx.lineTo(maxX, minY); ctx.lineTo(maxX, minY + c);
    ctx.moveTo(minX, maxY - c); ctx.lineTo(minX, maxY); ctx.lineTo(minX + c, maxY);
    ctx.moveTo(maxX - c, maxY); ctx.lineTo(maxX, maxY); ctx.lineTo(maxX, maxY - c);
    ctx.stroke();

    if (aiming) {
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.rect(minX + 6, minY + 6, (maxX - minX) - 12, (maxY - minY) - 12);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = col;
    ctx.fillText(hot ? 'WEAPON HOT' : aiming ? 'TARGET LOCK' : 'HAND LOCKED', minX + 4, minY - 6);

    const integ = Math.max(0, 100 - Math.round(suitDamage));
    let integCol = 'rgba(0, 229, 255, 0.9)';
    if (integ < 25) integCol = 'rgba(255, 60, 60, 0.95)';
    else if (integ < 60) integCol = 'rgba(255, 180, 60, 0.9)';
    ctx.fillStyle = integCol;
    ctx.fillText('ARM ' + integ + '%', minX + 4, maxY + 16);
  }

  /* ===== EFFECTS ===== */
  function drawEffects(now) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const e = fx[i];
      const t = (now - e.t0) / e.dur;
      if (t < 0) continue;

      if (t >= 1) {
        if (e.type === 'rocket') {
          fx.push({ type: 'boom', t0: now, dur: 500, x: e.tx, y: e.ty });
          boomSound();
        }
        fx.splice(i, 1);
        continue;
      }

      if (e.type === 'nano') {
        const ease = 1 - Math.pow(1 - t, 3);
        for (const p of e.parts) {
          const x = p.x + (p.tx - p.x) * ease;
          const y = p.y + (p.ty - p.y) * ease;
          ctx.fillStyle = 'rgba(120, 240, 255, ' + (1 - t * 0.5) + ')';
          ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill();
        }
        ctx.strokeStyle = 'rgba(0, 229, 255, ' + (0.8 * (1 - t)) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(e.cx, e.cy, 20 + t * 90, 0, Math.PI * 2); ctx.stroke();

      } else if (e.type === 'spark') {
        const ease = 1 - Math.pow(1 - t, 2);
        const x = e.x + e.vx * ease * 30;
        const y = e.y + e.vy * ease * 30 + t * t * 40;
        const sprite = getSparkSprite(e.color);
        const size = 16 * (1 - t * 0.4);
        ctx.globalAlpha = 1 - t;
        ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
        ctx.globalAlpha = 1;

      } else if (e.type === 'beam') {
        const len = Math.max(canvas.width, canvas.height) * 1.2;
        const ex = e.x + Math.cos(e.ang) * len;
        const ey = e.y + Math.sin(e.ang) * len;
        const alpha = (1 - t) * 0.95;
        const g = ctx.createLinearGradient(e.x, e.y, ex, ey);
        g.addColorStop(0, 'rgba(255,255,255,' + alpha + ')');
        g.addColorStop(0.15, 'rgba(120,245,255,' + alpha + ')');
        g.addColorStop(0.6, 'rgba(0,200,240,' + (alpha * 0.5) + ')');
        g.addColorStop(1, 'rgba(0,120,160,0)');
        const width = 26 * (1 - t * 0.6);
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(e.ang + Math.PI / 2);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(-width, 0);
        ctx.lineTo(width, 0);
        ctx.lineTo(width * 0.35, len);
        ctx.lineTo(-width * 0.35, len);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        for (let k = 0; k < 2; k++) {
          const ph = Math.min(1, t * 1.3 + k * 0.2);
          ctx.strokeStyle = 'rgba(160, 250, 255, ' + ((1 - ph) * 0.8) + ')';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(e.x, e.y, 18 + ph * 70, 0, Math.PI * 2); ctx.stroke();
        }

        const sparkCount = lowQuality ? 5 : 10;
        for (let k = 0; k < sparkCount; k++) {
          const sa = e.ang + (Math.random() - 0.5) * 0.7;
          const sr = 24 + Math.random() * (40 + t * 120);
          const px = e.x + Math.cos(sa) * sr;
          const py = e.y + Math.sin(sa) * sr;
          ctx.fillStyle = 'rgba(200, 250, 255, ' + (1 - t) + ')';
          ctx.beginPath(); ctx.arc(px, py, 2, 0, Math.PI * 2); ctx.fill();
        }

      } else if (e.type === 'rocket') {
        const ease = 1 - Math.pow(1 - t, 2);
        const x = e.sx + (e.tx - e.sx) * ease;
        const y = e.sy + (e.ty - e.sy) * ease;
        const ang = Math.atan2(e.ty - e.sy, e.tx - e.sx);

        for (let k = 1; k <= 6; k++) {
          const tt = Math.max(0, ease - k * 0.05);
          const tx = e.sx + (e.tx - e.sx) * tt;
          const ty = e.sy + (e.ty - e.sy) * tt;
          ctx.fillStyle = 'rgba(255, 180, 60, ' + (0.5 * (1 - k / 7)) + ')';
          ctx.beginPath(); ctx.arc(tx, ty, 4 - k * 0.4, 0, Math.PI * 2); ctx.fill();
        }

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang);
        ctx.fillStyle = '#c0c0c0';
        ctx.beginPath();
        ctx.moveTo(14, 0);
        ctx.lineTo(-6, 5);
        ctx.lineTo(-6, -5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ff3366';
        ctx.beginPath();
        ctx.moveTo(-6, 0);
        ctx.lineTo(-14, 4);
        ctx.lineTo(-14, -4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

      } else if (e.type === 'boom') {
        const r = 10 + t * 120;
        const fa = 1 - t;
        const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, r);
        g.addColorStop(0, 'rgba(255, 255, 220, ' + (fa * 0.9) + ')');
        g.addColorStop(0.4, 'rgba(255, 200, 80, ' + (fa * 0.7) + ')');
        g.addColorStop(0.75, 'rgba(255, 100, 40, ' + (fa * 0.4) + ')');
        g.addColorStop(1, 'rgba(80, 20, 10, 0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, Math.PI * 2); ctx.fill();

        ctx.strokeStyle = 'rgba(255, 220, 140, ' + (fa * 0.8) + ')';
        ctx.lineWidth = 3 * fa;
        ctx.beginPath(); ctx.arc(e.x, e.y, r * 0.85, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }

  /* ===== BUTTONS ===== */
  scanBtn.addEventListener('click', () => {
    scanMode = !scanMode;
    scanBtn.classList.toggle('active', scanMode);
    if (scanMode) {
      scanBeep();
      friday('Environment scan active.');
      lastDetectRun = 0;
      if (!detector) initDetector();
    } else {
      friday('Environment scan offline.');
    }
  });

  shieldBtn.addEventListener('click', () => {
    if (!shieldActive) {
      shieldActive = true;
      shieldBtn.classList.add('active');
      shieldHoldStart = performance.now();
      shieldLastHeld = performance.now();
      friday('Nanotech shield engaged.');
      shieldOnSound();
      shieldRipple = performance.now();
    } else {
      shieldActive = false;
      shieldBtn.classList.remove('active');
      friday('Shield disengaged.');
      shieldOffSound();
    }
  });

  flipBtn.addEventListener('click', flipCamera);
  hitBtn.addEventListener('click', takeHit);

  /* ===== START ===== */
  startBtn.addEventListener('click', async () => {
    startScreen.classList.add('hidden');
    ac();
    started = true;
    setStatus('standby');
    friday('Initializing Mark 85 interface.', true);
    const ok = await initCamera();
    if (!ok) return;
    initHands().then(ok2 => {
      if (!ok2) friday('Gesture engine offline.');
    });
    initDetector();
  });

  /* ===== BOOT ===== */
  resizeCanvas();
  requestAnimationFrame(loop);
})();