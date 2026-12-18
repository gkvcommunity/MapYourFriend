/* ==========================================================================
   BLUFF 3D ULTRA — bluff-game.js
   Supabase Auth, Ultra-Fast Broadcast + Realtime + Rev-Gated Poll Sync,
   Strict Bluff Rules, Optimistic Locks, Presence Invites, Timers & Audio/FX
   ========================================================================== */

(function (global) {
  'use strict';

  /* ---------- Supabase Configuration (Exact Project Schema) ---------- */
  const SUPABASE_URL = 'https://hqftomrnhnohcshdrcbw.supabase.co';
  const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhxZnRvbXJuaG5vaGNzaGRyY2J3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczMzcxNTMsImV4cCI6MjExMjkxMzE1M30.OKJGkM-t0zncd-STFW4J9ClnakpssDnh2wenb28Ic7k';
  const ROOM_COLS = 'code,host_id,status,players,game_state';
  const ROOM_KEY = 'bluff_active_room_code';

  /* ---------- Timer Constants ---------- */
  const TURN_DURATION_MS = 25000;      // 25s per turn
  const CHALLENGE_DURATION_MS = 12000; // 12s to call Bluff after a play

  const $ = (id) => document.getElementById(id);

  /* ---------- Safe Module Accessors ---------- */
  const Audio = () => global.BluffAudio || null;
  const FX = () => global.BluffFX || null;
  const Cards = () => global.BluffCards || null;

  function playSfx(name, opts) {
    const a = Audio();
    if (a && typeof a.play === 'function') a.play(name, opts);
  }
  function unlockAudio() {
    const a = Audio();
    if (a && typeof a.unlock === 'function') a.unlock();
  }
  function haptic(pattern) {
    const a = Audio();
    if (a && typeof a.haptic === 'function') a.haptic(pattern);
  }
  function setAudioMode(mode) {
    const a = Audio();
    if (a && typeof a.setMode === 'function') a.setMode(mode);
  }
  function setTension(active, pileCount = 0) {
    const a = Audio();
    if (a && typeof a.setTension === 'function') a.setTension(active, pileCount);
    const f = FX();
    if (f && typeof f.setTension === 'function') f.setTension(active);
  }

  /* ---------- Helpers ---------- */
  function escapeHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function cloneObj(x) {
    try {
      return structuredClone(x);
    } catch (_) {
      return JSON.parse(JSON.stringify(x));
    }
  }

  function buildDeck(deckCount = 1) {
    const c = Cards();
    if (c && typeof c.buildDeck === 'function') return c.buildDeck(deckCount);
    const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const suits = ['♠', '♥', '♦', '♣'];
    const deck = [];
    for (let d = 0; d < deckCount; d++) {
      for (let si = 0; si < suits.length; si++) {
        for (let ri = 0; ri < ranks.length; ri++) {
          deck.push({ id: `d${d}_${si}_${ri}`, r: ranks[ri], s: suits[si] });
        }
      }
    }
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  function sortCards(cards) {
    const c = Cards();
    if (c && typeof c.sortCards === 'function') return c.sortCards(cards);
    return Array.isArray(cards) ? [...cards] : [];
  }

  function cardKey(card, idx) {
    const c = Cards();
    if (c && typeof c.getCardKey === 'function') return c.getCardKey(card, idx);
    return card?.id || `${card?.r || 'A'}_${card?.s || '♠'}_${idx}`;
  }

  /* ---------- Runtime State ---------- */
  let supabaseClient = null;
  let currentUser = null;
  let currentName = 'Player';
  let currentRoom = null;

  let roomChannel = null;
  let channelReady = false;
  let pendingBroadcast = null;
  let pollTimer = null;
  let isPolling = false;
  let lastSyncAt = 0;
  let mutationLockUntil = 0;

  let isBusy = false;
  let isLeaving = false;
  let bannerTimer = null;
  let revealTimers = [];

  // Timer loop state
  let gameTimerInterval = null;
  let lastTickSecond = -1;
  let lastAutoPassRev = -1;

  const selectedIds = new Set();
  let rankManuallyChosen = false;
  let currentMyHand = [];

  // Render & SFX deduplication trackers
  let lastRevSounded = -1;
  let lastMatchIdSounded = 0;
  let lastRevealRevShown = -1;
  let lastTableRevRendered = -1;
  let lastTableMatchRendered = -1;
  let lastPileCountRendered = -1;
  let lastPlayersSig = '';
  let lastWaitingPlayerCount = 0;
  let wasMyTurn = false;

  // Hand pointer drag / double-tap tracking
  let handPointerDown = false;
  let handStartX = 0;
  let handStartY = 0;
  let handDragged = false;
  let lastTapKey = '';
  let lastTapTime = 0;

  /* ---------- UI Helpers ---------- */
  function showBanner(msg, type = '', autoHideMs = 0) {
    const el = $('statusBanner');
    if (!el) return;
    clearTimeout(bannerTimer);
    el.textContent = String(msg || '');
    el.className = 'status-banner' + (type ? ' ' + type : '');
    el.classList.remove('hidden');
    if (autoHideMs > 0) {
      bannerTimer = setTimeout(() => el.classList.add('hidden'), autoHideMs);
    }
  }

  function hideBanner() {
    clearTimeout(bannerTimer);
    const el = $('statusBanner');
    if (el) el.classList.add('hidden');
  }

  function showView(id) {
    ['lobbyView', 'waitingView', 'gameView'].forEach((v) => {
      const node = $(v);
      if (node) node.classList.toggle('hidden', v !== id);
    });
    document.body.classList.toggle('in-game', id === 'gameView');
  }

  function setSyncStatus(mode) {
    const pill = $('syncPill');
    const dot = $('syncDot');
    const text = $('syncText');
    if (!pill || !dot || !text) return;
    pill.classList.remove('hidden');
    dot.classList.toggle('live', mode === 'live');
    text.textContent = mode === 'live' ? 'Live' : 'Sync';
  }

  function hideSyncStatus() {
    const pill = $('syncPill');
    if (pill) pill.classList.add('hidden');
  }

  function getPlayers() {
    return Array.isArray(currentRoom?.players) ? currentRoom.players : [];
  }

  function getState() {
    return currentRoom?.game_state || {};
  }

  function isHost() {
    return Boolean(currentRoom && currentUser && currentRoom.host_id === currentUser.id);
  }

  function saveActiveRoom(code) {
    try {
      if (code) sessionStorage.setItem(ROOM_KEY, String(code));
      else sessionStorage.removeItem(ROOM_KEY);
    } catch (_) {}
  }

  function findSeatEl(playerId) {
    if (!playerId) return null;
    const bar = $('opponentsBar');
    if (!bar) return null;
    return bar.querySelector(`[data-player-id="${CSS && CSS.escape ? CSS.escape(String(playerId)) : String(playerId)}"]`);
  }

  function resetRenderTrackers() {
    lastRevSounded = -1;
    lastMatchIdSounded = 0;
    lastRevealRevShown = -1;
    lastTableRevRendered = -1;
    lastTableMatchRendered = -1;
    lastPileCountRendered = -1;
    lastPlayersSig = '';
    lastWaitingPlayerCount = 0;
    lastTickSecond = -1;
    lastAutoPassRev = -1;
    wasMyTurn = false;
    selectedIds.clear();
    rankManuallyChosen = false;
    currentMyHand = [];
    hideTimerBar();
  }

  /* ---------- Countdown Timer Logic (25s Turn / 12s Challenge) ---------- */
  function hideTimerBar() {
    const wrap = $('turnTimerWrap');
    if (wrap) {
      wrap.classList.add('hidden');
      wrap.classList.remove('urgent', 'challenge');
    }
  }

  function stopGameTimer() {
    if (gameTimerInterval) {
      clearInterval(gameTimerInterval);
      gameTimerInterval = null;
    }
    hideTimerBar();
  }

  function isChallengeWindowOpen(state) {
    if (!state || !state.lastPlay || state.winner) return false;
    if (!state.challengeUntil) return true; // fallback for older state objects
    return Date.now() < Number(state.challengeUntil);
  }

  function startGameTimer() {
    if (gameTimerInterval) return;
    gameTimerInterval = setInterval(tickGameTimer, 200);
  }

  function tickGameTimer() {
    if (!currentRoom || currentRoom.status !== 'playing') {
      hideTimerBar();
      return;
    }

    const state = getState();
    const wrap = $('turnTimerWrap');
    const label = $('turnTimerLabel');
    const bar = $('turnTimerBar');
    if (!wrap || !label || !bar) return;

    if (state.winner) {
      hideTimerBar();
      return;
    }

    const now = Date.now();
    const challengeUntil = Number(state.challengeUntil || 0);
    const turnDeadline = Number(state.turnDeadline || 0);
    const players = getPlayers();
    const turnPlayer = players[state.turnIndex || 0];
    const isMyTurn = Boolean(turnPlayer && turnPlayer.id === currentUser?.id && !state.pendingWinner);

    // Phase 1: 12-Second Challenge Window
    if (state.lastPlay && challengeUntil > now) {
      const remainingMs = Math.max(0, challengeUntil - now);
      const sec = Math.ceil(remainingMs / 1000);
      const pct = Math.max(0, Math.min(100, (remainingMs / CHALLENGE_DURATION_MS) * 100));

      wrap.classList.remove('hidden', 'urgent');
      wrap.classList.add('challenge');
      label.textContent = `BLUFF ${sec}s`;
      bar.style.width = `${pct.toFixed(1)}%`;

      if (sec <= 3 && sec !== lastTickSecond) {
        lastTickSecond = sec;
        playSfx('select');
        haptic(15);
      }
      return;
    }

    // Lock Bluff button immediately when challenge window closes
    if (state.lastPlay && challengeUntil > 0 && now >= challengeUntil) {
      const bluffBtn = $('bluffBtn');
      if (bluffBtn && !bluffBtn.disabled) {
        bluffBtn.disabled = true;
        bluffBtn.classList.remove('pulse-call');
      }
    }

    // Phase 2: 25-Second Turn Timer
    if (turnDeadline > 0 && !state.pendingWinner) {
      const remainingMs = Math.max(0, turnDeadline - now);
      const sec = Math.ceil(remainingMs / 1000);
      const pct = Math.max(0, Math.min(100, (remainingMs / TURN_DURATION_MS) * 100));

      wrap.classList.remove('hidden', 'challenge');
      wrap.classList.toggle('urgent', sec <= 5 && sec > 0);
      label.textContent = `${sec}s`;
      bar.style.width = `${pct.toFixed(1)}%`;

      if (sec <= 5 && sec > 0 && sec !== lastTickSecond) {
        lastTickSecond = sec;
        if (isMyTurn) {
          playSfx('select');
          haptic(20);
        }
      }

      // Auto-pass when the active player's timer hits 0
      if (remainingMs === 0 && isMyTurn && !isBusy && Number(state.rev || 0) !== lastAutoPassRev) {
        lastAutoPassRev = Number(state.rev || 0);
        if (state.lastPlay) {
          showBanner('Time up — turn auto-passed.', 'warn', 2400);
          passTurn();
        } else {
          showBanner('Time up! Play at least 1 card to start the round.', 'warn', 2600);
        }
      }
      return;
    }

    hideTimerBar();
  }

  /* ---------- Supabase Realtime + Broadcast + Fallback Poll ---------- */
  function sendBroadcast(snapshot) {
    if (!snapshot) return;
    if (roomChannel && channelReady) {
      roomChannel.send({
        type: 'broadcast',
        event: 'room_sync',
        payload: snapshot
      }).catch(() => {});
    } else {
      pendingBroadcast = snapshot;
    }
  }

  function stopSync() {
    channelReady = false;
    pendingBroadcast = null;
    if (roomChannel && supabaseClient) {
      try { supabaseClient.removeChannel(roomChannel); } catch (_) {}
      roomChannel = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    hideSyncStatus();
  }

  function applyIncomingRoom(incoming, source) {
    if (!incoming || !incoming.code || isLeaving) return;
    if (currentRoom && incoming.code !== currentRoom.code) return;

    if (source === 'broadcast' || source === 'realtime') {
      lastSyncAt = Date.now();
    }

    if (currentRoom) {
      const prevSt = currentRoom.game_state || {};
      const nextSt = incoming.game_state || {};
      const prevMatch = Number(prevSt.matchId || 0);
      const nextMatch = Number(nextSt.matchId || 0);
      const prevRev = Number(prevSt.rev || 0);
      const nextRev = Number(nextSt.rev || 0);

      if (currentRoom.status === 'playing' && incoming.status === 'playing') {
        if (nextMatch < prevMatch) return;
        if (nextMatch === prevMatch && nextRev <= prevRev) return;
      } else if (currentRoom.status === 'waiting' && incoming.status === 'waiting') {
        if (source === 'poll' && Date.now() < mutationLockUntil) return;
        const samePlayers = JSON.stringify(currentRoom.players) === JSON.stringify(incoming.players);
        const sameHost = currentRoom.host_id === incoming.host_id;
        if (samePlayers && sameHost) return;
      } else if (currentRoom.status === 'playing' && incoming.status === 'waiting') {
        if (nextMatch <= prevMatch) return;
      }
    }

    const prevPlayerIds = new Set(getPlayers().map((p) => p.id));
    const wasWaiting = currentRoom?.status === 'waiting';

    currentRoom = incoming;

    if (wasWaiting && incoming.status === 'waiting') {
      const nextPlayers = Array.isArray(incoming.players) ? incoming.players : [];
      const someoneJoined = nextPlayers.some((p) => !prevPlayerIds.has(p.id));
      if (someoneJoined) playSfx('join');
    }

    renderRoom(true, false);
  }

  function startSync(code, initialBroadcastPayload = null) {
    stopSync();
    setSyncStatus('sync');
    if (initialBroadcastPayload) pendingBroadcast = initialBroadcastPayload;

    roomChannel = supabaseClient
      .channel(`bluff-room-${code}`, {
        config: { broadcast: { self: false, ack: false } }
      })
      .on('broadcast', { event: 'room_sync' }, ({ payload }) => {
        applyIncomingRoom(payload, 'broadcast');
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'bluff_rooms',
        filter: `code=eq.${code}`
      }, (payload) => {
        if (payload.eventType === 'DELETE') {
          if (currentRoom && currentRoom.code === code && !isLeaving) {
            cleanupLocalRoom();
            showBanner('Room was closed.', 'warn', 3200);
          }
          return;
        }
        if (payload.new) applyIncomingRoom(payload.new, 'realtime');
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          channelReady = true;
          setSyncStatus('live');
          if (pendingBroadcast) {
            const payload = pendingBroadcast;
            pendingBroadcast = null;
            sendBroadcast(payload);
          }
        } else {
          channelReady = false;
          setSyncStatus('sync');
        }
      });

    pollTimer = setInterval(async () => {
      if (!currentRoom || isPolling || isLeaving || document.hidden) return;
      if (Date.now() - lastSyncAt < 950) return;
      isPolling = true;
      try {
        const { data, error } = await supabaseClient
          .from('bluff_rooms')
          .select(ROOM_COLS)
          .eq('code', code)
          .maybeSingle();
        if (error) return;
        if (!data) {
          cleanupLocalRoom();
          showBanner('Room no longer exists.', 'warn', 3000);
          return;
        }
        applyIncomingRoom(data, 'poll');
      } finally {
        isPolling = false;
      }
    }, 1000);
  }

  async function fetchRoom(code) {
    const { data, error } = await supabaseClient
      .from('bluff_rooms')
      .select(ROOM_COLS)
      .eq('code', code)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async function commitRoomUpdate(patch, nextSnapshot, expectedRev = null) {
    mutationLockUntil = Date.now() + 1800;
    lastSyncAt = Date.now();

    const prevRoom = currentRoom;
    currentRoom = nextSnapshot;
    renderRoom(true, true);
    sendBroadcast(nextSnapshot);

    let query = supabaseClient
      .from('bluff_rooms')
      .update(patch)
      .eq('code', nextSnapshot.code);

    if (expectedRev !== null && expectedRev > 0) {
      query = query.filter('game_state->>rev', 'eq', String(expectedRev));
    }

    const { data, error } = await query.select('code');

    if (error) {
      if (expectedRev !== null && expectedRev > 0) {
        const retry = await supabaseClient
          .from('bluff_rooms')
          .update(patch)
          .eq('code', nextSnapshot.code);
        if (!retry.error) return true;
      }
      currentRoom = prevRoom;
      renderRoom(false, false);
      playSfx('error');
      showBanner('Sync issue: ' + error.message, 'error', 3500);
      try {
        const fresh = await fetchRoom(nextSnapshot.code);
        if (fresh) {
          currentRoom = fresh;
          renderRoom(false, false);
        }
      } catch (_) {}
      return false;
    }

    if (expectedRev !== null && expectedRev > 0 && (!data || data.length === 0)) {
      try {
        const fresh = await fetchRoom(nextSnapshot.code);
        if (fresh) {
          currentRoom = fresh;
          renderRoom(true, false);
        }
      } catch (_) {}
      showBanner('Synced latest move from another player.', 'warn', 2400);
      return false;
    }
    return true;
  }

  /* ---------- Bluff Reveal 3D Flip Modal ---------- */
  function clearRevealTimers() {
    revealTimers.forEach((t) => clearTimeout(t));
    revealTimers = [];
  }

  function closeRevealModal() {
    clearRevealTimers();
    const modal = $('revealModal');
    if (modal) modal.classList.add('hidden');
  }

  function showRevealModal(reveal) {
    clearRevealTimers();
    const modal = $('revealModal');
    const title = $('revealTitle');
    const subtitle = $('revealSubtitle');
    const box = $('revealCards');
    if (!modal || !box) return;

    if (title) title.textContent = reveal.wasBluff ? '🚨 BLUFF CAUGHT!' : '✅ HONEST PLAY!';
    if (subtitle) subtitle.textContent = reveal.text || '';
    box.innerHTML = '';

    const cardsApi = Cards();
    const shownCards = Array.isArray(reveal.cards) ? reveal.cards : [];
    shownCards.forEach((c, idx) => {
      if (cardsApi && typeof cardsApi.createRevealFlipCard === 'function') {
        const flipCard = cardsApi.createRevealFlipCard(c);
        box.appendChild(flipCard.el);
        revealTimers.push(setTimeout(() => flipCard.flip(), 190 + idx * 145));
      }
    });

    modal.classList.remove('hidden');
  }

  /* ---------- Controls & Selection UI ---------- */
  function updateControlsUI() {
    if (!currentRoom || currentRoom.status !== 'playing') return;

    const players = getPlayers();
    const state = getState();
    const pile = Array.isArray(state.pile) ? state.pile : [];
    const turnPlayer = players[state.turnIndex || 0];
    const isMyTurn = Boolean(turnPlayer && turnPlayer.id === currentUser?.id && !state.winner && !state.pendingWinner);

    const sel = $('declareRank');
    const lockRank = Boolean(state.declaredRank && pile.length > 0 && state.lastPlay);
    if (sel) {
      if (lockRank) {
        sel.value = state.declaredRank;
        sel.disabled = true;
      } else {
        sel.disabled = Boolean(state.winner || state.pendingWinner);
      }
    }

    const activeClaim = lockRank ? state.declaredRank : (sel ? sel.value : 'A');
    const canCallBluff = !state.winner
      && Boolean(state.lastPlay)
      && state.lastPlay.playerId !== currentUser?.id
      && isChallengeWindowOpen(state);

    const playBtn = $('playCardsBtn');
    const bluffBtn = $('bluffBtn');
    const passBtn = $('passBtn');
    const inspectBtn = $('inspectBtn');
    const rematchBtn = $('rematchBtn');
    const selBadge = $('selectedCountBadge');

    if (selBadge) {
      if (selectedIds.size > 0 && !state.winner) {
        selBadge.textContent = `${selectedIds.size} selected`;
        selBadge.classList.remove('hidden');
      } else {
        selBadge.classList.add('hidden');
      }
    }

    if (state.winner) {
      if (playBtn) playBtn.classList.add('hidden');
      if (passBtn) passBtn.classList.add('hidden');
      if (bluffBtn) bluffBtn.classList.add('hidden');
      if (inspectBtn) inspectBtn.classList.add('hidden');
      if (rematchBtn) rematchBtn.classList.toggle('hidden', !isHost());
      return;
    }

    if (rematchBtn) rematchBtn.classList.add('hidden');
    if (playBtn) {
      playBtn.classList.remove('hidden');
      playBtn.disabled = !isMyTurn || selectedIds.size === 0;
      playBtn.textContent = selectedIds.size > 0 ? `🃏 Play ${selectedIds.size}×${activeClaim}` : '🃏 Play';
    }
    if (bluffBtn) {
      bluffBtn.classList.remove('hidden');
      bluffBtn.disabled = !canCallBluff;
      bluffBtn.classList.toggle('pulse-call', Boolean(state.pendingWinner && canCallBluff));
    }
    if (inspectBtn) {
      inspectBtn.classList.remove('hidden');
      inspectBtn.disabled = selectedIds.size === 0;
    }
    if (passBtn) {
      passBtn.classList.remove('hidden');
      if (state.pendingWinner) {
        const acc = Array.isArray(state.pendingWinner.acceptedBy) ? state.pendingWinner.acceptedBy : [];
        const need = Math.max(1, players.length - 1);
        const isOpponent = state.pendingWinner.playerId !== currentUser?.id;
        const alreadyAccepted = acc.includes(currentUser?.id);
        passBtn.textContent = alreadyAccepted
          ? `✅ ${acc.length}/${need}`
          : `👏 Accept (${acc.length}/${need})`;
        passBtn.disabled = !isOpponent || alreadyAccepted;
      } else {
        passBtn.textContent = '⏭️ Pass';
        passBtn.disabled = !isMyTurn || !state.lastPlay;
      }
    }
  }

  function updateHandSelectionVisuals() {
    const handEl = $('myHand');
    if (handEl) {
      handEl.querySelectorAll('.tcg-slot').forEach((slot) => {
        slot.classList.toggle('selected', selectedIds.has(slot.dataset.key));
      });
    }
    updateControlsUI();
  }

  function refreshHandFanGeometry() {
    const handEl = $('myHand');
    const cardsApi = Cards();
    if (!handEl || !cardsApi || typeof cardsApi.applyFanVars !== 'function') return;
    const slots = handEl.querySelectorAll('.tcg-slot');
    const isMobile = global.innerWidth <= 720;
    slots.forEach((slot, idx) => cardsApi.applyFanVars(slot, idx, slots.length, isMobile));
  }

  /* ---------- Main Room & Arena Renderer ---------- */
  function renderRoom(playEffects = false, isLocalAction = false) {
    if (!currentRoom) {
      stopGameTimer();
      setTension(false, 0);
      setAudioMode('lobby');
      showView('lobbyView');
      return;
    }

    const players = getPlayers();

    /* --- Waiting Room --- */
    if (currentRoom.status === 'waiting') {
      stopGameTimer();
      setTension(false, 0);
      setAudioMode('waiting');
      showView('waitingView');

      const codeEl = $('displayRoomCode');
      if (codeEl) codeEl.textContent = currentRoom.code;

      const list = $('waitingPlayers');
      if (list) {
        list.innerHTML = '';
        players.forEach((p) => {
          const chip = document.createElement('div');
          chip.className = 'player-chip';
          const initial = escapeHtml(String(p.name || 'P').trim().charAt(0).toUpperCase());
          const youTag = p.id === currentUser?.id ? ' (You)' : '';
          const hostTag = p.id === currentRoom.host_id ? '<span class="host-tag">Host</span>' : '';
          chip.innerHTML =
            `<div style="display:flex;align-items:center;gap:8px;min-width:0">` +
              `<span class="avatar-dot">${initial}</span>` +
              `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(p.name)}${youTag}</span>` +
            `</div>${hostTag}`;
          list.appendChild(chip);
        });
      }

      lastWaitingPlayerCount = players.length;

      const startBtn = $('startGameBtn');
      if (startBtn) {
        if (isHost()) {
          startBtn.classList.remove('hidden');
          startBtn.disabled = players.length < 2;
          const deckNote = players.length >= 6 ? '2 decks' : '1 deck';
          startBtn.textContent = players.length < 2
            ? 'Waiting for 2+ players…'
            : `🚀 Start Game (${players.length} players • ${deckNote})`;
        } else {
          startBtn.classList.add('hidden');
        }
      }

      renderInviteFriends();
      return;
    }

    /* --- Active 3D Game Arena --- */
    showView('gameView');
    startGameTimer();

    const roomCodeEl = $('gameRoomCode');
    if (roomCodeEl) roomCodeEl.textContent = currentRoom.code;

    const state = getState();
    const hands = state.hands || {};
    const myHand = sortCards(Array.isArray(hands[currentUser?.id]) ? hands[currentUser.id] : []);
    currentMyHand = myHand;

    const pile = Array.isArray(state.pile) ? state.pile : [];
    const turnPlayer = players[state.turnIndex || 0];
    const isMyTurn = Boolean(turnPlayer && turnPlayer.id === currentUser?.id && !state.winner && !state.pendingWinner);

    const rev = Number(state.rev || 0);
    const matchId = Number(state.matchId || 0);

    const highTension = !state.winner && (pile.length >= 8 || Boolean(state.pendingWinner));
    setTension(highTension, pile.length);
    setAudioMode(state.winner ? 'victory' : 'game');

    const tableOuter = $('tableOuter');
    if (tableOuter) tableOuter.classList.toggle('tension-glow', highTension);

    if (matchId !== lastMatchIdSounded) {
      lastMatchIdSounded = matchId;
      lastRevSounded = -1;
      lastRevealRevShown = -1;
      lastTableRevRendered = -1;
      lastPileCountRendered = -1;
      lastTickSecond = -1;
      lastAutoPassRev = -1;
      wasMyTurn = false;
      selectedIds.clear();
      rankManuallyChosen = false;
      closeRevealModal();
    }

    const fx = FX();
    if (playEffects && rev !== lastRevSounded) {
      lastRevSounded = rev;
      lastTickSecond = -1;
      const ev = state.eventType;

      if (ev === 'start') {
        playSfx('start');
        if (fx) fx.spawnDealBurst();
      } else if (ev === 'play' || ev === 'pending_win') {
        const playCount = state.lastPlay?.cards?.length || 1;
        const actorIsMe = state.lastPlay?.playerId === currentUser?.id;
        playSfx('throw', { count: playCount });
        if (ev === 'pending_win') {
          setTimeout(() => playSfx('lastcard'), 120);
          haptic([55, 35, 55]);
        } else if (isLocalAction) {
          haptic(16);
        }
        if (fx) {
          fx.spawnThrow({
            fromBottom: actorIsMe,
            count: playCount,
            fromEl: actorIsMe ? null : findSeatEl(state.lastPlay?.playerId)
          });
        }
      } else if (ev === 'pass') {
        playSfx('pass');
      } else if (ev === 'clear') {
        playSfx('clear');
        if (fx) fx.spawnClearFX();
      } else if (ev === 'bluff') {
        const wasBluff = Boolean(state.lastReveal?.wasBluff);
        playSfx(wasBluff ? 'bluff' : 'honest');
        haptic(wasBluff ? [45, 30, 80] : [25, 25]);
        if (fx) {
          fx.spawnBluffBurst(wasBluff);
          const loserId = state.lastReveal?.loserId;
          const loserIsMe = loserId === currentUser?.id;
          const pickedCount = state.lastReveal?.pileCount || 4;
          setTimeout(() => {
            fx.spawnPickup(loserIsMe, pickedCount, loserIsMe ? null : findSeatEl(loserId));
          }, 260);
        }
      } else if (ev === 'win') {
        if (state.lastReveal && state.lastReveal.rev === rev) {
          playSfx('honest');
          setTimeout(() => playSfx('win'), 260);
        } else {
          playSfx('win');
        }
        haptic([50, 40, 60, 40, 120]);
        if (fx) fx.spawnVictoryConfetti();
      }

      if (isMyTurn && !wasMyTurn && !isLocalAction && ev !== 'start') {
        setTimeout(() => {
          playSfx('turn');
          haptic(22);
        }, 180);
      }
    }
    wasMyTurn = isMyTurn;

    if (playEffects && state.lastReveal && Number(state.lastReveal.rev) === rev && rev !== lastRevealRevShown) {
      lastRevealRevShown = rev;
      showRevealModal(state.lastReveal);
    }

    const pSig = players.map((p) => `${p.id}:${p.name}`).join('|');
    if (matchId !== lastTableMatchRendered || rev !== lastTableRevRendered || pSig !== lastPlayersSig) {
      lastTableMatchRendered = matchId;
      lastTableRevRendered = rev;
      lastPlayersSig = pSig;

      const turnEl = $('turnIndicator');
      if (turnEl) {
        turnEl.className = 'turn-pill';
        if (state.winner) {
          turnEl.classList.add('win');
          turnEl.textContent = `🏆 ${state.winner} won!`;
        } else if (state.pendingWinner) {
          turnEl.classList.add('tension');
          turnEl.textContent = state.pendingWinner.playerId === currentUser?.id
            ? '⏳ Awaiting Accept or Bluff…'
            : `🔥 ${state.pendingWinner.playerName} played LAST card!`;
        } else if (isMyTurn) {
          turnEl.classList.add('my-turn');
          turnEl.textContent = '🟢 YOUR TURN';
        } else {
          turnEl.textContent = `⏳ ${turnPlayer?.name || 'Player'}'s turn`;
        }
      }

      const deckCount = state.deckCount === 2 ? 2 : 1;
      const passTarget = Math.max(1, players.length - 1);
      const deckBadge = $('deckBadge');
      const discardBadge = $('discardBadge');
      const passBadge = $('passBadge');
      if (deckBadge) deckBadge.textContent = deckCount === 2 ? '2 Decks (104)' : '1 Deck (52)';
      if (discardBadge) discardBadge.textContent = `Cleared: ${state.clearedCount || 0}`;
      if (passBadge) passBadge.textContent = `Passes: ${state.passCount || 0}/${passTarget}`;

      const oppBar = $('opponentsBar');
      if (oppBar) {
        oppBar.innerHTML = '';
        players.forEach((p, idx) => {
          const cnt = Array.isArray(hands[p.id]) ? hands[p.id].length : 0;
          const seat = document.createElement('div');
          seat.className = 'seat-badge' + (idx === state.turnIndex && !state.winner && !state.pendingWinner ? ' active-turn' : '');
          seat.dataset.playerId = p.id;

          const miniCount = Math.min(cnt, 4);
          let stackHtml = '';
          for (let m = 0; m < miniCount; m++) {
            stackHtml += `<span class="mini-card" style="left:${m * 4}px;top:${Math.abs(m - 1.5)}px;transform:rotate(${(m - 1.5) * 7}deg)"></span>`;
          }

          let bubbleHtml = '';
          if (state.pendingWinner?.playerId === p.id) {
            bubbleHtml = '<span class="seat-bubble last">LAST!</span>';
          } else if (state.lastPlay?.playerId === p.id && state.eventType !== 'pass') {
            bubbleHtml = `<span class="seat-bubble">${state.lastPlay.cards.length}×${escapeHtml(state.lastPlay.declaredRank)}</span>`;
          } else if (state.lastActorId === p.id && state.eventType === 'pass') {
            bubbleHtml = '<span class="seat-bubble pass">PASS</span>';
          }

          const initial = escapeHtml(String(p.name || 'P').trim().charAt(0).toUpperCase());
          const youSuffix = p.id === currentUser?.id ? ' (You)' : '';
          seat.innerHTML =
            `${bubbleHtml}` +
            `<div class="seat-avatar">${initial}</div>` +
            `<div class="seat-info">` +
              `<div class="seat-name">${escapeHtml(p.name)}${youSuffix}</div>` +
              `<div class="seat-sub">${cnt} card${cnt === 1 ? '' : 's'}</div>` +
            `</div>` +
            `<div class="mini-stack">${stackHtml}</div>`;
          oppBar.appendChild(seat);
        });
      }

      const pileStack = $('pileStack');
      if (pileStack) {
        const pileChanged = pile.length !== lastPileCountRendered;
        const grew = pile.length > lastPileCountRendered && lastPileCountRendered >= 0;
        lastPileCountRendered = pile.length;

        if (pileChanged || pileStack.children.length === 0) {
          pileStack.innerHTML = '';
          const showCount = Math.min(pile.length, 9);
          for (let i = 0; i < showCount; i++) {
            const back = document.createElement('div');
            back.className = 'card-back-3d' + (grew && i === showCount - 1 ? ' slam-in' : '');
            const offset = i - (showCount - 1) * 0.5;
            back.style.transform = `translate3d(${(offset * 4.6).toFixed(1)}px, ${(-i * 2.1).toFixed(1)}px, 0) rotate(${(offset * 6.2).toFixed(1)}deg)`;
            pileStack.appendChild(back);
          }
        }
      }

      const pileInfo = $('pileInfo');
      if (pileInfo) {
        pileInfo.textContent = pile.length
          ? `${pile.length} card${pile.length === 1 ? '' : 's'} in pile` + (state.declaredRank ? ` • Claimed: ${state.declaredRank}` : ' • Leftover starter pile')
          : 'Pile is empty — play any rank!';
      }

      const lastActionPill = $('lastActionPill');
      if (lastActionPill) {
        lastActionPill.textContent = state.lastAction || 'Ready to play';
      }

      const validIds = new Set(myHand.map((c, i) => cardKey(c, i)));
      Array.from(selectedIds).forEach((id) => {
        if (!validIds.has(id)) selectedIds.delete(id);
      });

      const myCardCount = $('myCardCount');
      if (myCardCount) myCardCount.textContent = String(myHand.length);

      const handEl = $('myHand');
      const cardsApi = Cards();
      if (handEl && cardsApi) {
        handEl.innerHTML = '';
        const isMobile = global.innerWidth <= 720;
        const total = myHand.length;

        myHand.forEach((card, idx) => {
          const key = cardKey(card, idx);
          const slot = document.createElement('div');
          slot.className = 'tcg-slot' + (selectedIds.has(key) ? ' selected' : '');
          slot.dataset.key = key;
          cardsApi.applyFanVars(slot, idx, total, isMobile);

          const cardEl = cardsApi.createCardElement(card);
          slot.appendChild(cardEl);

          slot.addEventListener('click', () => {
            if (handDragged) return;

            const now = Date.now();
            const isDoubleTap = (lastTapKey === key && now - lastTapTime < 285);
            if (isDoubleTap) {
              lastTapTime = 0;
              lastTapKey = '';
              if (!selectedIds.has(key)) {
                selectedIds.add(key);
                updateHandSelectionVisuals();
              }
              cardsApi.openInspector(card);
              return;
            }

            lastTapKey = key;
            lastTapTime = now;

            const wasEmpty = selectedIds.size === 0;
            const willSelect = !selectedIds.has(key);
            if (willSelect) {
              selectedIds.add(key);
              playSfx('select');
              haptic(10);
            } else {
              selectedIds.delete(key);
              playSfx('deselect');
              haptic(6);
            }

            const canChooseRank = !state.declaredRank || !state.lastPlay;
            if (wasEmpty && willSelect && canChooseRank && !rankManuallyChosen) {
              const sel = $('declareRank');
              if (sel) sel.value = card.r;
            }
            updateHandSelectionVisuals();
          });

          handEl.appendChild(slot);
        });
      }
    }

    updateControlsUI();
    tickGameTimer();
  }

  /* ---------- Room & Gameplay Actions ---------- */
  async function createRoom() {
    hideBanner();
    unlockAudio();
    const btn = $('createRoomBtn');
    if (btn) btn.disabled = true;

    try {
      let created = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = String(Math.floor(1000 + Math.random() * 9000));
        const res = await supabaseClient
          .from('bluff_rooms')
          .insert({
            code,
            host_id: currentUser.id,
            status: 'waiting',
            players: [{ id: currentUser.id, name: currentName }],
            game_state: {}
          })
          .select(ROOM_COLS)
          .single();

        if (!res.error) {
          created = res.data;
          break;
        }
        if (res.error.code !== '23505') throw res.error;
      }

      if (!created) throw new Error('Could not generate a unique 4-digit code. Please try again.');

      resetRenderTrackers();
      currentRoom = created;
      saveActiveRoom(created.code);
      playSfx('join');
      startSync(created.code);
      renderRoom(false, true);
    } catch (err) {
      playSfx('error');
      showBanner('Could not create room: ' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function joinRoom(rawCode, silentAuto = false) {
    if (!silentAuto) hideBanner();
    unlockAudio();

    const code = String(rawCode || '').replace(/\D/g, '').trim();
    if (code.length !== 4) {
      if (!silentAuto) {
        playSfx('error');
        showBanner('Please enter a valid 4-digit room code.', 'error');
      }
      return;
    }

    const btn = $('joinRoomBtn');
    if (btn) btn.disabled = true;

    try {
      const room = await fetchRoom(code);
      if (!room) {
        if (sessionStorage.getItem(ROOM_KEY) === code) saveActiveRoom(null);
        if (silentAuto) {
          showView('lobbyView');
        } else {
          playSfx('error');
          showBanner(`Room ${code} not found. Check the code and try again.`, 'error');
        }
        return;
      }

      const players = Array.isArray(room.players) ? [...room.players] : [];
      const alreadyIn = players.some((p) => p.id === currentUser.id);
      let updated = room;
      let shouldBroadcast = false;

      if (!alreadyIn) {
        if (room.status !== 'waiting') {
          if (silentAuto) {
            saveActiveRoom(null);
            showView('lobbyView');
          } else {
            playSfx('error');
            showBanner('That game has already started.', 'error');
          }
          return;
        }
        players.push({ id: currentUser.id, name: currentName });
        mutationLockUntil = Date.now() + 1800;
        const { data, error } = await supabaseClient
          .from('bluff_rooms')
          .update({ players })
          .eq('code', code)
          .select(ROOM_COLS)
          .single();
        if (error) throw error;
        updated = data;
        shouldBroadcast = true;
      }

      resetRenderTrackers();
      currentRoom = updated;
      saveActiveRoom(code);
      playSfx('join');
      startSync(code, shouldBroadcast ? updated : null);
      renderRoom(false, true);
    } catch (err) {
      if (silentAuto) {
        showView('lobbyView');
      } else {
        playSfx('error');
        showBanner('Could not join room: ' + err.message, 'error');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function startGame() {
    if (!currentRoom || isBusy || !isHost()) return;
    unlockAudio();
    isBusy = true;

    try {
      if (Date.now() - lastSyncAt > 1200) {
        try {
          const fresh = await fetchRoom(currentRoom.code);
          if (fresh) currentRoom = fresh;
        } catch (_) {}
      }

      const players = getPlayers();
      if (players.length < 2) {
        playSfx('error');
        showBanner('Need at least 2 players to start.', 'error', 2800);
        return;
      }

      const deckCount = players.length >= 6 ? 2 : 1;
      const deck = buildDeck(deckCount);
      const perPlayer = Math.floor(deck.length / players.length);
      const hands = {};
      let cursor = 0;

      players.forEach((p) => {
        hands[p.id] = sortCards(deck.slice(cursor, cursor + perPlayer));
        cursor += perPlayer;
      });
      const leftoverPile = deck.slice(cursor);

      const game_state = {
        matchId: Date.now(),
        rev: 1,
        eventType: 'start',
        deckCount,
        hands,
        pile: leftoverPile,
        clearedCount: 0,
        passCount: 0,
        turnIndex: 0,
        declaredRank: null,
        lastPlay: null,
        lastActorId: null,
        lastReveal: null,
        pendingWinner: null,
        challengeUntil: 0,
        turnDeadline: Date.now() + TURN_DURATION_MS,
        lastAction: `Game started (${deckCount} deck${deckCount > 1 ? 's' : ''})! ${leftoverPile.length ? leftoverPile.length + ' leftover in pile. ' : ''}${players[0].name} goes first.`,
        winner: null
      };

      selectedIds.clear();
      rankManuallyChosen = false;
      hideBanner();

      await commitRoomUpdate(
        { status: 'playing', game_state },
        { ...currentRoom, status: 'playing', game_state },
        null
      );
    } catch (err) {
      playSfx('error');
      showBanner('Could not start game: ' + err.message, 'error');
    } finally {
      isBusy = false;
    }
  }

  async function playSelectedCards() {
    if (!currentRoom || selectedIds.size === 0 || isBusy) return;
    const prevState = getState();
    const players = getPlayers();
    const turnPlayer = players[prevState.turnIndex || 0];
    if (!turnPlayer || turnPlayer.id !== currentUser.id || prevState.winner || prevState.pendingWinner) return;

    isBusy = true;
    try {
      const prevRev = Number(prevState.rev || 0);
      const state = cloneObj(prevState);
      const myHand = sortCards(state.hands?.[currentUser.id] || []);
      const played = [];
      const remaining = [];

      myHand.forEach((c, idx) => {
        if (selectedIds.has(cardKey(c, idx))) played.push(c);
        else remaining.push(c);
      });
      if (played.length === 0) return;

      const lockRank = Boolean(state.declaredRank && state.pile?.length > 0 && state.lastPlay);
      const declared = lockRank ? state.declaredRank : ($('declareRank')?.value || played[0].r);
      const now = Date.now();

      state.rev = prevRev + 1;
      state.hands[currentUser.id] = remaining;
      state.pile = [...(state.pile || []), ...played];
      state.declaredRank = declared;
      state.passCount = 0;
      state.lastActorId = currentUser.id;
      state.challengeUntil = now + CHALLENGE_DURATION_MS;
      state.turnDeadline = now + CHALLENGE_DURATION_MS + TURN_DURATION_MS;
      state.lastPlay = {
        playId: now,
        playerId: currentUser.id,
        playerName: currentName,
        cards: played,
        declaredRank: declared
      };

      if (remaining.length === 0) {
        state.pendingWinner = {
          playerId: currentUser.id,
          playerName: currentName,
          acceptedBy: []
        };
        state.eventType = 'pending_win';
        state.lastAction = `${currentName} played last ${played.length} card${played.length > 1 ? 's' : ''} claiming ${declared}! Bluff or Accept Win?`;
      } else {
        state.eventType = 'play';
        state.lastAction = `${currentName} played ${played.length}×${declared}.`;
      }

      state.turnIndex = ((state.turnIndex || 0) + 1) % players.length;
      selectedIds.clear();
      rankManuallyChosen = false;

      await commitRoomUpdate(
        { game_state: state },
        { ...currentRoom, game_state: state },
        prevRev
      );
    } finally {
      isBusy = false;
    }
  }

  async function passTurn() {
    if (!currentRoom || isBusy) return;
    const prevState = getState();
    if (prevState.winner) return;

    const players = getPlayers();
    const prevRev = Number(prevState.rev || 0);

    if (prevState.pendingWinner) {
      if (prevState.pendingWinner.playerId === currentUser.id) return;
      const existingAcc = Array.isArray(prevState.pendingWinner.acceptedBy) ? prevState.pendingWinner.acceptedBy : [];
      if (existingAcc.includes(currentUser.id)) return;
    } else {
      const turnPlayer = players[prevState.turnIndex || 0];
      if (!turnPlayer || turnPlayer.id !== currentUser.id || !prevState.lastPlay) return;
    }

    isBusy = true;
    try {
      const state = cloneObj(prevState);
      state.rev = prevRev + 1;
      state.challengeUntil = 0;

      if (state.pendingWinner) {
        const acc = Array.isArray(state.pendingWinner.acceptedBy) ? [...state.pendingWinner.acceptedBy] : [];
        if (!acc.includes(currentUser.id)) acc.push(currentUser.id);
        state.pendingWinner.acceptedBy = acc;
        const need = Math.max(1, players.length - 1);

        if (acc.length >= need) {
          state.winner = state.pendingWinner.playerName;
          state.pendingWinner = null;
          state.turnDeadline = 0;
          state.eventType = 'win';
          state.lastAction = `All opponents accepted — ${state.winner} wins!`;
        } else {
          state.eventType = 'pass';
          state.lastAction = `${currentName} accepted win (${acc.length}/${need}).`;
        }
      } else {
        state.passCount = Number(state.passCount || 0) + 1;
        state.lastActorId = currentUser.id;
        const target = Math.max(1, players.length - 1);
        state.turnDeadline = Date.now() + TURN_DURATION_MS;

        if (state.passCount >= target) {
          const clearedCount = Array.isArray(state.pile) ? state.pile.length : 0;
          state.clearedCount = Number(state.clearedCount || 0) + clearedCount;
          state.pile = [];
          state.declaredRank = null;
          state.passCount = 0;
          const starterIdx = state.lastPlay
            ? players.findIndex((p) => p.id === state.lastPlay.playerId)
            : 0;
          state.turnIndex = starterIdx >= 0 ? starterIdx : 0;
          state.lastPlay = null;
          state.eventType = 'clear';
          state.lastAction = `Round cleared (${clearedCount} card${clearedCount === 1 ? '' : 's'})! ${players[state.turnIndex].name} leads a fresh round.`;
        } else {
          state.turnIndex = ((state.turnIndex || 0) + 1) % players.length;
          state.eventType = 'pass';
          state.lastAction = `${currentName} passed (${state.passCount}/${target}).`;
        }
      }

      await commitRoomUpdate(
        { game_state: state },
        { ...currentRoom, game_state: state },
        prevRev
      );
    } finally {
      isBusy = false;
    }
  }

  async function callBluff() {
    if (!currentRoom || isBusy) return;
    const prevState = getState();
    if (prevState.winner || !prevState.lastPlay || prevState.lastPlay.playerId === currentUser.id) return;

    if (!isChallengeWindowOpen(prevState)) {
      showBanner('Challenge window closed (12s limit).', 'warn', 2200);
      updateControlsUI();
      return;
    }

    isBusy = true;
    try {
      const players = getPlayers();
      const prevRev = Number(prevState.rev || 0);
      const state = cloneObj(prevState);

      const { playerId, playerName, cards, declaredRank } = state.lastPlay;
      const wasBluff = Array.isArray(cards) && cards.some((c) => c.r !== declaredRank);
      const pile = Array.isArray(state.pile) ? state.pile : [];

      state.rev = prevRev + 1;
      state.lastActorId = currentUser.id;
      state.challengeUntil = 0;

      let loserId;
      let text;

      if (wasBluff) {
        loserId = playerId;
        text = `${playerName} lied about ${declaredRank} and takes all ${pile.length} card${pile.length === 1 ? '' : 's'}!`;
        state.lastAction = `🚨 BLUFF CAUGHT! ${text}`;
        state.pendingWinner = null;
        state.eventType = 'bluff';
        const callerIdx = players.findIndex((p) => p.id === currentUser.id);
        state.turnIndex = callerIdx >= 0 ? callerIdx : 0;
        state.turnDeadline = Date.now() + TURN_DURATION_MS;
      } else {
        loserId = currentUser.id;
        text = `${playerName} told the truth (${declaredRank})! ${currentName} takes all ${pile.length} card${pile.length === 1 ? '' : 's'}!`;
        if (state.pendingWinner && state.pendingWinner.playerId === playerId) {
          state.winner = playerName;
          state.pendingWinner = null;
          state.turnDeadline = 0;
          state.eventType = 'win';
          state.lastAction = `✅ Honest final play! ${playerName} wins the game!`;
        } else {
          state.eventType = 'bluff';
          state.lastAction = `❌ Wrong call! ${text}`;
          const honestIdx = players.findIndex((p) => p.id === playerId);
          state.turnIndex = honestIdx >= 0 ? honestIdx : 0;
          state.turnDeadline = Date.now() + TURN_DURATION_MS;
        }
      }

      if (!state.hands) state.hands = {};
      state.hands[loserId] = sortCards([...(state.hands[loserId] || []), ...pile]);
      state.pile = [];
      state.declaredRank = null;
      state.passCount = 0;
      state.lastPlay = null;
      state.lastReveal = {
        id: Date.now(),
        rev: state.rev,
        wasBluff,
        loserId,
        pileCount: pile.length,
        cards,
        text
      };

      selectedIds.clear();
      rankManuallyChosen = false;

      await commitRoomUpdate(
        { game_state: state },
        { ...currentRoom, game_state: state },
        prevRev
      );
    } finally {
      isBusy = false;
    }
  }

  function cleanupLocalRoom() {
    stopGameTimer();
    clearRevealTimers();
    closeRevealModal();
    const c = Cards();
    if (c && typeof c.closeInspector === 'function') c.closeInspector();
    const f = FX();
    if (f && typeof f.clear === 'function') f.clear();

    stopSync();
    saveActiveRoom(null);
    currentRoom = null;
    setTension(false, 0);
    setAudioMode('lobby');
    resetRenderTrackers();
    hideBanner();
    showView('lobbyView');
  }

  async function leaveRoom() {
    if (isLeaving) return;
    isLeaving = true;
    playSfx('leave');

    const roomSnap = currentRoom;
    const leavingUserId = currentUser?.id;
    const leavingName = currentName;

    try {
      if (roomSnap && leavingUserId) {
        const code = roomSnap.code;
        const oldPlayers = Array.isArray(roomSnap.players) ? roomSnap.players : [];
        const leftIdx = oldPlayers.findIndex((p) => p.id === leavingUserId);
        const remainingPlayers = oldPlayers.filter((p) => p.id !== leavingUserId);

        if (remainingPlayers.length === 0) {
          await supabaseClient.from('bluff_rooms').delete().eq('code', code);
        } else {
          const newHost = roomSnap.host_id === leavingUserId ? remainingPlayers[0].id : roomSnap.host_id;
          const patch = { players: remainingPlayers, host_id: newHost };

          if (roomSnap.status === 'playing') {
            const st = cloneObj(roomSnap.game_state || {});
            const leftHand = st.hands?.[leavingUserId] || [];
            if (st.hands) delete st.hands[leavingUserId];
            st.clearedCount = Number(st.clearedCount || 0) + leftHand.length;
            st.rev = Number(st.rev || 0) + 1;
            st.passCount = 0;
            st.challengeUntil = 0;

            if (st.lastPlay?.playerId === leavingUserId) {
              st.lastPlay = null;
              st.declaredRank = null;
            }

            if (st.pendingWinner) {
              if (st.pendingWinner.playerId === leavingUserId) {
                st.pendingWinner = null;
              } else if (Array.isArray(st.pendingWinner.acceptedBy)) {
                st.pendingWinner.acceptedBy = st.pendingWinner.acceptedBy.filter((id) => id !== leavingUserId);
                if (st.pendingWinner.acceptedBy.length >= Math.max(1, remainingPlayers.length - 1)) {
                  st.winner = st.pendingWinner.playerName;
                  st.pendingWinner = null;
                  st.turnDeadline = 0;
                  st.eventType = 'win';
                  st.lastAction = `${leavingName} left — ${st.winner} wins!`;
                }
              }
            }

            if (!st.winner) {
              if (remainingPlayers.length === 1) {
                st.winner = remainingPlayers[0].name;
                st.turnDeadline = 0;
                st.eventType = 'win';
                st.lastAction = `${leavingName} left. ${remainingPlayers[0].name} wins by forfeit!`;
              } else {
                const prevTurn = Number(st.turnIndex || 0);
                let nextTurn = prevTurn;
                if (leftIdx >= 0 && leftIdx < prevTurn) nextTurn = prevTurn - 1;
                st.turnIndex = nextTurn % remainingPlayers.length;
                st.turnDeadline = Date.now() + TURN_DURATION_MS;
                st.eventType = 'clear';
                st.lastAction = `${leavingName} left the table.`;
              }
            }
            patch.game_state = st;
          }

          sendBroadcast({ ...roomSnap, ...patch });
          await supabaseClient.from('bluff_rooms').update(patch).eq('code', code);
        }
      }
    } catch (_) {}

    cleanupLocalRoom();
    isLeaving = false;
  }

  /* ---------- Auth Bootstrap ---------- */
  async function initAuth() {
    if (!global.supabase || typeof global.supabase.createClient !== 'function') {
      showBanner('Supabase SDK failed to load. Check your internet connection and refresh.', 'error');
      return;
    }

    supabaseClient = global.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true }
    });

    supabaseClient.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        global.location.href = 'auth.html';
      }
    });

    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.user) {
      global.location.href = 'auth.html';
      return;
    }
    currentUser = session.user;

    try {
      const { data: profile } = await supabaseClient
        .from('profiles')
        .select('display_name')
        .eq('id', currentUser.id)
        .maybeSingle();
      currentName = profile?.display_name || currentUser.email?.split('@')[0] || 'Player';
    } catch (_) {
      currentName = currentUser.email?.split('@')[0] || 'Player';
    }

    const userLabel = $('userLabel');
    if (userLabel) userLabel.textContent = `👤 ${currentName}`;

    startInvitePresence();

    const urlRoom = new URLSearchParams(global.location.search).get('room');
    let savedCode = null;
    try { savedCode = sessionStorage.getItem(ROOM_KEY); } catch (_) {}

    const targetCode = urlRoom || savedCode;
    if (targetCode) {
      await joinRoom(targetCode, !urlRoom);
      if (urlRoom && global.history?.replaceState) {
        global.history.replaceState({}, '', global.location.pathname);
      }
    } else {
      setAudioMode('lobby');
      showView('lobbyView');
    }
  }

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    const cardsApi = Cards();
    if (cardsApi && typeof cardsApi.onNotice === 'function') {
      cardsApi.onNotice((msg, type) => showBanner(msg, type, 2800));
    }

    const handEl = $('myHand');
    if (handEl) {
      handEl.addEventListener('pointerdown', (e) => {
        handPointerDown = true;
        handDragged = false;
        handStartX = e.clientX;
        handStartY = e.clientY;
      }, { passive: true });
      handEl.addEventListener('pointermove', (e) => {
        if (!handPointerDown) return;
        if (Math.hypot(e.clientX - handStartX, e.clientY - handStartY) > 10) {
          handDragged = true;
        }
      }, { passive: true });
      const endDrag = () => { handPointerDown = false; };
      handEl.addEventListener('pointerup', endDrag, { passive: true });
      handEl.addEventListener('pointercancel', endDrag, { passive: true });
    }

    const createBtn = $('createRoomBtn');
    if (createBtn) createBtn.addEventListener('click', createRoom);

    const joinInput = $('joinCodeInput');
    if (joinInput) {
      joinInput.addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
      });
      joinInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') joinRoom(joinInput.value);
      });
    }

    const joinBtn = $('joinRoomBtn');
    if (joinBtn) joinBtn.addEventListener('click', () => joinRoom($('joinCodeInput')?.value));

    const copyBtn = $('copyCodeBtn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const code = $('displayRoomCode')?.textContent || '';
        if (!code || code === '----') return;
        try {
          await navigator.clipboard.writeText(code);
        } catch (_) {
          const ta = document.createElement('textarea');
          ta.value = code;
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); } catch (__) {}
          ta.remove();
        }
        playSfx('copy');
        copyBtn.textContent = '✓ Copied';
        setTimeout(() => { copyBtn.textContent = '📋 Copy'; }, 1400);
      });
    }

    const refreshBtn = $('refreshRoomBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        if (!currentRoom) return;
        playSfx('select');
        try {
          const fresh = await fetchRoom(currentRoom.code);
          if (fresh) applyIncomingRoom(fresh, 'poll');
        } catch (err) {
          showBanner('Could not refresh: ' + err.message, 'error', 2600);
        }
      });
    }

    const startBtn = $('startGameBtn');
    if (startBtn) startBtn.addEventListener('click', startGame);

    const rematchBtn = $('rematchBtn');
    if (rematchBtn) rematchBtn.addEventListener('click', startGame);

    const leaveRoomBtn = $('leaveRoomBtn');
    if (leaveRoomBtn) leaveRoomBtn.addEventListener('click', leaveRoom);

    const leaveGameBtn = $('leaveGameBtn');
    if (leaveGameBtn) leaveGameBtn.addEventListener('click', leaveRoom);

    const declareSelect = $('declareRank');
    if (declareSelect) {
      declareSelect.addEventListener('change', () => {
        rankManuallyChosen = true;
        playSfx('select');
        updateControlsUI();
      });
    }

    const playBtn = $('playCardsBtn');
    if (playBtn) playBtn.addEventListener('click', playSelectedCards);

    const bluffBtn = $('bluffBtn');
    if (bluffBtn) bluffBtn.addEventListener('click', callBluff);

    const passBtn = $('passBtn');
    if (passBtn) passBtn.addEventListener('click', passTurn);

    const inspectBtn = $('inspectBtn');
    if (inspectBtn) {
      inspectBtn.addEventListener('click', () => {
        if (!currentRoom || selectedIds.size === 0) return;
        const target = currentMyHand.find((c, i) => selectedIds.has(cardKey(c, i)));
        if (target && Cards()) Cards().openInspector(target);
      });
    }

    const rulesBtn = $('rulesBtn');
    const rulesModal = $('rulesModal');
    const closeRulesBtn = $('closeRulesBtn');
    if (rulesBtn && rulesModal) {
      rulesBtn.addEventListener('click', () => {
        playSfx('select');
        rulesModal.classList.remove('hidden');
      });
    }
    if (closeRulesBtn && rulesModal) {
      closeRulesBtn.addEventListener('click', () => rulesModal.classList.add('hidden'));
    }
    if (rulesModal) {
      rulesModal.addEventListener('click', (e) => {
        if (e.target === rulesModal) rulesModal.classList.add('hidden');
      });
    }

    const closeRevealBtn = $('closeRevealBtn');
    const revealModal = $('revealModal');
    if (closeRevealBtn) closeRevealBtn.addEventListener('click', closeRevealModal);
    if (revealModal) {
      revealModal.addEventListener('click', (e) => {
        if (e.target === revealModal) closeRevealModal();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (rulesModal) rulesModal.classList.add('hidden');
      closeRevealModal();
      if (Cards()) Cards().closeInspector();
      const pop = $('audioPopover');
      if (pop) pop.classList.add('hidden');
    });

    const signOutBtn = $('signOutBtn');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', async () => {
        stopGameTimer();
        const a = Audio();
        if (a && typeof a.stopMusic === 'function') a.stopMusic();
        const c = Cards();
        if (c && typeof c.disableGyro === 'function') c.disableGyro();
        stopSync();
        saveActiveRoom(null);
        try { await supabaseClient.auth.signOut(); } catch (_) {}
        global.location.href = 'auth.html';
      });
    }

    document.addEventListener('visibilitychange', async () => {
      if (!document.hidden && currentRoom && !isLeaving) {
        try {
          const fresh = await fetchRoom(currentRoom.code);
          if (fresh) applyIncomingRoom(fresh, 'poll');
        } catch (_) {}
      }
    });

    global.addEventListener('online', async () => {
      if (currentRoom && !isLeaving) {
        startSync(currentRoom.code);
        try {
          const fresh = await fetchRoom(currentRoom.code);
          if (fresh) applyIncomingRoom(fresh, 'poll');
        } catch (_) {}
      }
    });

    global.addEventListener('resize', () => {
      if (currentRoom && currentRoom.status === 'playing') {
        refreshHandFanGeometry();
      }
    }, { passive: true });
  }

  /* ---------- Online Friends Presence & Direct Room Invites ---------- */
  let inviteChannel = null;
  const onlineFriendIds = new Set();
  let myNetworkFriends = [];

  function renderInviteFriends() {
    const list = $('inviteFriendsList');
    const countEl = $('waitingOnlineCount');
    if (!list || !currentRoom) return;

    const alreadyInRoom = new Set(getPlayers().map((p) => p.id));
    const onlineList = myNetworkFriends.filter(
      (f) => onlineFriendIds.has(f.id) && f.id !== currentUser?.id && !alreadyInRoom.has(f.id)
    );

    if (countEl) countEl.textContent = `${onlineList.length} online`;

    list.innerHTML = '';
    if (onlineList.length === 0) {
      list.textContent = 'No other friends online right now.';
      return;
    }

    onlineList.forEach((friend) => {
      const name = friend.display_name || friend.name || 'Friend';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-pill';
      btn.style.cssText = 'background:rgba(16,185,129,.18);border-color:rgba(52,211,153,.55);color:#ecfdf5;padding:6px 11px';
      btn.textContent = `📨 Invite ${name}`;
      btn.addEventListener('click', () => sendGameInvite(friend.id, name, btn));
      list.appendChild(btn);
    });
  }

  async function sendGameInvite(toUserId, toName, btn) {
    if (!inviteChannel || !currentRoom || !currentUser) return;
    playSfx('select');
    btn.disabled = true;
    btn.textContent = `✓ Invited ${toName}`;

    await inviteChannel.send({
      type: 'broadcast',
      event: 'game_invite',
      payload: {
        toUserId,
        fromUserId: currentUser.id,
        fromName: currentName,
        roomCode: currentRoom.code,
        sentAt: Date.now()
      }
    }).catch(() => {});

    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = `📨 Invite ${toName}`;
    }, 5000);
  }

  async function startInvitePresence() {
    if (!supabaseClient || !currentUser) return;
    try {
      const { data: profs } = await supabaseClient
        .from('profiles')
        .select('id, display_name')
        .neq('id', currentUser.id);
      if (Array.isArray(profs)) myNetworkFriends = profs;
    } catch (_) {}

    inviteChannel = supabaseClient.channel('map-network-presence', {
      config: {
        presence: { key: currentUser.id },
        broadcast: { self: false, ack: false }
      }
    });

    inviteChannel
      .on('presence', { event: 'sync' }, () => {
        onlineFriendIds.clear();
        const state = inviteChannel.presenceState();
        Object.keys(state).forEach((uid) => onlineFriendIds.add(uid));
        renderInviteFriends();
      })
      .on('broadcast', { event: 'game_invite' }, ({ payload }) => {
        if (!payload || payload.toUserId !== currentUser.id) return;
        showIncomingInvitePopup(payload);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await inviteChannel.track({ online_at: new Date().toISOString(), page: 'bluff' });
        }
      });
  }

  function showIncomingInvitePopup(invite) {
    const existing = document.getElementById('gameInviteToast');
    if (existing) existing.remove();
    playSfx('turn');
    haptic([40, 30, 60]);

    const toast = document.createElement('div');
    toast.id = 'gameInviteToast';
    toast.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:400;width:min(92vw,360px);background:linear-gradient(180deg,#172440,#0b1220);border:1.5px solid #fde047;border-radius:16px;padding:12px 14px;box-shadow:0 18px 46px rgba(0,0,0,.88);color:#fff;font-size:13px';
    toast.innerHTML =
      `<div style="font-weight:800;margin-bottom:8px">🃏 ${escapeHtml(invite.fromName)} invited you to Bluff (#${escapeHtml(invite.roomCode)})</div>` +
      `<div style="display:flex;gap:8px">` +
        `<button type="button" id="acceptInviteBtn" class="btn btn-success" style="padding:8px">✓ Accept</button>` +
        `<button type="button" id="declineInviteBtn" class="btn btn-ghost" style="padding:8px">Ignore</button>` +
      `</div>`;
    document.body.appendChild(toast);

    toast.querySelector('#acceptInviteBtn').addEventListener('click', async () => {
      toast.remove();
      await joinRoom(invite.roomCode, false);
    });
    toast.querySelector('#declineInviteBtn').addEventListener('click', () => toast.remove());
    setTimeout(() => toast.remove(), 25000);
  }

  /* ---------- Start ---------- */
  function start() {
    bindEvents();
    initAuth();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})(window);
