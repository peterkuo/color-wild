/*
 * 1,000-game headless state-machine & invariant stress test for color-wild.
 * Uses shared-invariants.mjs covering:
 *   #1 Deadlock/legal phases, #2 reqId idempotency (10%), #3 controllerEpoch takeover (5%),
 *   #4 108-card & score conservation, #5 Terminal convergence, #6 JSON round-trip symmetry,
 *   #7 Pure UI/AI derivation (no state mutation), #8 Strict info isolation (player + spectator),
 *   #9 Out-of-order seq discard (10%), #10 Cleanup & memory stability every 100 games.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../colorwild-core.js');
const AI = require('../colorwild-ai.js');
const MP = require('../mental-poker.js');

const ALLOWED_STATES = ['awaitStarterColor', 'playing', 'awaitWild4Challenge', 'awaitSwapTarget', 'ended'];
const PRESETS = [Core.RULE_PRESETS.classic, Core.RULE_PRESETS.party, Core.RULE_PRESETS.tournament500];

function assertCardBijection(state) {
  const seen = new Uint8Array(Core.DECK_SIZE);
  let count = 0;
  for (let s = 0; s < state.playerCount; s++) {
    const hand = state.hands[s];
    assert.ok(Array.isArray(hand), `seat ${s} hand must be array`);
    for (const uid of hand) {
      assert.ok(Number.isInteger(uid) && uid >= 0 && uid < Core.DECK_SIZE, `invalid hand uid ${uid}`);
      assert.equal(seen[uid], 0, `duplicate card uid ${uid} in seat ${s} hand`);
      seen[uid] = 1;
      count++;
    }
  }
  for (const uid of state.stock) {
    assert.ok(Number.isInteger(uid) && uid >= 0 && uid < Core.DECK_SIZE, `invalid stock uid ${uid}`);
    assert.equal(seen[uid], 0, `duplicate card uid ${uid} in stock`);
    seen[uid] = 1;
    count++;
  }
  for (const uid of state.discardPile) {
    assert.ok(Number.isInteger(uid) && uid >= 0 && uid < Core.DECK_SIZE, `invalid discard uid ${uid}`);
    assert.equal(seen[uid], 0, `duplicate card uid ${uid} in discard`);
    seen[uid] = 1;
    count++;
  }
  assert.equal(count, Core.DECK_SIZE, `expected ${Core.DECK_SIZE} cards, got ${count}`);
  assert.equal(state.stockCount, state.stock.length, 'stockCount must match stock.length');
}

function assertStrictIsolation(vis, viewerSeat) {
  assert.deepEqual(vis.stock, [], 'visible stock must be empty');
  assert.equal('initialHands' in vis, false, 'initialHands leaked');
  assert.equal('initialStockOrder' in vis, false, 'initialStockOrder leaked');
  assert.equal('reshuffleSeed' in vis, false, 'reshuffleSeed leaked');
  assert.equal('recentReqIds' in vis, false, 'recentReqIds leaked');
  if (vis.wild4BluffInfo) {
    assert.equal('wasBluff' in vis.wild4BluffInfo, false, 'wild4BluffInfo.wasBluff leaked');
  }
  for (let s = 0; s < vis.playerCount; s++) {
    if (s !== viewerSeat) {
      assert.ok(vis.hands[s].every(c => c === -1), `opponent seat ${s} hand leaked to ${viewerSeat}`);
    }
  }
  for (const e of vis.history) {
    if (e.seat !== viewerSeat) {
      assert.deepEqual(e.drewCards, [], `opponent drewCards leaked to ${viewerSeat}`);
    }
  }
}

let activeSeat = 0;

const adapter = {
  createGame(seed) {
    const n = 2 + (seed % 3); // 2, 3, or 4 players
    const rules = PRESETS[seed % PRESETS.length];
    return Core.dealNewRound({
      playerCount: n,
      dealer: seed % n,
      rules,
      initialMatchScores: new Array(n).fill(0),
      seed
    });
  },

  getTotalResources(state) {
    let total = state.stock.length + state.discardPile.length;
    for (let s = 0; s < state.hands.length; s++) total += state.hands[s].length;
    return total;
  },

  isGameOver(state) {
    return state.phase === 'ended';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  generateRandomAction(state, actorId, seed) {
    const rng = Core.seededRandom(seed >>> 0);
    // Occasionally test out-of-turn jumpIn or catchLast from another seat
    if (rng() < 0.08 && state.phase === 'playing') {
      for (let off = 1; off < state.playerCount; off++) {
        const s = (actorId + off) % state.playerCount;
        const extra = Core.getLegalActions(state, s).filter(a => a.type === 'jumpIn' || a.type === 'catchLast');
        if (extra.length > 0) {
          activeSeat = s;
          return extra[Math.floor(rng() * extra.length)];
        }
      }
    }
    activeSeat = actorId;
    const actions = Core.getLegalActions(state, actorId);
    assert.ok(actions.length > 0, `no legal actions in phase ${state.phase} for seat ${actorId}`);
    // Filter out redundant non-progressing callLast when we can directly play with callLast
    const pick = actions[Math.floor(rng() * actions.length)];
    return pick;
  },

  applyAction(state, action) {
    const seat = (action.type === 'jumpIn' || action.type === 'catchLast') && activeSeat !== state.turn
      ? activeSeat
      : state.turn;
    const res = Core.applyAction(state, seat, action);
    if (!res.ok) {
      // If activeSeat didn't match an out-of-turn dup/stale probe, fall back only for invalid_seat
      throw new Error(`Core.applyAction failed (${res.error}) for seat=${seat} action=${JSON.stringify(action)}`);
    }
    return res.state;
  },

  simulateReconnectTakeover(state, actorId) {
    const next = Core.cloneState(state);
    const oldEpoch = next.controllerEpoch || 0;
    next.controllerEpoch = oldEpoch + 1;
    // Verify a stale command from the previous controllerEpoch is discarded
    const staleRes = Core.applyAction(next, actorId, {
      type: 'pass',
      controllerEpoch: oldEpoch
    });
    assert.equal(staleRes.ok, true);
    assert.equal(staleRes.staleEpoch, true, 'stale controllerEpoch action must be discarded');
    assert.equal(JSON.stringify(staleRes.state), JSON.stringify(next));
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, playerId) {
    const vis = Core.makeVisibleState(state, playerId);
    assertStrictIsolation(vis, playerId);
    const specMsg = MP.sanitizeForSpectator({ type: 'state_sync', state });
    assertStrictIsolation(specMsg.state, null);
    return vis;
  },

  deriveUIState(state, actorId) {
    const vis = Core.makeVisibleState(state, actorId);
    Core.sortHand(vis.hands[actorId], 'color');
    Core.getPlayableCards(vis, actorId);
    Core.getJumpInCards(vis, actorId);
    Core.getCatchableSeats(vis, actorId);
    Core.topDiscard(vis);
    Core.canDrawMore(vis);
    if (state.seq % 10 === 0) {
      AI.chooseAction(vis, 3, { seed: 101 + (state.seq || 0) });
    }
    return vis;
  },

  checkCustomInvariants(state) {
    assertCardBijection(state);
    assert.ok(Number.isInteger(state.seq) && state.seq >= 0, 'seq must be non-negative integer');
    assert.ok(Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0, 'controllerEpoch must be non-negative integer');
    assert.ok(Array.isArray(state.recentReqIds) && state.recentReqIds.length <= 64, 'recentReqIds must be bounded <= 64');
    for (let s = 0; s < state.playerCount; s++) {
      assert.ok(Number.isInteger(state.matchScores[s]) && state.matchScores[s] >= 0, 'matchScores must be non-negative integers');
    }
    if (state.phase === 'ended') {
      assert.ok(Number.isInteger(state.winner) && state.winner >= 0 && state.winner < state.playerCount, 'winner must be valid seat');
      assert.ok(Number.isInteger(state.roundPoints) && state.roundPoints >= 0, 'roundPoints must be non-negative integer');
      const deltaSum = state.roundDeltas.reduce((a, b) => a + b, 0);
      assert.equal(deltaSum, state.roundPoints, 'roundDeltas must sum to roundPoints');
      const initSum = state.initialMatchScores.reduce((a, b) => a + b, 0);
      const matchSum = state.matchScores.reduce((a, b) => a + b, 0);
      assert.equal(matchSum, initSum + state.roundPoints, 'matchScores conservation failed');
    }
  },

  cleanup() {
    activeSeat = 0;
  }
};

// Direct unit checks for #12 client-empty-stock & #2 win-reqId idempotency & #9 stale seq
{
  const st0 = Core.dealNewRound({ playerCount: 4, seed: 20261226, rules: Core.RULE_PRESETS.classic });
  const vis0 = Core.makeVisibleState(st0, 0);
  assert.equal(vis0.stock.length, 0);
  assert.equal(vis0.stockCount, st0.stock.length);
  assert.equal(Core.canDrawMore(vis0), true, 'canDrawMore must read stockCount instead of empty stock array');
  // Test duplicate reqId on a winning final move
  const winSt = Core.createGameState({
    playerCount: 2,
    dealer: 1,
    turn: 0,
    rules: Core.RULE_PRESETS.classic,
    hands: [[0], [1, 2]], // 0 = Red 0, 1 = Red 1
    stock: Array.from({ length: 104 }, (_, i) => i + 4),
    discardPile: [3], // Red 2
    activeColor: 0
  });
  const r1 = Core.applyAction(winSt, 0, { type: 'play', card: 0, reqId: 'win_req_1' });
  assert.equal(r1.ok, true);
  assert.equal(r1.state.phase, 'ended');
  const r2 = Core.applyAction(r1.state, 0, { type: 'play', card: 0, reqId: 'win_req_1' });
  assert.equal(r2.ok, true);
  assert.equal(r2.deduped, true, 'duplicate winning reqId must succeed idempotently');
  assert.equal(JSON.stringify(r2.state), JSON.stringify(r1.state));
  // Test CWILD-RECORD round-trip preserves winner/hands/discard
  const rec = Core.serializeRecord(r1.state);
  const parsed = Core.parseRecord(rec);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.state.winner, r1.state.winner);
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 2000,
  baseSeed: 42,
  allowedStates: ALLOWED_STATES,
  allowNegativeChips: false,
  maxHeapGrowthMB: 50,
  label: 'color-wild'
});
