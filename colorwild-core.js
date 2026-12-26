/*
 * Pure deterministic Color Wild game engine (108-card color & action shedding game, 2–4 players).
 * Zero DOM / external dependencies. Strictly isolates makeVisibleState() for AI & spectators.
 * Variants (all synced into records, share links, puzzles, P2P & differential tests):
 *   1. stackRule:      'off' | 'plus2' | 'all'
 *   2. sevenZero:      boolean (7 = swap hand, 0 = rotate all hands)
 *   3. drawRule:       'one' | 'untilPlayable'
 *   4. jumpIn:         boolean (same color & same kind out-of-turn intercept)
 *   5. lastCardRule:   boolean (declare "Last Card!" or risk +2 penalty catch)
 *   6. challengeWild4: boolean (challenge Wild +4 bluff: success attacker +4, fail challenger +6)
 *   7. targetScore:    'single' | 500
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const CC = (typeof module !== 'undefined' && module.exports)
    ? require('./color-cards.js')
    : root.ColorCards;

  const DECK_SIZE = 108;
  const INITIAL_HAND_SIZE = 7;

  const RULE_PRESETS = {
    classic: {
      stackRule: 'plus2',
      sevenZero: false,
      drawRule: 'one',
      jumpIn: false,
      lastCardRule: true,
      challengeWild4: true,
      targetScore: 'single'
    },
    party: {
      stackRule: 'all',
      sevenZero: true,
      drawRule: 'untilPlayable',
      jumpIn: true,
      lastCardRule: true,
      challengeWild4: true,
      targetScore: 'single'
    },
    tournament500: {
      stackRule: 'off',
      sevenZero: false,
      drawRule: 'one',
      jumpIn: false,
      lastCardRule: true,
      challengeWild4: true,
      targetScore: 500
    }
  };

  function zeroFix(v) { return v === 0 ? 0 : v; }

  function seededRandom(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleArray(arr, rng) {
    const out = arr.slice();
    const rand = rng || Math.random;
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function shuffleDeck(rng) {
    const deck = [];
    for (let i = 0; i < DECK_SIZE; i++) deck.push(i);
    return shuffleArray(deck, rng);
  }

  function cardInfo(uid) { return CC.cardInfo(uid); }
  function colorOf(uid) { const i = CC.cardInfo(uid); return i ? i.color : -1; }
  function kindOf(uid) { const i = CC.cardInfo(uid); return i ? i.kind : ''; }
  function isWild(uid) { const i = CC.cardInfo(uid); return Boolean(i && i.isWild); }
  function cardPoints(uid) { const i = CC.cardInfo(uid); return i ? i.points : 0; }

  function handPoints(cards) {
    let sum = 0;
    for (let i = 0; i < cards.length; i++) sum += cardPoints(cards[i]);
    return sum;
  }

  function normalizeRules(raw) {
    const r = raw || {};
    const stackRule = (r.stackRule === 'off' || r.stackRule === 'all') ? r.stackRule : 'plus2';
    const drawRule = r.drawRule === 'untilPlayable' ? 'untilPlayable' : 'one';
    const targetScore = (r.targetScore === 500 || r.targetScore === '500') ? 500 : 'single';
    return {
      stackRule,
      sevenZero: Boolean(r.sevenZero),
      drawRule,
      jumpIn: Boolean(r.jumpIn),
      lastCardRule: r.lastCardRule !== undefined ? Boolean(r.lastCardRule) : true,
      challengeWild4: r.challengeWild4 !== undefined ? Boolean(r.challengeWild4) : true,
      targetScore
    };
  }

  function nextSeat(seat, direction, n) {
    return (seat + direction + n) % n;
  }

  function sortHand(cards, mode) {
    const copy = cards.slice();
    const kindOrder = {
      '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
      skip: 10, reverse: 11, draw2: 12, wild: 13, wild4: 14
    };
    if (mode === 'kind') {
      copy.sort((a, b) => {
        const ia = cardInfo(a), ib = cardInfo(b);
        return (kindOrder[ia.kind] - kindOrder[ib.kind]) || (ia.color - ib.color) || (a - b);
      });
    } else {
      copy.sort((a, b) => {
        const ia = cardInfo(a), ib = cardInfo(b);
        return (ia.color - ib.color) || (kindOrder[ia.kind] - kindOrder[ib.kind]) || (a - b);
      });
    }
    return copy;
  }

  function emptyVoidMatrix(n) {
    return Array.from({ length: n }, () => [false, false, false, false]);
  }

  function cloneBluffInfo(info, hideTruth) {
    if (!info) return null;
    const out = {
      attacker: info.attacker,
      victim: info.victim,
      prevColor: info.prevColor,
      card: info.card,
      chosenColor: info.chosenColor
    };
    if (!hideTruth) out.wasBluff = Boolean(info.wasBluff);
    return out;
  }

  function cloneState(st) {
    return {
      playerCount: st.playerCount,
      rules: Object.assign({}, st.rules),
      phase: st.phase, // 'awaitStarterColor' | 'playing' | 'awaitWild4Challenge' | 'awaitSwapTarget' | 'ended'
      turn: st.turn,
      direction: st.direction,
      dealer: st.dealer,
      hands: st.hands.map(h => Array.isArray(h) ? h.slice() : []),
      stock: Array.isArray(st.stock) ? st.stock.slice() : [],
      stockCount: st.stockCount != null ? st.stockCount : (Array.isArray(st.stock) ? st.stock.length : 0),
      discardPile: Array.isArray(st.discardPile) ? st.discardPile.slice() : [],
      activeColor: st.activeColor,
      pendingDraw: st.pendingDraw || 0,
      pendingType: st.pendingType || null, // null | 'draw2' | 'wild4'
      turnPhase: st.turnPhase || 'normal', // 'normal' | 'drawing' | 'postDraw'
      drawsThisTurn: st.drawsThisTurn || 0,
      consecutivePasses: st.consecutivePasses || 0,
      reshuffleCount: st.reshuffleCount || 0,
      reshuffleSeed: st.reshuffleSeed || 1234567,
      lastCardSafe: Array.isArray(st.lastCardSafe) ? st.lastCardSafe.slice() : new Array(st.playerCount).fill(false),
      lastCardPreCalled: Array.isArray(st.lastCardPreCalled) ? st.lastCardPreCalled.slice() : new Array(st.playerCount).fill(false),
      wild4BluffInfo: cloneBluffInfo(st.wild4BluffInfo, false),
      pendingSwapSeat: st.pendingSwapSeat != null ? st.pendingSwapSeat : null,
      exposedVoids: Array.isArray(st.exposedVoids) ? st.exposedVoids.map(r => r.slice()) : emptyVoidMatrix(st.playerCount),
      voidDrawsSince: Array.isArray(st.voidDrawsSince) ? st.voidDrawsSince.map(r => r.slice()) : Array.from({ length: st.playerCount }, () => [0, 0, 0, 0]),
      playedBySeat: Array.isArray(st.playedBySeat) ? st.playedBySeat.map(p => p.slice()) : Array.from({ length: st.playerCount }, () => []),
      initialMatchScores: Array.isArray(st.initialMatchScores) ? st.initialMatchScores.slice() : new Array(st.playerCount).fill(0),
      matchScores: Array.isArray(st.matchScores) ? st.matchScores.slice() : new Array(st.playerCount).fill(0),
      roundPoints: st.roundPoints || 0,
      roundDeltas: Array.isArray(st.roundDeltas) ? st.roundDeltas.slice() : new Array(st.playerCount).fill(0),
      netScores: Array.isArray(st.netScores) ? st.netScores.slice() : new Array(st.playerCount).fill(0),
      winner: st.winner != null ? st.winner : null,
      matchWinner: st.matchWinner != null ? st.matchWinner : null,
      endReason: st.endReason || null,
      lastActionNote: st.lastActionNote ? Object.assign({}, st.lastActionNote) : null,
      initialHands: Array.isArray(st.initialHands) ? st.initialHands.map(h => h.slice()) : null,
      starterCard: st.starterCard != null ? st.starterCard : null,
      initialStockOrder: Array.isArray(st.initialStockOrder) ? st.initialStockOrder.slice() : null,
      puzzleId: st.puzzleId || null,
      seq: Number.isInteger(st.seq) && st.seq >= 0 ? st.seq : 0,
      controllerEpoch: Number.isInteger(st.controllerEpoch) && st.controllerEpoch >= 0 ? st.controllerEpoch : 0,
      recentReqIds: Array.isArray(st.recentReqIds) ? st.recentReqIds.slice(-64) : [],
      history: Array.isArray(st.history) ? st.history.map(e => Object.assign({}, e, {
        drewCards: Array.isArray(e.drewCards) ? e.drewCards.slice() : []
      })) : []
    };
  }

  function topDiscard(state) {
    return state.discardPile.length ? state.discardPile[state.discardPile.length - 1] : -1;
  }

  function canDrawMore(state) {
    const sc = state.stockCount != null ? state.stockCount : state.stock.length;
    return sc > 0 || state.discardPile.length > 1;
  }

  function createGameState(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules || RULE_PRESETS.classic);
    const playerCount = Math.max(2, Math.min(4, Number(o.playerCount) || (Array.isArray(o.hands) ? o.hands.length : 4)));
    const dealer = ((Number(o.dealer) || 0) % playerCount + playerCount) % playerCount;
    const hands = o.hands.map(h => h.slice());
    const stock = Array.isArray(o.stock) ? o.stock.slice() : [];
    const discardPile = Array.isArray(o.discardPile) ? o.discardPile.slice() : [];
    const top = discardPile.length ? discardPile[discardPile.length - 1] : -1;
    const topColor = top >= 0 ? colorOf(top) : 0;
    const activeColor = o.activeColor != null ? o.activeColor : (topColor >= 0 && topColor < 4 ? topColor : 0);
    const initialMatchScores = Array.isArray(o.initialMatchScores) && o.initialMatchScores.length === playerCount
      ? o.initialMatchScores.map(v => Number(v) || 0)
      : new Array(playerCount).fill(0);
    const turn = o.turn != null ? (((Number(o.turn) % playerCount) + playerCount) % playerCount) : nextSeat(dealer, 1, playerCount);

    return {
      playerCount,
      rules,
      phase: o.phase || 'playing',
      turn,
      direction: o.direction === -1 ? -1 : 1,
      dealer,
      hands,
      stock,
      stockCount: stock.length,
      discardPile,
      activeColor,
      pendingDraw: Number(o.pendingDraw) || 0,
      pendingType: o.pendingType || null,
      turnPhase: o.turnPhase || 'normal',
      drawsThisTurn: Number(o.drawsThisTurn) || 0,
      consecutivePasses: Number(o.consecutivePasses) || 0,
      reshuffleCount: Number(o.reshuffleCount) || 0,
      reshuffleSeed: (Number(o.reshuffleSeed) >>> 0) || 20261225,
      lastCardSafe: Array.isArray(o.lastCardSafe) ? o.lastCardSafe.slice() : new Array(playerCount).fill(false),
      lastCardPreCalled: Array.isArray(o.lastCardPreCalled) ? o.lastCardPreCalled.slice() : new Array(playerCount).fill(false),
      wild4BluffInfo: o.wild4BluffInfo ? cloneBluffInfo(o.wild4BluffInfo, false) : null,
      pendingSwapSeat: o.pendingSwapSeat != null ? o.pendingSwapSeat : null,
      exposedVoids: Array.isArray(o.exposedVoids) ? o.exposedVoids.map(r => r.slice()) : emptyVoidMatrix(playerCount),
      voidDrawsSince: Array.isArray(o.voidDrawsSince) ? o.voidDrawsSince.map(r => r.slice()) : Array.from({ length: playerCount }, () => [0, 0, 0, 0]),
      playedBySeat: Array.isArray(o.playedBySeat) ? o.playedBySeat.map(p => p.slice()) : Array.from({ length: playerCount }, () => []),
      initialMatchScores,
      matchScores: initialMatchScores.slice(),
      roundPoints: 0,
      roundDeltas: new Array(playerCount).fill(0),
      netScores: new Array(playerCount).fill(0),
      winner: null,
      matchWinner: null,
      endReason: null,
      lastActionNote: o.lastActionNote || null,
      initialHands: o.initialHands ? o.initialHands.map(h => h.slice()) : hands.map(h => h.slice()),
      starterCard: o.starterCard != null ? o.starterCard : (top >= 0 ? top : null),
      initialStockOrder: o.initialStockOrder ? o.initialStockOrder.slice() : stock.slice(),
      puzzleId: o.puzzleId || null,
      seq: Number.isInteger(o.seq) && o.seq >= 0 ? o.seq : 0,
      controllerEpoch: Number.isInteger(o.controllerEpoch) && o.controllerEpoch >= 0 ? o.controllerEpoch : 0,
      recentReqIds: Array.isArray(o.recentReqIds) ? o.recentReqIds.slice(-64) : [],
      history: []
    };
  }

  function dealNewRound(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules || RULE_PRESETS.classic);
    const playerCount = Math.max(2, Math.min(4, Number(o.playerCount) || 4));
    const dealer = ((Number(o.dealer) || 0) % playerCount + playerCount) % playerCount;
    const seed = (Number(o.seed) >>> 0) || Math.floor(Math.random() * 0xffffffff) || 20261225;
    const rng = o.rng || seededRandom(seed);
    const deck = Array.isArray(o.deck) ? o.deck.slice() : shuffleDeck(rng);

    const hands = Array.from({ length: playerCount }, () => []);
    let cursor = 0;
    for (let c = 0; c < INITIAL_HAND_SIZE; c++) {
      for (let k = 1; k <= playerCount; k++) {
        const s = (dealer + k) % playerCount;
        if (cursor < deck.length) hands[s].push(deck[cursor++]);
      }
    }
    const stock = deck.slice(cursor).reverse();
    let starter = stock.pop();

    // Never start directly on Wild +4 (standard house/tournament safety)
    const reRng = seededRandom((seed ^ 0x44444444) >>> 0);
    let guard = 0;
    while (kindOf(starter) === 'wild4' && stock.length > 0 && guard < stock.length + 2) {
      const insertIdx = Math.floor(reRng() * (stock.length + 1));
      stock.splice(insertIdx, 0, starter);
      starter = stock.pop();
      guard++;
    }

    let phase = 'playing';
    let direction = 1;
    let firstTurn = nextSeat(dealer, 1, playerCount);
    let activeColor = colorOf(starter);
    let pendingDraw = 0;
    let pendingType = null;
    let lastActionNote = null;
    const sKind = kindOf(starter);

    if (sKind === 'wild') {
      phase = 'awaitStarterColor';
      activeColor = 0;
      lastActionNote = { kind: 'starterWild', seat: firstTurn };
    } else if (sKind === 'skip') {
      const skipped = firstTurn;
      firstTurn = nextSeat(skipped, direction, playerCount);
      lastActionNote = { kind: 'starterSkip', skippedSeat: skipped };
    } else if (sKind === 'reverse') {
      direction = -1;
      firstTurn = playerCount === 2 ? dealer : dealer;
      lastActionNote = { kind: 'starterReverse', seat: firstTurn };
    } else if (sKind === 'draw2') {
      pendingDraw = 2;
      pendingType = 'draw2';
      lastActionNote = { kind: 'starterDraw2', victim: firstTurn };
    }

    return createGameState({
      playerCount,
      rules,
      phase,
      turn: firstTurn,
      direction,
      dealer,
      hands,
      stock,
      discardPile: [starter],
      activeColor,
      pendingDraw,
      pendingType,
      reshuffleSeed: (seed ^ 0x71c9e3) >>> 0,
      initialMatchScores: o.initialMatchScores || new Array(playerCount).fill(0),
      lastActionNote,
      initialHands: hands,
      starterCard: starter,
      initialStockOrder: stock
    });
  }

  function ensureStockForDraw(next) {
    if (next.stock.length > 0) return false;
    if (next.discardPile.length <= 1) return false;
    const top = next.discardPile.pop();
    const pool = next.discardPile;
    const rng = seededRandom((next.reshuffleSeed + next.reshuffleCount * 7919 + next.history.length * 131 + pool.length * 17) >>> 0);
    next.stock = shuffleArray(pool, rng);
    next.discardPile = [top];
    next.reshuffleCount += 1;
    next.stockCount = next.stock.length;
    return true;
  }

  function drawCardsIntoHand(next, seat, count) {
    const drew = [];
    let reshuffled = false;
    for (let i = 0; i < count; i++) {
      if (next.stock.length === 0) {
        if (!ensureStockForDraw(next)) break;
        reshuffled = true;
      }
      const c = next.stock.pop();
      next.hands[seat].push(c);
      drew.push(c);
    }
    next.stockCount = next.stock.length;
    if (drew.length > 0) {
      next.lastCardSafe[seat] = false;
      next.lastCardPreCalled[seat] = false;
      for (let col = 0; col < 4; col++) {
        if (next.exposedVoids[seat][col]) next.voidDrawsSince[seat][col] += drew.length;
      }
    }
    return { drew, reshuffled };
  }

  function isCardPlayable(state, uid) {
    if (state.phase !== 'playing') return false;
    const info = cardInfo(uid);
    if (!info) return false;

    if (state.pendingDraw > 0) {
      const rule = state.rules.stackRule;
      if (rule === 'off') return false;
      if (state.pendingType === 'draw2') {
        if (info.kind === 'draw2') return true;
        if (rule === 'all' && info.kind === 'wild4') return true;
        return false;
      }
      if (state.pendingType === 'wild4') {
        return rule === 'all' && info.kind === 'wild4';
      }
      return false;
    }

    if (info.isWild) return true;
    const top = topDiscard(state);
    if (top < 0) return true;
    const tInfo = cardInfo(top);
    if (info.color === state.activeColor) return true;
    if (!tInfo.isWild && info.kind === tInfo.kind) return true;
    return false;
  }

  function canJumpInCard(state, seat, uid) {
    if (!state.rules.jumpIn) return false;
    if (state.phase !== 'playing') return false;
    if (seat === state.turn) return false;
    if (!Array.isArray(state.hands[seat]) || state.hands[seat].indexOf(uid) === -1) return false;
    const info = cardInfo(uid);
    const top = topDiscard(state);
    if (!info || info.isWild || top < 0) return false;
    const tInfo = cardInfo(top);
    if (!tInfo || tInfo.isWild) return false;
    if (state.pendingDraw > 0) {
      return state.rules.stackRule !== 'off' && state.pendingType === 'draw2' &&
        info.kind === 'draw2' && info.color === tInfo.color;
    }
    return info.color === tInfo.color && info.kind === tInfo.kind;
  }

  function getJumpInCards(state, seat) {
    if (!state.rules.jumpIn || state.phase !== 'playing' || seat === state.turn) return [];
    const hand = state.hands[seat] || [];
    const out = [];
    for (let i = 0; i < hand.length; i++) {
      if (canJumpInCard(state, seat, hand[i])) out.push(hand[i]);
    }
    return out;
  }

  function getCatchableSeats(state, callerSeat) {
    if (!state.rules.lastCardRule || state.phase === 'ended') return [];
    const out = [];
    for (let s = 0; s < state.playerCount; s++) {
      if (s === callerSeat) continue;
      if (Array.isArray(state.hands[s]) && state.hands[s].length === 1 && !state.lastCardSafe[s]) {
        out.push(s);
      }
    }
    return out;
  }

  function getPlayableCards(state, seat) {
    const hand = state.hands[seat] || [];
    const out = [];
    for (let i = 0; i < hand.length; i++) {
      if (isCardPlayable(state, hand[i])) out.push(hand[i]);
    }
    return out;
  }

  function getLegalActions(state, seat) {
    if (state.phase === 'ended') return [];
    const targetSeat = seat != null ? seat : state.turn;
    const actions = [];

    // Out-of-turn Last Card call/catch & Jump-In are always reported if requested for that seat
    if (state.rules.lastCardRule) {
      const hLen = (state.hands[targetSeat] || []).length;
      if (hLen === 1 && !state.lastCardSafe[targetSeat]) {
        actions.push({ type: 'callLast' });
      }
      if (targetSeat === state.turn && hLen === 2 && !state.lastCardPreCalled[targetSeat] && state.phase === 'playing') {
        actions.push({ type: 'callLast' });
      }
      const catchable = getCatchableSeats(state, targetSeat);
      for (let i = 0; i < catchable.length; i++) {
        actions.push({ type: 'catchLast', target: catchable[i] });
      }
    }

    if (targetSeat !== state.turn) {
      const jumps = getJumpInCards(state, targetSeat);
      for (let i = 0; i < jumps.length; i++) {
        actions.push({ type: 'jumpIn', card: jumps[i] });
      }
      return actions;
    }

    if (state.phase === 'awaitStarterColor') {
      for (let c = 0; c < 4; c++) actions.push({ type: 'chooseColor', color: c });
      return actions;
    }

    if (state.phase === 'awaitWild4Challenge') {
      actions.push({ type: 'acceptWild4' });
      actions.push({ type: 'challengeWild4' });
      if (state.rules.stackRule === 'all') {
        const hand = state.hands[targetSeat] || [];
        for (let i = 0; i < hand.length; i++) {
          if (kindOf(hand[i]) === 'wild4') {
            for (let c = 0; c < 4; c++) actions.push({ type: 'play', card: hand[i], chosenColor: c });
          }
        }
      }
      return actions;
    }

    if (state.phase === 'awaitSwapTarget') {
      for (let s = 0; s < state.playerCount; s++) {
        if (s !== targetSeat) actions.push({ type: 'chooseSwapTarget', target: s });
      }
      return actions;
    }

    // Normal playing phase
    if (state.pendingDraw > 0) {
      const playableStack = getPlayableCards(state, targetSeat);
      for (let i = 0; i < playableStack.length; i++) {
        const uid = playableStack[i];
        if (isWild(uid)) {
          for (let c = 0; c < 4; c++) actions.push({ type: 'play', card: uid, chosenColor: c });
        } else {
          actions.push({ type: 'play', card: uid });
        }
      }
      actions.push({ type: 'draw', count: state.pendingDraw });
      return actions;
    }

    const playable = getPlayableCards(state, targetSeat);
    for (let i = 0; i < playable.length; i++) {
      const uid = playable[i];
      if (isWild(uid)) {
        for (let c = 0; c < 4; c++) actions.push({ type: 'play', card: uid, chosenColor: c });
      } else {
        actions.push({ type: 'play', card: uid });
      }
    }

    if (state.turnPhase === 'postDraw') {
      actions.push({ type: 'pass' });
      return actions;
    }

    if (playable.length === 0) {
      if (canDrawMore(state)) actions.push({ type: 'draw', count: 1 });
      else actions.push({ type: 'pass' });
    }
    return actions;
  }

  function finalizeRound(next, winner, endReason) {
    next.phase = 'ended';
    next.winner = winner;
    next.endReason = endReason;
    next.wild4BluffInfo = null;
    next.pendingSwapSeat = null;
    const n = next.playerCount;
    const ptsBySeat = next.hands.map(h => handPoints(h));
    let roundPoints = 0;
    if (endReason === 'stalemate') {
      for (let s = 0; s < n; s++) {
        if (s !== winner) roundPoints += Math.max(0, ptsBySeat[s] - ptsBySeat[winner]);
      }
    } else {
      for (let s = 0; s < n; s++) {
        if (s !== winner) roundPoints += ptsBySeat[s];
      }
    }
    next.roundPoints = roundPoints;
    const deltas = new Array(n).fill(0);
    deltas[winner] = roundPoints;
    next.roundDeltas = deltas;
    next.matchScores = next.initialMatchScores.map((v, i) => v + deltas[i]);
    const avg = roundPoints / n;
    next.netScores = deltas.map(d => zeroFix(Math.round((d - avg) * 100) / 100));
    if (next.rules.targetScore === 500) {
      let best = -1;
      for (let s = 0; s < n; s++) {
        if (next.matchScores[s] >= 500) {
          if (best === -1 || next.matchScores[s] > next.matchScores[best]) best = s;
        }
      }
      next.matchWinner = best >= 0 ? best : null;
    } else {
      next.matchWinner = null;
    }
  }

  function findStalemateWinner(state) {
    let best = 0;
    let bestPts = handPoints(state.hands[0]);
    let bestLen = state.hands[0].length;
    for (let s = 1; s < state.playerCount; s++) {
      const pts = handPoints(state.hands[s]);
      const len = state.hands[s].length;
      if (pts < bestPts || (pts === bestPts && len < bestLen)) {
        best = s;
        bestPts = pts;
        bestLen = len;
      }
    }
    return best;
  }

  function rotateHands(next, direction) {
    const n = next.playerCount;
    const copy = next.hands.map(h => h.slice());
    for (let s = 0; s < n; s++) {
      const dst = nextSeat(s, direction, n);
      next.hands[dst] = copy[s];
    }
    for (let s = 0; s < n; s++) {
      next.lastCardSafe[s] = next.hands[s].length === 1 ? false : false;
      next.lastCardPreCalled[s] = false;
    }
    // Reset voids on hand rotation since hands completely shifted!
    next.exposedVoids = emptyVoidMatrix(n);
    next.voidDrawsSince = Array.from({ length: n }, () => [0, 0, 0, 0]);
  }

  function applyCardResolution(next, seat, uid, chosenColor, callLastFlag, isJumpIn) {
    const info = cardInfo(uid);
    const n = next.playerCount;
    const prevColor = next.activeColor;
    const prevTop = topDiscard(next);
    const wasStacking = next.pendingDraw > 0;

    // Check Wild +4 bluff truth BEFORE removing card from hand!
    let hadPrevColorCard = false;
    if (info.kind === 'wild4') {
      for (let i = 0; i < next.hands[seat].length; i++) {
        const cUid = next.hands[seat][i];
        if (cUid !== uid && colorOf(cUid) === prevColor) {
          hadPrevColorCard = true;
          break;
        }
      }
    }

    const idx = next.hands[seat].indexOf(uid);
    next.hands[seat].splice(idx, 1);
    next.discardPile.push(uid);
    next.playedBySeat[seat].push(uid);

    if (!info.isWild) {
      next.exposedVoids[seat][info.color] = false;
      next.voidDrawsSince[seat][info.color] = 0;
    }

    next.activeColor = info.isWild ? chosenColor : info.color;
    next.drawsThisTurn = 0;
    next.turnPhase = 'normal';
    next.consecutivePasses = 0;

    // Handle Last Card flag when going down to 1 card
    if (next.hands[seat].length === 1) {
      const safe = Boolean(callLastFlag || next.lastCardPreCalled[seat] || !next.rules.lastCardRule);
      next.lastCardSafe[seat] = safe;
    } else {
      next.lastCardSafe[seat] = false;
    }
    next.lastCardPreCalled[seat] = false;

    let skippedSeat = null;
    let reversed = false;
    let penaltyVictim = null;
    let drewCards = [];
    let reshuffled = false;
    let nextTurn = nextSeat(seat, next.direction, n);

    // Check immediate win on empty hand
    if (next.hands[seat].length === 0) {
      if (info.kind === 'draw2') {
        const victim = nextSeat(seat, next.direction, n);
        const total = next.pendingDraw + 2;
        const got = drawCardsIntoHand(next, victim, total);
        drewCards = got.drew;
        reshuffled = got.reshuffled;
        penaltyVictim = victim;
      } else if (info.kind === 'wild4') {
        const victim = nextSeat(seat, next.direction, n);
        const total = next.pendingDraw + 4;
        const got = drawCardsIntoHand(next, victim, total);
        drewCards = got.drew;
        reshuffled = got.reshuffled;
        penaltyVictim = victim;
      }
      next.pendingDraw = 0;
      next.pendingType = null;
      next.lastActionNote = { kind: 'win', seat, card: uid };
      next.history.push({
        seat,
        type: isJumpIn ? 'jumpIn' : 'play',
        card: uid,
        chosenColor: info.isWild ? chosenColor : null,
        callLast: Boolean(callLastFlag),
        target: null,
        prevColor,
        prevTop,
        drewCards,
        drewCount: drewCards.length,
        skippedSeat: null,
        reversed: false,
        rotated: false,
        penaltyVictim,
        challengeResult: null,
        pendingDrawAfter: 0,
        reshuffled,
        turnAfter: seat,
        dirAfter: next.direction
      });
      finalizeRound(next, seat, 'empty_hand');
      return;
    }

    let rotated = false;
    if (info.kind === 'draw2') {
      next.pendingDraw += 2;
      next.pendingType = 'draw2';
      next.lastActionNote = { kind: isJumpIn ? 'jumpIn' : 'draw2', seat, pending: next.pendingDraw };
      nextTurn = nextSeat(seat, next.direction, n);
      next.turn = nextTurn;
    } else if (info.kind === 'wild4') {
      next.pendingDraw += 4;
      next.pendingType = 'wild4';
      const victim = nextSeat(seat, next.direction, n);
      if (next.rules.challengeWild4 && !wasStacking) {
        next.phase = 'awaitWild4Challenge';
        next.turn = victim;
        next.wild4BluffInfo = {
          attacker: seat,
          victim,
          prevColor,
          card: uid,
          chosenColor,
          wasBluff: hadPrevColorCard
        };
        next.lastActionNote = { kind: 'wild4Ask', seat, victim, color: chosenColor };
      } else {
        next.wild4BluffInfo = null;
        next.turn = victim;
        next.lastActionNote = { kind: 'wild4', seat, victim, pending: next.pendingDraw, color: chosenColor };
      }
    } else if (info.kind === 'skip') {
      skippedSeat = nextSeat(seat, next.direction, n);
      nextTurn = nextSeat(skippedSeat, next.direction, n);
      next.turn = nextTurn;
      next.lastActionNote = { kind: isJumpIn ? 'jumpIn' : 'skip', seat, skippedSeat };
    } else if (info.kind === 'reverse') {
      next.direction = -next.direction;
      reversed = true;
      if (n === 2) {
        skippedSeat = nextSeat(seat, next.direction, n);
        nextTurn = seat;
      } else {
        nextTurn = nextSeat(seat, next.direction, n);
      }
      next.turn = nextTurn;
      next.lastActionNote = { kind: isJumpIn ? 'jumpIn' : 'reverse', seat, dir: next.direction };
    } else if (info.kind === 'wild') {
      next.turn = nextTurn;
      next.lastActionNote = { kind: 'wild', seat, color: chosenColor };
    } else if (info.kind === '7' && next.rules.sevenZero) {
      next.phase = 'awaitSwapTarget';
      next.pendingSwapSeat = seat;
      next.turn = seat;
      next.lastActionNote = { kind: 'sevenAsk', seat };
    } else if (info.kind === '0' && next.rules.sevenZero) {
      rotateHands(next, next.direction);
      rotated = true;
      next.turn = nextTurn;
      next.lastActionNote = { kind: 'zeroRotate', seat, dir: next.direction };
    } else {
      next.turn = nextTurn;
      next.lastActionNote = { kind: isJumpIn ? 'jumpIn' : 'play', seat, card: uid };
    }

    next.history.push({
      seat,
      type: isJumpIn ? 'jumpIn' : 'play',
      card: uid,
      chosenColor: info.isWild ? chosenColor : null,
      callLast: Boolean(callLastFlag),
      target: null,
      prevColor,
      prevTop,
      drewCards,
      drewCount: drewCards.length,
      skippedSeat,
      reversed,
      rotated,
      penaltyVictim,
      challengeResult: null,
      pendingDrawAfter: next.pendingDraw,
      reshuffled,
      turnAfter: next.turn,
      dirAfter: next.direction
    });
  }

  function commitActionOk(next, action) {
    next.seq = (Number.isInteger(next.seq) && next.seq >= 0 ? next.seq : 0) + 1;
    if (action && typeof action.reqId === 'string' && action.reqId) {
      if (!Array.isArray(next.recentReqIds)) next.recentReqIds = [];
      next.recentReqIds.push(action.reqId);
      if (next.recentReqIds.length > 64) next.recentReqIds.shift();
    }
    return { ok: true, state: next };
  }

  function applyAction(state, seat, action) {
    if (!action || typeof action !== 'object') return { ok: false, error: 'invalid_action' };
    // Idempotency & monotonic seq / controllerEpoch guards (before phase/turn checks so dup win reqId succeeds cleanly)
    if (typeof action.reqId === 'string' && action.reqId && Array.isArray(state.recentReqIds) && state.recentReqIds.includes(action.reqId)) {
      return { ok: true, state: cloneState(state), deduped: true };
    }
    if (typeof action.seq === 'number' && typeof state.seq === 'number' && action.seq < state.seq) {
      return { ok: true, state: cloneState(state), stale: true };
    }
    if (typeof action.controllerEpoch === 'number' && typeof state.controllerEpoch === 'number' && action.controllerEpoch < state.controllerEpoch) {
      return { ok: true, state: cloneState(state), staleEpoch: true };
    }
    if (state.phase === 'ended') return { ok: false, error: 'game_ended' };
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.playerCount) return { ok: false, error: 'invalid_seat' };

    const next = cloneState(state);
    const n = next.playerCount;
    const prevColor = next.activeColor;
    const prevTop = topDiscard(next);

    // Out-of-turn action 1: Call "Last Card!"
    if (action.type === 'callLast') {
      if (!next.rules.lastCardRule) return { ok: false, error: 'last_card_disabled' };
      const len = next.hands[seat].length;
      if (len === 1 && !next.lastCardSafe[seat]) {
        next.lastCardSafe[seat] = true;
        next.lastActionNote = { kind: 'callLast', seat };
        next.history.push({
          seat, type: 'callLast', card: null, chosenColor: null, callLast: true, target: null,
          prevColor, prevTop, drewCards: [], drewCount: 0, skippedSeat: null, reversed: false,
          rotated: false, penaltyVictim: null, challengeResult: null,
          pendingDrawAfter: next.pendingDraw, reshuffled: false, turnAfter: next.turn, dirAfter: next.direction
        });
        return commitActionOk(next, action);
      }
      if (len === 2 && seat === next.turn && !next.lastCardPreCalled[seat] && next.phase === 'playing') {
        next.lastCardPreCalled[seat] = true;
        next.lastActionNote = { kind: 'callLast', seat };
        next.history.push({
          seat, type: 'callLast', card: null, chosenColor: null, callLast: true, target: null,
          prevColor, prevTop, drewCards: [], drewCount: 0, skippedSeat: null, reversed: false,
          rotated: false, penaltyVictim: null, challengeResult: null,
          pendingDrawAfter: next.pendingDraw, reshuffled: false, turnAfter: next.turn, dirAfter: next.direction
        });
        return commitActionOk(next, action);
      }
      return { ok: false, error: 'cannot_call_last' };
    }

    // Out-of-turn action 2: Catch opponent who forgot "Last Card!" (+2 penalty)
    if (action.type === 'catchLast') {
      if (!next.rules.lastCardRule) return { ok: false, error: 'last_card_disabled' };
      const target = action.target;
      if (!Number.isInteger(target) || target < 0 || target >= n || target === seat) {
        return { ok: false, error: 'invalid_catch_target' };
      }
      if (next.hands[target].length !== 1 || next.lastCardSafe[target]) {
        return { ok: false, error: 'target_not_catchable' };
      }
      const got = drawCardsIntoHand(next, target, 2);
      next.lastActionNote = { kind: 'catchLast', seat, target, count: got.drew.length };
      next.history.push({
        seat, type: 'catchLast', card: null, chosenColor: null, callLast: false, target,
        prevColor, prevTop, drewCards: got.drew, drewCount: got.drew.length, skippedSeat: null,
        reversed: false, rotated: false, penaltyVictim: target, challengeResult: null,
        pendingDrawAfter: next.pendingDraw, reshuffled: got.reshuffled, turnAfter: next.turn, dirAfter: next.direction
      });
      return commitActionOk(next, action);
    }

    // Out-of-turn action 3: Jump-In (same color & same kind)
    if (action.type === 'jumpIn') {
      if (!canJumpInCard(next, seat, action.card)) return { ok: false, error: 'illegal_jump_in' };
      next.turn = seat;
      applyCardResolution(next, seat, action.card, null, action.callLast, true);
      return commitActionOk(next, action);
    }

    // Turn-bound actions below
    if (seat !== next.turn) return { ok: false, error: 'not_your_turn' };

    if (next.phase === 'awaitStarterColor') {
      if (action.type !== 'chooseColor' || !Number.isInteger(action.color) || action.color < 0 || action.color > 3) {
        return { ok: false, error: 'invalid_starter_color' };
      }
      next.activeColor = action.color;
      next.phase = 'playing';
      next.lastActionNote = { kind: 'starterColor', seat, color: action.color };
      next.history.push({
        seat, type: 'chooseColor', card: null, chosenColor: action.color, callLast: false, target: null,
        prevColor, prevTop, drewCards: [], drewCount: 0, skippedSeat: null, reversed: false,
        rotated: false, penaltyVictim: null, challengeResult: null,
        pendingDrawAfter: next.pendingDraw, reshuffled: false, turnAfter: next.turn, dirAfter: next.direction
      });
      return commitActionOk(next, action);
    }

    if (next.phase === 'awaitSwapTarget') {
      if (action.type !== 'chooseSwapTarget' || !Number.isInteger(action.target) || action.target < 0 || action.target >= n || action.target === seat) {
        return { ok: false, error: 'invalid_swap_target' };
      }
      const target = action.target;
      const tmp = next.hands[seat];
      next.hands[seat] = next.hands[target];
      next.hands[target] = tmp;
      // Clear exposed voids for both swapped players
      next.exposedVoids[seat] = [false, false, false, false];
      next.exposedVoids[target] = [false, false, false, false];
      next.voidDrawsSince[seat] = [0, 0, 0, 0];
      next.voidDrawsSince[target] = [0, 0, 0, 0];
      next.lastCardSafe[seat] = false;
      next.lastCardSafe[target] = false;
      next.lastCardPreCalled[seat] = false;
      next.lastCardPreCalled[target] = false;
      next.pendingSwapSeat = null;
      next.phase = 'playing';
      next.turn = nextSeat(seat, next.direction, n);
      next.lastActionNote = { kind: 'swapped', seat, target };
      next.history.push({
        seat, type: 'chooseSwapTarget', card: null, chosenColor: null, callLast: false, target,
        prevColor, prevTop, drewCards: [], drewCount: 0, skippedSeat: null, reversed: false,
        rotated: false, penaltyVictim: null, challengeResult: null,
        pendingDrawAfter: next.pendingDraw, reshuffled: false, turnAfter: next.turn, dirAfter: next.direction
      });
      return commitActionOk(next, action);
    }

    if (next.phase === 'awaitWild4Challenge') {
      if (action.type === 'play' && next.rules.stackRule === 'all') {
        const uid = action.card;
        if (next.hands[seat].indexOf(uid) === -1 || kindOf(uid) !== 'wild4') {
          return { ok: false, error: 'cannot_stack_wild4' };
        }
        if (!Number.isInteger(action.chosenColor) || action.chosenColor < 0 || action.chosenColor > 3) {
          return { ok: false, error: 'missing_chosen_color' };
        }
        next.phase = 'playing';
        next.wild4BluffInfo = null;
        applyCardResolution(next, seat, uid, action.chosenColor, action.callLast, false);
        return commitActionOk(next, action);
      }

      if (action.type === 'acceptWild4') {
        const count = next.pendingDraw || 4;
        const got = drawCardsIntoHand(next, seat, count);
        next.pendingDraw = 0;
        next.pendingType = null;
        next.wild4BluffInfo = null;
        next.phase = 'playing';
        next.turn = nextSeat(seat, next.direction, n);
        next.lastActionNote = { kind: 'penaltyDraw', seat, count: got.drew.length };
        next.history.push({
          seat, type: 'acceptWild4', card: null, chosenColor: null, callLast: false, target: null,
          prevColor, prevTop, drewCards: got.drew, drewCount: got.drew.length, skippedSeat: seat,
          reversed: false, rotated: false, penaltyVictim: seat, challengeResult: null,
          pendingDrawAfter: 0, reshuffled: got.reshuffled, turnAfter: next.turn, dirAfter: next.direction
        });
        return commitActionOk(next, action);
      }

      if (action.type === 'challengeWild4') {
        const info = next.wild4BluffInfo;
        if (!info) return { ok: false, error: 'no_wild4_to_challenge' };
        const attacker = info.attacker;
        const wasBluff = Boolean(info.wasBluff);
        let penaltyVictim;
        let got;
        if (wasBluff) {
          // Challenge succeeded: attacker draws 4, challenger keeps their turn!
          penaltyVictim = attacker;
          got = drawCardsIntoHand(next, attacker, 4);
          next.turn = seat;
          next.lastActionNote = { kind: 'challengeWin', seat, attacker, count: got.drew.length };
        } else {
          // Challenge failed: challenger draws 6 and is skipped!
          penaltyVictim = seat;
          got = drawCardsIntoHand(next, seat, 6);
          next.turn = nextSeat(seat, next.direction, n);
          next.lastActionNote = { kind: 'challengeFail', seat, attacker, count: got.drew.length };
        }
        next.pendingDraw = 0;
        next.pendingType = null;
        next.wild4BluffInfo = null;
        next.phase = 'playing';
        next.history.push({
          seat, type: 'challengeWild4', card: null, chosenColor: null, callLast: false, target: attacker,
          prevColor, prevTop, drewCards: got.drew, drewCount: got.drew.length,
          skippedSeat: wasBluff ? null : seat, reversed: false, rotated: false,
          penaltyVictim, challengeResult: wasBluff ? 'bluff' : 'legal',
          pendingDrawAfter: 0, reshuffled: got.reshuffled, turnAfter: next.turn, dirAfter: next.direction
        });
        return commitActionOk(next, action);
      }

      return { ok: false, error: 'must_resolve_wild4' };
    }

    // Normal playing phase actions
    if (action.type === 'play') {
      const uid = action.card;
      if (next.hands[seat].indexOf(uid) === -1) return { ok: false, error: 'card_not_in_hand' };
      if (!isCardPlayable(next, uid)) return { ok: false, error: 'illegal_card' };
      if (isWild(uid)) {
        if (!Number.isInteger(action.chosenColor) || action.chosenColor < 0 || action.chosenColor > 3) {
          return { ok: false, error: 'missing_chosen_color' };
        }
      }
      applyCardResolution(next, seat, uid, isWild(uid) ? action.chosenColor : null, action.callLast, false);
      return commitActionOk(next, action);
    }

    if (action.type === 'draw') {
      if (next.pendingDraw > 0) {
        const count = next.pendingDraw;
        const got = drawCardsIntoHand(next, seat, count);
        next.pendingDraw = 0;
        next.pendingType = null;
        next.drawsThisTurn = 0;
        next.turnPhase = 'normal';
        next.consecutivePasses = 0;
        next.turn = nextSeat(seat, next.direction, n);
        next.lastActionNote = { kind: 'penaltyDraw', seat, count: got.drew.length };
        next.history.push({
          seat, type: 'draw', card: null, chosenColor: null, callLast: false, target: null,
          prevColor, prevTop, drewCards: got.drew, drewCount: got.drew.length, skippedSeat: seat,
          reversed: false, rotated: false, penaltyVictim: seat, challengeResult: null,
          pendingDrawAfter: 0, reshuffled: got.reshuffled, turnAfter: next.turn, dirAfter: next.direction
        });
        return commitActionOk(next, action);
      }

      if (next.turnPhase === 'postDraw') return { ok: false, error: 'already_playable' };
      if (getPlayableCards(next, seat).length > 0) return { ok: false, error: 'has_playable_card' };
      if (!canDrawMore(next)) return { ok: false, error: 'deck_empty' };

      if (next.drawsThisTurn === 0) {
        next.exposedVoids[seat][next.activeColor] = true;
        next.voidDrawsSince[seat][next.activeColor] = 0;
      }

      const got = drawCardsIntoHand(next, seat, 1);
      next.drawsThisTurn += got.drew.length;
      next.consecutivePasses = 0;

      const playableAfter = getPlayableCards(next, seat);
      if (playableAfter.length > 0) {
        next.turnPhase = 'postDraw';
        next.lastActionNote = { kind: 'drawPlayable', seat, count: got.drew.length };
      } else if (next.rules.drawRule === 'untilPlayable' && canDrawMore(next) && next.drawsThisTurn < DECK_SIZE) {
        next.turnPhase = 'drawing';
        next.lastActionNote = { kind: 'drawMore', seat, count: next.drawsThisTurn };
      } else {
        next.turnPhase = 'normal';
        next.drawsThisTurn = 0;
        next.turn = nextSeat(seat, next.direction, n);
        next.lastActionNote = { kind: 'drawPass', seat, count: got.drew.length };
      }

      next.history.push({
        seat, type: 'draw', card: null, chosenColor: null, callLast: false, target: null,
        prevColor, prevTop, drewCards: got.drew, drewCount: got.drew.length, skippedSeat: null,
        reversed: false, rotated: false, penaltyVictim: null, challengeResult: null,
        pendingDrawAfter: next.pendingDraw, reshuffled: got.reshuffled, turnAfter: next.turn, dirAfter: next.direction
      });
      return commitActionOk(next, action);
    }

    if (action.type === 'pass') {
      if (next.pendingDraw > 0) return { ok: false, error: 'must_draw_penalty' };
      const allowedPost = next.turnPhase === 'postDraw';
      const allowedEmpty = getPlayableCards(next, seat).length === 0 && !canDrawMore(next);
      if (!allowedPost && !allowedEmpty) return { ok: false, error: 'cannot_pass' };

      if (allowedEmpty) {
        next.exposedVoids[seat][next.activeColor] = true;
        next.voidDrawsSince[seat][next.activeColor] = 0;
        next.consecutivePasses += 1;
      } else {
        next.consecutivePasses = 0;
      }

      next.drawsThisTurn = 0;
      next.turnPhase = 'normal';
      next.turn = nextSeat(seat, next.direction, n);
      next.lastActionNote = { kind: 'pass', seat, emptyDeck: allowedEmpty };
      next.history.push({
        seat, type: 'pass', card: null, chosenColor: null, callLast: false, target: null,
        prevColor, prevTop, drewCards: [], drewCount: 0, skippedSeat: null, reversed: false,
        rotated: false, penaltyVictim: null, challengeResult: null,
        pendingDrawAfter: next.pendingDraw, reshuffled: false, turnAfter: next.turn, dirAfter: next.direction
      });

      if (next.consecutivePasses >= n) {
        const w = findStalemateWinner(next);
        finalizeRound(next, w, 'stalemate');
      }
      return commitActionOk(next, action);
    }

    return { ok: false, error: 'unknown_action_type' };
  }

  // Strictly isolated visible state — ZERO opponent hand cards, ZERO stock order, ZERO bluff truth!
  function makeVisibleState(state, viewerSeat) {
    const n = state.playerCount;
    const isSpectator = viewerSeat == null || viewerSeat < 0 || viewerSeat >= n;
    const hands = [];
    for (let s = 0; s < n; s++) {
      if (!isSpectator && s === viewerSeat) hands.push(state.hands[s].slice());
      else hands.push(new Array(state.hands[s].length).fill(-1));
    }
    const safeHistory = state.history.map(e => ({
      seat: e.seat,
      type: e.type,
      card: e.card,
      chosenColor: e.chosenColor,
      callLast: Boolean(e.callLast),
      target: e.target != null ? e.target : null,
      prevColor: e.prevColor,
      prevTop: e.prevTop,
      drewCount: e.drewCount || (Array.isArray(e.drewCards) ? e.drewCards.length : 0),
      drewCards: (!isSpectator && e.seat === viewerSeat && Array.isArray(e.drewCards)) ? e.drewCards.slice() : [],
      skippedSeat: e.skippedSeat,
      reversed: Boolean(e.reversed),
      rotated: Boolean(e.rotated),
      penaltyVictim: e.penaltyVictim,
      challengeResult: e.challengeResult || null,
      pendingDrawAfter: e.pendingDrawAfter,
      reshuffled: Boolean(e.reshuffled),
      turnAfter: e.turnAfter,
      dirAfter: e.dirAfter
    }));

    return {
      playerCount: n,
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      turn: state.turn,
      direction: state.direction,
      dealer: state.dealer,
      viewerSeat: isSpectator ? null : viewerSeat,
      hands,
      handCounts: state.hands.map(h => h.length),
      stock: [],
      stockCount: state.stock.length,
      discardPile: state.discardPile.slice(),
      activeColor: state.activeColor,
      pendingDraw: state.pendingDraw,
      pendingType: state.pendingType,
      turnPhase: state.turnPhase,
      drawsThisTurn: state.drawsThisTurn,
      consecutivePasses: state.consecutivePasses,
      reshuffleCount: state.reshuffleCount,
      lastCardSafe: state.lastCardSafe.slice(),
      lastCardPreCalled: state.lastCardPreCalled.slice(),
      // CRITICAL: Strip wasBluff truth so AI & opponents can never peek!
      wild4BluffInfo: cloneBluffInfo(state.wild4BluffInfo, true),
      pendingSwapSeat: state.pendingSwapSeat,
      exposedVoids: state.exposedVoids.map(r => r.slice()),
      voidDrawsSince: state.voidDrawsSince.map(r => r.slice()),
      playedBySeat: state.playedBySeat.map(p => p.slice()),
      matchScores: state.matchScores.slice(),
      roundPoints: state.roundPoints,
      roundDeltas: state.roundDeltas.slice(),
      netScores: state.netScores.slice(),
      winner: state.winner,
      matchWinner: state.matchWinner,
      endReason: state.endReason,
      lastActionNote: state.lastActionNote ? Object.assign({}, state.lastActionNote) : null,
      puzzleId: state.puzzleId,
      seq: Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0 ? state.controllerEpoch : 0,
      history: safeHistory
    };
  }

  function handCountOf(state, seat) {
    if (Array.isArray(state.handCounts) && state.handCounts[seat] != null) return state.handCounts[seat];
    return Array.isArray(state.hands[seat]) ? state.hands[seat].length : 0;
  }

  // Track unseen cards from a viewer's strict perspective
  function computeCardTracker(visState) {
    const seen = new Set();
    const mine = new Set();
    const played = new Set();
    const vs = visState.viewerSeat;
    if (vs != null && Array.isArray(visState.hands[vs])) {
      for (const c of visState.hands[vs]) {
        if (c >= 0) { mine.add(c); seen.add(c); }
      }
    }
    for (const c of visState.discardPile) {
      if (c >= 0) { played.add(c); seen.add(c); }
    }
    const colorCounts = [0, 0, 0, 0, 0];
    const actionRemain = { skip: 0, reverse: 0, draw2: 0, wild: 0, wild4: 0 };
    let unseenTotal = 0;
    for (let uid = 0; uid < DECK_SIZE; uid++) {
      if (seen.has(uid)) continue;
      unseenTotal++;
      const info = cardInfo(uid);
      colorCounts[info.color]++;
      if (actionRemain[info.kind] !== undefined) actionRemain[info.kind]++;
    }
    return { seen, mine, played, colorCounts, actionRemain, unseenTotal };
  }

  // Compact rule codec for share links, records, and P2P sync
  function encodeRules(rules) {
    const r = normalizeRules(rules);
    return [
      r.stackRule,
      r.sevenZero ? '1' : '0',
      r.drawRule === 'untilPlayable' ? 'u' : '1',
      r.jumpIn ? '1' : '0',
      r.lastCardRule ? '1' : '0',
      r.challengeWild4 ? '1' : '0',
      r.targetScore === 500 ? '500' : 's'
    ].join('.');
  }

  function decodeRules(str) {
    if (!str || typeof str !== 'string') return normalizeRules(RULE_PRESETS.classic);
    const parts = str.split('.');
    if (parts.length < 7) return normalizeRules(RULE_PRESETS.classic);
    return normalizeRules({
      stackRule: parts[0],
      sevenZero: parts[1] === '1',
      drawRule: parts[2] === 'u' ? 'untilPlayable' : 'one',
      jumpIn: parts[3] === '1',
      lastCardRule: parts[4] === '1',
      challengeWild4: parts[5] === '1',
      targetScore: parts[6] === '500' ? 500 : 'single'
    });
  }

  // Full Record Serialization / Restoration (#ioDialog)
  function serializeRecord(state) {
    const payload = {
      format: 'CWILD-RECORD',
      version: 1,
      playerCount: state.playerCount,
      dealer: state.dealer,
      rules: normalizeRules(state.rules),
      initialMatchScores: state.initialMatchScores || new Array(state.playerCount).fill(0),
      initialHands: state.initialHands || state.hands,
      starterCard: state.starterCard != null ? state.starterCard : topDiscard(state),
      initialStockOrder: state.initialStockOrder || state.stock,
      reshuffleSeed: state.reshuffleSeed || 20261225,
      puzzleId: state.puzzleId || null,
      moves: state.history.map(e => {
        const m = { s: e.seat, t: e.type };
        if (e.card != null) m.c = e.card;
        if (e.chosenColor != null) m.col = e.chosenColor;
        if (e.callLast) m.lc = 1;
        if (e.target != null) m.tg = e.target;
        return m;
      })
    };
    return 'CWILD-RECORD v1\n' + JSON.stringify(payload);
  }

  function parseRecord(rawText) {
    if (typeof rawText !== 'string') return { ok: false, error: 'empty' };
    const trimmed = rawText.trim();
    if (!trimmed) return { ok: false, error: 'empty' };
    const nl = trimmed.indexOf('\n');
    const jsonPart = trimmed.startsWith('CWILD-RECORD') && nl !== -1 ? trimmed.slice(nl + 1).trim() : trimmed;
    let payload;
    try {
      payload = JSON.parse(jsonPart);
    } catch {
      return { ok: false, error: 'invalid_json' };
    }
    if (!payload || payload.format !== 'CWILD-RECORD') return { ok: false, error: 'bad_format' };
    if (!Array.isArray(payload.initialHands) || payload.initialHands.length < 2 || payload.initialHands.length > 4) {
      return { ok: false, error: 'bad_hands' };
    }
    if (!Number.isInteger(payload.starterCard) || payload.starterCard < 0 || payload.starterCard >= DECK_SIZE) {
      return { ok: false, error: 'bad_starter' };
    }
    if (!Array.isArray(payload.initialStockOrder)) return { ok: false, error: 'bad_stock' };

    const rules = normalizeRules(payload.rules);
    const n = payload.playerCount || payload.initialHands.length;
    const seen = new Set();
    for (const h of payload.initialHands) {
      if (!Array.isArray(h)) return { ok: false, error: 'bad_hands' };
      for (const u of h) {
        if (!Number.isInteger(u) || u < 0 || u >= DECK_SIZE || seen.has(u)) return { ok: false, error: 'dup_card' };
        seen.add(u);
      }
    }
    if (seen.has(payload.starterCard)) return { ok: false, error: 'dup_card' };
    seen.add(payload.starterCard);
    for (const u of payload.initialStockOrder) {
      if (!Number.isInteger(u) || u < 0 || u >= DECK_SIZE || seen.has(u)) return { ok: false, error: 'dup_card' };
      seen.add(u);
    }
    if (seen.size !== DECK_SIZE) return { ok: false, error: 'incomplete_deck' };

    let phase = 'playing';
    let direction = 1;
    let turn = nextSeat(payload.dealer || 0, 1, n);
    let activeColor = colorOf(payload.starterCard);
    let pendingDraw = 0;
    let pendingType = null;
    const sk = kindOf(payload.starterCard);
    if (sk === 'wild') { phase = 'awaitStarterColor'; activeColor = 0; }
    else if (sk === 'skip') { turn = nextSeat(turn, 1, n); }
    else if (sk === 'reverse') { direction = -1; turn = payload.dealer || 0; }
    else if (sk === 'draw2') { pendingDraw = 2; pendingType = 'draw2'; }

    let st;
    if (payload.puzzleId && PUZZLES.some(p => p.id === payload.puzzleId)) {
      st = createPuzzleState(payload.puzzleId);
    } else {
      st = createGameState({
        playerCount: n,
        dealer: payload.dealer || 0,
        rules,
        phase,
        turn,
        direction,
        hands: payload.initialHands,
        stock: payload.initialStockOrder,
        discardPile: [payload.starterCard],
        activeColor,
        pendingDraw,
        pendingType,
        reshuffleSeed: payload.reshuffleSeed || 20261225,
        initialMatchScores: payload.initialMatchScores || new Array(n).fill(0)
      });
    }

    const moves = Array.isArray(payload.moves) ? payload.moves : [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const act = { type: m.t };
      if (m.c != null) act.card = m.c;
      if (m.col != null) act.chosenColor = m.col;
      if (m.lc) act.callLast = true;
      if (m.tg != null) act.target = m.tg;
      if (act.type === 'chooseColor') act.color = m.col;
      if (act.type === 'chooseSwapTarget') act.target = m.tg;
      const res = applyAction(st, m.s, act);
      if (!res.ok) return { ok: false, error: 'move_' + i + '_' + res.error };
      st = res.state;
    }
    return { ok: true, state: st };
  }

  // Helper to construct strictly conserved 108-card puzzle states without duplicate UIDs!
  function buildConservedPuzzle(cfg) {
    const used = new Set();
    const take = (color, kind) => {
      for (let uid = 0; uid < DECK_SIZE; uid++) {
        if (used.has(uid)) continue;
        const info = cardInfo(uid);
        if (info.color === color && info.kind === kind) {
          used.add(uid);
          return uid;
        }
      }
      throw new Error('Puzzle card unavailable: color=' + color + ' kind=' + kind);
    };
    const hands = cfg.hands.map(list => list.map(([c, k]) => take(c, k)));
    const discard = cfg.discard.map(([c, k]) => take(c, k));
    const stock = [];
    for (let uid = 0; uid < DECK_SIZE; uid++) {
      if (!used.has(uid)) stock.push(uid);
    }
    const rules = normalizeRules(cfg.rules || RULE_PRESETS.classic);
    const st = createGameState({
      playerCount: hands.length,
      dealer: hands.length - 1,
      turn: cfg.turn != null ? cfg.turn : 0,
      direction: cfg.direction || 1,
      rules,
      phase: cfg.phase || 'playing',
      hands,
      stock,
      discardPile: discard,
      activeColor: cfg.activeColor != null ? cfg.activeColor : colorOf(discard[discard.length - 1]),
      pendingDraw: cfg.pendingDraw || 0,
      pendingType: cfg.pendingType || null,
      exposedVoids: cfg.exposedVoids,
      wild4BluffInfo: cfg.wild4BluffInfo ? Object.assign({}, cfg.wild4BluffInfo, { card: discard[discard.length - 1] }) : null,
      pendingSwapSeat: cfg.pendingSwapSeat != null ? cfg.pendingSwapSeat : null,
      lastCardSafe: cfg.lastCardSafe,
      puzzleId: cfg.id
    });
    return st;
  }

  // 10 Classic Endgame & Tactical Puzzles (verified 108-card conserved)
  const PUZZLES = [
    {
      id: 'p1-color-lock',
      titleKey: 'pz1Title', goalKey: 'pz1Goal', hintKey: 'pz1Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p1-color-lock',
          hands: [
            [[4, 'wild'], [3, '4'], [3, '9']],
            [[0, '2'], [1, '5']],
            [[2, '6'], [0, '8']],
            [[1, '3'], [2, '4']]
          ],
          discard: [[0, '7']],
          activeColor: 0,
          exposedVoids: [
            [false, false, false, false],
            [false, false, false, true],
            [false, false, false, true],
            [false, false, false, true]
          ]
        });
      },
      check(action) {
        return action.type === 'play' && kindOf(action.card) === 'wild' && action.chosenColor === 3;
      }
    },
    {
      id: 'p2-dump-high',
      titleKey: 'pz2Title', goalKey: 'pz2Goal', hintKey: 'pz2Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p2-dump-high',
          hands: [
            [[0, '1'], [0, 'draw2'], [2, '2']],
            [[0, '5']],
            [[1, '4'], [2, '8'], [3, '9']],
            [[1, '2'], [2, '6'], [3, '1']]
          ],
          discard: [[0, '3']],
          activeColor: 0,
          rules: Object.assign({}, RULE_PRESETS.classic, { lastCardRule: true }),
          lastCardSafe: [false, true, false, false]
        });
      },
      check(action) {
        return action.type === 'play' && colorOf(action.card) === 0 && kindOf(action.card) === 'draw2';
      }
    },
    {
      id: 'p3-last-card-call',
      titleKey: 'pz3Title', goalKey: 'pz3Goal', hintKey: 'pz3Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p3-last-card-call',
          hands: [
            [[2, '5'], [2, '8']],
            [[0, '3'], [1, '9'], [3, '1']],
            [[0, '4'], [1, '6']],
            [[3, '2'], [3, '7']]
          ],
          discard: [[2, '2']],
          activeColor: 2,
          rules: Object.assign({}, RULE_PRESETS.classic, { lastCardRule: true })
        });
      },
      check(action) {
        return action.type === 'callLast' || (action.type === 'play' && Boolean(action.callLast));
      }
    },
    {
      id: 'p4-stack-plus2',
      titleKey: 'pz4Title', goalKey: 'pz4Goal', hintKey: 'pz4Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p4-stack-plus2',
          rules: Object.assign({}, RULE_PRESETS.classic, { stackRule: 'plus2' }),
          hands: [
            [[1, 'draw2'], [0, '4'], [3, '6']],
            [[2, '3']],
            [[0, '1'], [1, '2'], [3, '9']],
            [[0, '8'], [2, '5']]
          ],
          discard: [[0, 'draw2']],
          activeColor: 0,
          pendingDraw: 2,
          pendingType: 'draw2',
          lastCardSafe: [false, true, false, false]
        });
      },
      check(action) {
        return action.type === 'play' && kindOf(action.card) === 'draw2';
      }
    },
    {
      id: 'p5-skip-danger',
      titleKey: 'pz5Title', goalKey: 'pz5Goal', hintKey: 'pz5Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p5-skip-danger',
          hands: [
            [[3, 'skip'], [3, '1'], [1, '5']],
            [[3, '9']],
            [[0, '3'], [2, '4'], [1, '8']],
            [[0, '2'], [2, '6']]
          ],
          discard: [[3, '2']],
          activeColor: 3,
          lastCardSafe: [false, true, false, false]
        });
      },
      check(action) {
        return action.type === 'play' && kindOf(action.card) === 'skip';
      }
    },
    {
      id: 'p6-reverse-bounce',
      titleKey: 'pz6Title', goalKey: 'pz6Goal', hintKey: 'pz6Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p6-reverse-bounce',
          hands: [
            [[1, 'reverse'], [1, '2'], [0, '6']],
            [[1, '4']],
            [[0, '3'], [2, '5'], [3, '8']],
            [[2, '1'], [2, '7'], [3, '9']]
          ],
          discard: [[1, '7']],
          activeColor: 1,
          lastCardSafe: [false, true, false, false]
        });
      },
      check(action) {
        return action.type === 'play' && kindOf(action.card) === 'reverse';
      }
    },
    {
      id: 'p7-challenge-w4',
      titleKey: 'pz7Title', goalKey: 'pz7Goal', hintKey: 'pz7Hint',
      build() {
        // Seat 3 played Wild +4 on Red while holding 5 cards and NO exposed Red void (~85% public bluff chance!)
        return buildConservedPuzzle({
          id: 'p7-challenge-w4',
          rules: Object.assign({}, RULE_PRESETS.classic, { challengeWild4: true }),
          phase: 'awaitWild4Challenge',
          turn: 0,
          activeColor: 3,
          pendingDraw: 4,
          pendingType: 'wild4',
          hands: [
            [[1, '4'], [2, '6'], [3, '9']],
            [[1, '3'], [2, '5']],
            [[1, '7'], [3, '2']],
            [[0, '5'], [1, '8'], [2, '9'], [3, '4'], [1, '1']]
          ],
          discard: [[0, '2'], [4, 'wild4']],
          wild4BluffInfo: { attacker: 3, victim: 0, prevColor: 0, chosenColor: 3, wasBluff: true }
        });
      },
      check(action) {
        return action.type === 'challengeWild4';
      }
    },
    {
      id: 'p8-seven-swap',
      titleKey: 'pz8Title', goalKey: 'pz8Goal', hintKey: 'pz8Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p8-seven-swap',
          rules: Object.assign({}, RULE_PRESETS.classic, { sevenZero: true }),
          hands: [
            [[2, '7'], [0, '9'], [1, '8'], [3, 'draw2'], [4, 'wild']],
            [[0, '4'], [1, '3'], [3, '2'], [2, '5']],
            [[1, '1']],
            [[0, '6'], [2, '8'], [3, '7']]
          ],
          discard: [[2, '3']],
          activeColor: 2,
          lastCardSafe: [false, false, true, false]
        });
      },
      check(action) {
        return action.type === 'play' && kindOf(action.card) === '7';
      }
    },
    {
      id: 'p9-jump-in',
      titleKey: 'pz9Title', goalKey: 'pz9Goal', hintKey: 'pz9Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p9-jump-in',
          rules: Object.assign({}, RULE_PRESETS.classic, { jumpIn: true }),
          turn: 1,
          hands: [
            [[3, '5'], [3, '8']],
            [[0, '1'], [2, '4'], [1, '9']],
            [[0, '2'], [1, '6']],
            [[2, '7'], [1, '3']]
          ],
          discard: [[3, '5']],
          activeColor: 3
        });
      },
      check(action) {
        return action.type === 'jumpIn' && colorOf(action.card) === 3 && kindOf(action.card) === '5';
      }
    },
    {
      id: 'p10-wild-win',
      titleKey: 'pz10Title', goalKey: 'pz10Goal', hintKey: 'pz10Hint',
      build() {
        return buildConservedPuzzle({
          id: 'p10-wild-win',
          hands: [
            [[4, 'wild4']],
            [[0, '9'], [1, 'draw2'], [4, 'wild']],
            [[2, 'skip'], [3, 'reverse'], [0, '8']],
            [[1, '9'], [2, '7'], [3, '6']]
          ],
          discard: [[1, '2']],
          activeColor: 1
        });
      },
      check(action) {
        return action.type === 'play' && kindOf(action.card) === 'wild4';
      }
    }
  ];

  function createPuzzleState(id) {
    const pz = PUZZLES.find(p => p.id === id);
    if (!pz) throw new Error('Unknown puzzle: ' + id);
    return pz.build();
  }

  function checkPuzzleGoal(id, action) {
    const pz = PUZZLES.find(p => p.id === id);
    if (!pz) return false;
    return pz.check(action);
  }

  const api = {
    DECK_SIZE,
    INITIAL_HAND_SIZE,
    RULE_PRESETS,
    PUZZLES,
    seededRandom,
    shuffleArray,
    shuffleDeck,
    cardInfo,
    colorOf,
    kindOf,
    isWild,
    cardPoints,
    handPoints,
    normalizeRules,
    nextSeat,
    sortHand,
    cloneState,
    topDiscard,
    canDrawMore,
    createGameState,
    dealNewRound,
    isCardPlayable,
    canJumpInCard,
    getJumpInCards,
    getCatchableSeats,
    getPlayableCards,
    getLegalActions,
    applyAction,
    makeVisibleState,
    handCountOf,
    computeCardTracker,
    encodeRules,
    decodeRules,
    serializeRecord,
    parseRecord,
    createPuzzleState,
    checkPuzzleGoal
  };

  root.ColorWildCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
