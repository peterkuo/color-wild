// Gate 1: Independent Reference Model Differential Testing for Color Wild (108-card engine)
// Does NOT share rule logic with colorwild-core.js. Verifies all 7 variants & 108-card bijection.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../colorwild-core.js');
const CC = require('../color-cards.js');

// Independent 108-card specification table
function refCard(uid) {
  if (uid >= 100 && uid <= 103) return { color: 4, kind: 'wild', pts: 50, wild: true };
  if (uid >= 104 && uid <= 107) return { color: 4, kind: 'wild4', pts: 50, wild: true };
  const color = Math.floor(uid / 25);
  const off = uid % 25;
  if (off === 0) return { color, kind: '0', pts: 0, wild: false };
  if (off >= 1 && off <= 18) {
    const n = Math.floor((off - 1) / 2) + 1;
    return { color, kind: String(n), pts: n, wild: false };
  }
  if (off === 19 || off === 20) return { color, kind: 'skip', pts: 20, wild: false };
  if (off === 21 || off === 22) return { color, kind: 'reverse', pts: 20, wild: false };
  return { color, kind: 'draw2', pts: 20, wild: false };
}

function refPoints(hand) {
  return hand.reduce((acc, u) => acc + refCard(u).pts, 0);
}

function refPlayable(st, uid) {
  if (st.phase !== 'playing') return false;
  const c = refCard(uid);
  const top = st.discardPile[st.discardPile.length - 1];
  const t = refCard(top);
  if (st.pendingDraw > 0) {
    if (st.rules.stackRule === 'off') return false;
    if (st.pendingType === 'draw2') return c.kind === 'draw2' || (st.rules.stackRule === 'all' && c.kind === 'wild4');
    if (st.pendingType === 'wild4') return st.rules.stackRule === 'all' && c.kind === 'wild4';
    return false;
  }
  if (c.wild) return true;
  if (c.color === st.activeColor) return true;
  return !t.wild && c.kind === t.kind;
}

// 1. Verify exact 108-card table bijection & point values
const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
for (let uid = 0; uid < 108; uid++) {
  const ref = refCard(uid);
  const got = CC.cardInfo(uid);
  assert.equal(got.color, ref.color, `color mismatch uid=${uid}`);
  assert.equal(got.kind, ref.kind, `kind mismatch uid=${uid}`);
  assert.equal(got.points, ref.pts, `points mismatch uid=${uid}`);
  assert.equal(Core.cardPoints(uid), ref.pts, `core points mismatch uid=${uid}`);
  assert.equal(Core.isWild(uid), ref.wild, `isWild mismatch uid=${uid}`);
  counts[ref.color]++;
}
assert.deepEqual(counts, { 0: 25, 1: 25, 2: 25, 3: 25, 4: 8 });

// 2. Targeted differential checks across ALL 7 variants
// 2a. Stacking rules ('off' vs 'plus2' vs 'all')
for (const stackRule of ['off', 'plus2', 'all']) {
  const r2 = 23, y2 = 48, w4 = 104;
  const st = Core.createGameState({
    playerCount: 4, rules: { stackRule }, hands: [[y2, w4, 1], [2], [3], [4]],
    stock: [5, 6, 7, 8], discardPile: [r2], activeColor: 0, pendingDraw: 2, pendingType: 'draw2'
  });
  assert.equal(Core.isCardPlayable(st, y2), refPlayable(st, y2));
  assert.equal(Core.isCardPlayable(st, w4), refPlayable(st, w4));
  assert.equal(Core.isCardPlayable(st, 1), false);
}

