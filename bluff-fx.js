/* ==========================================================================
   BLUFF 3D ULTRA — bluff-fx.js
   Hi-DPI Canvas Particle Engine, Flying Card FX, Shockwaves & Quality Toggle
   Default: ULTRA (up to 3x DPR, full cosmos sparkles & confetti ribbons)
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_KEY = 'bluff_ultra_quality_v1';
  const $ = (id) => document.getElementById(id);

  /* ---------- Utilities ---------- */
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const rand = (min, max) => min + Math.random() * (max - min);

  function loadQuality() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'balanced' || saved === 'ultra') return saved;
    } catch (_) {}
    return 'ultra'; // Defaulted to highest quality
  }

  function saveQuality(mode) {
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch (_) {}
  }

  /* ---------- State ---------- */
  const state = {
    quality: loadQuality(), // 'ultra' | 'balanced'
    tension: false,
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: 1,
    running: false,
    rafId: null,
    lastFrameTs: 0,
    flashAlpha: 0,
    flashColor: '239, 68, 68',
    timeoutIds: []
  };

  let canvas = null;
  let ctx = null;
  let ambients = [];
  let particles = [];
  let rings = [];
  let callouts = [];

  /* ---------- Quality Profile ---------- */
  function getProfile() {
    if (state.quality === 'balanced') {
      return {
        maxDpr: 1.5,
        ambientCount: 14,
        particleCap: 120,
        burstScale: 0.62,
        enableGlow: false,
        enableTrails: false,
        enableFlash: false
      };
    }
    return {
      maxDpr: 3,
      ambientCount: 36,
      particleCap: 280,
      burstScale: 1.0,
      enableGlow: true,
      enableTrails: true,
      enableFlash: true
    };
  }

  /* ---------- Canvas Sizing ---------- */
  function resize() {
    if (!canvas || !ctx) return;
    const profile = getProfile();
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    state.dpr = clamp(window.devicePixelRatio || 1, 1, profile.maxDpr);

    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    canvas.style.width = `${state.width}px`;
    canvas.style.height = `${state.height}px`;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    seedAmbients();
  }

  /* ---------- Ambient Floating Dust & Tension Embers ---------- */
  const LOUNGE_DUST_COLORS = ['#fde047', '#fef9c3', '#a5f3fc', '#ffffff', '#f59e0b'];
  const TENSION_EMBER_COLORS = ['#ef4444', '#f97316', '#fde047', '#fb7185'];

  function makeAmbient(randomY = true) {
    const isEmber = state.tension && Math.random() < 0.7;
    const palette = isEmber ? TENSION_EMBER_COLORS : LOUNGE_DUST_COLORS;
    return {
      x: rand(0, state.width),
      y: randomY ? rand(0, state.height) : state.height + rand(6, 40),
      r: isEmber ? rand(1.2, 2.7) : rand(0.9, 2.2),
      vx: rand(-0.22, 0.22),
      vy: isEmber ? rand(-0.75, -0.32) : rand(-0.34, -0.11),
      swayPhase: rand(0, Math.PI * 2),
      swaySpeed: rand(0.012, 0.03),
      swayAmp: rand(0.2, 0.55),
      twinklePhase: rand(0, Math.PI * 2),
      twinkleSpeed: rand(0.025, 0.065),
      baseAlpha: isEmber ? rand(0.22, 0.52) : rand(0.14, 0.36),
      color: palette[Math.floor(Math.random() * palette.length)],
      isStar: Math.random() < 0.22
    };
  }

  function seedAmbients() {
    const target = getProfile().ambientCount;
    while (ambients.length < target) {
      ambients.push(makeAmbient(true));
    }
    if (ambients.length > target) {
      ambients.length = target;
    }
  }

  /* ---------- Shape Renderers ---------- */
  function drawStar(size) {
    const inner = size * 0.28;
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(inner, -inner);
    ctx.lineTo(size, 0);
    ctx.lineTo(inner, inner);
    ctx.lineTo(0, size);
    ctx.lineTo(-inner, inner);
    ctx.lineTo(-size, 0);
    ctx.lineTo(-inner, -inner);
    ctx.closePath();
    ctx.fill();
  }

  function drawRibbon(w, h, flutter) {
    const scaleX = Math.cos(flutter);
    ctx.scale(Math.abs(scaleX) < 0.14 ? 0.14 : scaleX, 1);
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
  }

  /* ---------- Safe Scheduled Timeout Helper ---------- */
  function schedule(fn, delayMs) {
    const id = setTimeout(() => {
      const idx = state.timeoutIds.indexOf(id);
      if (idx >= 0) state.timeoutIds.splice(idx, 1);
      fn();
    }, delayMs);
    state.timeoutIds.push(id);
    return id;
  }

  /* ---------- Particle Pool Push (Enforces Cap) ---------- */
  function pushParticle(p) {
    const cap = getProfile().particleCap;
    if (particles.length >= cap) {
      particles.shift();
    }
    particles.push(p);
    ensureLoop();
  }

  /* ---------- Coordinate Helper ---------- */
  function getCenterOf(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') {
      return { x: state.width * 0.5, y: state.height * 0.44 };
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      return { x: state.width * 0.5, y: state.height * 0.44 };
    }
    return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
  }

  /* ---------- Public Visual Effects ---------- */
  function spawnBurst(x, y, colors = ['#fde047', '#f59e0b', '#ffffff'], count = 28, speed = 7, shapeMode = 'mixed') {
    const profile = getProfile();
    const total = Math.max(6, Math.round(count * profile.burstScale));
    for (let i = 0; i < total; i++) {
      const ang = (Math.PI * 2 * i) / total + rand(-0.28, 0.28);
      const sp = speed * rand(0.38, 1.08);
      let shape = shapeMode;
      if (shapeMode === 'mixed') {
        const roll = Math.random();
        shape = roll < 0.45 ? 'star' : (roll < 0.78 ? 'rect' : 'circle');
      }
      pushParticle({
        x,
        y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - rand(0.8, 2.2),
        size: shape === 'star' ? rand(4, 7.5) : rand(3.5, 6.2),
        life: 1,
        decay: rand(0.015, 0.028),
        gravity: shape === 'circle' ? 0.08 : 0.16,
        drag: 0.968,
        rot: rand(0, Math.PI * 2),
        vrot: rand(-0.22, 0.22),
        flutter: rand(0, Math.PI * 2),
        vflutter: rand(0.14, 0.32),
        color: colors[i % colors.length],
        shape
      });
    }
  }

  function spawnSparkle(x, y, count = 4, palette = null) {
    const profile = getProfile();
    if (state.quality === 'balanced' && Math.random() > 0.5) return;
    const cols = palette || ['#ffffff', '#fef08a', '#a5f3fc', '#fbcfe8'];
    const total = Math.max(1, Math.round(count * (profile.burstScale * 0.9 + 0.1)));
    for (let i = 0; i < total; i++) {
      pushParticle({
        x: x + rand(-14, 14),
        y: y + rand(-14, 14),
        vx: rand(-0.85, 0.85),
        vy: rand(-1.6, -0.35),
        size: rand(3.2, 6.4),
        life: 1,
        decay: rand(0.032, 0.056),
        gravity: 0.018,
        drag: 0.95,
        rot: rand(0, Math.PI * 2),
        vrot: rand(-0.08, 0.08),
        flutter: 0,
        vflutter: 0,
        color: cols[i % cols.length],
        shape: 'star'
      });
    }
  }

  function spawnRing(x, y, color = '#fde047', maxRadius = 110, lineWidth = 3) {
    rings.push({
      x,
      y,
      radius: 14,
      maxRadius,
      life: 1,
      decay: 0.032,
      lineWidth,
      color
    });
    ensureLoop();
  }

  function triggerFlash(rgbString = '239, 68, 68', peak = 0.24) {
    if (!getProfile().enableFlash) return;
    state.flashColor = rgbString;
    state.flashAlpha = Math.max(state.flashAlpha, peak);
    ensureLoop();
  }

  function spawnCallout(text, tone = 'gold', targetEl = null) {
    if (!text) return;
    const anchor = getCenterOf(targetEl || $('pileStack'));
    const toneStyles = {
      gold: { fill: '#fef08a', stroke: '#78350f', glow: 'rgba(251, 191, 36, 0.7)' },
      danger: { fill: '#fca5a5', stroke: '#7f1d1d', glow: 'rgba(239, 68, 68, 0.8)' },
      success: { fill: '#a7f3d0', stroke: '#064e3b', glow: 'rgba(16, 185, 129, 0.75)' },
      info: { fill: '#e0f2fe', stroke: '#0c4a6e', glow: 'rgba(56, 189, 248, 0.7)' }
    };
    const style = toneStyles[tone] || toneStyles.gold;
    callouts.push({
      text: String(text),
      x: anchor.x,
      y: Math.max(82, anchor.y - 24),
      life: 1,
      decay: 0.016,
      style
    });
    ensureLoop();
  }

  function shakeTable() {
    const t = $('tableOuter');
    if (!t) return;
    t.classList.remove('shake');
    void t.offsetWidth;
    t.classList.add('shake');
  }

  function spawnThrow(opts = {}) {
    const layer = $('fxLayer');
    const profile = getProfile();
    const fromBottom = opts.fromBottom !== false;
    const count = clamp(opts.count || 1, 1, 4);
    const fromEl = opts.fromEl || null;

    let originX = null;
    let originY = null;
    if (layer && fromEl) {
      const lr = layer.getBoundingClientRect();
      const fr = fromEl.getBoundingClientRect();
      if (lr.width > 0 && fr.width > 0) {
        const cx = lr.left + lr.width * 0.5;
        const cy = lr.top + lr.height * 0.44;
        originX = clamp((fr.left + fr.width * 0.5) - cx, -lr.width * 0.46, lr.width * 0.46);
        originY = clamp((fr.top + fr.height * 0.5) - cy, -lr.height * 0.45, lr.height * 0.45);
      }
    }

    if (layer) {
      for (let i = 0; i < count; i++) {
        const card = document.createElement('div');
        card.className = 'flying-card';
        const spread = (i - (count - 1) * 0.5) * 28;
        const sx = originX !== null ? originX + spread * 0.45 : spread;
        const sy = originY !== null ? originY : (fromBottom ? 148 : -126);

        card.style.setProperty('--sx', `${sx.toFixed(1)}px`);
        card.style.setProperty('--sy', `${sy.toFixed(1)}px`);
        card.style.setProperty('--ex', `${(spread * 0.28).toFixed(1)}px`);
        card.style.setProperty('--ey', `-10px`);
        card.style.setProperty('--sr', `${(fromBottom ? -14 + i * 9 : 14 - i * 9).toFixed(1)}deg`);
        card.style.setProperty('--er', `${rand(-12, 12).toFixed(1)}deg`);
        card.style.animationDelay = `${i * 42}ms`;

        layer.appendChild(card);
        schedule(() => card.remove(), 500 + i * 42);
      }

      const ripple = document.createElement('div');
      ripple.className = 'felt-ripple';
      layer.appendChild(ripple);
      schedule(() => ripple.remove(), 560);
    }

    // Canvas sparkle burst timed to card landing
    if (profile.enableTrails) {
      const pileCenter = getCenterOf($('pileStack'));
      schedule(() => {
        spawnSparkle(pileCenter.x, pileCenter.y, 4 + count * 2, ['#fde047', '#ffffff', '#fbbf24']);
        spawnRing(pileCenter.x, pileCenter.y, 'rgba(253, 224, 71, 0.72)', 72, 2);
      }, 210);
    }
  }

  function spawnPickup(toBottom = true, count = 4, targetEl = null) {
    const layer = $('fxLayer');
    if (!layer) return;
    const total = clamp(count, 2, 6);
    const lr = layer.getBoundingClientRect();
    let endX = 0;
    let endY = toBottom ? 155 : -130;

    if (targetEl && lr.width > 0) {
      const tr = targetEl.getBoundingClientRect();
      if (tr.width > 0) {
        endX = clamp((tr.left + tr.width * 0.5) - (lr.left + lr.width * 0.5), -lr.width * 0.45, lr.width * 0.45);
        endY = clamp((tr.top + tr.height * 0.5) - (lr.top + lr.height * 0.44), -lr.height * 0.45, lr.height * 0.45);
      }
    }

    for (let i = 0; i < total; i++) {
      const card = document.createElement('div');
      card.className = 'flying-card';
      const spread = (i - (total - 1) * 0.5) * 14;
      card.style.setProperty('--sx', `${spread.toFixed(1)}px`);
      card.style.setProperty('--sy', `-8px`);
      card.style.setProperty('--ex', `${(endX + spread * 0.5).toFixed(1)}px`);
      card.style.setProperty('--ey', `${endY.toFixed(1)}px`);
      card.style.setProperty('--sr', `${rand(-8, 8).toFixed(1)}deg`);
      card.style.setProperty('--er', `${rand(-22, 22).toFixed(1)}deg`);
      card.style.animationDelay = `${i * 36}ms`;

      layer.appendChild(card);
      schedule(() => card.remove(), 520 + i * 36);
    }
  }

  function spawnDealBurst() {
    const c = getCenterOf($('pileStack'));
    spawnRing(c.x, c.y, '#fde047', 120, 2.5);
    spawnBurst(c.x, c.y, ['#fde047', '#f59e0b', '#34d399', '#ffffff'], 24, 6.2, 'star');
    spawnCallout('DEALT!', 'gold');
  }

  function spawnClearFX() {
    const c = getCenterOf($('pileStack'));
    spawnRing(c.x, c.y, '#38bdf8', 135, 3);
    schedule(() => spawnRing(c.x, c.y, '#fde047', 98, 2), 95);
    spawnBurst(c.x, c.y, ['#a5f3fc', '#fde047', '#ffffff', '#34d399'], 28, 6.5, 'star');
    spawnCallout('CLEARED!', 'info');
  }

  function spawnBluffBurst(wasBluff) {
    const c = getCenterOf($('pileStack'));
    const colors = wasBluff
      ? ['#ef4444', '#f97316', '#fde047', '#ffffff']
      : ['#10b981', '#34d399', '#a7f3d0', '#fde047'];

    shakeTable();
    triggerFlash(wasBluff ? '239, 68, 68' : '16, 185, 129', wasBluff ? 0.28 : 0.2);
    spawnRing(c.x, c.y, wasBluff ? '#ef4444' : '#34d399', 165, 3.8);
    schedule(() => spawnRing(c.x, c.y, '#fde047', 110, 2.2), 110);
    spawnBurst(c.x, c.y, colors, 42, 9.2, 'mixed');
    spawnCallout(wasBluff ? 'BLUFF!' : 'HONEST!', wasBluff ? 'danger' : 'success');
  }

  function spawnVictoryConfetti() {
    const colors = ['#fde047', '#f59e0b', '#10b981', '#3b82f6', '#ec4899', '#ffffff'];
    const profile = getProfile();

    const fireCannon = (x, y, vxBase, vyBase, count) => {
      const total = Math.max(10, Math.round(count * profile.burstScale));
      for (let i = 0; i < total; i++) {
        pushParticle({
          x,
          y,
          vx: vxBase + rand(-4.8, 4.8),
          vy: vyBase + rand(-6.5, -0.8),
          size: rand(5.5, 9.5),
          life: 1,
          decay: rand(0.0065, 0.0125),
          gravity: 0.14,
          drag: 0.985,
          rot: rand(0, Math.PI * 2),
          vrot: rand(-0.18, 0.18),
          flutter: rand(0, Math.PI * 2),
          vflutter: rand(0.14, 0.34),
          color: colors[i % colors.length],
          shape: i % 4 === 0 ? 'star' : 'ribbon'
        });
      }
    };

    triggerFlash('251, 191, 36', 0.22);
    fireCannon(state.width * 0.16, state.height * 0.78, 3.4, -7.8, 42);
    fireCannon(state.width * 0.84, state.height * 0.78, -3.4, -7.8, 42);

    schedule(() => {
      fireCannon(state.width * 0.5, state.height * 0.3, 0, -4.5, 48);
      spawnRing(state.width * 0.5, state.height * 0.38, '#fde047', 190, 3);
    }, 280);

    schedule(() => {
      fireCannon(state.width * 0.24, state.height * 0.84, 2.8, -8.2, 26);
      fireCannon(state.width * 0.76, state.height * 0.84, -2.8, -8.2, 26);
    }, 640);
  }

  /* ---------- Render Loop ---------- */
  function renderFrame(ts) {
    if (!ctx || document.hidden) {
      state.running = false;
      state.rafId = null;
      return;
    }

    const dt = state.lastFrameTs ? clamp((ts - state.lastFrameTs) / 16.6667, 0.25, 3) : 1;
    state.lastFrameTs = ts;

    const w = state.width;
    const h = state.height;
    const profile = getProfile();

    ctx.clearRect(0, 0, w, h);

    // Subtle full-screen radial edge flash vignette on Bluff / Win
    if (state.flashAlpha > 0.005) {
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.14, w * 0.5, h * 0.45, Math.max(w, h) * 0.72);
      grad.addColorStop(0, `rgba(${state.flashColor}, 0)`);
      grad.addColorStop(1, `rgba(${state.flashColor}, ${state.flashAlpha.toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      state.flashAlpha = Math.max(0, state.flashAlpha - 0.014 * dt);
    }

    // 1. Ambient drifting dust & tension embers
    for (let i = 0; i < ambients.length; i++) {
      const p = ambients[i];
      p.swayPhase += p.swaySpeed * dt;
      p.twinklePhase += p.twinkleSpeed * dt;
      p.x += (p.vx + Math.sin(p.swayPhase) * p.swayAmp) * dt;
      p.y += p.vy * dt;

      if (p.y < -12 || p.x < -20 || p.x > w + 20) {
        ambients[i] = makeAmbient(false);
        continue;
      }

      const twinkle = 0.58 + 0.42 * Math.sin(p.twinklePhase);
      ctx.globalAlpha = clamp(p.baseAlpha * twinkle, 0, 1);
      ctx.fillStyle = p.color;

      if (p.isStar && profile.enableGlow) {
        ctx.save();
        ctx.translate(p.x, p.y);
        drawStar(p.r * 2.1);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Expanding shockwave rings
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life -= r.decay * dt;
      if (r.life <= 0) {
        rings.splice(i, 1);
        continue;
      }
      const easeOut = 1 - Math.pow(r.life, 2.2);
      const rad = r.radius + (r.maxRadius - r.radius) * easeOut;
      ctx.save();
      ctx.globalAlpha = r.life * 0.78;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth * (0.4 + r.life * 0.75);
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Active burst, sparkle & confetti particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= Math.pow(p.drag, dt);
      p.rot += p.vrot * dt;
      p.flutter += p.vflutter * dt;
      p.life -= p.decay * dt;

      if (p.life <= 0 || p.y > h + 40) {
        particles.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.globalAlpha = clamp(p.life, 0, 1);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;

      if (p.shape === 'star') {
        drawStar(p.size);
      } else if (p.shape === 'ribbon') {
        drawRibbon(p.size * 1.15, p.size * 0.55, p.flutter);
      } else if (p.shape === 'rect') {
        ctx.fillRect(-p.size * 0.5, -p.size * 0.34, p.size, p.size * 0.68);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 4. Floating Stamp Callouts ("BLUFF!", "HONEST!", "CLEARED!")
    for (let i = callouts.length - 1; i >= 0; i--) {
      const c = callouts[i];
      c.life -= c.decay * dt;
      c.y -= 0.72 * dt;
      if (c.life <= 0) {
        callouts.splice(i, 1);
        continue;
      }
      const progress = 1 - c.life;
      const pop = progress < 0.16 ? 0.55 + (progress / 0.16) * 0.62 : 1.17 - Math.min(0.17, (progress - 0.16) * 0.45);
      ctx.save();
      ctx.globalAlpha = c.life < 0.35 ? c.life / 0.35 : 1;
      ctx.translate(c.x, c.y);
      ctx.scale(pop, pop);
      ctx.font = "900 28px 'Cinzel', Georgia, serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 5;
      ctx.strokeStyle = c.style.stroke;
      if (profile.enableGlow) {
        ctx.shadowColor = c.style.glow;
        ctx.shadowBlur = 18;
      }
      ctx.strokeText(c.text, 0, 0);
      ctx.fillStyle = c.style.fill;
      ctx.fillText(c.text, 0, 0);
      ctx.restore();
    }

    ctx.globalAlpha = 1;
    state.rafId = requestAnimationFrame(renderFrame);
  }

  function ensureLoop() {
    if (state.running || document.hidden || !ctx) return;
    state.running = true;
    state.lastFrameTs = 0;
    state.rafId = requestAnimationFrame(renderFrame);
  }

  function stopLoop() {
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    state.running = false;
  }

  /* ---------- Quality Mode Switcher ---------- */
  function applyQualityUI() {
    const isUltra = state.quality === 'ultra';
    document.body.classList.toggle('quality-balanced', !isUltra);

    const btn = $('qualityToggle');
    if (btn) {
      btn.textContent = isUltra ? 'ULTRA' : 'BAL';
      btn.classList.toggle('on', isUltra);
    }
  }

  function setQuality(mode) {
    state.quality = mode === 'balanced' ? 'balanced' : 'ultra';
    saveQuality(state.quality);
    applyQualityUI();
    resize();
    if (state.quality === 'ultra') {
      spawnBurst(state.width * 0.5, state.height * 0.4, ['#fde047', '#a5f3fc', '#ffffff'], 18, 5, 'star');
    }
  }

  function setTension(active) {
    const next = Boolean(active);
    if (state.tension === next) return;
    state.tension = next;
    // Gently re-color half of ambient particles for dramatic transition
    for (let i = 0; i < ambients.length; i++) {
      if (Math.random() < 0.6) ambients[i] = makeAmbient(true);
    }
  }

  function clear() {
    state.timeoutIds.forEach((id) => clearTimeout(id));
    state.timeoutIds = [];
    particles = [];
    rings = [];
    callouts = [];
    state.flashAlpha = 0;
    const layer = $('fxLayer');
    if (layer) layer.innerHTML = '';
    if (ctx) ctx.clearRect(0, 0, state.width, state.height);
  }

  /* ---------- Bootstrap ---------- */
  let initialized = false;
  function init() {
    if (initialized) return;
    canvas = $('fxCanvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    if (!ctx) return;

    initialized = true;
    applyQualityUI();
    resize();
    ensureLoop();

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(resize, 120), { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopLoop();
      } else {
        state.lastFrameTs = 0;
        ensureLoop();
      }
    });

    const qualityBtn = $('qualityToggle');
    if (qualityBtn) {
      qualityBtn.addEventListener('click', () => {
        setQuality(state.quality === 'ultra' ? 'balanced' : 'ultra');
        if (global.BluffAudio && typeof global.BluffAudio.play === 'function') {
          global.BluffAudio.play('select');
        }
      });
    }
  }

  /* ---------- Export Public API ---------- */
  global.BluffFX = {
    init,
    setQuality,
    getQuality: () => state.quality,
    setTension,
    spawnBurst,
    spawnSparkle,
    spawnRing,
    spawnCallout,
    spawnThrow,
    spawnPickup,
    spawnDealBurst,
    spawnClearFX,
    spawnBluffBurst,
    spawnVictoryConfetti,
    shakeTable,
    getCenterOf,
    clear
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
