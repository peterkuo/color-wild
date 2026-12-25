// Gate 5: P2P & Mental Poker (257-bit SRA, 108-card Mode A + Mode B + Reshuffle Proof) Adversarial Tests
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');

assert.equal(P2P.PEER_PREFIX, 'taione-cwild-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);

// 1. 4-player 108-card Mode A (7 cards each) + Mode B private/public draw + post-round proof verification
const t0 = performance.now();
const session4 = MP.runFullProtocol(['p0', 'p1', 'p2', 'p3'], { deckSize: 108, handSize: 7 });
const hands4 = session4.dealHands();
const seen4 = new Set();
for (const pid of ['p0', 'p1', 'p2', 'p3']) {
  assert.equal(hands4[pid].length, 7);
  for (const u of hands4[pid]) {
    assert.ok(u >= 0 && u < 108 && !seen4.has(u));
    seen4.add(u);
  }
}
// Flip starter public card + draw 10 private cards + flip remaining 69 public = 80 total -> 108 unique!
const starter = session4.flipNextPublicCard();
assert.ok(starter && starter.card >= 0 && starter.card < 108 && !seen4.has(starter.card));
seen4.add(starter.card);

for (let i = 0; i < 10; i++) {
  const priv = session4.dealPrivateDrawCard('p' + (i % 4));
  assert.ok(priv && priv.card >= 0 && priv.card < 108 && !seen4.has(priv.card));
  assert.equal(priv.peerTokens.length, 3, 'Only 3 peer tokens sent; drawer keeps own secret key!');
  seen4.add(priv.card);
}

let flipped = 0;
while (true) {
  const f = session4.flipNextPublicCard();
  if (!f) break;
  assert.ok(f.card >= 0 && f.card < 108 && !seen4.has(f.card));
  seen4.add(f.card);
  flipped++;
}
assert.equal(flipped, 69);
assert.equal(seen4.size, 108);
const proof4 = session4.buildProofBundle();
assert.equal(MP.verifyProofBundle(proof4).ok, true);
const ms4 = Math.round(performance.now() - t0);

// 2. Discard pile re-encryption reshuffle proof test!
const discardPool = [3, 14, 27, 41, 55, 68, 82, 95, 100, 105];
const reshuf = MP.runReshuffleProtocol(discardPool, ['p0', 'p1', 'p2', 'p3']);
const reshufProof = reshuf.buildProofBundle();
assert.equal(MP.verifyReshuffleProof(reshufProof, discardPool).ok, true);
assert.equal(MP.verifyReshuffleProof(reshufProof, discardPool.slice(1)).ok, false, 'Mismatched discard pool must fail');
const drawnReshuf = [];
for (let i = 0; i < discardPool.length; i++) {
  const f = reshuf.flipNextPublicCard();
  assert.ok(f);
  drawnReshuf.push(f.card);
}
assert.deepEqual(drawnReshuf.sort((a, b) => a - b), discardPool.slice().sort((a, b) => a - b));

// 3. Adversarial tampering checks (6/6 MUST be rejected!)
let rejects = 0;
const badPrime = structuredClone(proof4); badPrime.primeHex = 'ff' + badPrime.primeHex.slice(2);
if (!MP.verifyProofBundle(badPrime).ok) rejects++;
const badShuffle = structuredClone(proof4); badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
if (!MP.verifyProofBundle(badShuffle).ok) rejects++;
const badRelock = structuredClone(proof4); badRelock.relockTranscript[2][5] = badRelock.relockTranscript[2][6];
if (!MP.verifyProofBundle(badRelock).ok) rejects++;
const badKey = structuredClone(proof4); badKey.participants[0].cardKeys[0].d = '3';
if (!MP.verifyProofBundle(badKey).ok) rejects++;
const badInit = structuredClone(proof4); badInit.initialDeck[0] = badInit.initialDeck[1];
if (!MP.verifyProofBundle(badInit).ok) rejects++;
const badReshuf = structuredClone(reshufProof); badReshuf.shuffleTranscript[2][0] = badReshuf.shuffleTranscript[2][1];
if (!MP.verifyReshuffleProof(badReshuf, discardPool).ok) rejects++;
assert.equal(rejects, 6, 'All 6 tampering vectors must be rejected');

// 4. Spectator sanitization (blocks private keys, hands, handover bundles AND wild4BluffInfo.wasBluff!)
assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', cards: [1, 2, 3] }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_key_handover', keys: {} }), null);
const safeSync = MP.sanitizeForSpectator({
  type: 'state_sync',
  state: { wild4BluffInfo: { attacker: 0, victim: 1, prevColor: 2, wasBluff: true } }
});
assert.equal('wasBluff' in safeSync.state.wild4BluffInfo, false, 'Spectator must NOT receive wasBluff truth');
assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', slot: 44, d: 'abc' }));

// 5. Key handover on voluntary leave
const unrev = session4.plan.publicStock.slice(0, 7);
const bundle = MP.exportRemainingKeys(session4.participants[1], unrev);
assert.equal(Object.keys(bundle.keys).length, 7);
const aiProxy = MP.createParticipantState('ai-1', 108);
MP.importSeatKeys(aiProxy, bundle);
for (const slot of unrev) assert.equal(aiProxy.cardKeys[slot].d, session4.participants[1].cardKeys[slot].d);

console.log(`PASS crypto-p2p: 4p-108=${ms4}ms, reshuffle-proof=OK, tamper-reject=${rejects}/6, spectator-sanitized=OK, prefix=${P2P.PEER_PREFIX}`);