// 2b. Wild +4 Challenge (bluff caught -> attacker +4, keep turn; legal -> challenger +6, skip turn)
{
  const stBluff = Core.createGameState({
    playerCount: 3, rules: { challengeWild4: true }, phase: 'awaitWild4Challenge',
    turn: 1, activeColor: 2, pendingDraw: 4, pendingType: 'wild4',
    hands: [[0, 10], [25, 26], [50, 51]], stock: [1, 2, 3, 4, 5, 6, 7, 8, 9, 11],
    discardPile: [5, 104], wild4BluffInfo: { attacker: 0, victim: 1, prevColor: 0, chosenColor: 2, wasBluff: true }
  });
  const resW = Core.applyAction(stBluff, 1, { type: 'challengeWild4' });
  assert.equal(resW.ok, true);
  assert.equal(resW.state.hands[0].length, 6, 'Bluffing attacker must draw 4');
  assert.equal(resW.state.hands[1].length, 2, 'Successful challenger draws 0');
  assert.equal(resW.state.turn, 1, 'Successful challenger keeps turn');

  const stLegal = Core.createGameState({
    playerCount: 3, rules: { challengeWild4: true }, phase: 'awaitWild4Challenge',
    turn: 1, activeColor: 2, pendingDraw: 4, pendingType: 'wild4',
    hands: [[27, 28], [25, 26], [50, 51]], stock: [1, 2, 3, 4, 5, 6, 7, 8, 9, 11],
    discardPile: [5, 104], wild4BluffInfo: { attacker: 0, victim: 1, prevColor: 0, chosenColor: 2, wasBluff: false }
  });
  const resL = Core.applyAction(stLegal, 1, { type: 'challengeWild4' });
  assert.equal(resL.ok, true);
  assert.equal(resL.state.hands[1].length, 8, 'Failed challenger must draw 6');
  assert.equal(resL.state.turn, 2, 'Failed challenger is skipped');
}

// 2c. 7-0 Rule (7 swap hands, 0 rotate all hands)
{
  const red7 = 13; // off 13 = (12/2)+1 = 7
  const red0 = 0;
  const st7 = Core.createGameState({
    playerCount: 3, rules: { sevenZero: true }, turn: 0, direction: 1,
    hands: [[red7, 1, 2], [25, 26], [50, 51, 52, 53]], stock: [10], discardPile: [3], activeColor: 0
  });
  const r1 = Core.applyAction(st7, 0, { type: 'play', card: red7 });
  assert.equal(r1.ok, true);
  assert.equal(r1.state.phase, 'awaitSwapTarget');
  const r2 = Core.applyAction(r1.state, 0, { type: 'chooseSwapTarget', target: 1 });
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.state.hands[0], [25, 26]);
  assert.deepEqual(r2.state.hands[1], [1, 2]);

  const st0 = Core.createGameState({
    playerCount: 3, rules: { sevenZero: true }, turn: 0, direction: 1,
    hands: [[red0, 1], [25, 26], [50]], stock: [10], discardPile: [3], activeColor: 0
  });
  const r0 = Core.applyAction(st0, 0, { type: 'play', card: red0 });
  assert.equal(r0.ok, true);
  assert.deepEqual(r0.state.hands[0], [50]);
  assert.deepEqual(r0.state.hands[1], [1]);
  assert.deepEqual(r0.state.hands[2], [25, 26]);
}

// 2d. Jump-In (exact same color & kind)
{
  const stJ = Core.createGameState({
    playerCount: 3, rules: { jumpIn: true }, turn: 1, direction: 1,
    hands: [[9, 10], [25, 26], [50, 51]], stock: [15], discardPile: [10], activeColor: 0
  });
  // uid 9 and 10 are both Red 5!
  assert.equal(Core.canJumpInCard(stJ, 0, 9), true);
  assert.equal(Core.canJumpInCard(stJ, 1, 25), false);
  const rj = Core.applyAction(stJ, 0, { type: 'jumpIn', card: 9 });
  assert.equal(rj.ok, true);
  assert.equal(rj.state.turn, 1);
  assert.equal(rj.state.hands[0].length, 1);
}

// 2e. Last Card! call & catch (+2 penalty)
{
  const stLC = Core.createGameState({
    playerCount: 3, rules: { lastCardRule: true }, turn: 0, direction: 1,
    hands: [[1, 2], [25, 26], [50, 51]], stock: [15, 16, 17], discardPile: [3], activeColor: 0
  });
  const playNoCall = Core.applyAction(stLC, 0, { type: 'play', card: 1 });
  assert.equal(playNoCall.state.lastCardSafe[0], false);
  const caught = Core.applyAction(playNoCall.state, 1, { type: 'catchLast', target: 0 });
  assert.equal(caught.ok, true);
  assert.equal(caught.state.hands[0].length, 3, 'Uncalled player caught must draw 2');

  const safePlay = Core.applyAction(stLC, 0, { type: 'play', card: 1, callLast: true });
  assert.equal(safePlay.state.lastCardSafe[0], true);
  const failCatch = Core.applyAction(safePlay.state, 1, { type: 'catchLast', target: 0 });
  assert.equal(failCatch.ok, false, 'Cannot catch player who called Last Card');
}

