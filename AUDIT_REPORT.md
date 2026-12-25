# Color Wild (`color-wild`) — Quality Audit Report (`v001`)

Date: 2026-12-25
Scope: 108-card original color-and-action shedding card game (`uid 0..107`), zero third-party trademarks, pure inline SVG cards with colorblind geometric glyphs (`● ▲ ■ ◆`), 2–4 player flexible Human/AI mix, 257-bit SRA Mental Poker P2P (Mode A + Mode B + discard reshuffle proof), 7 full rule variants, Lv.1–6 zero-cheat CRN AI + `◎ Eval`, 10 endgame puzzles, `CWILD-RECORD` export/import, 18 languages, and self-contained `offline.html`.

## Summary of All 6 Quality Gates

| Gate | Script | Result | Key Metrics |
| --- | --- | --- | --- |
| 1. Independent Reference Model Differential | `node tools/test-differential.mjs` | **PASS** | 108-card bijection OK, all 7 rule variants verified (`stackRule`, `sevenZero`, `drawRule`, `jumpIn`, `lastCardRule`, `challengeWild4`, `targetScore: 500`), 500 random games (485 ended, 51,434 steps) |
| 2. Property-Based Invariants & Isolation | `node tools/test-properties.mjs` | **PASS** | 10/10 puzzles conserved (108 unique UIDs), 12,179 steps, 1,604 discard reshuffles conserved, 30 `CWILD-RECORD` round-trips exact, terminal lock verified, AI visibility isolation STRICT (0 opponent card leaks, 0 `stock` leaks, 0 `wasBluff` leaks) |
| 3. AI Calibration & Tactical Suite | `node tools/calibrate-levels.mjs --deals 100` | **PASS** | 2 Hi + 2 Lo Duplicate seat-swap (200 games/pair): L2>L1 **68.0%** (+17.57), L3>L2 **67.5%** (+16.61), L4>L3 **51.0%** (-0.38), L5>L4 **52.5%** (+4.26), L6>L5 **50.5%** (+1.43); P95: L1 `0.03ms`, L2 `0.02ms`, L3 `0.03ms`, L4 `1.71ms`, L5 `5.27ms`, L6 `12.06ms`; `illegal=0`, `missedTactics=0` (10/10 × L4–L6), `jitter=0` |
| 4. Targeted Mutation Testing | `node tools/test-mutation.mjs` | **PASS** | **12/12 KILLED (0 survived)** across core playability, stacking, draw2, skip, reverse, 2P reverse, Wild +4 challenge bluff/legal penalties, Last Card catch penalty, opponent hand leak, and `wasBluff` leak |
| 5. P2P & 108-Card SRA Adversarial | `node tools/test-crypto-p2p.mjs` | **PASS** | 4p-108 Mode A (7 cards) + Mode B private/public draw (`923ms`), discard reshuffle re-encryption proof verified, **6/6** tampering vectors rejected, spectator sanitization blocks private keys/hands/`wasBluff`, voluntary key handover OK, prefix `taione-cwild-` |
| 6. Static Verify, Lint & Real Edge CDP E2E | `node --test tools/verify.mjs` + `stability-lint.mjs --strict` + `node tools/test-e2e-edge.mjs` | **PASS** | `verify.mjs`: **16/16 PASS**; `stability-lint --strict`: **0 error(s), 0 warn(s)**; Edge CDP E2E: desktop `1280×800` dual-pane, mobile `390×844` 3-tab (`0px` overflow), QR `<svg>` rendered, 10 puzzles, Pass & Play anti-peek curtain, `de`/`ar` RTL (`0px` overflow), dual-tab SRA P2P sync, `file:// offline.html` real open, corrupt storage recovery, Button Liveness Audit OK, **0 console/page errors** |

## Defects Found & Fixed During Audit

1. **`CWILD-RECORD` missing `reshuffleSeed`** (`colorwild-core.js`): Replaying a game after discard pile reshuffle diverged (`move_165_cannot_pass`). Fixed by persisting and restoring `reshuffleSeed`.
2. **`canDrawMore(vis)` checked `vis.stock.length` instead of `vis.stockCount`** (`colorwild-core.js`): In AI's isolated visible state where `stock` is `[]`, opening turns with no playable card misclassified deck as empty. Fixed to prioritize `stockCount`.
3. **Differential coverage gap for `draw2` and `skip`** (`tools/test-differential.mjs`): Initial mutation run caught 2 surviving mutants (`M04`, `M05`). Added explicit independent assertions; mutation score reached **12/12 KILLED**.
4. **CRN rollout performance bottleneck** (`colorwild-ai.js`): Replaced full `Core.applyAction` inside playouts with lightweight `cloneSimState` + `simApply` (zero `history` array cloning), bringing L6 P95 latency down to `12.06ms`.
5. **Clipboard warning** (`app.js`): Converted `.then(ok, fallback)` to `.then(ok).catch(fallback)` so `stability-lint --strict` reports `0 error(s), 0 warn(s)`.

## Notes & Remaining Non-Blocking Checks

- Real-device testing on physical iPhone/iPad Safari & Android Chrome (PWA install, home screen safe areas, touch ergonomics) and cross-network WebRTC NAT traversal remain pending human device verification.
- Pure casual entertainment only (virtual points, zero real money or gambling).
