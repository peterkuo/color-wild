// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 mutants, demands 100% KILLED)
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const MUTANTS = [
  { id: 'M01', desc: 'isCardPlayable ignores wild card', find: 'if (info.isWild) return true;', repl: 'if (info.isWild) return false;' },
  { id: 'M02', desc: 'isCardPlayable ignores matching kind', find: 'if (!tInfo.isWild && info.kind === tInfo.kind) return true;', repl: 'if (!tInfo.isWild && info.kind === tInfo.kind) return false;' },
  { id: 'M03', desc: 'stackRule off bypassed for draw2', find: "if (rule === 'off') return false;", repl: "if (rule === 'off') return info.kind === 'draw2';" },
  { id: 'M04', desc: 'draw2 forgets to add +2 pendingDraw', find: 'next.pendingDraw += 2;', repl: 'next.pendingDraw += 0;' },
  { id: 'M05', desc: 'skip forgets to skip next seat', find: 'skippedSeat = nextSeat(seat, next.direction, n);\n      nextTurn = nextSeat(skippedSeat, next.direction, n);', repl: 'skippedSeat = null;\n      nextTurn = nextSeat(seat, next.direction, n);' },
  { id: 'M06', desc: 'reverse forgets to flip direction', find: 'next.direction = -next.direction;', repl: 'next.direction = next.direction;' },
  { id: 'M07', desc: '2P reverse fails to bounce back to self', find: 'if (n === 2) {\n        skippedSeat = nextSeat(seat, next.direction, n);\n        nextTurn = seat;', repl: 'if (n === 2) {\n        skippedSeat = null;\n        nextTurn = nextSeat(seat, next.direction, n);' },
  { id: 'M08', desc: 'challengeWild4 bluff draws 2 instead of 4', find: 'got = drawCardsIntoHand(next, attacker, 4);', repl: 'got = drawCardsIntoHand(next, attacker, 2);' },
  { id: 'M09', desc: 'challengeWild4 legal draws 4 instead of 6', find: 'got = drawCardsIntoHand(next, seat, 6);', repl: 'got = drawCardsIntoHand(next, seat, 4);' },
  { id: 'M10', desc: 'catchLast forgets +2 penalty draw', find: 'const got = drawCardsIntoHand(next, target, 2);', repl: 'const got = drawCardsIntoHand(next, target, 1);' },
  { id: 'M11', desc: 'makeVisibleState leaks opponent hand cards', find: 'else hands.push(new Array(state.hands[s].length).fill(-1));', repl: 'else hands.push(state.hands[s].slice());' },
  { id: 'M12', desc: 'makeVisibleState leaks wild4BluffInfo.wasBluff', find: 'wild4BluffInfo: cloneBluffInfo(state.wild4BluffInfo, true),', repl: 'wild4BluffInfo: cloneBluffInfo(state.wild4BluffInfo, false),' }
];

const origCore = readFileSync(join(root, 'colorwild-core.js'), 'utf8').replaceAll('\r\n', '\n');
let killed = 0;
const survived = [];

const dir = mkdtempSync(join(tmpdir(), 'cwild-mut-'));
try {
  copyFileSync(join(root, 'color-cards.js'), join(dir, 'color-cards.js'));
  copyFileSync(join(root, 'colorwild-ai.js'), join(dir, 'colorwild-ai.js'));
  copyFileSync(join(root, 'tools', 'test-differential.mjs'), join(dir, 'test-differential.mjs'));
  copyFileSync(join(root, 'tools', 'test-properties.mjs'), join(dir, 'test-properties.mjs'));
  for (const tf of ['test-differential.mjs', 'test-properties.mjs']) {
    const t = readFileSync(join(dir, tf), 'utf8')
      .replaceAll('../colorwild-core.js', './colorwild-core.js')
      .replaceAll('../color-cards.js', './color-cards.js')
      .replaceAll('../colorwild-ai.js', './colorwild-ai.js');
    writeFileSync(join(dir, tf), t);
  }

  for (const m of MUTANTS) {
    assert.ok(origCore.includes(m.find), `Mutant anchor missing for ${m.id}: ${m.desc}`);
    writeFileSync(join(dir, 'colorwild-core.js'), origCore.replace(m.find, m.repl));
    let dead = false;
    for (const testScript of ['test-differential.mjs', 'test-properties.mjs']) {
      try {
        execFileSync(process.execPath, [join(dir, testScript)], { stdio: 'pipe', timeout: 25000 });
      } catch {
        dead = true;
        break;
      }
    }
    if (dead) killed++;
    else survived.push(`${m.id}: ${m.desc}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (${survived.length} survived)`);
if (survived.length > 0) {
  console.error('SURVIVED:', survived.join('; '));
  process.exit(1);
}
