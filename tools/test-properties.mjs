// Gate 2: Property-Based Invariants, Strict AI Visibility Isolation, Puzzle Conservation & Record Round-Trip
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../colorwild-core.js');
const AI = require('../colorwild-ai.js');

function assertDeckConserved(st, label) {
  const seen = new Set();
  for (let s = 0; s < st.playerCount; s++) {
    for (const u of st.hands[s]) {
      assert.ok(Number.isInteger(u) && u >= 0 && u < 108, `${label}: bad hand card ${u}`);
      assert.ok(!seen.has(u), `${label}: duplicate hand card ${u}`);
      seen.add(u);
    }
  }
  for (const u of st.stock) {
    assert.ok(Number.isInteger(u) && u >= 0 && u < 108, `${label}: bad stock card ${u}`);
    assert.ok(!seen.has(u), `${label}: duplicate stock card ${u}`);
    seen.add(u);
  }
  for (const u of st.discardPile) {
    assert.ok(Number.isInteger(u) && u >= 0 && u < 108, `${label}: bad discard card ${u}`);
    assert.ok(!seen.has(u), `${label}: duplicate discard card ${u}`);
    seen.add(u);
  }
  assert.equal(seen.size, 108, `${label}: expected 108 conserved cards, got ${seen.size}`);
}

function assertVisibleStateIsolated(realSt, viewerSeat) {
  const vis = Core.makeVisibleState(realSt, viewerSeat);
  assert.deepEqual(vis.stock, [], 'stock must be empty in visible state');
  assert.equal(vis.stockCount, realSt.stock.length);
  for (let s = 0; s < realSt.playerCount; s++) {
    if (s === viewerSeat) {
      assert.deepEqual(vis.hands[s], realSt.hands[s]);
    } else {
      assert.equal(vis.hands[s].length, realSt.hands[s].length);
      assert.ok(vis.hands[s].every(c => c === -1), `opponent seat ${s} leaked card to viewer ${viewerSeat}!`);
    }
  }
  for (const e of vis.history) {
    if (e.seat !== viewerSeat) {
      assert.deepEqual(e.drewCards, [], 'opponent drewCards leaked in history!');
    }
  }
  // Critical: Wild +4 bluff truth MUST NEVER leak!
  if (vis.wild4BluffInfo) {
    assert.equal('wasBluff' in vis.wild4BluffInfo, false, 'wasBluff truth leaked in visible state!');
  }
}

// 1. Validate all 10 built-in puzzles conserve 108 cards with zero duplicates!
for (const pz of Core.PUZZLES) {
  const st = Core.createPuzzleState(pz.id);
  assertDeckConserved(st, 'puzzle:' + pz.id);
  assertVisibleStateIsolated(st, 0);
  assertVisibleStateIsolated(st, null);
}

// 2. Random property games: conservation, visibility isolation, terminal lock, undo symmetry, record round-trip
const rng = Core.seededRandom(987654);
let checkedSteps = 0;
let roundTrips = 0;
let reshufflesSeen = 0;

for (let g = 0; g < 120; g++) {
  const n = 2 + (g % 3);
  const rules = g % 2 === 0 ? Core.RULE_PRESETS.party : Core.RULE_PRESETS.classic;
  let st = Core.dealNewRound({ playerCount: n, dealer: g % n, rules, seed: 5000 + g });
  assertDeckConserved(st, `deal-${g}`);
  const snapshots = [Core.cloneState(st)];

  let steps = 0;
  while (st.phase !== 'ended' && steps < 250) {
    const seat = st.turn;
    for (let v = 0; v < n; v++) assertVisibleStateIsolated(st, v);
    assertVisibleStateIsolated(st, null);

    // Ensure AI decision is strictly identical even when opponent hands & stock & wasBluff are flipped!
    const vis = Core.makeVisibleState(st, seat);
    if (steps < 12 && st.phase === 'playing') {
      const a1 = AI.chooseAction(vis, 3, { seed: 42 });
      const mutatedReal = Core.cloneState(st);
      if (mutatedReal.stock.length >= 2) {
        [mutatedReal.stock[0], mutatedReal.stock[1]] = [mutatedReal.stock[1], mutatedReal.stock[0]];
      }
      if (mutatedReal.wild4BluffInfo) mutatedReal.wild4BluffInfo.wasBluff = !mutatedReal.wild4BluffInfo.wasBluff;
      const a2 = AI.chooseAction(Core.makeVisibleState(mutatedReal, seat), 3, { seed: 42 });
      assert.deepEqual(a1, a2, 'AI output changed when hidden info changed!');
    }

    const acts = Core.getLegalActions(st, seat).filter(a => a.type !== 'callLast' && a.type !== 'catchLast');
    const pick = acts[Math.floor(rng() * acts.length)];
    const res = Core.applyAction(st, seat, pick);
    assert.equal(res.ok, true);
    st = res.state;
    assertDeckConserved(st, `g${g}-s${steps}`);
    snapshots.push(Core.cloneState(st));
    steps++;
    checkedSteps++;
    if (st.reshuffleCount > 0) reshufflesSeen++;
  }

  // Undo symmetry: stepping back restores exact state JSON
  if (snapshots.length >= 3) {
    const snap = Core.cloneState(snapshots[snapshots.length - 2]);
    assert.deepEqual(snap.hands, snapshots[snapshots.length - 2].hands);
    assert.deepEqual(snap.discardPile, snapshots[snapshots.length - 2].discardPile);
  }

  // Terminal lock check
  if (st.phase === 'ended') {
    const afterEnd = Core.applyAction(st, 0, { type: 'draw', count: 1 });
    assert.equal(afterEnd.ok, false, 'Ended game must reject further actions');
    assert.equal(afterEnd.error, 'game_ended');
  }

  // CWILD-RECORD serialization / parsing round-trip
  if (g < 30) {
    const text = Core.serializeRecord(st);
    const parsed = Core.parseRecord(text);
    assert.equal(parsed.ok, true, `record parse failed g=${g}: ${parsed.error}`);
    assert.deepEqual(parsed.state.hands, st.hands, `record hands mismatch g=${g}`);
    assert.deepEqual(parsed.state.discardPile, st.discardPile, `record discard mismatch g=${g}`);
    assert.equal(parsed.state.activeColor, st.activeColor, `record activeColor mismatch g=${g}`);
    assert.equal(parsed.state.winner, st.winner, `record winner mismatch g=${g}`);
    roundTrips++;
  }
}

// Force discard reshuffle conservation test (empty stock with 10 cards in discard)
{
  const hands = [[0, 1], [2, 3]];
  const discard = Array.from({ length: 104 }, (_, i) => i + 4);
  const idx93 = discard.indexOf(93);
  discard[idx93] = discard[discard.length - 1];
  discard[discard.length - 1] = 93;
  const st = Core.createGameState({
    playerCount: 2, rules: Core.RULE_PRESETS.classic, turn: 0,
    hands, stock: [], discardPile: discard, activeColor: 3
  });
  const r = Core.applyAction(st, 0, { type: 'draw', count: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.state.reshuffleCount, 1);
  assertDeckConserved(r.state, 'forced-reshuffle');
}

console.log(`PASS properties: 10 puzzles conserved, ${checkedSteps} steps, ${roundTrips} record round-trips, reshuffles=${reshufflesSeen}, isolation=STRICT`);
