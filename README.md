# Color Wild

Original 108-card color-and-action shedding card game built as a zero-dependency, offline-first static Web App.

## Features

- **108-card original geometric SVG deck** (`uid 0..107`): Crimson (●), Amber (▲), Emerald (■), Cobalt (◆) — one `0`, two each of `1–9`, Skip, Reverse, and `+2`, plus four Wild and four Wild `+4` prism cards. Toggle **colorblind geometric markers** anytime.
- **2–4 players flexible mix**: Play Solo vs AI, Pass & Play (with fullscreen anti-peek handover curtain), or Online WebRTC P2P rooms (4-character room code + QR + up to 8 read-only spectators).
- **Host-coordinated P2P with SRA verification**: Online rooms use authoritative host action arbitration with per-seat visible-state isolation (`makeVisibleState`), plus 257-bit SRA shuffle & discard-reshuffle proofs verified after each round.
- **Full rule variants** (synced into game records, share links, puzzles, and P2P rooms):
  1. `+2 / +4` stacking (Off / `+2` only / Both `+2` and `+4`)
  2. `7-0` Rule (7 swaps hand, 0 rotates all hands)
  3. Empty-play draw rule (Draw 1 vs Draw until playable)
  4. Jump-In (exact same color & kind intercept)
  5. Last Card declaration (`Last Card!` button & `+2` catch penalty)
  6. Wild `+4` challenge (bluff check: attacker draws 4 if bluffing, challenger draws 6 if legal)
  7. Single Round vs 500-point cumulative match
- **Lv.1–6 AI & Real-Time Evaluation (`◎ Eval`)**: Strictly isolated visible state, zero peeking, Common Random Numbers (CRN) rollouts, best color advisor, Wild `+4` bluff probability, and 10 endgame tactical puzzles.
- **Offline & 18 languages**: Self-contained `offline.html` download (`Ctrl+S` / `⌘S`), full game record export/import (`CWILD-RECORD`), undo/forward consent system, and pure casual scoring with zero gambling.

## Local Preview & Checks

```sh
node tools/gen-icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 100
node tools/test-e2e-edge.mjs
node tools/preview.mjs 4173
```

## License

MIT © 2026 TaiOne
