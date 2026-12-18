/* ==========================================================================
   BLUFF 3D ULTRA — bluff-cards.js
   Vector Royal Artwork, Holographic Tilt Engine, Touch-Scrubbing,
   Calibrated Gyroscope & Full-Screen 3D Card Inspector
   ========================================================================== */

(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  /* ---------- Core Deck Constants ---------- */
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUITS = ['♠', '♥', '♦', '♣'];
  const RANK_ORDER = Object.fromEntries(RANKS.map((r, i) => [r, i]));
  const SUIT_ORDER = { '♠': 0, '♥': 1, '♦': 2, '♣': 3 };

  const PIP_LAYOUTS = {
    '2':  [[50, 16], [50, 84, 1]],
    '3':  [[50, 15], [50, 50], [50, 85, 1]],
    '4':  [[26, 16], [74, 16], [26, 84, 1], [74, 84, 1]],
    '5':  [[26, 16], [74, 16], [50, 50], [26, 84, 1], [74, 84, 1]],
    '6':  [[26, 15], [74, 15], [26, 50], [74, 50], [26, 85, 1], [74, 85, 1]],
    '7':  [[26, 15], [74, 15], [50, 32], [26, 50], [74, 50], [26, 85, 1], [74, 85, 1]],
    '8':  [[26, 15], [74, 15], [50, 31], [26, 50], [74, 50], [50, 69, 1], [26, 85, 1], [74, 85, 1]],
    '9':  [[24, 13], [76, 13], [24, 37], [76, 37], [50, 50], [24, 63, 1], [76, 63, 1], [24, 87, 1], [76, 87, 1]],
    '10': [[24, 13], [76, 13], [50, 25], [24, 37], [76, 37], [24, 63, 1], [76, 63, 1], [50, 75, 1], [24, 87, 1], [76, 87, 1]]
  };

  const ROYAL_TITLES = {
    K: 'MONARCH',
    Q: 'SOVEREIGN',
    J: 'GUARD'
  };

  /* ---------- Safe Utilities ---------- */
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const safeRank = (r) => (RANK_ORDER[r] !== undefined ? r : 'A');
  const safeSuit = (s) => (SUIT_ORDER[s] !== undefined ? s : '♠');

  function sfx(name, opts) {
    if (global.BluffAudio && typeof global.BluffAudio.play === 'function') {
      global.BluffAudio.play(name, opts);
    }
  }

  function haptic(pattern) {
    if (global.BluffAudio && typeof global.BluffAudio.haptic === 'function') {
      global.BluffAudio.haptic(pattern);
    }
  }

  function sparkle(x, y, count, palette) {
    if (global.BluffFX && typeof global.BluffFX.spawnSparkle === 'function') {
      global.BluffFX.spawnSparkle(x, y, count, palette);
    }
  }

  let noticeHandler = null;
  function notify(msg, type = 'warn') {
    if (typeof noticeHandler === 'function') {
      noticeHandler(msg, type);
      return;
    }
    const banner = $('statusBanner');
    if (!banner) return;
    banner.textContent = msg;
    banner.className = 'status-banner' + (type ? ' ' + type : '');
    banner.classList.remove('hidden');
    clearTimeout(notify._timer);
    notify._timer = setTimeout(() => banner.classList.add('hidden'), 2600);
  }

  /* ---------- Deck Building & Shuffling (Fisher-Yates + CSPRNG) ---------- */
  function randomInt(maxExclusive) {
    if (maxExclusive <= 1) return 0;
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
      let val;
      do {
        global.crypto.getRandomValues(buf);
        val = buf[0];
      } while (val >= limit);
      return val % maxExclusive;
    }
    return Math.floor(Math.random() * maxExclusive);
  }

  function buildDeck(deckCount = 1) {
    const count = deckCount === 2 ? 2 : 1;
    const deck = [];
    for (let d = 0; d < count; d++) {
      for (let si = 0; si < SUITS.length; si++) {
        for (let ri = 0; ri < RANKS.length; ri++) {
          deck.push({
            id: `d${d}_${si}_${ri}`,
            r: RANKS[ri],
            s: SUITS[si]
          });
        }
      }
    }
    for (let i = deck.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  function sortCards(cards) {
    if (!Array.isArray(cards)) return [];
    return [...cards].sort((a, b) => {
      const rd = (RANK_ORDER[a?.r] ?? 0) - (RANK_ORDER[b?.r] ?? 0);
      if (rd !== 0) return rd;
      return (SUIT_ORDER[a?.s] ?? 0) - (SUIT_ORDER[b?.s] ?? 0);
    });
  }

  function getCardKey(card, fallbackIdx = 0) {
    return card?.id || `${card?.r || 'A'}_${card?.s || '♠'}_${fallbackIdx}`;
  }

  function getCardRarity(card) {
    const r = card?.r;
    if (r === 'A') return 'rarity-secret';
    if (r === 'J' || r === 'Q' || r === 'K') return 'rarity-ultra';
    return 'rarity-holo';
  }

  function getRarityLabel(card) {
    const r = card?.r;
    if (r === 'A') return 'Gold Secret Rare';
    if (r === 'K') return 'King • Royal Holo';
    if (r === 'Q') return 'Queen • Royal Holo';
    if (r === 'J') return 'Jack • Royal Holo';
    return 'Reverse Holo';
  }

  function isRedSuit(suit) {
    return suit === '♥' || suit === '♦';
  }

  /* ---------- Detailed Inline SVG Royal Court Artwork ---------- */
  function buildRoyalSvg(rank, isRed) {
    const primary = isRed ? '#b91c1c' : '#0f172a';
    const primaryHi = isRed ? '#ef4444' : '#334155';
    const gem = isRed ? '#fde047' : '#38bdf8';

    if (rank === 'K') {
      // Imperial arched crown with velvet cap, jewel band & cross pattée
      return `<svg class="royal-svg" viewBox="0 0 64 52" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M12 36C12 22 21 15 32 15C43 15 52 22 52 36H12Z" fill="${primaryHi}" fill-opacity="0.88"/>
        <path d="M9 36L5 17L19 25L32 10L45 25L59 17L55 36H9Z" fill="${primary}" stroke="#d4af37" stroke-width="2.4" stroke-linejoin="round"/>
        <path d="M32 10V36" stroke="#fde047" stroke-opacity="0.45" stroke-width="1.4"/>
        <path d="M32 2V11M27.5 6.5H36.5" stroke="#d4af37" stroke-width="2.5" stroke-linecap="round"/>
        <rect x="10" y="36" width="44" height="7" rx="3" fill="#d4af37" stroke="#78350f" stroke-width="1.2"/>
        <rect x="14" y="43" width="36" height="3.5" rx="1.75" fill="#fef08a" fill-opacity="0.72"/>
        <circle cx="32" cy="25" r="3.4" fill="${gem}" stroke="#78350f" stroke-width="0.9"/>
        <circle cx="19" cy="39.5" r="1.9" fill="#b91c1c"/>
        <circle cx="32" cy="39.5" r="2.2" fill="${gem}"/>
        <circle cx="45" cy="39.5" r="1.9" fill="#b91c1c"/>
        <circle cx="5" cy="15.5" r="2.2" fill="#fef08a" stroke="#b45309" stroke-width="0.8"/>
        <circle cx="59" cy="15.5" r="2.2" fill="#fef08a" stroke="#b45309" stroke-width="0.8"/>
      </svg>`;
    }

    if (rank === 'Q') {
      // Sovereign 5-point tiara with pearl tips & central teardrop gem
      return `<svg class="royal-svg" viewBox="0 0 64 52" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M11 36L6 20L18 27L24 12L32 24L40 12L46 27L58 20L53 36H11Z" fill="${primary}" stroke="#d4af37" stroke-width="2.3" stroke-linejoin="round"/>
        <path d="M22 36C24 27 28 22 32 16C36 22 40 27 42 36" stroke="#fde047" stroke-opacity="0.5" stroke-width="1.4"/>
        <rect x="11" y="36" width="42" height="6.5" rx="3.2" fill="#d4af37" stroke="#78350f" stroke-width="1.2"/>
        <path d="M15 43.5H49" stroke="#fef08a" stroke-opacity="0.7" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M32 25L35.4 30.2L32 34L28.6 30.2Z" fill="${gem}" stroke="#78350f" stroke-width="0.9"/>
        <circle cx="6" cy="18.5" r="2.2" fill="#fffbeb" stroke="#b45309" stroke-width="0.8"/>
        <circle cx="24" cy="10.2" r="2.6" fill="#fffbeb" stroke="#b45309" stroke-width="0.9"/>
        <circle cx="32" cy="14" r="2.3" fill="${gem}" stroke="#78350f" stroke-width="0.8"/>
        <circle cx="40" cy="10.2" r="2.6" fill="#fffbeb" stroke="#b45309" stroke-width="0.9"/>
        <circle cx="58" cy="18.5" r="2.2" fill="#fffbeb" stroke="#b45309" stroke-width="0.8"/>
      </svg>`;
    }

    // Jack: Heraldic heater shield with crossed broadswords & diamond boss
    return `<svg class="royal-svg" viewBox="0 0 64 52" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M13 8L51 44M51 8L13 44" stroke="#cbd5e1" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M10 11L16 5M48 5L54 11" stroke="#d4af37" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M17 9H47V26C47 36.5 32 45 32 45C32 45 17 36.5 17 26V9Z" fill="${primary}" stroke="#d4af37" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M21 13H43V25.2C43 32.8 32 39.6 32 39.6C32 39.6 21 32.8 21 25.2V13Z" stroke="#fef08a" stroke-opacity="0.45" stroke-width="1.2"/>
      <path d="M32 16L39.5 24.5L32 33L24.5 24.5Z" fill="#d4af37" stroke="#78350f" stroke-width="1"/>
      <circle cx="32" cy="24.5" r="2.8" fill="${gem}"/>
      <circle cx="22.5" cy="14.5" r="1.2" fill="#fef08a"/>
      <circle cx="41.5" cy="14.5" r="1.2" fill="#fef08a"/>
    </svg>`;
  }

  /* ---------- Holographic TCG Card DOM Builder ---------- */
  function createCardElement(card, extraClasses = '') {
    const r = safeRank(card?.r);
    const s = safeSuit(card?.s);
    const isRed = isRedSuit(s);
    const rarity = getCardRarity({ r, s });

    const el = document.createElement('div');
    el.className = `tcg-card ${rarity} ${isRed ? 'red' : 'black'}${extraClasses ? ' ' + extraClasses : ''}`;
    el.dataset.rank = r;
    el.dataset.suit = s;

    let centerHtml = '';
    let rarityTagHtml = '';

    if (r === 'A') {
      centerHtml =
        `<div class="ace-center">` +
          `<div class="ace-ring"></div>` +
          `<div class="ace-ring-inner"></div>` +
          `<span class="ace-symbol">${s}</span>` +
        `</div>`;
      rarityTagHtml = `<span class="tcg-rarity-tag">✦ GOLD RARE</span>`;
    } else if (r === 'J' || r === 'Q' || r === 'K') {
      centerHtml =
        `<div class="royal-box">` +
          `${buildRoyalSvg(r, isRed)}` +
          `<div class="royal-letter">${r}</div>` +
          `<div class="royal-title">${ROYAL_TITLES[r]}</div>` +
        `</div>`;
      rarityTagHtml = `<span class="tcg-rarity-tag">★ HOLO</span>`;
    } else {
      const layout = PIP_LAYOUTS[r] || [];
      const pips = layout
        .map(([x, y, inv]) => `<span class="pip${inv ? ' inv' : ''}" style="left:${x}%;top:${y}%">${s}</span>`)
        .join('');
      centerHtml = `<div class="pip-field">${pips}</div>`;
    }

    el.innerHTML =
      `<div class="tcg-face">` +
        `<div class="tcg-linen"></div>` +
        `<div class="tcg-texture"></div>` +
        `<div class="tcg-sunburst"></div>` +
        `<div class="tcg-frame"></div>` +
        `<div class="c-corner tl"><span class="c-rank">${r}</span><span class="c-suit">${s}</span></div>` +
        `${centerHtml}` +
        `<div class="c-corner br"><span class="c-rank">${r}</span><span class="c-suit">${s}</span></div>` +
        `${rarityTagHtml}` +
        `<div class="tcg-holo"></div>` +
        `<div class="tcg-holo-cross"></div>` +
        `<div class="tcg-sparkle"></div>` +
        `<div class="tcg-glare"></div>` +
        `<div class="tcg-rim-flash"></div>` +
      `</div>`;

    return el;
  }

  /* ---------- Reusable 3D Flip Reveal Card ---------- */
  function createRevealFlipCard(card) {
    const wrap = document.createElement('div');
    wrap.className = 'flip-card';

    const inner = document.createElement('div');
    inner.className = 'flip-inner';

    const front = document.createElement('div');
    front.className = 'flip-face flip-front';
    front.appendChild(createCardElement(card));

    const back = document.createElement('div');
    back.className = 'flip-face flip-back';
    back.textContent = '◆';

    inner.appendChild(front);
    inner.appendChild(back);
    wrap.appendChild(inner);

    return {
      el: wrap,
      flip() {
        wrap.classList.add('flipped');
        sfx('flip');
      }
    };
  }

  /* ---------- Curved Hand Fan Geometry ---------- */
  function computeFanVars(idx, total, isMobile = global.innerWidth <= 720) {
    const n = Math.max(1, total);
    const mid = (n - 1) * 0.5;
    const dist = idx - mid;
    const normDist = mid > 0 ? dist / mid : 0;

    // Gentle inviting arch matching wide curved sliding tray
    const maxFanDeg = Math.min(isMobile ? 16 : 22, n * (isMobile ? 1.8 : 2.3));
    const rot = n > 1 ? normDist * (maxFanDeg * 0.5) : 0;
    const archY = Math.min(isMobile ? 14 : 20, Math.pow(dist, 2) * (isMobile ? 0.34 : 0.44));

    return {
      ay: `${archY.toFixed(1)}px`,
      ar: `${rot.toFixed(2)}deg`,
      az: String(idx + 1)
    };
  }

  function applyFanVars(slotEl, idx, total, isMobile) {
    const v = computeFanVars(idx, total, isMobile);
    slotEl.style.setProperty('--ay', v.ay);
    slotEl.style.setProperty('--ar', v.ar);
    slotEl.style.setProperty('--az', v.az);
  }

  /* ---------- Real-Time Holographic Tilt Shader Control ---------- */
  function applyTilt(cardEl, nx, ny, maxDeg = 18) {
    if (!cardEl) return;
    const cx = clamp(nx, 0, 1);
    const cy = clamp(ny, 0, 1);
    const rx = (0.5 - cy) * maxDeg * 2;
    const ry = (cx - 0.5) * maxDeg * 2;
    const hyp = clamp(Math.hypot(cx - 0.5, cy - 0.5) * 2.15, 0, 1);

    cardEl.style.setProperty('--mx', `${(cx * 100).toFixed(1)}%`);
    cardEl.style.setProperty('--my', `${(cy * 100).toFixed(1)}%`);
    cardEl.style.setProperty('--bx', `${(20 + cx * 60).toFixed(1)}%`);
    cardEl.style.setProperty('--by', `${(20 + cy * 60).toFixed(1)}%`);
    cardEl.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
    cardEl.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
    cardEl.style.setProperty('--hyp', hyp.toFixed(3));
  }

  function resetTilt(cardEl) {
    if (!cardEl) return;
    cardEl.classList.remove('tilting');
    cardEl.style.setProperty('--mx', '50%');
    cardEl.style.setProperty('--my', '50%');
    cardEl.style.setProperty('--bx', '50%');
    cardEl.style.setProperty('--by', '50%');
    cardEl.style.setProperty('--rx', '0deg');
    cardEl.style.setProperty('--ry', '0deg');
    cardEl.style.setProperty('--hyp', '0.36');
  }

  function bindTilt(targetEl, cardEl, maxDeg = 22, emitSparkles = false) {
    if (!targetEl || !cardEl) return;
    let dragging = false;
    let lastSparkleAt = 0;

    const update = (clientX, clientY) => {
      const rect = targetEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (clientX - rect.left) / rect.width;
      const ny = (clientY - rect.top) / rect.height;
      cardEl.classList.add('tilting');
      applyTilt(cardEl, nx, ny, maxDeg);

      if (emitSparkles) {
        const now = performance.now();
        if (now - lastSparkleAt > 58) {
          lastSparkleAt = now;
          sparkle(clientX, clientY, 2, ['#ffffff', '#fef08a', '#a5f3fc', '#fbcfe8']);
        }
      }
    };

    targetEl.onpointerdown = (e) => {
      dragging = true;
      update(e.clientX, e.clientY);
    };
    targetEl.onpointermove = (e) => {
      if (e.pointerType === 'mouse' || dragging) {
        update(e.clientX, e.clientY);
      }
    };

    const release = () => {
      dragging = false;
      cardEl.classList.remove('tilting');
      if (!gyroState.enabled) resetTilt(cardEl);
    };
    targetEl.onpointerup = release;
    targetEl.onpointerleave = release;
    targetEl.onpointercancel = release;
  }

  /* ---------- Smooth Touch-Sliding Scrubbing Across Curved Hand ---------- */
  let scrubAttached = false;
  function attachHandScrub(handEl) {
    if (!handEl || scrubAttached) return;
    scrubAttached = true;

    let activeSlot = null;
    let rafPending = false;
    let lastX = 0;
    let lastY = 0;
    let lastType = 'mouse';
    let lastSparkleAt = 0;

    const clearActiveSlot = () => {
      if (!activeSlot) return;
      activeSlot.classList.remove('scrub-hot');
      const card = activeSlot.querySelector('.tcg-card');
      if (card) {
        card.classList.remove('tilting');
        if (!gyroState.enabled) resetTilt(card);
      }
      activeSlot = null;
    };

    const processPoint = () => {
      rafPending = false;
      const hit = document.elementFromPoint(lastX, lastY);
      const slot = hit ? hit.closest('.tcg-slot') : null;

      if (!slot || slot.parentElement !== handEl) {
        clearActiveSlot();
        return;
      }

      if (slot !== activeSlot) {
        clearActiveSlot();
        activeSlot = slot;
        activeSlot.classList.add('scrub-hot');

        // Soft tactile riffle tick & subtle pan based on position in tray
        const handRect = handEl.getBoundingClientRect();
        const rel = handRect.width ? clamp((lastX - handRect.left) / handRect.width, 0, 1) : 0.5;
        sfx(lastType === 'touch' ? 'scrub' : 'hover', {
          pan: (rel - 0.5) * 0.9,
          pitchOffset: rel - 0.5
        });
      }

      const cardEl = activeSlot.querySelector('.tcg-card');
      if (!cardEl) return;

      const r = cardEl.getBoundingClientRect();
      if (!r.width || !r.height) return;
      cardEl.classList.add('tilting');
      applyTilt(cardEl, (lastX - r.left) / r.width, (lastY - r.top) / r.height, lastType === 'touch' ? 19 : 16);

      // Gentle holographic sparkle glint while sliding
      const now = performance.now();
      if (lastType === 'touch' && now - lastSparkleAt > 85) {
        lastSparkleAt = now;
        sparkle(lastX, lastY, 1, ['#ffffff', '#fef08a', '#a5f3fc']);
      }
    };

    const queue = (clientX, clientY, pType) => {
      lastX = clientX;
      lastY = clientY;
      lastType = pType || 'mouse';
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(processPoint);
      }
    };

    handEl.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'touch') {
        queue(e.clientX, e.clientY, e.pointerType);
      }
    }, { passive: true });

    // Also listen to touchmove so scrubbing stays responsive while sliding horizontally
    handEl.addEventListener('touchmove', (e) => {
      const t = e.touches && e.touches[0];
      if (t) queue(t.clientX, t.clientY, 'touch');
    }, { passive: true });

    handEl.addEventListener('pointerleave', clearActiveSlot, { passive: true });
    handEl.addEventListener('touchend', () => setTimeout(clearActiveSlot, 90), { passive: true });
    handEl.addEventListener('touchcancel', clearActiveSlot, { passive: true });
  }

  /* ---------- Auto-Calibrated Global Gyroscope Controller ---------- */
  const gyroState = {
    enabled: false,
    baseBeta: null,
    baseGamma: null,
    smoothNx: 0.5,
    smoothNy: 0.5,
    rafId: null,
    targetNx: 0.5,
    targetNy: 0.5
  };

  function applyGyroFrame() {
    gyroState.rafId = null;
    if (!gyroState.enabled) return;

    // Gentle low-pass smoothing removes micro hand tremor
    gyroState.smoothNx += (gyroState.targetNx - gyroState.smoothNx) * 0.24;
    gyroState.smoothNy += (gyroState.targetNy - gyroState.smoothNy) * 0.24;

    if (inspectState.cardEl && !inspectState.flipped) {
      inspectState.cardEl.classList.add('tilting');
      applyTilt(inspectState.cardEl, gyroState.smoothNx, gyroState.smoothNy, 24);
    }

    const handCards = document.querySelectorAll('#myHand .tcg-card');
    handCards.forEach((el) => {
      applyTilt(el, gyroState.smoothNx, gyroState.smoothNy, 15);
    });
  }

  function handleDeviceOrientation(e) {
    if (!gyroState.enabled || e.beta == null || e.gamma == null) return;

    // Calibrate neutral holding posture on first reading
    if (gyroState.baseBeta === null || gyroState.baseGamma === null) {
      gyroState.baseBeta = clamp(e.beta, 10, 75);
      gyroState.baseGamma = clamp(e.gamma, -25, 25);
    }

    const dGamma = e.gamma - gyroState.baseGamma;
    const dBeta = e.beta - gyroState.baseBeta;
    gyroState.targetNx = clamp(0.5 + dGamma / 56, 0, 1);
    gyroState.targetNy = clamp(0.5 + dBeta / 52, 0, 1);

    if (gyroState.rafId === null) {
      gyroState.rafId = requestAnimationFrame(applyGyroFrame);
    }
  }

  function setGyroButtonUI(on) {
    const btn = $('gyroGlobalBtn');
    if (!btn) return;
    btn.classList.toggle('gyro-on', on);
    btn.textContent = on ? '📱 ON' : '📱 Gyro';
  }

  function disableGyro() {
    gyroState.enabled = false;
    gyroState.baseBeta = null;
    gyroState.baseGamma = null;
    if (gyroState.rafId !== null) {
      cancelAnimationFrame(gyroState.rafId);
      gyroState.rafId = null;
    }
    global.removeEventListener('deviceorientation', handleDeviceOrientation);
    setGyroButtonUI(false);

    document.querySelectorAll('#myHand .tcg-card').forEach(resetTilt);
    if (inspectState.cardEl) resetTilt(inspectState.cardEl);
  }

  async function toggleGyro() {
    if (gyroState.enabled) {
      disableGyro();
      sfx('deselect');
      return false;
    }

    if (typeof global.DeviceOrientationEvent === 'undefined') {
      notify('Gyroscope is unavailable on this device — slide across cards instead.', 'warn');
      return false;
    }

    try {
      if (typeof global.DeviceOrientationEvent.requestPermission === 'function') {
        const permission = await global.DeviceOrientationEvent.requestPermission();
        if (permission !== 'granted') {
          notify('Motion permission denied — slide your finger on cards instead.', 'warn');
          return false;
        }
      }
      gyroState.enabled = true;
      gyroState.baseBeta = null;
      gyroState.baseGamma = null;
      gyroState.smoothNx = 0.5;
      gyroState.smoothNy = 0.5;
      global.addEventListener('deviceorientation', handleDeviceOrientation, { passive: true });
      setGyroButtonUI(true);
      sfx('holo');
      haptic(14);
      return true;
    } catch (_) {
      notify('Could not enable gyroscope — slide across cards instead.', 'warn');
      return false;
    }
  }

  /* ---------- Full-Screen 3D Card Inspector Modal ---------- */
  const inspectState = {
    cardEl: null,
    flipperEl: null,
    flipped: false,
    lastTapAt: 0
  };

  function openInspector(card) {
    if (!card) return;
    const modal = $('inspectModal');
    const host = $('inspectCardHost');
    const stage = $('inspectStage');
    const meta = $('inspectMeta');
    const flipBtn = $('inspectFlipBtn');
    if (!modal || !host || !stage) return;

    const r = safeRank(card.r);
    const s = safeSuit(card.s);

    host.innerHTML = '';
    inspectState.flipped = false;

    const flipper = document.createElement('div');
    flipper.className = 'inspect-flipper';

    const frontFace = document.createElement('div');
    frontFace.className = 'inspect-face';
    const cardEl = createCardElement({ r, s }, 'showcase');
    frontFace.appendChild(cardEl);

    const backFace = document.createElement('div');
    backFace.className = 'inspect-face inspect-back';
    const emblem = document.createElement('div');
    emblem.className = 'inspect-back-emblem';
    emblem.textContent = '◆';
    backFace.appendChild(emblem);

    flipper.appendChild(frontFace);
    flipper.appendChild(backFace);
    host.appendChild(flipper);

    inspectState.flipperEl = flipper;
    inspectState.cardEl = cardEl;

    if (meta) {
      meta.textContent = `✨ ${r}${s} • ${getRarityLabel({ r, s })}`;
    }
    if (flipBtn) {
      flipBtn.textContent = '↻ Flip Card';
    }

    // Bind tilt interaction + sparkles + double-tap flip
    bindTilt(stage, cardEl, 24, true);

    modal.classList.remove('hidden');
    sfx('holo');
    haptic(16);

    const cRect = host.getBoundingClientRect();
    if (cRect.width) {
      sparkle(cRect.left + cRect.width * 0.5, cRect.top + cRect.height * 0.45, 7, ['#fde047', '#ffffff', '#a5f3fc', '#fbcfe8']);
    }
  }

  function toggleInspectorFlip() {
    if (!inspectState.flipperEl) return;
    inspectState.flipped = !inspectState.flipped;
    inspectState.flipperEl.classList.toggle('flipped', inspectState.flipped);
    const flipBtn = $('inspectFlipBtn');
    if (flipBtn) {
      flipBtn.textContent = inspectState.flipped ? '↻ Show Face' : '↻ Flip Card';
    }
    sfx('flip');
    haptic(12);
  }

  function closeInspector() {
    const modal = $('inspectModal');
    if (modal) modal.classList.add('hidden');
    inspectState.cardEl = null;
    inspectState.flipperEl = null;
    inspectState.flipped = false;
  }

  /* ---------- Lobby Floating Showcase Builder ---------- */
  function buildLobbyShowcase() {
    const host = $('lobbyShowcase');
    if (!host || host.children.length > 0) return;
    const demoCards = [
      { r: 'A', s: '♠' },
      { r: 'Q', s: '♥' },
      { r: 'K', s: '♦' }
    ];
    demoCards.forEach((c) => host.appendChild(createCardElement(c, 'mini-demo')));
  }

  /* ---------- DOM Initialization ---------- */
  let initialized = false;
  function init() {
    if (initialized) return;
    initialized = true;

    buildLobbyShowcase();
    attachHandScrub($('myHand'));

    const gyroBtn = $('gyroGlobalBtn');
    if (gyroBtn) gyroBtn.addEventListener('click', toggleGyro);

    const flipBtn = $('inspectFlipBtn');
    if (flipBtn) flipBtn.addEventListener('click', toggleInspectorFlip);

    const closeBtn = $('closeInspectBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeInspector);

    const modal = $('inspectModal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeInspector();
      });
    }

    const stage = $('inspectStage');
    if (stage) {
      stage.addEventListener('dblclick', toggleInspectorFlip);
      stage.addEventListener('touchend', () => {
        const now = Date.now();
        if (now - inspectState.lastTapAt < 290) {
          inspectState.lastTapAt = 0;
          toggleInspectorFlip();
        } else {
          inspectState.lastTapAt = now;
        }
      }, { passive: true });
    }
  }

  /* ---------- Export Public API ---------- */
  global.BluffCards = {
    RANKS,
    SUITS,
    RANK_ORDER,
    SUIT_ORDER,
    PIP_LAYOUTS,
    init,
    buildDeck,
    sortCards,
    getCardKey,
    getCardRarity,
    getRarityLabel,
    createCardElement,
    createRevealFlipCard,
    computeFanVars,
    applyFanVars,
    applyTilt,
    resetTilt,
    bindTilt,
    attachHandScrub,
    openInspector,
    closeInspector,
    toggleInspectorFlip,
    toggleGyro,
    disableGyro,
    isGyroOn: () => gyroState.enabled,
    onNotice: (fn) => { noticeHandler = fn; }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
