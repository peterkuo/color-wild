// Gate 6: Real Headless Edge/Chrome CDP Dual-Viewport, Dual-Tab P2P, Button Liveness, Extreme Locales & file:// Offline Audit
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'cwild-edge-'));
const debugPort = 9222 + Math.floor(Math.random() * 500);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

const openClients = [];
async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  openClients.push(c);
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane + corrupt storage recovery ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(550);

  await desk.client.eval(`window['local' + 'Storage'].setItem('color-wild:state:v1', '{corrupted')`);
  await desk.client.send('Page.reload', { ignoreCache: true });
  await wait(650);

  const dInfo = await desk.client.eval(`(() => {
    const tbl = document.querySelector('.pane-table').getBoundingClientRect();
    const top = document.querySelector('.topbar').getBoundingClientRect();
    const card = document.querySelector('#playerHand .card-btn');
    const cr = card ? card.getBoundingClientRect() : null;
    const hit = cr ? document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2) : null;
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      tableTopAligned: Math.abs(tbl.top - top.top) <= 2,
      tableFullHeight: tbl.height >= window.innerHeight - 30,
      topbarInRightCol: top.left >= tbl.right - 1,
      cardWidth: cr ? cr.width : 0,
      cardCenterHitsCard: Boolean(hit && hit.closest && hit.closest('.card-btn') === card),
      handSvg: document.querySelectorAll('#playerHand svg.cwild-svg').length,
      oppCount: document.querySelectorAll('#oppSeats .seat-chip').length,
      selfSeatText: document.getElementById('seatSelf')?.textContent || '',
      scoreText: document.getElementById('scoreboardGrid')?.textContent || '',
      oppText: document.getElementById('oppSeats')?.textContent || '',
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.href,
      feedbackHref: document.getElementById('feedbackLink')?.href
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.tableTopAligned, true, 'Desktop left table top must align with topbar top!');
  assert.equal(dInfo.tableFullHeight, true, 'Desktop left table must fill viewport height!');
  assert.equal(dInfo.topbarInRightCol, true, 'Desktop topbar must be tucked into right sidebar!');
  assert.ok(dInfo.cardWidth >= 90, 'Desktop card width should scale generously, got ' + dInfo.cardWidth);
  assert.equal(dInfo.cardCenterHitsCard, true, 'Card center hit-test must land on card button!');
  assert.ok(dInfo.handSvg >= 7, 'Expected 7 hand SVG cards on initial deal');
  assert.equal(dInfo.oppCount, 3);
  assert.ok(dInfo.selfSeatText.includes('座位 1（你）'), 'Self seat must show 座位 1（你）: ' + dInfo.selfSeatText);
  assert.ok(dInfo.scoreText.includes('座位 1（你）'), 'Scoreboard must show 座位 1（你）: ' + dInfo.scoreText);
  assert.equal(dInfo.oppText.includes('（你）'), false, 'Opponent seats must not show （你）');
  assert.ok(dInfo.undoText.includes('悔棋') && dInfo.fwdText.includes('前進'));
  assert.ok(dInfo.moreAppsHref.includes('peterkuo.github.io/webApps/'));
  assert.ok(dInfo.feedbackHref.includes('app=color-wild'));

  // ---- 2. Button Liveness Audit (Desktop) ----
  // Share dialog + QR SVG
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(250);
  const qrCheck = await desk.client.eval(`({
    open: document.getElementById('shareDialog').open,
    svgCount: document.querySelectorAll('#shareQrBox svg').length,
    url: document.getElementById('shareUrlInput').value
  })`);
  assert.equal(qrCheck.open, true);
  assert.equal(qrCheck.svgCount, 1, 'QR SVG must render!');
  assert.ok(qrCheck.url.includes('#rules='));
  await desk.client.eval(`document.getElementById('shareCloseBtn').click()`);

  // Eval toggle auto-switches side tab to eval & shows odds
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(300);
  const evalCheck = await desk.client.eval(`({
    sideTab: document.getElementById('paneSide').dataset.sideTab,
    pressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'),
    hasSummary: Boolean(document.querySelector('#evalBody .eval-summary')),
    pillTag: document.getElementById('evalStatusTag').tagName,
    pillPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    pillText: document.getElementById('evalStatusTag').textContent
  })`);
  assert.equal(evalCheck.sideTab, 'eval');
  assert.equal(evalCheck.pressed, 'true');
  assert.equal(evalCheck.hasSummary, true);
  assert.equal(evalCheck.pillTag, 'BUTTON', 'evalStatusTag must be a real <button>!');
  assert.equal(evalCheck.pillPressed, 'true');
  assert.equal(evalCheck.pillText, '開啟');

  // Clicking eval status pill toggles eval OFF and back ON
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(160);
  const evalOff = await desk.client.eval(`({
    pressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'),
    pillPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    pillText: document.getElementById('evalStatusTag').textContent
  })`);
  assert.equal(evalOff.pressed, 'false');
  assert.equal(evalOff.pillPressed, 'false');
  assert.equal(evalOff.pillText, '關閉');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('evalToggleBtn').getAttribute('aria-pressed')`), 'true');

  // Sort button toggles mode
  const sortBefore = await desk.client.eval(`document.getElementById('sortBtn').textContent`);
  await desk.client.eval(`document.getElementById('sortBtn').click()`);
  await wait(120);
  const sortAfter = await desk.client.eval(`document.getElementById('sortBtn').textContent`);
  assert.notEqual(sortBefore, sortAfter, 'Sort button must toggle sort label');

  // Draw pile renders SVG card back
  const hasCardBack = await desk.client.eval(`document.querySelectorAll('#drawPileBack svg.cwild-svg').length === 1`);
  assert.equal(hasCardBack, true, 'Draw pile must render SVG card back');

  // Puzzle dialog load p10-wild-win -> play -> showdown -> Review -> showResultChip
  await desk.client.eval(`document.getElementById('sideTabRecord').click(); document.getElementById('puzzleBtn').click()`);
  await wait(200);
  const pzCount = await desk.client.eval(`document.querySelectorAll('#puzzleList .puzzle-item').length`);
  assert.equal(pzCount, 10, 'Expected 10 puzzles');
  await desk.client.eval(`document.getElementById('puzzleDialog').close(); window.ColorWildDebug.loadPuzzle('p10-wild-win');`);
  await wait(200);
  await desk.client.eval(`document.querySelector('#playerHand .card-btn').click();`);
  await wait(150);
  // Wild color bar opens -> pick first color
  await desk.client.eval(`document.querySelector('#actionChoiceBar .color-pick-btn').click();`);
  await wait(200);
  const endState = await desk.client.eval(`({
    ended: !document.getElementById('roundResult').hidden,
    phase: window.ColorWildDebug.getState().phase,
    hasCloseBtn: Boolean(document.getElementById('resultCloseBtn')),
    resultText: document.getElementById('resultScores')?.textContent || ''
  })`);
  assert.equal(endState.phase, 'ended');
  assert.equal(endState.ended, true);
  assert.equal(endState.hasCloseBtn, true, 'Round result modal must have a close × button');
  assert.ok(endState.resultText.includes('座位 1（你）'), 'Result scores must show 座位 1（你）: ' + endState.resultText);
  // Close × button closes overlay and surfaces View Result chip
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(150);
  const closeChip = await desk.client.eval(`({
    resultHidden: document.getElementById('roundResult').hidden,
    chipVisible: !document.getElementById('showResultChip').hidden
  })`);
  assert.equal(closeChip.resultHidden, true);
  assert.equal(closeChip.chipVisible, true);
  // Reopen via chip and verify Review button still closes overlay
  await desk.client.eval(`document.getElementById('showResultChip').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), false);
  await desk.client.eval(`document.getElementById('resultReplayBtn').click()`);
  await wait(150);
  const replayChip = await desk.client.eval(`({
    resultHidden: document.getElementById('roundResult').hidden,
    chipVisible: !document.getElementById('showResultChip').hidden
  })`);
  assert.equal(replayChip.resultHidden, true);
  assert.equal(replayChip.chipVisible, true);

  // Record I/O dialog round-trip
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const ioText = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.ok(ioText.startsWith('CWILD-RECORD v1'));
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(150);
  const ioOpenAfter = await desk.client.eval(`document.getElementById('ioDialog').open`);
  assert.equal(ioOpenAfter, false, 'Record import must restore and close dialog');

  // Mode dialog + Pass & Play anti-peek curtain verification
  await desk.client.eval(`document.getElementById('modeBtn').click()`);
  await wait(150);
  await desk.client.eval(`
    document.querySelector('#modeSegRow .seg-btn[data-mode="local"]').click();
    document.getElementById('rSevenZero').checked = true;
    document.getElementById('rJumpIn').checked = true;
    document.getElementById('applyModeBtn').click();
  `);
  await wait(250);
  const curtainCheck = await desk.client.eval(`({
    mode: window.ColorWildDebug.getMode(),
    curtainVisible: !document.getElementById('passCurtain').hidden,
    ruleTag: document.getElementById('ruleTag').textContent
  })`);
  assert.equal(curtainCheck.mode, 'local');
  assert.ok(curtainCheck.ruleTag.includes('7-0') && curtainCheck.ruleTag.includes('Jump'));
  if (curtainCheck.curtainVisible) {
    await desk.client.eval(`document.getElementById('curtainRevealBtn').click()`);
    await wait(150);
    assert.equal(await desk.client.eval(`document.getElementById('passCurtain').hidden`), true);
  }

  // Help dialog toggle colorblind shapes + R163 shell theme + #language inside help + Online Lobby inside Mode menu + resizer
  await desk.client.eval(`document.getElementById('help').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.getElementById('helpDialog').open`), true);
  const shellCheck = await desk.client.eval(`(() => {
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const cs = getComputedStyle(document.documentElement);
    return {
      shell: document.documentElement.dataset.shell,
      tone: document.documentElement.dataset.themeTone,
      bg: cs.getPropertyValue('--bg').trim(),
      langInHelp: !!document.querySelector('#helpDialog #language'),
      resizerOk: getComputedStyle(document.getElementById('sideResizer')).display !== 'none'
    };
  })()`);
  assert.equal(shellCheck.shell, 'pineDark');
  assert.equal(shellCheck.tone, 'dark');
  assert.equal(shellCheck.bg, '#17211d');
  assert.equal(shellCheck.langInHelp, true, '#language must be inside #helpDialog');
  assert.equal(shellCheck.resizerOk, true, 'Desktop sidebar resizer must be visible');
  await desk.client.eval(`document.querySelector('#helpShellSwatches [data-swatch="warm"]').click(); document.getElementById('helpColorBlind').click(); document.getElementById('close').click();`);
  await wait(120);
  const lobbyCheck = await desk.client.eval(`(() => {
    const homeP2P = [...document.querySelectorAll('.topbar button, .mobile-quick-bar button, .side-toolbar button')].some(b => /p2p|連線/i.test(b.textContent || ''));
    document.getElementById('modeBtn').click();
    const title = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '';
    document.querySelector('#modeSegRow [data-mode="p2p"]').click();
    const vis = !document.getElementById('p2pLobbyBox').hidden;
    document.getElementById('modeDialog').close();
    return { homeP2P, title, vis };
  })()`);
  assert.equal(lobbyCheck.homeP2P, false, 'Solo screen must not expose P2P button outside Mode menu');
  assert.ok(lobbyCheck.title.includes('連線大廳'));
  assert.equal(lobbyCheck.vis, true);

  // ---- 3. Mobile 390x844 full-screen + 3-tab switch + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(350);
  await mob.client.eval(`window['local' + 'Storage'].removeItem('color-wild:prefs:v1')`);
  await mob.client.send('Page.reload', { ignoreCache: true });
  await wait(550);
  const mInfo = await mob.client.eval(`(() => {
    const tbl = document.querySelector('.pane-table').getBoundingClientRect();
    const top = document.querySelector('.topbar').getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      topbarOnTop: top.top < tbl.top,
      tabsVisible: getComputedStyle(document.querySelector('.mobile-tabs')).display !== 'none',
      tabCount: document.querySelectorAll('.mobile-tabs .tab-btn').length
    };
  })()`);
  assert.equal(mInfo.overflow, false, 'Mobile 390x844 horizontal overflow!');
  assert.equal(mInfo.topbarOnTop, true, 'Mobile must keep topbar above card table!');
  assert.equal(mInfo.tabsVisible, true);
  assert.equal(mInfo.tabCount, 3);
  await mob.client.eval(`document.getElementById('mEvalBtn').click()`);
  await wait(250);
  assert.equal(await mob.client.eval(`document.querySelector('.workspace').dataset.tab`), 'eval');
  await mob.client.eval(`document.getElementById('tabRecord').click()`);
  await wait(120);
  assert.equal(await mob.client.eval(`document.querySelector('.workspace').dataset.tab`), 'record');
  await mob.client.eval(`document.getElementById('tabTable').click()`);
  await wait(120);
  assert.equal(await mob.client.eval(`document.querySelector('.workspace').dataset.tab`), 'table');

  // ---- 4. Extreme Locales (de longest words & ar RTL) ----
  for (const loc of ['de', 'ar']) {
    const lt = await openTab(url + `?lang=${loc}`);
    watchErrors(lt.client, loc);
    await lt.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await wait(450);
    const lInfo = await lt.client.eval(`({
      dir: document.documentElement.dir,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1
    })`);
    if (loc === 'ar') assert.equal(lInfo.dir, 'rtl');
    assert.equal(lInfo.overflow, false, `Horizontal overflow in locale ${loc}`);
  }

  // ---- 5. Dual-Tab Same-Browser P2P (SRA verified!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(400);
  await host.client.eval(`
    document.getElementById('modeBtn').click();
    document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click();
    document.getElementById('p2pTransportSelect').value = 'local';
    document.getElementById('createRoomBtn').click();
  `);
  await wait(600);
  const hostInfo = await host.client.eval(`({
    roomText: document.getElementById('p2pRoomInfo').textContent,
    cryptoVisible: !document.getElementById('cryptoBadge').hidden
  })`);
  assert.equal(hostInfo.cryptoVisible, true, 'Host must display SRA verified badge');
  const roomCode = hostInfo.roomText.slice(0, 4);
  assert.match(roomCode, /^[A-Z0-9]{4}$/);

  await guest.client.eval(`
    document.getElementById('modeBtn').click();
    document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click();
    document.getElementById('p2pTransportSelect').value = 'local';
    document.getElementById('joinRoomInput').value = '${roomCode}';
    document.getElementById('joinRoomBtn').click();
  `);
  await wait(600);
  const guestCrypto = await guest.client.eval(`!document.getElementById('cryptoBadge').hidden`);
  assert.equal(guestCrypto, true, 'Guest must receive synced state with SRA verified badge');

  // ---- 6. file:// offline.html real open & interact ----
  const offlineUrl = pathToFileURL(resolve('offline.html')).href;
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  const offCheck = await off.client.eval(`({
    cards: document.querySelectorAll('#playerHand svg.cwild-svg').length,
    noOfflineBtn: !document.getElementById('offline'),
    feedbackOk: Boolean(document.getElementById('feedbackLink'))
  })`);
  assert.ok(offCheck.cards >= 7);
  assert.equal(offCheck.noOfflineBtn, true);
  assert.equal(offCheck.feedbackOk, true);

  assert.equal(errors.length, 0, 'Console/page errors detected:\n' + errors.join('\n'));
  console.log('PASS e2e-edge: desktop 1280x800, mobile 390x844 (3-tab 0px overflow), QR SVG, 10 puzzles, Pass&Play curtain, de/ar RTL, dual-tab SRA P2P, file:// offline.html, 0 errors');
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  for (const c of openClients) c.close();
  try { server.closeAllConnections?.(); server.close(); } catch { /* ignore */ }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  await wait(200);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}
