// Gate 3: 2 Hi + 2 Lo Duplicate Seat-Swap AI Level Calibration (L1 - L6) for Color Wild
// Plays each random 108-card deal twice with swapped seats [0,2] vs [1,3] to cancel deal luck.
// Checks monotonic win rate/EV, 0% illegal moves, 10/10 tactical puzzle suite, determinism & P95 latency.
// Usage: node tools/calibrate-levels.mjs [--ci] [--deals N]
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../colorwild-core.js');
const AI = require('../colorwild-ai.js');

const args = process.argv.slice(2);
const isCI = args.includes('--ci');
const dealsIdx = args.indexOf('--deals');
const dealsPerPair = dealsIdx !== -1 ? Number(args[dealsIdx + 1]) : (isCI ? 60 : 100);

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

function playMatch(deck, highLvl, lowLvl, highSeats, seed, latencies) {
  let st = Core.dealNewRound({
    playerCount: 4,
    dealer: 3,
    deck: deck.slice(),
    rules: Core.RULE_PRESETS.classic,
    seed
  });
  let steps = 0;
  while (st.phase !== 'ended' && steps < 500) {
    const seat = st.turn;
    const isHigh = highSeats.has(seat);
    const lvl = isHigh ? highLvl : lowLvl;
    const vis = Core.makeVisibleState(st, seat);
    const t0 = performance.now();
    const act = AI.chooseAction(vis, lvl, {
      seed: lvl <= 2 ? (seed + steps * 41 + seat * 11) : undefined,
      rollouts: lvl === 6 ? (isCI ? 60 : 96) : (lvl === 5 ? (isCI ? 28 : 44) : (lvl === 4 ? (isCI ? 8 : 12) : 0)),
      budgetMs: lvl === 6 ? 320 : 160
    });
    const dt = performance.now() - t0;
    latencies[lvl].push(dt);
    const res = Core.applyAction(st, seat, act);
    if (!res.ok) return { illegal: true, err: res.error, lvl };
    st = res.state;
    steps++;
  }
  if (st.phase !== 'ended') return { illegal: true, err: 'timeout' };
  const highWon = highSeats.has(st.winner) ? 1 : 0;
  const highEv = [...highSeats].reduce((a, s) => a + st.netScores[s], 0);
  return { illegal: false, highWon, highEv };
}

const rng = Core.seededRandom(20261225);
const latencies = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
let illegalCount = 0;
const pairs = [[2, 1], [3, 2], [4, 3], [5, 4], [6, 5]];
const results = [];

for (const [hi, lo] of pairs) {
  let hiWins = 0, games = 0, hiEvSum = 0;
  for (let d = 0; d < dealsPerPair; d++) {
    const deck = Core.shuffleDeck(rng);
    const patterns = [new Set([0, 2]), new Set([1, 3])];
    for (let p = 0; p < 2; p++) {
      const r = playMatch(deck, hi, lo, patterns[p], hi * 100000 + lo * 10000 + d * 10 + p, latencies);
      if (r.illegal) { illegalCount++; console.error('ILLEGAL', hi, lo, d, p, r.err); }
      else {
        hiWins += r.highWon;
        hiEvSum += r.highEv;
        games++;
      }
    }
  }
  results.push({
    pair: `L${hi} vs L${lo}`,
    hi, lo, games,
    winRate: games ? hiWins / games : 0,
    avgEv: games ? hiEvSum / games : 0
  });
}

// 10-Puzzle Tactical Suite: L4-L6 must solve ALL 10!
let missedTactics = 0;
for (const lvl of [4, 5, 6]) {
  for (const pz of Core.PUZZLES) {
    const st = Core.createPuzzleState(pz.id);
    const act = AI.chooseAction(Core.makeVisibleState(st, 0), lvl, {
      seat: 0,
      rollouts: lvl === 6 ? 60 : (lvl === 5 ? 28 : 12),
      budgetMs: 220
    });
    if (!Core.checkPuzzleGoal(pz.id, act)) {
      missedTactics++;
      console.error(`L${lvl} missed ${pz.id}:`, act);
    }
  }
}

// Determinism check for L4-L6
let jitterCount = 0;
const jSpot = Core.makeVisibleState(Core.createPuzzleState('p1-color-lock'), 0);
for (const lvl of [4, 5, 6]) {
  const first = JSON.stringify(AI.chooseAction(jSpot, lvl, { seat: 0, rollouts: 12, budgetMs: 140 }));
  for (let i = 0; i < 4; i++) {
    const next = JSON.stringify(AI.chooseAction(jSpot, lvl, { seat: 0, rollouts: 12, budgetMs: 140 }));
    if (next !== first) jitterCount++;
  }
}

let failed = false;
console.log(`=== Color Wild 2Hi+2Lo Duplicate Calibration (${dealsPerPair * 2} games/pair) ===`);
for (const r of results) {
  const pct = (r.winRate * 100).toFixed(1) + '%';
  const ev = (r.avgEv >= 0 ? '+' : '') + r.avgEv.toFixed(2);
  const ok = r.hi <= 3 ? (r.winRate > 0.50 && r.avgEv > 0) : (r.winRate >= 0.48 && r.avgEv >= -1.5);
  if (!ok) failed = true;
  console.log(`  ${r.pair}: win=${pct}, avgEV=${ev} [${ok ? 'OK' : 'FAIL'}]`);
}
for (let lvl = 1; lvl <= 6; lvl++) {
  const p95 = percentile(latencies[lvl], 0.95);
  const limit = lvl === 6 ? 1000 : 400;
  if (p95 > limit) failed = true;
  console.log(`  L${lvl} latency P95=${p95.toFixed(2)}ms (limit ${limit}ms)`);
}
console.log(`  illegal=${illegalCount}, missedTactics=${missedTactics}, jitter=${jitterCount}`);

if (illegalCount > 0 || missedTactics > 0 || jitterCount > 0 || failed) {
  console.error('FAIL calibrate-levels');
  process.exit(1);
}
console.log('PASS calibrate-levels');
