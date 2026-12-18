/* ==========================================================================
   BLUFF 3D ULTRA — bluff-audio.js
   Procedural Multi-Layer Lounge Music, Room Reverb, Dynamic Tension & SFX
   Zero external MP3s • Look-ahead scheduler • Bulletproof mobile unlock
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_KEY = 'bluff_ultra_audio_v1';
  const $ = (id) => document.getElementById(id);

  /* ---------- Load Saved Preferences (Defaulted to Highest Richness) ---------- */
  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          musicEnabled: typeof parsed.musicEnabled === 'boolean' ? parsed.musicEnabled : true,
          sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : true,
          musicVolume: typeof parsed.musicVolume === 'number' ? clamp(parsed.musicVolume, 0, 1) : 0.70,
          sfxVolume: typeof parsed.sfxVolume === 'number' ? clamp(parsed.sfxVolume, 0, 1) : 0.90
        };
      }
    } catch (_) {}
    return {
      musicEnabled: true,
      sfxEnabled: true,
      musicVolume: 0.70,
      sfxVolume: 0.90
    };
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        musicEnabled: state.musicEnabled,
        sfxEnabled: state.sfxEnabled,
        musicVolume: state.musicVolume,
        sfxVolume: state.sfxVolume
      }));
    } catch (_) {}
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  /* ---------- Engine State ---------- */
  const prefs = loadPrefs();
  const state = {
    musicEnabled: prefs.musicEnabled,
    sfxEnabled: prefs.sfxEnabled,
    musicVolume: prefs.musicVolume,
    sfxVolume: prefs.sfxVolume,
    tension: false,
    pileCount: 0,
    mode: 'lobby', // 'lobby' | 'waiting' | 'game' | 'victory'
    unlocked: false,
    isRunning: false,
    lastScrubAt: 0,
    lastHoverAt: 0
  };

  /* ---------- Web Audio Graph Nodes ---------- */
  let ctx = null;
  let masterComp = null;
  let musicBus = null;
  let musicFilter = null;
  let padBus = null;
  let sfxBus = null;
  let reverbNode = null;
  let reverbSendMusic = null;
  let reverbSendSfx = null;
  let delayNode = null;
  let delayFeedback = null;
  let delayFilter = null;
  let delaySend = null;
  let noiseWhite = null;
  let noisePink = null;

  /* ---------- Look-Ahead Sequencer State ---------- */
  let schedulerTimer = null;
  let nextStepTime = 0;
  let stepIndex = 0; // 16th-note swing grid: 16 steps per bar, 8-bar loop
  const SCHEDULE_AHEAD = 0.16; // seconds
  const SCHEDULER_TICK_MS = 38;

  /* ---------- Musical Material (Warm Midnight Casino Lounge) ---------- */
  // 8-bar progression: Dm9 -> G13 -> Cmaj9 -> A7#9 -> Gm9 -> C13 -> Fmaj9 -> Em7b5 / A7b9
  const LOUNGE_BARS = [
    { root: 73.42, walk: [73.42, 87.31, 98.00, 103.83], chord: [146.83, 174.61, 220.00, 261.63, 329.63], pad: [146.83, 220.00, 261.63] },
    { root: 98.00, walk: [98.00, 110.00, 123.47, 116.54], chord: [196.00, 246.94, 293.66, 349.23, 329.63], pad: [196.00, 246.94, 349.23] },
    { root: 65.41, walk: [65.41, 82.41, 98.00, 92.50], chord: [130.81, 164.81, 196.00, 246.94, 293.66], pad: [130.81, 196.00, 246.94] },
    { root: 55.00, walk: [55.00, 69.30, 82.41, 77.78], chord: [110.00, 164.81, 196.00, 233.08, 261.63], pad: [110.00, 196.00, 261.63] },
    { root: 98.00, walk: [98.00, 116.54, 130.81, 123.47], chord: [196.00, 233.08, 293.66, 349.23, 440.00], pad: [196.00, 233.08, 349.23] },
    { root: 65.41, walk: [65.41, 77.78, 87.31, 92.50], chord: [130.81, 196.00, 233.08, 293.66, 329.63], pad: [130.81, 233.08, 329.63] },
    { root: 87.31, walk: [87.31, 110.00, 123.47, 130.81], chord: [174.61, 220.00, 261.63, 329.63, 392.00], pad: [174.61, 220.00, 329.63] },
    { root: 55.00, walk: [82.41, 73.42, 65.41, 61.74], chord: [164.81, 196.00, 233.08, 277.18, 349.23], pad: [110.00, 164.81, 233.08] }
  ];

  // Subtle high-stakes chromatic suspense progression (when pile >= 8 or final card)
  const TENSION_BARS = [
    { root: 73.42, walk: [73.42, 77.78, 82.41, 87.31], chord: [146.83, 174.61, 220.00, 277.18, 329.63], pad: [146.83, 220.00, 277.18] },
    { root: 69.30, walk: [69.30, 73.42, 82.41, 92.50], chord: [138.59, 174.61, 207.65, 246.94, 311.13], pad: [138.59, 207.65, 246.94] },
    { root: 65.41, walk: [65.41, 69.30, 77.78, 82.41], chord: [130.81, 155.56, 196.00, 246.94, 293.66], pad: [130.81, 196.00, 246.94] },
    { root: 55.00, walk: [55.00, 58.27, 65.41, 69.30], chord: [110.00, 164.81, 196.00, 233.08, 277.18], pad: [110.00, 164.81, 233.08] }
  ];

  const LOUNGE_BELL_SCALE = [523.25, 587.33, 659.25, 698.46, 783.99, 880.00, 1046.50];
  const TENSION_BELL_SCALE = [587.33, 622.25, 698.46, 830.61, 880.00, 932.33, 1174.66];

  /* ---------- Safe Audio Node Helpers ---------- */
  function createPanner(value) {
    if (ctx && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(value, -1, 1);
      return p;
    }
    const g = ctx.createGain();
    g.gain.value = 1;
    return g;
  }

  function buildNoiseBuffers(audioCtx) {
    const sr = audioCtx.sampleRate;
    const len = sr * 1.5;

    // White noise buffer (hats, crisp card swooshes, riffles)
    noiseWhite = audioCtx.createBuffer(1, len, sr);
    const wData = noiseWhite.getChannelData(0);
    for (let i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }

    // Pink-ish warm noise buffer (brushes, table thuds, felt sweeps)
    noisePink = audioCtx.createBuffer(1, len, sr);
    const pData = noisePink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      pData[i] = clamp((b0 + b1 + b2 + white * 0.18) * 1.8, -1, 1);
    }
  }

  function buildImpulseResponse(audioCtx, durationSec = 1.15, decay = 2.6) {
    const sr = audioCtx.sampleRate;
    const length = Math.floor(sr * durationSec);
    const ir = audioCtx.createBuffer(2, length, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        // Gentle early-reflection pre-fade avoids harsh click on attack
        const pre = i < sr * 0.012 ? i / (sr * 0.012) : 1;
        data[i] = (Math.random() * 2 - 1) * env * pre * 0.55;
      }
    }
    return ir;
  }

  function initGraph() {
    if (ctx && ctx.state !== 'closed') return ctx;
    const AudioCtor = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtor) return null;

    ctx = new AudioCtor({ latencyHint: 'interactive' });

    // Master dynamics glue limiter so simultaneous cards/stings never distort
    if (typeof ctx.createDynamicsCompressor === 'function') {
      masterComp = ctx.createDynamicsCompressor();
      masterComp.threshold.value = -10;
      masterComp.knee.value = 18;
      masterComp.ratio.value = 6;
      masterComp.attack.value = 0.004;
      masterComp.release.value = 0.16;
      masterComp.connect(ctx.destination);
    } else {
      masterComp = ctx.createGain();
      masterComp.gain.value = 0.92;
      masterComp.connect(ctx.destination);
    }

    // Music Bus -> Warm Filter -> Master
    musicBus = ctx.createGain();
    musicBus.gain.value = state.musicEnabled ? state.musicVolume : 0;

    musicFilter = ctx.createBiquadFilter();
    musicFilter.type = 'lowpass';
    musicFilter.frequency.value = getTargetFilterFreq();
    musicFilter.Q.value = 0.7;

    padBus = ctx.createGain();
    padBus.gain.value = 0.65;
    padBus.connect(musicFilter);
    musicBus.connect(musicFilter);
    musicFilter.connect(masterComp);

    // SFX Bus -> Master
    sfxBus = ctx.createGain();
    sfxBus.gain.value = state.sfxEnabled ? state.sfxVolume : 0;
    sfxBus.connect(masterComp);

    // Build shared noise buffers
    buildNoiseBuffers(ctx);

    // Warm Lounge Room Reverb (optional safe ConvolverNode)
    try {
      reverbNode = ctx.createConvolver();
      reverbNode.buffer = buildImpulseResponse(ctx, 1.15, 2.7);
      const revReturn = ctx.createGain();
      revReturn.gain.value = 0.34;
      reverbNode.connect(revReturn);
      revReturn.connect(masterComp);

      reverbSendMusic = ctx.createGain();
      reverbSendMusic.gain.value = 0.42;
      reverbSendMusic.connect(reverbNode);
      musicFilter.connect(reverbSendMusic);

      reverbSendSfx = ctx.createGain();
      reverbSendSfx.gain.value = 0.24;
      reverbSendSfx.connect(reverbNode);
    } catch (_) {
      reverbNode = null;
      reverbSendMusic = null;
      reverbSendSfx = null;
    }

    // Subtle Ping-Echo Delay Send for vibraphone bells & holo shimmer
    try {
      delayNode = ctx.createDelay(1.0);
      delayNode.delayTime.value = 0.36;
      delayFilter = ctx.createBiquadFilter();
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 1850;
      delayFeedback = ctx.createGain();
      delayFeedback.gain.value = 0.32;
      delaySend = ctx.createGain();
      delaySend.gain.value = 0.38;

      delayNode.connect(delayFilter);
      delayFilter.connect(delayFeedback);
      delayFeedback.connect(delayNode);
      delayFilter.connect(delaySend);
      delaySend.connect(musicBus);
    } catch (_) {
      delayNode = null;
    }

    ctx.onstatechange = () => {
      state.isRunning = ctx && ctx.state === 'running';
      if (state.isRunning) {
        state.unlocked = true;
        if (state.musicEnabled && !document.hidden) startScheduler();
      } else {
        stopScheduler();
      }
      updateUI();
    };

    return ctx;
  }

  function playSilentUnlockTick() {
    if (!ctx) return;
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch (_) {}
  }

  function getTargetFilterFreq() {
    if (state.mode === 'victory') return 4200;
    if (state.tension) return 2450;
    if (state.mode === 'game') return 1850;
    return 1350; // Cozy lounge lobby/waiting
  }

  function getTempoBpm() {
    if (state.mode === 'victory') return 98;
    if (state.tension) return 106;
    if (state.mode === 'game') return 88;
    return 80;
  }

  function applyBusTargets(ramp = 0.08) {
    if (!ctx || ctx.state === 'closed') return;
    const now = ctx.currentTime;
    const wantMusic = state.musicEnabled && !document.hidden ? state.musicVolume : 0;
    const wantSfx = state.sfxEnabled ? state.sfxVolume : 0;
    if (musicBus) musicBus.gain.setTargetAtTime(wantMusic, now, ramp);
    if (sfxBus) sfxBus.gain.setTargetAtTime(wantSfx, now, 0.04);
    if (musicFilter) musicFilter.frequency.setTargetAtTime(getTargetFilterFreq(), now, 0.35);
    if (padBus) {
      const padLevel = state.tension ? 0.55 : (state.mode === 'lobby' ? 0.78 : 0.62);
      padBus.gain.setTargetAtTime(padLevel, now, 0.4);
    }
  }

  /* ---------- Music Instrument Synthesizers ---------- */
  function synthRhodesChord(notes, time, dur, gainScale = 1) {
    if (!ctx || !musicBus) return;
    notes.forEach((freq, idx) => {
      const pan = createPanner(-0.5 + (idx / Math.max(1, notes.length - 1)) * 1.0);
      const voiceGain = ctx.createGain();
      voiceGain.gain.setValueAtTime(0.0001, time);
      voiceGain.gain.linearRampToValueAtTime(0.052 * gainScale, time + 0.018 + idx * 0.012);
      voiceGain.gain.exponentialRampToValueAtTime(0.018 * gainScale, time + Math.min(0.45, dur * 0.45));
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      // Warm fundamental
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.setValueAtTime(freq, time);
      o1.detune.setValueAtTime((idx % 2 === 0 ? -3.5 : 3.5), time);

      // Subtle tine bell overtone (authentic electric piano sparkle)
      const o2 = ctx.createOscillator();
      const tineGain = ctx.createGain();
      o2.type = 'triangle';
      o2.frequency.setValueAtTime(freq * 2, time);
      tineGain.gain.setValueAtTime(state.tension ? 0.28 : 0.19, time);
      tineGain.gain.exponentialRampToValueAtTime(0.001, time + Math.min(0.55, dur * 0.6));

      o1.connect(voiceGain);
      o2.connect(tineGain);
      tineGain.connect(voiceGain);
      voiceGain.connect(pan);
      pan.connect(musicBus);

      o1.start(time);
      o2.start(time);
      o1.stop(time + dur + 0.06);
      o2.stop(time + dur + 0.06);
    });
  }

  function synthWarmPad(notes, time, dur) {
    if (!ctx || !padBus) return;
    notes.forEach((freq, idx) => {
      const pan = createPanner((idx - 1) * 0.55);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(0.022, time + dur * 0.3);
      g.gain.linearRampToValueAtTime(0.019, time + dur * 0.72);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, time);
      o.detune.setValueAtTime((idx - 1) * 6, time);

      o.connect(g);
      g.connect(pan);
      pan.connect(padBus);
      o.start(time);
      o.stop(time + dur + 0.08);
    });
  }

  function synthWalkingBass(freq, time, dur, accent = 1) {
    if (!ctx || !musicBus) return;
    const o = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    const flt = ctx.createBiquadFilter();
    const g = ctx.createGain();

    o.type = 'triangle';
    o.frequency.setValueAtTime(freq * 1.015, time);
    o.frequency.exponentialRampToValueAtTime(freq, time + 0.04);

    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, time);
    subGain.gain.value = state.tension ? 0.58 : 0.42;

    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(state.tension ? 540 : 390, time);
    flt.frequency.exponentialRampToValueAtTime(160, time + dur);

    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.14 * accent, time + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    o.connect(flt);
    sub.connect(subGain);
    subGain.connect(flt);
    flt.connect(g);
    g.connect(musicBus);

    o.start(time);
    sub.start(time);
    o.stop(time + dur + 0.05);
    sub.stop(time + dur + 0.05);
  }

  function synthSoftKick(time, strength = 1) {
    if (!ctx || !musicBus) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(state.tension ? 118 : 96, time);
    o.frequency.exponentialRampToValueAtTime(38, time + 0.14);

    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.16 * strength, time + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.2);

    o.connect(g);
    g.connect(musicBus);
    o.start(time);
    o.stop(time + 0.22);
  }

  function synthBrushHat(time, accent = 1, isOpen = false) {
    if (!ctx || !musicBus || !noiseWhite) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseWhite;

    const bp = ctx.createBiquadFilter();
    bp.type = 'highpass';
    bp.frequency.setValueAtTime(isOpen ? 5800 : 7200, time);

    const pan = createPanner(isOpen ? 0.35 : 0.24);
    const g = ctx.createGain();
    const dur = isOpen ? 0.16 : 0.048;
    g.gain.setValueAtTime(0.022 * accent, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    pan.connect(musicBus);

    src.start(time, Math.random() * 0.5);
    src.stop(time + dur + 0.02);
  }

  function synthWoodRim(time, accent = 1) {
    if (!ctx || !musicBus) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(840, time);
    o.frequency.exponentialRampToValueAtTime(290, time + 0.028);
    g.gain.setValueAtTime(0.026 * accent, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.04);
    o.connect(g);
    g.connect(musicBus);
    o.start(time);
    o.stop(time + 0.05);
  }

  function synthVibeBell(freq, time, amp = 0.036) {
    if (!ctx || !musicBus) return;
    const pan = createPanner((Math.random() - 0.5) * 0.85);
    const o = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const o2g = ctx.createGain();
    const g = ctx.createGain();

    o.type = 'sine';
    o.frequency.setValueAtTime(freq, time);
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 4, time); // vibraphone shimmer
    o2g.gain.setValueAtTime(0.14, time);
    o2g.gain.exponentialRampToValueAtTime(0.001, time + 0.25);

    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.92);

    o.connect(g);
    o2.connect(o2g);
    o2g.connect(g);
    g.connect(pan);
    pan.connect(musicBus);
    if (delayNode) pan.connect(delayNode);

    o.start(time);
    o2.start(time);
    o.stop(time + 0.96);
    o2.stop(time + 0.96);
  }

  /* ---------- Look-Ahead Swing Groove Scheduler ---------- */
  function scheduleStep(idx, time) {
    const prog = state.tension ? TENSION_BARS : LOUNGE_BARS;
    const barIdx = Math.floor(idx / 16) % prog.length;
    const step = idx % 16; // 16 sixteenth notes per bar
    const bpm = getTempoBpm();
    const beatDur = 60 / bpm;
    const barDur = beatDur * 4;
    const bar = prog[barIdx];

    // Beat 1: Chord stab + warm analog pad swell + soft kick + root bass
    if (step === 0) {
      synthWarmPad(bar.pad, time, barDur * 0.98);
      synthRhodesChord(bar.chord, time, beatDur * (state.tension ? 1.8 : 2.9), state.mode === 'lobby' ? 0.85 : 1.0);
      synthWalkingBass(bar.walk[0], time, beatDur * 1.15, state.tension ? 1.2 : 1.0);
      if (state.mode !== 'lobby') {
        synthSoftKick(time, state.tension ? 1.25 : 0.72);
      }
    }

    // Swung comping chord push on beat 2.5 ("and of 2")
    if (step === 6 && (state.mode === 'game' || barIdx % 2 === 0)) {
      synthRhodesChord(bar.chord.slice(1), time, beatDur * 1.5, 0.56);
    }

    // Tension heartbeat double kick on step 3 & beat 3
    if (state.tension && step === 2) {
      synthSoftKick(time, 0.72);
    }

    // Beat 2
    if (step === 4) {
      synthWalkingBass(bar.walk[1], time, beatDur * 0.92, state.tension ? 1.05 : 0.82);
      synthBrushHat(time, state.tension ? 1.15 : 0.85, state.tension && barIdx % 2 === 1);
      if (state.mode === 'game' && Math.random() < 0.7) synthWoodRim(time, 0.75);
    }

    // Beat 3
    if (step === 8) {
      synthWalkingBass(bar.walk[2], time, beatDur * 0.95, 0.9);
      if (state.tension) synthSoftKick(time, 1.12);
      else if (state.mode === 'game' && barIdx % 2 === 0) synthSoftKick(time, 0.58);
      if (state.tension) synthRhodesChord(bar.chord, time, beatDur * 1.2, 0.52);
    }

    // Swung jazz skip hat ("and of 2" and "and of 4")
    if (step === 6 || step === 14) {
      synthBrushHat(time, state.tension ? 1.25 : 0.75, false);
    }

    // Beat 4 walking approach note into next bar + crisp hat/rim
    if (step === 12) {
      synthWalkingBass(bar.walk[3], time, beatDur * 0.9, 0.86);
      synthBrushHat(time, state.tension ? 1.2 : 0.92, false);
      if (state.tension) synthWoodRim(time, 1.0);
    }

    // Subtle brushed ride tick on off-beats in game mode
    if ((step === 2 || step === 10) && (state.mode === 'game' || state.tension)) {
      synthBrushHat(time, state.tension ? 0.65 : 0.42, false);
    }

    // Sparse shimmering vibraphone melody lines
    const scale = state.tension ? TENSION_BELL_SCALE : LOUNGE_BELL_SCALE;
    if (step === 2 && Math.random() < (state.mode === 'victory' ? 0.9 : 0.55)) {
      synthVibeBell(scale[(barIdx * 3 + 1) % scale.length], time, state.tension ? 0.032 : 0.038);
    } else if (step === 10 && Math.random() < (state.mode === 'victory' ? 0.9 : 0.62)) {
      synthVibeBell(scale[(barIdx * 2 + 4) % scale.length], time, 0.03);
    } else if (step === 14 && (state.mode === 'victory' || Math.random() < 0.34)) {
      synthVibeBell(scale[(barIdx + 5) % scale.length], time, 0.025);
    }
  }

  function schedulerTick() {
    if (!state.musicEnabled || !ctx || ctx.state !== 'running' || document.hidden) {
      stopScheduler();
      return;
    }
    const lookAheadEnd = ctx.currentTime + SCHEDULE_AHEAD;
    while (nextStepTime < lookAheadEnd) {
      const bpm = getTempoBpm();
      const baseSixteenth = 60 / bpm / 4;
      // Authentic light jazz swing offset on off-16ths
      const swing = (stepIndex % 2 === 0) ? 1.16 : 0.84;
      scheduleStep(stepIndex, nextStepTime);
      nextStepTime += baseSixteenth * swing;
      stepIndex = (stepIndex + 1) % (LOUNGE_BARS.length * 16 * 2);
    }
  }

  function startScheduler() {
    if (schedulerTimer || !state.musicEnabled || !ctx || ctx.state !== 'running' || document.hidden) return;
    nextStepTime = ctx.currentTime + 0.05;
    schedulerTimer = setInterval(schedulerTick, SCHEDULER_TICK_MS);
    updateUI();
  }

  function stopScheduler() {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    updateUI();
  }

  /* ---------- Core Unlock Entrypoint ---------- */
  function unlock() {
    const audioCtx = initGraph();
    if (!audioCtx) return null;

    if (audioCtx.state === 'suspended') {
      playSilentUnlockTick();
      audioCtx.resume().then(() => {
        state.unlocked = true;
        state.isRunning = audioCtx.state === 'running';
        applyBusTargets(0.06);
        if (state.musicEnabled && !document.hidden) startScheduler();
        updateUI();
      }).catch(() => {
        updateUI();
      });
    } else if (audioCtx.state === 'running') {
      state.unlocked = true;
      state.isRunning = true;
      applyBusTargets(0.06);
      if (state.musicEnabled && !schedulerTimer && !document.hidden) startScheduler();
      updateUI();
    }
    return audioCtx;
  }

  /* ---------- Tactical Foley & SFX Helpers ---------- */
  function noiseBurst(buf, time, dur, filterType, freqStart, freqEnd, gainPeak, panVal = 0) {
    if (!ctx || !sfxBus || !buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(freqStart, time);
    if (freqEnd && freqEnd !== freqStart) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), time + dur);
    }
    flt.Q.value = filterType === 'bandpass' ? 1.4 : 0.7;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainPeak, time + Math.min(0.015, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    const pan = createPanner(panVal);
    src.connect(flt);
    flt.connect(g);
    g.connect(pan);
    pan.connect(sfxBus);
    if (reverbSendSfx) pan.connect(reverbSendSfx);

    src.start(time, Math.random() * 0.4);
    src.stop(time + dur + 0.02);
  }

  function tone(type, fStart, fEnd, time, dur, gainPeak, panVal = 0, useReverb = false) {
    if (!ctx || !sfxBus) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const pan = createPanner(panVal);

    o.type = type;
    o.frequency.setValueAtTime(fStart, time);
    if (fEnd && fEnd !== fStart) {
      o.frequency.exponentialRampToValueAtTime(Math.max(25, fEnd), time + dur);
    }

    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainPeak, time + Math.min(0.012, dur * 0.22));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    o.connect(g);
    g.connect(pan);
    pan.connect(sfxBus);
    if (useReverb && reverbSendSfx) pan.connect(reverbSendSfx);

    o.start(time);
    o.stop(time + dur + 0.03);
  }

  function play(type, opts = {}) {
    if (!state.sfxEnabled) return;
    const audioCtx = unlock();
    if (!audioCtx || !sfxBus || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;

    switch (type) {
      case 'select': {
        // Crisp laminated cardstock snap
        tone('triangle', 690, 210, now, 0.044, 0.14);
        noiseBurst(noiseWhite, now, 0.028, 'highpass', 3400, 1800, 0.12);
        break;
      }

      case 'deselect': {
        tone('triangle', 460, 165, now, 0.04, 0.11);
        noiseBurst(noiseWhite, now, 0.024, 'bandpass', 2400, 1200, 0.08);
        break;
      }

      case 'scrub': {
        // Gentle throttled riffle tick while sliding finger across hand
        const ms = performance.now();
        if (ms - state.lastScrubAt < 46) return;
        state.lastScrubAt = ms;
        const pitch = 1 + (opts.pitchOffset || 0) * 0.22;
        noiseBurst(noiseWhite, now, 0.022, 'bandpass', 3600 * pitch, 2400 * pitch, 0.075, opts.pan || 0);
        tone('triangle', 820 * pitch, 420 * pitch, now, 0.022, 0.045, opts.pan || 0);
        break;
      }

      case 'hover': {
        const ms = performance.now();
        if (ms - state.lastHoverAt < 65) return;
        state.lastHoverAt = ms;
        noiseBurst(noiseWhite, now, 0.02, 'highpass', 4200, 3000, 0.04);
        break;
      }

      case 'holo': {
        // Crystalline Pokémon TCG-style foil shimmer arpeggio
        [1046.5, 1318.5, 1568.0, 2093.0, 2637.0].forEach((f, i) => {
          tone('sine', f, f * 1.008, now + i * 0.036, 0.34, 0.055, (i - 2) * 0.32, true);
        });
        noiseBurst(noiseWhite, now, 0.18, 'highpass', 7200, 9600, 0.045);
        break;
      }

      case 'throw': {
        // Card air whoosh + warm felt table thump (scales with count)
        const count = clamp(opts.count || 1, 1, 4);
        for (let i = 0; i < count; i++) {
          const d = i * 0.038;
          const p = (i - (count - 1) / 2) * 0.25;
          noiseBurst(noisePink, now + d, 0.14, 'bandpass', 2200, 440, 0.24, p);
          tone('sine', 155, 50, now + d + 0.038, 0.11, 0.2, p);
        }
        break;
      }

      case 'flip': {
        // Snappy 3D flip card reveal sound
        noiseBurst(noiseWhite, now, 0.075, 'bandpass', 1800, 4200, 0.18);
        tone('triangle', 390, 960, now + 0.015, 0.068, 0.11, 0, true);
        break;
      }

      case 'deal':
      case 'start': {
        // Casino riffle shuffle burst + soft opening swell
        const riffleCount = type === 'start' ? 9 : 5;
        for (let i = 0; i < riffleCount; i++) {
          const d = i * 0.036;
          const pan = -0.55 + (i / riffleCount) * 1.1;
          noiseBurst(noiseWhite, now + d, 0.032, 'bandpass', 2600 + i * 190, 1200, 0.15, pan);
          tone('triangle', 260 + i * 32, 115, now + d, 0.034, 0.09, pan);
        }
        if (type === 'start') {
          [293.66, 369.99, 440.00, 587.33].forEach((f, i) => {
            tone('triangle', f, f, now + 0.34 + i * 0.02, 0.6, 0.07, (i - 1.5) * 0.28, true);
          });
        }
        break;
      }

      case 'pass': {
        // Double mahogany table knock
        [0, 0.088].forEach((d, idx) => {
          tone('sine', idx === 0 ? 225 : 190, 82, now + d, 0.065, 0.22);
          noiseBurst(noisePink, now + d, 0.032, 'bandpass', 720, 320, 0.12);
        });
        break;
      }

      case 'turn': {
        // Subtle elegant marimba/bell turn reminder
        tone('sine', 587.33, 587.33, now, 0.28, 0.1, -0.18, true);
        tone('sine', 880.00, 880.00, now + 0.085, 0.34, 0.09, 0.18, true);
        break;
      }

      case 'lastcard': {
        // Deep dramatic heartbeat thump + tension warning tone
        [0, 0.18].forEach((d, idx) => {
          tone('sine', idx === 0 ? 94 : 78, 36, now + d, 0.24, idx === 0 ? 0.3 : 0.26);
        });
        tone('triangle', 440, 415.3, now + 0.04, 0.42, 0.09, 0, true);
        break;
      }

      case 'bluff': {
        // Dramatic low brass reveal sting + dissonance
        [110.00, 155.56, 220.00, 311.13, 440.00].forEach((f, i) => {
          tone(i < 2 ? 'sawtooth' : 'triangle', f, f * 0.985, now + i * 0.022, 0.56, i < 2 ? 0.065 : 0.1, (i - 2) * 0.24, true);
        });
        tone('sine', 120, 38, now, 0.34, 0.28);
        noiseBurst(noisePink, now, 0.22, 'lowpass', 1400, 260, 0.2);
        break;
      }

      case 'honest': {
        // Clean warm major triad confirmation
        [392.00, 493.88, 587.33, 783.99].forEach((f, i) => {
          tone('triangle', f, f, now + i * 0.048, 0.36, 0.095, (i - 1.5) * 0.25, true);
        });
        break;
      }

      case 'clear': {
        // Felt sweep + ascending breeze chime
        noiseBurst(noisePink, now, 0.26, 'bandpass', 620, 2400, 0.16);
        [392.00, 523.25, 659.25, 783.99].forEach((f, i) => {
          tone('sine', f, f * 1.01, now + i * 0.045, 0.28, 0.08, (i - 1.5) * 0.3, true);
        });
        break;
      }

      case 'win': {
        // Celebratory casino victory fanfare
        const notes = [523.25, 659.25, 783.99, 1046.50, 1318.51];
        notes.forEach((f, i) => {
          tone('triangle', f, f, now + i * 0.095, 0.68, 0.14, (i - 2) * 0.26, true);
          tone('sine', f * 2, f * 2, now + i * 0.095 + 0.02, 0.45, 0.04, (i - 2) * -0.22, true);
        });
        noiseBurst(noiseWhite, now + 0.35, 0.42, 'highpass', 5800, 8200, 0.08);
        break;
      }

      case 'join': {
        tone('sine', 493.88, 493.88, now, 0.16, 0.085, -0.15, true);
        tone('sine', 659.25, 659.25, now + 0.075, 0.22, 0.085, 0.15, true);
        break;
      }

      case 'leave': {
        tone('sine', 440, 330, now, 0.18, 0.08, 0, true);
        break;
      }

      case 'copy': {
        tone('triangle', 880, 1174.66, now, 0.09, 0.09);
        break;
      }

      case 'error': {
        tone('sawtooth', 180, 132, now, 0.16, 0.075);
        tone('sawtooth', 142, 110, now + 0.11, 0.18, 0.07);
        break;
      }

      default:
        break;
    }
  }

  function haptic(pattern) {
    try {
      if (global.navigator && typeof global.navigator.vibrate === 'function') {
        global.navigator.vibrate(pattern);
      }
    } catch (_) {}
  }

  /* ---------- UI Synchronization ---------- */
  function updateUI() {
    const running = Boolean(ctx && ctx.state === 'running');
    const playingEq = Boolean(state.musicEnabled && running && !document.hidden);

    const eqBars = $('eqBars');
    if (eqBars) eqBars.classList.toggle('playing', playingEq);

    const audioBtn = $('audioBtn');
    if (audioBtn) audioBtn.classList.toggle('active-audio', state.musicEnabled || state.sfxEnabled);

    const musicToggle = $('musicToggle');
    if (musicToggle) {
      musicToggle.textContent = state.musicEnabled ? 'ON' : 'OFF';
      musicToggle.classList.toggle('on', state.musicEnabled);
    }

    const sfxToggle = $('sfxToggle');
    if (sfxToggle) {
      sfxToggle.textContent = state.sfxEnabled ? 'ON' : 'OFF';
      sfxToggle.classList.toggle('on', state.sfxEnabled);
    }

    const musicVol = $('musicVol');
    if (musicVol && document.activeElement !== musicVol) {
      musicVol.value = String(Math.round(state.musicVolume * 100));
    }

    const sfxVol = $('sfxVol');
    if (sfxVol && document.activeElement !== sfxVol) {
      sfxVol.value = String(Math.round(state.sfxVolume * 100));
    }

    const unlockPill = $('audioUnlockPill');
    if (unlockPill) {
      const needsTap = (state.musicEnabled || state.sfxEnabled) && (!ctx || ctx.state !== 'running');
      unlockPill.classList.toggle('hidden', !needsTap);
    }
  }

  /* ---------- Event Wiring ---------- */
  let bound = false;
  function bindDOM() {
    if (bound) return;
    bound = true;

    // Auto-unlock on EVERY user gesture (never `{ once: true }` so mobile resume always heals)
    ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown'].forEach((evt) => {
      document.addEventListener(evt, () => {
        if ((state.musicEnabled || state.sfxEnabled) && (!ctx || ctx.state !== 'running')) {
          unlock();
        }
      }, { passive: true });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopScheduler();
        applyBusTargets(0.05);
      } else if (state.musicEnabled && ctx && ctx.state === 'running') {
        applyBusTargets(0.12);
        startScheduler();
      } else {
        updateUI();
      }
    });

    global.addEventListener('pageshow', () => {
      if (state.musicEnabled && ctx && ctx.state === 'running' && !document.hidden) {
        startScheduler();
      }
      updateUI();
    });

    const unlockPill = $('audioUnlockPill');
    if (unlockPill) {
      unlockPill.addEventListener('click', () => {
        unlock();
        setTimeout(() => play('select'), 40);
      });
    }

    const audioBtn = $('audioBtn');
    const popover = $('audioPopover');
    if (audioBtn && popover) {
      audioBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        unlock();
        popover.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        if (!popover.classList.contains('hidden') && !popover.contains(e.target) && !audioBtn.contains(e.target)) {
          popover.classList.add('hidden');
        }
      });
    }

    const musicToggle = $('musicToggle');
    if (musicToggle) {
      musicToggle.addEventListener('click', () => {
        setMusicEnabled(!state.musicEnabled);
      });
    }

    const sfxToggle = $('sfxToggle');
    if (sfxToggle) {
      sfxToggle.addEventListener('click', () => {
        setSfxEnabled(!state.sfxEnabled);
        if (state.sfxEnabled) play('select');
      });
    }

    const musicVol = $('musicVol');
    if (musicVol) {
      musicVol.addEventListener('input', (e) => {
        setMusicVolume(Number(e.target.value) / 100);
      });
    }

    const sfxVol = $('sfxVol');
    if (sfxVol) {
      sfxVol.addEventListener('input', (e) => {
        setSfxVolume(Number(e.target.value) / 100);
      });
    }

    updateUI();
  }

  /* ---------- Public Control API ---------- */
  function setMusicEnabled(enabled) {
    state.musicEnabled = Boolean(enabled);
    if (state.musicEnabled) {
      unlock();
      startScheduler();
    } else {
      stopScheduler();
    }
    applyBusTargets(0.06);
    savePrefs();
    updateUI();
  }

  function setSfxEnabled(enabled) {
    state.sfxEnabled = Boolean(enabled);
    if (state.sfxEnabled) unlock();
    applyBusTargets(0.04);
    savePrefs();
    updateUI();
  }

  function setMusicVolume(vol) {
    state.musicVolume = clamp(vol, 0, 1);
    if (state.musicVolume > 0 && !state.musicEnabled) state.musicEnabled = true;
    applyBusTargets(0.04);
    savePrefs();
    updateUI();
  }

  function setSfxVolume(vol) {
    state.sfxVolume = clamp(vol, 0, 1);
    if (state.sfxVolume > 0 && !state.sfxEnabled) state.sfxEnabled = true;
    applyBusTargets(0.04);
    savePrefs();
    updateUI();
  }

  function setTension(high, pileCount = 0) {
    const next = Boolean(high);
    state.pileCount = pileCount;
    if (state.tension !== next) {
      state.tension = next;
      applyBusTargets(0.35);
    }
  }

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    applyBusTargets(0.32);
  }

  function stopMusic() {
    stopScheduler();
    if (musicBus && ctx && ctx.state === 'running') {
      musicBus.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
    }
  }

  /* ---------- Export Global Interface ---------- */
  global.BluffAudio = {
    init: bindDOM,
    unlock,
    play,
    haptic,
    setTension,
    setMode,
    setMusicEnabled,
    setSfxEnabled,
    setMusicVolume,
    setSfxVolume,
    startMusic: startScheduler,
    stopMusic,
    isUnlocked: () => Boolean(ctx && ctx.state === 'running'),
    getState: () => ({ ...state })
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindDOM);
  } else {
    bindDOM();
  }
})(window);
