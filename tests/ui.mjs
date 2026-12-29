// Vérifie l'application construite dans un vrai navigateur, avec un piano SIMULÉ.
// Ces tests ne remplacent pas l'essai avec le Feurich sur l'iPad.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const URL = 'http://localhost:4173/';
const SHOTS = 'tests/captures';
mkdirSync(SHOTS, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { detached: true });
await new Promise((r) => server.stdout.on('data', (d) => String(d).includes('4173') && r()));

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });
let ok = 0;
const check = async (name, fn) => {
  await fn();
  ok++;
  console.log('✓', name);
};

try {
  const context = await browser.newContext({ viewport: { width: 1194, height: 790 }, hasTouch: true, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    const port = (id, name) => ({ id, name, state: 'connected', onmidimessage: null });
    const inputs = new Map([['m', port('m', 'MIDIWeb Out')], ['e', port('e', 'EVO Digital Piano EVO USB-MIDI In')]]);
    const access = { inputs, onstatechange: null };
    navigator.requestMIDIAccess = async () => access;
    window.sim = {
      send: (id, ...bytes) => inputs.get(id)?.onmidimessage?.({ data: new Uint8Array(bytes) }),
      unplug: () => { inputs.delete('e'); access.onstatechange?.(); },
      plug: () => { inputs.set('e', port('e', 'EVO Digital Piano EVO USB-MIDI In')); access.onstatechange?.(); },
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(URL);
  const status = () => page.locator('#status span').textContent();
  const last = () => page.locator('#last small').textContent();
  const shown = () => page.locator('#last').evaluate((n) => n.classList.contains('show'));
  const shot = (n) => page.waitForTimeout(250).then(() => page.screenshot({ path: `${SHOTS}/${n}.png` }));
  const send = (...a) => page.evaluate((x) => window.sim.send(...x), a);

  await check('piano vu mais pas annoncé connecté avant la première note', async () => {
    assert.equal(await status(), 'Piano détecté');
    await shot('1-accueil');
  });
  await check('accord reçu, doublons ignorés', async () => {
    for (const n of [60, 63, 67]) for (const p of ['e', 'm']) await send(p, 0x90, n, 90);
    assert.equal(await status(), 'Piano connecté');
    assert.equal(await last(), 'C4  D#4  G4');
    await page.waitForTimeout(500);
    await shot('2-accord');
    await page.locator('#status').click();
    assert.match(await page.locator('#diag-count').textContent(), /^3, 3 doublons/);
    await send('e', 0xb0, 64, 127);
    await shot('3-diagnostic');
    await page.locator('#diagnostic [data-close]').click();
  });
  await check('débranchement : touches relâchées, puis reconnexion', async () => {
    await page.evaluate(() => window.sim.unplug());
    assert.equal(await status(), 'Aucun piano');
    assert.equal(await shown(), false);
    await page.evaluate(() => window.sim.plug());
    assert.equal(await status(), 'Piano détecté');
    await send('e', 0x90, 21, 60);
    assert.equal(await last(), 'A0');
    await send('e', 0x90, 21, 0);
    assert.equal(await shown(), false);
  });

  const cdp = await context.newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const view = () => page.evaluate(() => JSON.parse(localStorage.getItem('pianote.reglages')).view);
  await check('accord à trois doigts, écartement compris : joue sans zoomer', async () => {
    const before = await view();
    await touch('touchStart', [[540, 770], [590, 770], [640, 770]]);
    assert.equal((await last()).split('  ').length, 3);
    await touch('touchMove', [[400, 770], [590, 770], [800, 770]]);
    assert.equal((await last()).split('  ').length, 3);
    assert.deepEqual(await view(), before);
    await touch('touchEnd', []);
    assert.equal(await shown(), false);
  });
  await check('pincement dans la zone des notes : zoome, sans jouer, sauf si verrouillé', async () => {
    await touch('touchStart', [[500, 300], [700, 300]]);
    await touch('touchMove', [[400, 300], [800, 300]]);
    await touch('touchEnd', []);
    const v = await view();
    assert.ok(Math.abs(v.size - 26) < 0.5, JSON.stringify(v));
    assert.equal(await shown(), false);
    await page.locator('#zoom-lock').click();
    await touch('touchStart', [[500, 300], [700, 300]]);
    await touch('touchMove', [[300, 300], [900, 300]]);
    await touch('touchEnd', []);
    assert.deepEqual(await view(), v);
    await page.locator('#zoom-lock').click();
    // Un doigt sur les touches et un dans la zone des notes : on joue, on ne zoome pas.
    await touch('touchStart', [[600, 770], [700, 300]]);
    await touch('touchMove', [[600, 770], [900, 300]]);
    assert.equal(await shown(), true);
    await touch('touchEnd', []);
    assert.deepEqual(await view(), v);
    await page.locator('#zoom-full').click();
  });
  await check('mini-vue : bord, déplacement, verrou, retour complet', async () => {
    const b = await page.locator('#minimap').boundingBox();
    const y = b.y + b.height / 2;
    const drag = async (x1, x2) => {
      await page.mouse.move(x1, y); await page.mouse.down(); await page.mouse.move(x2, y, { steps: 4 }); await page.mouse.up();
    };
    await drag(b.x + 9, b.x + b.width * 0.4);
    const v1 = await view();
    assert.ok(v1.size < 35 && v1.start > 17);
    await drag(b.x + b.width - 9, b.x + b.width * 0.7);
    const v2 = await view();
    assert.ok(Math.abs(v2.start - v1.start) < 0.01 && v2.size < v1.size);
    await drag(b.x + b.width * 0.55, b.x + b.width * 0.45);
    const v3 = await view();
    assert.ok(v3.start < v2.start && Math.abs(v3.size - v2.size) < 0.01);
    await send('e', 0x90, 60, 100); await send('e', 0x90, 61, 60); await send('e', 0x90, 105, 60);
    await page.waitForTimeout(400);
    await shot('4-zoom');
    for (const n of [60, 61, 105]) await send('e', 0x80, n, 0);
    await page.locator('#zoom-lock').click();
    await drag(b.x + b.width * 0.5, b.x + b.width * 0.8);
    assert.deepEqual(await view(), v3);
    await page.locator('#zoom-lock').click();
    await page.locator('#zoom-full').click();
    assert.deepEqual(await view(), { start: 0, size: 52 });
  });
  await check('réglages conservés après fermeture', async () => {
    await page.locator('#open-settings').click();
    await page.locator('#set-letters').click();
    await shot('5-reglages');
    await page.reload();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('pianote.reglages')).letters), false);
  });
  await check('ouverture sans Internet', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    await page.reload();
    assert.equal(await status(), 'Piano détecté');
    await context.setOffline(false);
  });
  await check('aucune erreur dans la page', async () => assert.deepEqual(errors, []));

  const safari = await browser.newContext({ viewport: { width: 1194, height: 790 } });
  await safari.addInitScript(() => { Navigator.prototype.requestMIDIAccess = undefined; });
  const p2 = await safari.newPage();
  await p2.goto(URL);
  await check('navigateur sans MIDI : message clair', async () =>
    assert.match(await p2.locator('#hint-text').textContent(), /MIDIWeb/));
  console.log(`${ok} vérifications réussies`);
} finally {
  await browser.close();
  process.kill(-server.pid);
}