// 2f. 2P Reverse acts as Skip (returns turn to self)
{
  const rev = 21; // Red reverse
  const st2 = Core.createGameState({
    playerCount: 2, rules: Core.RULE_PRESETS.classic, turn: 0, direction: 1,
    hands: [[rev, 1], [25, 26]], stock: [10], discardPile: [3], activeColor: 0
  });
  const rr = Core.applyAction(st2, 0, { type: 'play', card: rev });
  assert.equal(rr.ok, true);
  assert.equal(rr.state.direction, -1);
  assert.equal(rr.state.turn, 0, '2P Reverse must bounce turn back to sender');
}

// 2g. Action draw2 (+2 pendingDraw) and skip (skips next seat)
{
  const redDraw2 = 23; // Red +2
  const stD2 = Core.createGameState({
    playerCount: 4, rules: Core.RULE_PRESETS.classic, turn: 0, direction: 1,
    hands: [[redDraw2, 1], [25, 26], [50, 51], [75, 76]], stock: [10, 11, 12, 13], discardPile: [3], activeColor: 0
  });
  const rd = Core.applyAction(stD2, 0, { type: 'play', card: redDraw2 });
  assert.equal(rd.ok, true);
  assert.equal(rd.state.pendingDraw, 2, 'draw2 must increment pendingDraw by 2');
  assert.equal(rd.state.pendingType, 'draw2');
  assert.equal(rd.state.turn, 1);

  const redSkip = 19; // Red Skip
  const stSk = Core.createGameState({
    playerCount: 4, rules: Core.RULE_PRESETS.classic, turn: 0, direction: 1,
    hands: [[redSkip, 1], [25, 26], [50, 51], [75, 76]], stock: [10, 11], discardPile: [3], activeColor: 0
  });
  const rs = Core.applyAction(stSk, 0, { type: 'play', card: redSkip });
  assert.equal(rs.ok, true);
  assert.equal(rs.state.turn, 2, 'skip must jump over seat 1 to seat 2');
}

// 2h. Random differential fuzz across 500 games covering all presets & 2-4 players
const rng = Core.seededRandom(20261225);
const presets = [Core.RULE_PRESETS.classic, Core.RULE_PRESETS.party, Core.RULE_PRESETS.tournament500];
let totalSteps = 0;
let finished = 0;

for (let g = 0; g < 500; g++) {
  const n = 2 + (g % 3);
  const rules = presets[g % presets.length];
  let st = Core.dealNewRound({ playerCount: n, dealer: g % n, rules, seed: 10000 + g });
  let steps = 0;
  while (st.phase !== 'ended' && steps < 400) {
    const seat = st.turn;
    // Cross-check playable cards against independent reference model
    if (st.phase === 'playing') {
      for (const uid of st.hands[seat]) {
        assert.equal(Core.isCardPlayable(st, uid), refPlayable(st, uid), `diff playable g=${g} s=${steps} u=${uid}`);
      }
    }
    const acts = Core.getLegalActions(st, seat).filter(a => a.type !== 'callLast' && a.type !== 'catchLast');
    assert.ok(acts.length > 0, `no legal actions g=${g} s=${steps}`);
    const pick = acts[Math.floor(rng() * acts.length)];
    const res = Core.applyAction(st, seat, pick);
    assert.equal(res.ok, true, `apply failed g=${g} s=${steps}: ${res.error}`);
    st = res.state;
    steps++;
    totalSteps++;
  }
  if (st.phase === 'ended') {
    finished++;
    // Verify scoring independently!
    if (st.endReason === 'empty_hand') {
      let expected = 0;
      for (let s = 0; s < n; s++) if (s !== st.winner) expected += refPoints(st.hands[s]);
      assert.equal(st.roundPoints, expected, `score mismatch g=${g}`);
      assert.equal(st.roundDeltas[st.winner], expected);
    }
    if (rules.targetScore === 500) {
      const has500 = st.matchScores.some(v => v >= 500);
      assert.equal(st.matchWinner != null, has500);
    }
  }
}

console.log(`PASS differential: 108-card bijection OK, 7 variants OK, 500 games (${finished} ended, ${totalSteps} steps)`);
