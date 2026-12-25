/*
 * Zero-cheat Lv.1-6 AI & Real-Time Evaluation Engine ("◎ Eval") for Color Wild.
 * STRICTLY operates on Core.makeVisibleState(state, seat) — NEVER peeks at opponent cards,
 * stock order, or wild4BluffInfo.wasBluff.
 * Uses Zero-Allocation CRN (Common Random Numbers) world determinization for L5/L6
 * so every candidate move is evaluated against the exact same sampled hidden worlds.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = (typeof module !== 'undefined' && module.exports)
    ? require('./colorwild-core.js')
    : root.ColorWildCore;

  const DECK_SIZE = Core.DECK_SIZE;

  function cardInfo(uid) { return Core.cardInfo(uid); }
  function handCountOf(st, s) { return Core.handCountOf(st, s); }

  function fallbackSeat(vis) {
    if (vis.viewerSeat != null && vis.viewerSeat >= 0) return vis.viewerSeat;
    return vis.turn;
  }

  function ownHandOf(vis, seat) {
    const h = vis.hands && vis.hands[seat];
    if (!Array.isArray(h)) return [];
    return h.filter(c => c >= 0);
  }

  function countColors(hand, excludeUid) {
    const counts = [0, 0, 0, 0];
    const pts = [0, 0, 0, 0];
    for (let i = 0; i < hand.length; i++) {
      const uid = hand[i];
      if (uid === excludeUid) continue;
      const info = cardInfo(uid);
      if (info && info.color >= 0 && info.color < 4) {
        counts[info.color]++;
        pts[info.color] += info.points;
      }
    }
    return { counts, pts };
  }

  // Exact hypergeometric probability P(opponent holds >= 1 card of prevColor)
  function estimateBluffProb(vis, attacker, prevColor, tracker) {
    if (prevColor == null || prevColor < 0 || prevColor > 3) return 0;
    const hLen = handCountOf(vis, attacker) + 1; // hand size BEFORE playing wild4
    const unseenTotal = Math.max(1, tracker.unseenTotal);
    const unseenColor = tracker.colorCounts[prevColor] || 0;
    if (unseenColor <= 0) return 0;

    // If opponent publicly proved void in prevColor without drawing since, bluff prob ~ 0%
    if (vis.exposedVoids && vis.exposedVoids[attacker] && vis.exposedVoids[attacker][prevColor]) {
      const drawsSince = (vis.voidDrawsSince && vis.voidDrawsSince[attacker] && vis.voidDrawsSince[attacker][prevColor]) || 0;
      if (drawsSince === 0) return 0.02;
      // Bayesian reduced chance: only cards drawn since void exposure could be prevColor
      const probNone = Math.pow(Math.max(0, 1 - unseenColor / unseenTotal), Math.min(hLen, drawsSince));
      return Math.max(0, Math.min(0.95, 1 - probNone));
    }

    // Standard hypergeometric: P(at least 1 prevColor among hLen drawn from unseenTotal)
    let probNone = 1;
    const nonColor = unseenTotal - unseenColor;
    for (let k = 0; k < hLen; k++) {
      if (nonColor - k <= 0) { probNone = 0; break; }
      probNone *= (nonColor - k) / Math.max(1, unseenTotal - k);
    }
    return Math.max(0, Math.min(0.99, 1 - probNone));
  }

  // Score choosing color c when playing Wild / Wild+4 / Starter Wild
  function scoreColorChoice(vis, seat, hand, excludeUid, color, level, tracker) {
    const { counts, pts } = countColors(hand, excludeUid);
    let score = counts[color] * 26 + pts[color] * 0.45;
    if (level >= 3) {
      // Bonus for matching action cards of that color
      for (let i = 0; i < hand.length; i++) {
        const uid = hand[i];
        if (uid === excludeUid) continue;
        const info = cardInfo(uid);
        if (info && info.color === color && info.isAction) score += 9;
      }
    }
    if (level >= 4) {
      // Strong bonus for locking opponents into their exposed void color!
      const n = vis.playerCount;
      for (let s = 0; s < n; s++) {
        if (s === seat) continue;
        const isVoid = vis.exposedVoids && vis.exposedVoids[s] && vis.exposedVoids[s][color];
        const draws = (vis.voidDrawsSince && vis.voidDrawsSince[s] && vis.voidDrawsSince[s][color]) || 0;
        const threat = handCountOf(vis, s) <= 2 ? 2.4 : (handCountOf(vis, s) <= 4 ? 1.4 : 0.9);
        if (isVoid && draws === 0) score += 28 * threat;
        else if (isVoid && draws <= 2) score += 14 * threat;
      }
      // Slight bonus when fewer unseen cards of that color remain (opponents less likely to match)
      const unseenC = tracker.colorCounts[color] || 0;
      score += (25 - unseenC) * 0.65;
    }
    return score;
  }

  function bestSwapTarget(vis, seat, level) {
    let best = -1;
    let bestScore = -1e9;
    const n = vis.playerCount;
    for (let s = 0; s < n; s++) {
      if (s === seat) continue;
      const cnt = handCountOf(vis, s);
      // Higher score for fewer cards!
      let sc = -cnt * 100;
      if (level >= 4 && s === Core.nextSeat(seat, vis.direction, n)) sc += 8;
      if (sc > bestScore) { bestScore = sc; best = s; }
    }
    return best >= 0 ? best : Core.nextSeat(seat, vis.direction, n);
  }

  function actionKey(act) {
    if (!act) return '';
    return [act.type, act.card != null ? act.card : '', act.chosenColor != null ? act.chosenColor : '',
      act.color != null ? act.color : '', act.target != null ? act.target : '', act.callLast ? 1 : 0].join(':');
  }

  // Build unseen pool strictly from visible state (never reads state.hands of opponents or state.stock)
  function buildUnseenPool(vis, viewerSeat) {
    const tracker = Core.computeCardTracker(vis);
    const pool = [];
    for (let uid = 0; uid < DECK_SIZE; uid++) {
      if (!tracker.seen.has(uid)) pool.push(uid);
    }
    return { pool, tracker };
  }

  // Determinize a plausible hidden world for CRN rollouts (strictly consistent with visible info + exposed voids)
  function sampleWorld(vis, viewerSeat, basePool, rng) {
    const n = vis.playerCount;
    const pool = Core.shuffleArray(basePool, rng);
    let cursor = 0;
    const hands = [];
    for (let s = 0; s < n; s++) {
      if (s === viewerSeat) {
        hands.push(ownHandOf(vis, viewerSeat));
      } else {
        const cnt = handCountOf(vis, s);
        const h = [];
        for (let k = 0; k < cnt && cursor < pool.length; k++) {
          h.push(pool[cursor++]);
        }
        hands.push(h);
      }
    }
    const stock = pool.slice(cursor);
    const st = Core.createGameState({
      playerCount: n,
      dealer: vis.dealer,
      turn: vis.turn,
      direction: vis.direction,
      rules: vis.rules,
      phase: vis.phase,
      hands,
      stock,
      discardPile: vis.discardPile.slice(),
      activeColor: vis.activeColor,
      pendingDraw: vis.pendingDraw,
      pendingType: vis.pendingType,
      turnPhase: vis.turnPhase,
      drawsThisTurn: vis.drawsThisTurn,
      consecutivePasses: vis.consecutivePasses,
      reshuffleCount: vis.reshuffleCount,
      reshuffleSeed: Math.floor(rng() * 0xffffffff) >>> 0,
      lastCardSafe: vis.lastCardSafe.slice(),
      lastCardPreCalled: vis.lastCardPreCalled.slice(),
      exposedVoids: vis.exposedVoids.map(r => r.slice()),
      voidDrawsSince: vis.voidDrawsSince.map(r => r.slice()),
      pendingSwapSeat: vis.pendingSwapSeat,
      initialMatchScores: vis.matchScores.slice()
    });
    if (vis.wild4BluffInfo) {
      // Sample plausible bluff truth from the sampled attacker hand!
      const att = vis.wild4BluffInfo.attacker;
      const prevCol = vis.wild4BluffInfo.prevColor;
      const hasPrev = hands[att].some(u => Core.colorOf(u) === prevCol);
      st.wild4BluffInfo = Object.assign({}, vis.wild4BluffInfo, { wasBluff: hasPrev });
    }
    return st;
  }

  // Fast heuristic scorer (used directly by L1-L4 and as rollout policy for L5-L6)
  function scoreActionHeuristic(vis, seat, action, level, tracker) {
    const hand = ownHandOf(vis, seat);
    const n = vis.playerCount;
    const nextS = Core.nextSeat(seat, vis.direction, n);
    const nextLen = handCountOf(vis, nextS);
    const prevS = Core.nextSeat(seat, -vis.direction, n);
    const prevLen = handCountOf(vis, prevS);
    let minOppLen = 99;
    for (let s = 0; s < n; s++) {
      if (s !== seat) minOppLen = Math.min(minOppLen, handCountOf(vis, s));
    }
    const { counts } = countColors(hand, action.card);

    if (action.type === 'chooseColor') {
      const sc = scoreColorChoice(vis, seat, hand, -1, action.color, level, tracker);
      return { score: sc, reason: 'reasonBestColor' };
    }

    if (action.type === 'chooseSwapTarget') {
      const cnt = handCountOf(vis, action.target);
      return { score: -cnt * 100 + (action.target === nextS ? 8 : 0), reason: 'reasonSwapLow' };
    }

    if (action.type === 'acceptWild4' || action.type === 'challengeWild4') {
      const info = vis.wild4BluffInfo;
      const bluffP = info ? estimateBluffProb(vis, info.attacker, info.prevColor, tracker) : 0;
      if (action.type === 'challengeWild4') {
        // Expected penalty if challenge: (1 - bluffP) * 6 vs bluffP * (-4 advantage + keep turn)
        const evDelta = bluffP * 11.5 - (1 - bluffP) * 2.2;
        if (level <= 1) return { score: evDelta * 0.25, reason: 'reasonChallengeW4' };
        return { score: evDelta * 10, reason: bluffP >= 0.3 ? 'reasonChallengeW4' : 'reasonAcceptW4' };
      }
      // Accept gives baseline 0; challenge beats accept whenever bluffP > ~0.22 (higher threshold for timid L2)
      const acceptBaseline = level <= 2 ? 18 : 2;
      return { score: acceptBaseline, reason: 'reasonAcceptW4' };
    }

    if (action.type === 'catchLast') {
      if (level <= 1) return { score: -5, reason: 'reasonCatchLast' };
      return { score: 260, reason: 'reasonCatchLast' };
    }

    if (action.type === 'callLast') {
      if (hand.length === 1 && !vis.lastCardSafe[seat]) {
        return { score: level >= 2 ? 420 : 120, reason: 'reasonCallLast' };
      }
      if (hand.length === 2 && !vis.lastCardPreCalled[seat] && vis.turn === seat) {
        const hasPlay = Core.getPlayableCards(vis, seat).length > 0;
        if (!hasPlay) return { score: -50, reason: 'reasonCallLast' };
        return { score: level >= 3 ? 340 : 110, reason: 'reasonCallLast' };
      }
      return { score: -50, reason: 'reasonCallLast' };
    }

    if (action.type === 'jumpIn') {
      const info = cardInfo(action.card);
      let sc = 195 + (info ? info.points : 0) * 1.1;
      if (hand.length === 1) sc += 1000;
      if (info && info.kind === 'draw2' && nextLen <= 2) sc += 90;
      if (info && info.kind === 'skip' && nextLen <= 2) sc += 75;
      if (level <= 2) sc -= 120;
      return { score: sc, reason: 'reasonJumpIn' };
    }

    if (action.type === 'draw') {
      return { score: -120, reason: vis.pendingDraw > 0 ? 'reasonTakePenalty' : 'reasonMustDraw' };
    }

    if (action.type === 'pass') {
      return { score: -60, reason: 'reasonPass' };
    }

    if (action.type === 'play') {
      const info = cardInfo(action.card);
      if (!info) return { score: -999, reason: 'reasonForced' };

      // Immediate round win!
      if (hand.length === 1) {
        return { score: 2000 + (info.kind === 'wild4' ? 40 : info.kind === 'draw2' ? 20 : 0), reason: 'reasonWinNow' };
      }

      // Bonus for staying in own chain / high point shedding / tactical denial
      let score = 40;
      let reason = 'reasonShedHigh';

      // Points shedding priority scales up when an opponent is low on cards!
      const dangerMult = minOppLen === 1 ? 2.8 : (minOppLen === 2 ? 1.8 : 1.0);
      score += info.points * (level >= 3 ? 1.15 * dangerMult : 0.6);

      // Stacking penalty defense
      if (vis.pendingDraw > 0) {
        if (info.kind === 'draw2') {
          score += 360 + (nextLen <= 2 ? 80 : 0);
          reason = 'reasonStack2';
        } else if (info.kind === 'wild4') {
          score += 290 + (nextLen <= 2 ? 90 : 0);
          if (action.chosenColor != null) {
            score += scoreColorChoice(vis, seat, hand, action.card, action.chosenColor, level, tracker) * 0.4;
          }
          reason = 'reasonStackW4';
        }
        return { score, reason };
      }

      // Color synergy & chaining
      if (!info.isWild) {
        const sameColorLeft = counts[info.color] || 0;
        if (level >= 2) score += sameColorLeft * 11;
        if (level >= 3 && info.color === vis.activeColor) score += 6;
        // Void lock exploitation when switching colors
        if (level >= 4 && info.color !== vis.activeColor) {
          const nextVoid = vis.exposedVoids[nextS] && vis.exposedVoids[nextS][info.color];
          const nextDraws = (vis.voidDrawsSince[nextS] && vis.voidDrawsSince[nextS][info.color]) || 0;
          if (nextVoid && nextDraws === 0) {
            score += nextLen <= 2 ? 78 : 34;
            reason = 'reasonLockVoid';
          }
        }
        // Check how many same-kind cards remain in our hand (good bridge)
        if (level >= 3) {
          let dupKind = 0;
          for (let i = 0; i < hand.length; i++) {
            if (hand[i] !== action.card && Core.kindOf(hand[i]) === info.kind) dupKind++;
          }
          score += dupKind * 8;
        }
      }

      // Action cards tactical evaluation
      if (info.kind === 'draw2') {
        if (nextLen === 1) { score += level >= 3 ? 190 : 40; reason = 'reasonAttackDraw2'; }
        else if (nextLen === 2) { score += level >= 3 ? 95 : 25; reason = 'reasonAttackDraw2'; }
        else if (level >= 3) { score += 28; reason = 'reasonAttackDraw2'; }
      } else if (info.kind === 'skip') {
        if (nextLen === 1) { score += level >= 3 ? 175 : 35; reason = 'reasonBlockSkip'; }
        else if (nextLen === 2) { score += level >= 3 ? 85 : 20; reason = 'reasonBlockSkip'; }
        else if (n === 2 && level >= 3) { score += 70; reason = 'reasonBlockSkip'; }
        else if (level >= 3) { score += 22; reason = 'reasonBlockSkip'; }
      } else if (info.kind === 'reverse') {
        if (n === 2) {
          score += level >= 3 ? (nextLen === 1 ? 175 : 72) : 25;
          reason = 'reasonReverse';
        } else if (level >= 3 && nextLen < prevLen) {
          score += nextLen === 1 ? 160 : 52;
          reason = 'reasonReverse';
        } else if (level >= 4 && prevLen === 1 && nextLen > 2) {
          // Don't reverse directly toward a 1-card threat!
          score -= 90;
        } else if (level >= 3) {
          score += 12;
        }
      } else if (info.kind === '7' && vis.rules.sevenZero) {
        if (minOppLen < hand.length - 1) {
          score += level >= 3 ? (hand.length - 1 - minOppLen) * 65 + 45 : 30;
          reason = 'reasonSwapLow';
        } else if (level >= 4 && hand.length <= 2) {
          // Don't swap away a tiny winning hand!
          score -= 130;
        }
      } else if (info.kind === '0' && vis.rules.sevenZero) {
        if (level >= 4 && prevLen < hand.length - 1) {
          score += (hand.length - 1 - prevLen) * 50 + 25;
          reason = 'reasonRotateZero';
        } else if (level >= 4 && nextLen >= hand.length + 2) {
          score -= 55;
        }
      } else if (info.isWild) {
        // Save wilds when healthy, unless dumping high-point risk or locking void / emergency!
        const hasNatural = hand.some(u => !Core.isWild(u) && Core.isCardPlayable(vis, u));
        if (info.kind === 'wild4') {
          const hadActiveColor = hand.some(u => Core.colorOf(u) === vis.activeColor);
          if (level >= 3 && hadActiveColor && vis.rules.challengeWild4 && minOppLen >= 3) {
            // Avoid reckless bluffing when challenge is on unless opponent is dangerous
            score -= 68;
          } else if (nextLen <= 2) {
            score += level >= 3 ? 130 : 30;
            reason = 'reasonAttackW4';
          } else if (!hasNatural) {
            score += 45;
            reason = 'reasonWildControl';
          } else if (level >= 3) {
            score -= 22; // conserve Wild +4 slightly
          }
        } else {
          // Regular Wild
          if (hasNatural && minOppLen >= 3 && level >= 3) score -= 28;
          if (minOppLen <= 1 && level >= 3) score += 26;
          reason = 'reasonWildControl';
        }
        if (action.chosenColor != null) {
          const cScore = scoreColorChoice(vis, seat, hand, action.card, action.chosenColor, level, tracker);
          score += cScore * 0.9;
          const isVoidLock = level >= 4 && [0, 1, 2, 3].some(s =>
            s !== seat && handCountOf(vis, s) <= 3 &&
            vis.exposedVoids[s] && vis.exposedVoids[s][action.chosenColor] &&
            ((vis.voidDrawsSince[s] && vis.voidDrawsSince[s][action.chosenColor]) || 0) === 0
          );
          if (isVoidLock) reason = 'reasonWildVoid';
        }
      } else if (level >= 3 && counts[info.color] >= 2) {
        reason = 'reasonKeepChain';
      }

      // Bonus if playing this card leaves only 1 card AND we call last card!
      if (hand.length === 2 && vis.rules.lastCardRule && action.callLast) {
        score += level >= 3 ? 35 : 5;
      }

      // L4+: slightly avoid gifting a card that makes a 1-card opponent happy? (prefer changing off their last known color)
      return { score, reason };
    }

    return { score: 0, reason: 'reasonForced' };
  }

  // Zero-allocation fast rollout picker for CRN Monte Carlo
  function fastRolloutPick(st, seat, tracker) {
    const hand = st.hands[seat];
    if (st.phase === 'awaitStarterColor') {
      const { counts } = countColors(hand, -1);
      let bc = 0;
      for (let c = 1; c < 4; c++) if (counts[c] > counts[bc]) bc = c;
      return { type: 'chooseColor', color: bc };
    }
    if (st.phase === 'awaitSwapTarget') {
      let best = -1, minLen = 999;
      for (let s = 0; s < st.playerCount; s++) {
        if (s !== seat && st.hands[s].length < minLen) { minLen = st.hands[s].length; best = s; }
      }
      return { type: 'chooseSwapTarget', target: best >= 0 ? best : Core.nextSeat(seat, st.direction, st.playerCount) };
    }
    if (st.phase === 'awaitWild4Challenge') {
      if (st.rules.stackRule === 'all') {
        const w4 = hand.find(u => Core.kindOf(u) === 'wild4');
        if (w4 !== undefined) {
          const { counts } = countColors(hand, w4);
          let bc = 0;
          for (let c = 1; c < 4; c++) if (counts[c] > counts[bc]) bc = c;
          return { type: 'play', card: w4, chosenColor: bc };
        }
      }
      const info = st.wild4BluffInfo;
      if (info && info.attacker != null) {
        const p = estimateBluffProb(st, info.attacker, info.prevColor, tracker);
        if (p >= 0.34) return { type: 'challengeWild4' };
      }
      return { type: 'acceptWild4' };
    }

    // Playable scan without building huge arrays
    const playable = [];
    for (let i = 0; i < hand.length; i++) {
      if (Core.isCardPlayable(st, hand[i])) playable.push(hand[i]);
    }
    if (playable.length === 0) {
      if (st.pendingDraw > 0) return { type: 'draw', count: st.pendingDraw };
      if (st.turnPhase === 'postDraw') return { type: 'pass' };
      return Core.canDrawMore(st) ? { type: 'draw', count: 1 } : { type: 'pass' };
    }
    let bestCard = playable[0];
    let bestScore = -1e9;
    const { counts } = countColors(hand, -1);
    const n = st.playerCount;
    const nextLen = st.hands[Core.nextSeat(seat, st.direction, n)].length;
    for (let i = 0; i < playable.length; i++) {
      const uid = playable[i];
      const info = cardInfo(uid);
      if (hand.length === 1) { bestCard = uid; break; }
      let sc = info.points * 1.1;
      if (!info.isWild) sc += counts[info.color] * 9;
      else sc -= 20;
      if (info.kind === 'draw2') sc += nextLen <= 2 ? 95 : 22;
      else if (info.kind === 'skip') sc += nextLen <= 2 ? 85 : 18;
      else if (info.kind === 'reverse' && n === 2) sc += 32;
      else if (info.kind === '7' && st.rules.sevenZero && nextLen + 1 < hand.length) sc += 75;
      if (sc > bestScore) { bestScore = sc; bestCard = uid; }
    }
    const callLast = st.rules.lastCardRule && hand.length === 2;
    if (Core.isWild(bestCard)) {
      const { counts: c2 } = countColors(hand, bestCard);
      let bc = 0;
      for (let c = 1; c < 4; c++) if (c2[c] > c2[bc]) bc = c;
      return { type: 'play', card: bestCard, chosenColor: bc, callLast };
    }
    return { type: 'play', card: bestCard, callLast };
  }

  function cloneSimState(st) {
    return {
      playerCount: st.playerCount,
      rules: st.rules,
      phase: st.phase,
      turn: st.turn,
      direction: st.direction,
      hands: st.hands.map(h => h.slice()),
      stock: st.stock.slice(),
      stockCount: st.stock.length,
      discardPile: [st.discardPile[st.discardPile.length - 1]],
      discardReserve: st.discardPile.slice(0, st.discardPile.length - 1),
      activeColor: st.activeColor,
      pendingDraw: st.pendingDraw,
      pendingType: st.pendingType,
      turnPhase: st.turnPhase,
      drawsThisTurn: st.drawsThisTurn,
      consecutivePasses: st.consecutivePasses,
      wild4BluffInfo: st.wild4BluffInfo ? Object.assign({}, st.wild4BluffInfo) : null,
      winner: null,
      roundDeltas: null
    };
  }

  function simDraw(sim, seat, count) {
    for (let i = 0; i < count; i++) {
      if (sim.stock.length === 0) {
        if (sim.discardReserve.length === 0) break;
        sim.stock = sim.discardReserve;
        sim.discardReserve = [];
        // Lightweight deterministic swap shuffle
        for (let k = sim.stock.length - 1; k > 0; k--) {
          const j = (k * 37 + seat * 13 + sim.stock.length) % (k + 1);
          const tmp = sim.stock[k]; sim.stock[k] = sim.stock[j]; sim.stock[j] = tmp;
        }
      }
      sim.hands[seat].push(sim.stock.pop());
    }
    sim.stockCount = sim.stock.length;
  }

  function simApply(sim, seat, act) {
    const n = sim.playerCount;
    if (act.type === 'chooseColor') {
      sim.activeColor = act.color; sim.phase = 'playing'; return;
    }
    if (act.type === 'chooseSwapTarget') {
      const tmp = sim.hands[seat]; sim.hands[seat] = sim.hands[act.target]; sim.hands[act.target] = tmp;
      sim.phase = 'playing'; sim.turn = Core.nextSeat(seat, sim.direction, n); return;
    }
    if (act.type === 'acceptWild4') {
      simDraw(sim, seat, sim.pendingDraw || 4);
      sim.pendingDraw = 0; sim.pendingType = null; sim.wild4BluffInfo = null;
      sim.phase = 'playing'; sim.turn = Core.nextSeat(seat, sim.direction, n); return;
    }
    if (act.type === 'challengeWild4') {
      const info = sim.wild4BluffInfo;
      if (info && info.wasBluff) {
        simDraw(sim, info.attacker, 4);
        sim.turn = seat;
      } else {
        simDraw(sim, seat, 6);
        sim.turn = Core.nextSeat(seat, sim.direction, n);
      }
      sim.pendingDraw = 0; sim.pendingType = null; sim.wild4BluffInfo = null; sim.phase = 'playing'; return;
    }
    if (act.type === 'draw') {
      if (sim.pendingDraw > 0) {
        simDraw(sim, seat, sim.pendingDraw);
        sim.pendingDraw = 0; sim.pendingType = null; sim.turnPhase = 'normal'; sim.drawsThisTurn = 0;
        sim.turn = Core.nextSeat(seat, sim.direction, n); return;
      }
      simDraw(sim, seat, 1);
      sim.drawsThisTurn++;
      const canPlay = sim.hands[seat].some(u => Core.isCardPlayable(sim, u));
      if (canPlay) sim.turnPhase = 'postDraw';
      else if (sim.rules.drawRule === 'untilPlayable' && (sim.stock.length > 0 || sim.discardReserve.length > 0) && sim.drawsThisTurn < 20) {
        sim.turnPhase = 'drawing';
      } else {
        sim.turnPhase = 'normal'; sim.drawsThisTurn = 0; sim.turn = Core.nextSeat(seat, sim.direction, n);
      }
      return;
    }
    if (act.type === 'pass') {
      if (sim.turnPhase === 'normal') sim.consecutivePasses++;
      else sim.consecutivePasses = 0;
      sim.turnPhase = 'normal'; sim.drawsThisTurn = 0;
      sim.turn = Core.nextSeat(seat, sim.direction, n);
      if (sim.consecutivePasses >= n) {
        sim.phase = 'ended';
        let best = 0, bestPts = Core.handPoints(sim.hands[0]);
        for (let s = 1; s < n; s++) {
          const p = Core.handPoints(sim.hands[s]);
          if (p < bestPts) { bestPts = p; best = s; }
        }
        sim.winner = best;
      }
      return;
    }
    if (act.type === 'play') {
      const uid = act.card;
      const idx = sim.hands[seat].indexOf(uid);
      if (idx === -1) return;
      const info = cardInfo(uid);
      const prevColor = sim.activeColor;
      const wasStack = sim.pendingDraw > 0;
      const hadPrev = info.kind === 'wild4' && sim.hands[seat].some(u => u !== uid && Core.colorOf(u) === prevColor);
      sim.hands[seat].splice(idx, 1);
      if (sim.discardPile.length) sim.discardReserve.push(sim.discardPile[0]);
      sim.discardPile[0] = uid;
      sim.activeColor = info.isWild ? (act.chosenColor != null ? act.chosenColor : 0) : info.color;
      sim.drawsThisTurn = 0; sim.turnPhase = 'normal'; sim.consecutivePasses = 0;
      if (sim.hands[seat].length === 0) {
        if (info.kind === 'draw2') simDraw(sim, Core.nextSeat(seat, sim.direction, n), sim.pendingDraw + 2);
        else if (info.kind === 'wild4') simDraw(sim, Core.nextSeat(seat, sim.direction, n), sim.pendingDraw + 4);
        sim.pendingDraw = 0; sim.pendingType = null; sim.phase = 'ended'; sim.winner = seat; return;
      }
      if (info.kind === 'draw2') {
        sim.pendingDraw += 2; sim.pendingType = 'draw2'; sim.turn = Core.nextSeat(seat, sim.direction, n);
      } else if (info.kind === 'wild4') {
        sim.pendingDraw += 4; sim.pendingType = 'wild4';
        const victim = Core.nextSeat(seat, sim.direction, n);
        if (sim.rules.challengeWild4 && !wasStack) {
          sim.phase = 'awaitWild4Challenge'; sim.turn = victim;
          sim.wild4BluffInfo = { attacker: seat, victim, prevColor, chosenColor: sim.activeColor, wasBluff: hadPrev };
        } else { sim.turn = victim; }
      } else if (info.kind === 'skip') {
        const sk = Core.nextSeat(seat, sim.direction, n); sim.turn = Core.nextSeat(sk, sim.direction, n);
      } else if (info.kind === 'reverse') {
        sim.direction = -sim.direction;
        sim.turn = n === 2 ? seat : Core.nextSeat(seat, sim.direction, n);
      } else if (info.kind === '7' && sim.rules.sevenZero) {
        sim.phase = 'awaitSwapTarget'; sim.turn = seat;
      } else if (info.kind === '0' && sim.rules.sevenZero) {
        const copy = sim.hands.map(h => h.slice());
        for (let s = 0; s < n; s++) sim.hands[Core.nextSeat(s, sim.direction, n)] = copy[s];
        sim.turn = Core.nextSeat(seat, sim.direction, n);
      } else {
        sim.turn = Core.nextSeat(seat, sim.direction, n);
      }
    }
  }

  function simulatePlayout(startState, seat, maxSteps) {
    const sim = cloneSimState(startState);
    let steps = 0;
    const tracker = { unseenTotal: Math.max(1, sim.stock.length + 10), colorCounts: [12, 12, 12, 12, 4] };
    while (sim.phase !== 'ended' && steps < maxSteps) {
      const cur = sim.turn;
      const act = fastRolloutPick(sim, cur, tracker);
      simApply(sim, cur, act);
      steps++;
    }
    if (sim.phase === 'ended') {
      if (sim.winner === seat) {
        let pts = 0;
        for (let s = 0; s < sim.playerCount; s++) if (s !== seat) pts += Core.handPoints(sim.hands[s]);
        return 1.0 + Math.min(0.25, pts / 400);
      }
      return -0.25 - Math.min(0.25, Core.handPoints(sim.hands[seat]) / 250);
    }
    const myLen = sim.hands[seat].length;
    const myPts = Core.handPoints(sim.hands[seat]);
    let bestOppLen = 99;
    for (let s = 0; s < sim.playerCount; s++) {
      if (s !== seat) bestOppLen = Math.min(bestOppLen, sim.hands[s].length);
    }
    return Math.max(-0.5, Math.min(0.85, (bestOppLen - myLen) * 0.14 - myPts * 0.002));
  }

  function buildCandidateList(vis, seat, level, tracker) {
    const raw = Core.getLegalActions(vis, seat);
    // Deduplicate and score
    const scored = [];
    const hand = ownHandOf(vis, seat);
    const hasOutOfTurnCallLast = raw.some(a => a.type === 'callLast');
    const isPreCallNeeded = vis.rules.lastCardRule && vis.turn === seat && hand.length === 2 && !vis.lastCardPreCalled[seat];

    for (let i = 0; i < raw.length; i++) {
      const act = Object.assign({}, raw[i]);
      if (act.type === 'play' && isPreCallNeeded && level >= 3) {
        act.callLast = true;
      }
      const { score, reason } = scoreActionHeuristic(vis, seat, act, level, tracker);
      scored.push({ action: act, heuristic: score, reason, rolloutEv: 0, combined: score });
    }
    // If playing a single card wins immediately, return fast
    if (hasOutOfTurnCallLast && hand.length === 1 && !vis.lastCardSafe[seat] && level >= 2) {
      scored.sort((a, b) => b.heuristic - a.heuristic);
    } else {
      scored.sort((a, b) => b.heuristic - a.heuristic);
    }
    return scored;
  }

  function rankCandidates(vis, level, opts) {
    const o = opts || {};
    const seat = o.seat != null ? o.seat : fallbackSeat(vis);
    const { pool, tracker } = buildUnseenPool(vis, seat);
    const candidates = buildCandidateList(vis, seat, Math.max(1, Math.min(6, level)), tracker);
    if (candidates.length === 0) return [];
    if (candidates.length === 1) {
      candidates[0].combined = candidates[0].heuristic;
      candidates[0].winPct = candidates[0].action.type === 'play' && ownHandOf(vis, seat).length === 1 ? 100 : 50;
      return candidates;
    }

    // Immediate winning card or mandatory call/catch shortcuts
    const top = candidates[0];
    if (top.heuristic >= 1900) {
      for (const c of candidates) { c.combined = c.heuristic; c.winPct = c.heuristic >= 1900 ? 99 : 40; }
      return candidates;
    }

    // Determine CRN rollout count for L5/L6
    const rollouts = o.rollouts != null ? o.rollouts
      : (level === 6 ? 96 : (level === 5 ? 40 : (level === 4 ? 12 : 0)));
    const budgetMs = o.budgetMs != null ? o.budgetMs : (level === 6 ? 320 : 180);

    if (rollouts > 0 && level >= 4 && vis.turn === seat && vis.phase === 'playing') {
      const kTop = Math.min(candidates.length, level === 6 ? 7 : 5);
      // Pre-sample fixed worlds for zero-allocation CRN!
      const crnSeed = o.seed != null ? (o.seed >>> 0)
        : ((vis.discardPile.length * 1315423 + (vis.history.length + 1) * 97531 + seat * 173 + vis.activeColor * 31) >>> 0);
      const rng = Core.seededRandom(crnSeed || 1337);
      const worlds = [];
      for (let w = 0; w < rollouts; w++) {
        worlds.push(sampleWorld(vis, seat, pool, rng));
      }
      const tStart = Date.now();
      let worldsDone = 0;
      for (let w = 0; w < worlds.length; w++) {
        if (w >= 8 && Date.now() - tStart > budgetMs) break;
        const base = worlds[w];
        for (let ci = 0; ci < kTop; ci++) {
          const cand = candidates[ci];
          const res = Core.applyAction(base, seat, cand.action);
          if (!res.ok) continue;
          cand.rolloutEv += simulatePlayout(res.state, seat, 48);
        }
        worldsDone++;
      }
      const denom = Math.max(1, worldsDone);
      for (let ci = 0; ci < candidates.length; ci++) {
        const cand = candidates[ci];
        if (ci < kTop) {
          const avg = cand.rolloutEv / denom;
          cand.rolloutEv = avg;
          const rWeight = level === 6 ? 260 : (level === 5 ? 190 : 95);
          cand.combined = cand.heuristic * 0.65 + avg * rWeight;
          cand.winPct = Math.max(2, Math.min(98, Math.round(50 + avg * 44)));
        } else {
          cand.combined = cand.heuristic * 0.65 - 20;
          cand.winPct = Math.max(2, Math.min(92, Math.round(32 + Math.max(-25, Math.min(25, cand.heuristic * 0.12)))));
        }
      }
      candidates.sort((a, b) => b.combined - a.combined);
    } else {
      for (const c of candidates) {
        c.combined = c.heuristic;
        c.winPct = Math.max(3, Math.min(97, Math.round(50 + Math.max(-42, Math.min(44, (c.heuristic - 30) * 0.25)))));
      }
    }
    return candidates;
  }

  function chooseAction(vis, level, opts) {
    const o = opts || {};
    const lvl = Math.max(1, Math.min(6, Number(level) || 3));
    const seat = o.seat != null ? o.seat : fallbackSeat(vis);
    const ranked = rankCandidates(vis, lvl, Object.assign({}, o, { seat }));
    if (ranked.length === 0) return null;

    // Controlled mistakes for L1 & L2 ONLY (never pure random illegal moves!)
    if (lvl <= 2 && ranked.length > 1) {
      const seed = o.seed != null ? (o.seed >>> 0) : ((Date.now() ^ (seat * 7919) ^ (vis.history.length * 131)) >>> 0);
      const rng = Core.seededRandom(seed || 1);
      const topScore = ranked[0].combined;
      if (topScore < 1900) {
        const poolCount = Math.min(ranked.length, lvl === 1 ? 5 : 3);
        const blunderProb = lvl === 1 ? 0.58 : 0.28;
        if (rng() < blunderProb) {
          const pickIdx = 1 + Math.floor(rng() * (poolCount - 1));
          const chosen = Object.assign({}, ranked[pickIdx].action);
          if (lvl === 1) delete chosen.callLast; // L1 often forgets to call Last Card
          return chosen;
        }
      }
    }

    const best = Object.assign({}, ranked[0].action);
    // Ensure L1 sometimes forgets pre-call; L3-L6 reliably declare Last Card!
    if (lvl === 1 && best.type === 'play' && best.callLast) {
      const r = Core.seededRandom((o.seed || 77) + vis.history.length)();
      if (r < 0.7) delete best.callLast;
    }
    return best;
  }

  // Real-time evaluation panel ("◎ Eval") strictly using visible state
  function evaluateActions(vis, opts) {
    const o = opts || {};
    const seat = o.seat != null ? o.seat : fallbackSeat(vis);
    const oppLvl = Math.max(1, Math.min(6, Number(o.opponentLevel) || 3));
    const { tracker } = buildUnseenPool(vis, seat);

    if (vis.phase === 'ended') {
      return { ended: true, winPct: vis.winner === seat ? 100 : 0, recommendations: [], bestColors: [], tracker, bluffProb: null };
    }

    const ranked = rankCandidates(vis, 6, {
      seat,
      rollouts: o.rollouts != null ? o.rollouts : 48,
      budgetMs: o.budgetMs != null ? o.budgetMs : 180
    });

    // Adjust estimated win rate gently for opponent difficulty without hiding blunders
    const oppShift = (3.5 - oppLvl) * 3.5;
    const recommendations = ranked.slice(0, 5).map((r, i) => ({
      rank: i + 1,
      action: r.action,
      reason: r.reason,
      score: Math.round(r.combined * 10) / 10,
      winPct: Math.max(2, Math.min(99, Math.round(r.winPct + oppShift)))
    }));

    // Best colors ranking (useful when holding Wild / Wild+4 or choosing starter color)
    const hand = ownHandOf(vis, seat);
    const bestColors = [0, 1, 2, 3]
      .map(c => ({ color: c, score: Math.round(scoreColorChoice(vis, seat, hand, -1, c, 6, tracker)) }))
      .sort((a, b) => b.score - a.score);

    let bluffProb = null;
    if (vis.phase === 'awaitWild4Challenge' && vis.wild4BluffInfo) {
      bluffProb = Math.round(estimateBluffProb(vis, vis.wild4BluffInfo.attacker, vis.wild4BluffInfo.prevColor, tracker) * 100);
    }

    return {
      ended: false,
      seat,
      winPct: recommendations.length ? recommendations[0].winPct : 50,
      recommendations,
      bestColors,
      bluffProb,
      tracker: {
        colorCounts: tracker.colorCounts.slice(),
        actionRemain: Object.assign({}, tracker.actionRemain),
        unseenTotal: tracker.unseenTotal
      }
    };
  }

  const api = {
    chooseAction,
    evaluateActions,
    rankCandidates,
    estimateBluffProb,
    scoreColorChoice,
    bestSwapTarget
  };

  root.ColorWildAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
