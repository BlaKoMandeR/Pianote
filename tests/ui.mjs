// Vérifie l'application construite dans un vrai navigateur, avec un piano SIMULÉ.
// Ces tests ne remplacent pas l'essai avec le Feurich sur l'iPad.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const URL = 'http://localhost:4173/';
const SHOTS = 'tests/captures';
mkdirSync(SHOTS, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { detached: true });
await new Promise((r) => server.stdout.on('data', (d) => String(d).includes('4173') && r()));

/** Petit enregistrement de piano fabriqué : huit notes connues, une basse toutes les quatre. */
const TUNE = [60, 64, 67, 72, 67, 64, 62, 60];
function tuneWav() {
  const rate = 22050;
  const data = new Float32Array(rate * 6);
  const strike = (note, at, level) => {
    for (let p = 1; p <= 6; p++) {
      const w = (2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * p) / rate;
      for (let i = 0; i < rate * 0.9; i++) {
        const k = Math.floor(at * rate) + i;
        if (k < data.length) data[k] += (level / p ** 1.3) * Math.sin(w * i) * Math.exp((-i * (2 + p)) / rate) * Math.min(1, i / 60);
      }
    }
  };
  TUNE.forEach((n, i) => strike(n, 0.5 + i * 0.5, 0.25));
  strike(36, 0.5, 0.3);
  strike(43, 2.5, 0.3);
  const wav = Buffer.alloc(44 + data.length * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + data.length * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(data.length * 2, 40);
  data.forEach((x, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32000), 44 + i * 2));
  return wav;
}
writeFileSync(`${SHOTS}/micro.wav`, tuneWav());

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  // Le micro est simulé : il « entend » le petit enregistrement.
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${process.cwd()}/${SHOTS}/micro.wav`],
});
let ok = 0;
const check = async (name, fn) => {
  await fn();
  ok++;
  console.log('✓', name);
};

// Trois groupes indépendants, chacun dans son navigateur vierge, lancés en même temps.
async function open() {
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
  const status = () => page.locator('#game [data-status] span').textContent();
  const last = () => page.locator('#last small').textContent();
  const shown = () => page.locator('#last').evaluate((n) => n.classList.contains('show'));
  const shot = (n) => page.waitForTimeout(250).then(() => page.screenshot({ path: `${SHOTS}/${n}.png` }));
  const send = (...a) => page.evaluate((x) => window.sim.send(...x), a);

  const cdp = await context.newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const view = () => page.evaluate(() => JSON.parse(localStorage.getItem('pianote.reglages')).view);
  return { context, page, errors, status, last, shown, shot, send, touch, view };
}

async function keyboard() {
  const { context, page, errors, status, last, shown, shot, send, touch, view } = await open();
  await check('piano vu mais pas annoncé connecté avant la première note', async () => {
    assert.equal(await status(), 'Piano détecté');
    await shot('1-bibliotheque');
    await page.locator('#open-free').click();
    await shot('1-clavier');
  });
  await check('accord reçu, doublons ignorés', async () => {
    // Les deux entrées envoient la même note au même instant, comme sur l'iPad.
    await page.evaluate(() => { for (const n of [60, 63, 67]) for (const p of ['e', 'm']) window.sim.send(p, 0x90, n, 90); });
    assert.equal(await status(), 'Piano connecté');
    assert.equal(await last(), 'C4  D#4  G4');
    await page.waitForTimeout(500);
    await shot('2-accord');
    await page.locator('#game [data-status]').click();
    await page.locator('#diag-count', { hasText: /^3, 3 doublons/ }).waitFor();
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
    await page.locator('#game [data-settings]').click();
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

}

async function songs() {
  const { page, errors, shot, touch } = await open();
  await check('morceau : fiche, choix des mains, notes qui descendent', async () => {
    await page.locator('[data-song="hymne-a-la-joie"]').click();
    await shot('6-fiche');
    await page.locator('#start-listen').click();
    await page.waitForTimeout(5200);
    await shot('7-jeu');
    const m = async () => Number((await page.locator('#measure').textContent()).split(' ')[1]);
    assert.ok((await m()) >= 2, 'le morceau avance');
    await page.waitForTimeout(500);
    assert.ok(await page.locator('#zoom').evaluate((n) => n.classList.contains('away')));
    // Glisser vers le bas avance et met en pause.
    const before = await m();
    await touch('touchStart', [[600, 150]]);
    for (let y = 170; y <= 500; y += 30) await touch('touchMove', [[600, y]]);
    await page.waitForTimeout(100);
    await touch('touchMove', [[600, 501]]);
    await touch('touchEnd', []);
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Lecture');
    assert.ok((await m()) > before);
    // La frise ramène au début ou à la fin.
    const b = await page.locator('#ticks').boundingBox();
    await page.mouse.click(b.x + b.width * 0.75, b.y + 10);
    const far = await m();
    await page.mouse.click(b.x + b.width * 0.25, b.y + 10);
    assert.ok(far > (await m()));
    await page.locator('#speed').selectOption('50');
    await page.locator('#leave').click();
    assert.equal(await page.locator('#seg-speed [aria-checked="true"]').textContent(), '50');
    assert.equal(await page.locator('#other-hand').isVisible(), false);
    await page.locator('#seg-hands [data-value="R"]').click();
    await page.locator('#seg-other [data-value="mute"]').click();
    await shot('6-autre-main');
    await page.locator('#start-listen').click();
    await page.waitForTimeout(3500);
    await shot('8-main-droite');
    await page.locator('#leave').click();
    await page.locator('#seg-hands [data-value="both"]').click();
    await page.locator('[data-home]').click();
  });
  await check('aucune erreur dans les morceaux', async () => assert.deepEqual(errors, []));
}

async function imports() {
  const { page, errors, shot } = await open();
  await check('import : fichier refusé expliqué, fichier MIDI gardé, images, suppression', async () => {
    await page.screenshot({ path: `${SHOTS}/0-image.png` });
    await page.locator('#open-add').click();
    await page.locator('#add-song').setInputFiles({ name: 'photo.mid', mimeType: 'audio/midi', buffer: Buffer.from('pas un morceau') });
    await page.locator('#add-message').waitFor();
    const events = [];
    for (const n of [60, 64, 67, 72]) events.push(0, 0x90, n, 80, 96, 0x80, n, 0);
    events.push(0, 0xff, 0x2f, 0);
    const midi = Buffer.from([...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from('MTrk'), 0, 0, 0, events.length, ...events]);
    await page.locator('#add-song').setInputFiles({ name: 'Mon_essai.mid', mimeType: 'audio/midi', buffer: midi });
    await page.locator('#sheet').waitFor();
    assert.equal(await page.locator('#sheet-title').textContent(), 'Mon essai');
    await page.locator('#open-edit').click();
    await page.locator('#edit-category').selectOption({ index: 1 });
    await page.locator('#pick-cover').setInputFiles(`${SHOTS}/0-image.png`);
    await page.locator('#pick-background').setInputFiles(`${SHOTS}/0-image.png`);
    await page.waitForFunction(() => ['#sheet-art', '#sheet-cover'].every((q) => document.querySelector(q).style.backgroundImage.includes('blob:')));
    await page.reload();
    await page.locator('.song', { hasText: 'Mon essai' }).click();
    assert.match(await page.locator('#sheet-cover').evaluate((n) => n.style.backgroundImage), /blob:/);
    await shot('9-import');
    await page.locator('#open-edit').click();
    await shot('9-modifier');
    await page.locator('#delete-song').click();
    await page.locator('#delete-song').click();
    await page.locator('#library').waitFor();
    assert.equal(await page.locator('.song', { hasText: 'Mon essai' }).count(), 0);
  });
  await check('aucune erreur dans l’import', async () => assert.deepEqual(errors, []));
}

/** Un petit morceau de quatre notes, une toutes les demi-secondes. */
async function addSmallSong(page, rest = 0) {
  const events = [];
  for (const n of [60, 64, 67, 72]) events.push(n === 60 ? 0 : rest, 0x90, n, 80, 96, 0x80, n, 0);
  events.push(0, 0xff, 0x2f, 0);
  const buffer = Buffer.from([...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from('MTrk'), 0, 0, 0, events.length, ...events]);
  await page.locator('#add-song').setInputFiles({ name: 'Petit.mid', mimeType: 'audio/midi', buffer });
  await page.locator('#sheet').waitFor();
}

async function exercise() {
  const { page, errors, shot, send, touch } = await open();
  const key = async (n) => { await send('e', 0x90, n, 80); await send('e', 0x80, n, 0); };
  const title = () => page.locator('#result-title').textContent();
  await check('exercice : attend, refuse la fausse note, avance avec la bonne, petit bilan', async () => {
    await addSmallSong(page);
    await page.locator('#start-exercise').click();
    await page.waitForTimeout(3600);
    await send('e', 0x90, 61, 80);
    await shot('10-fausse-note');
    await send('e', 0x80, 61, 0);
    for (const n of [60, 64, 67]) { await key(n); await page.waitForTimeout(650); }
    await shot('11-exercice');
    // Le doigt revient en arrière : le morceau attend de nouveau une note, sans bouton.
    await touch('touchStart', [[600, 480]]);
    for (let y = 450; y >= 60; y -= 30) await touch('touchMove', [[600, y]]);
    await touch('touchEnd', []);
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Pause');
    for (const n of [60, 64, 67, 72]) { await key(n); await page.waitForTimeout(650); }
    await page.locator('#result').waitFor();
    assert.equal(await title(), 'À retravailler');
    assert.match(await page.locator('#result-measures').textContent(), /Mesure 11 fausse note$/);
    await shot('12-bilan');
    // Le texte des boutons tient dedans, et aucune mesure n'est entourée d'office.
    const over = await page.locator('#result .modes button').evaluateAll((all) => all.map((b) => {
      const text = document.createRange();
      text.selectNodeContents(b);
      return b.getBoundingClientRect().width - text.getBoundingClientRect().width;
    }));
    assert.ok(over.every((x) => x >= 40), over.join());
    assert.equal(await page.evaluate(() => document.activeElement.id), 'result-title');
    await page.locator('#result-measures button').click();
    assert.equal(await page.locator('#result').isVisible(), false);
    await page.waitForTimeout(100);
    for (const n of [60, 64, 67, 72]) { await key(n); await page.waitForTimeout(650); }
    await page.locator('#result').waitFor();
    assert.equal(await title(), 'Aucune fausse note');
  });
  await check('aucune erreur en exercice', async () => assert.deepEqual(errors, []));
}

async function longNote() {
  const { page, errors, shot, send } = await open();
  await check('note longue relâchée trop tôt : signalée, sauf si la pédale la prolonge', async () => {
    // Une seule note de deux secondes.
    const events = [0, 0x90, 60, 80, 0x83, 0x00, 0x80, 60, 0, 0, 0xff, 0x2f, 0];
    const buffer = Buffer.from([...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from('MTrk'), 0, 0, 0, events.length, ...events]);
    await page.locator('#add-song').setInputFiles({ name: 'Longue.mid', mimeType: 'audio/midi', buffer });
    await page.locator('#start-exercise').click();
    await page.waitForTimeout(3000);
    await send('e', 0x90, 60, 80);
    await page.waitForTimeout(400);
    await send('e', 0x80, 60, 0);
    await shot('17-trop-court');
    await page.locator('#result').waitFor();
    assert.match(await page.locator('#result-measures').textContent(), /1 note trop courte/);
    await page.locator('#result-again').click();
    await page.waitForTimeout(3000);
    await send('e', 0xb0, 64, 127);
    await send('e', 0x90, 60, 80);
    await page.waitForTimeout(400);
    await send('e', 0x80, 60, 0);
    await page.waitForTimeout(1400);
    await send('e', 0xb0, 64, 0);
    await page.locator('#result').waitFor();
    assert.equal(await page.locator('#result-title').textContent(), 'Aucune fausse note');
  });
  await check('aucune erreur avec la note longue', async () => assert.deepEqual(errors, []));
}

async function exam() {
  const { page, errors, shot, send } = await open();
  await check('examen : juge le rythme, note et garde le résultat', async () => {
    await addSmallSong(page);
    // Joue 60, 64 et 67 au bon moment, puis une fausse note à la place de 72.
    await page.evaluate(() => {
      document.querySelector('#start-exam').addEventListener('click', () => {
        [60, 64, 67, 71].forEach((n, i) => setTimeout(() => {
          window.sim.send('e', 0x90, n, 80);
          setTimeout(() => window.sim.send('e', 0x80, n, 0), 200);
        }, 2500 + i * 500));
      });
    });
    await page.locator('#start-exam').click();
    assert.equal(await page.locator('#speed').isDisabled(), true);
    await page.waitForTimeout(3250);
    await shot('13-examen');
    await page.locator('#result').waitFor();
    const text = await page.locator('#result').innerText();
    assert.match(text, /Manquées\s*1\s*Fausses notes\s*1/);
    const score = Number(/(\d+)\s%,/.exec(text)[1]);
    assert.ok(score >= 36 && score <= 60, text);
    await shot('14-resultat');
    await page.locator('#result-leave').click();
    assert.match(await page.locator('#sheet-best').textContent(), new RegExp(`${score}\\s%`));
    await page.reload();
    await page.locator('.song', { hasText: 'Petit' }).click();
    assert.match(await page.locator('#sheet-best').textContent(), new RegExp(`${score}\\s%`));
  });
  await check('aucune erreur en examen', async () => assert.deepEqual(errors, []));
}

async function loop() {
  const { page, errors, shot, send } = await open();
  const key = async (n) => { await send('e', 0x90, n, 80); await send('e', 0x80, n, 0); };
  const turn = () => page.locator('#loop-turn').textContent();
  await check('passage : tours répétés, erreurs par tour, arrêt, sans score', async () => {
    await page.locator('[data-song="hymne-a-la-joie"]').click();
    await page.locator('#seg-hands [data-value="R"]').click();
    await page.locator('#seg-speed [data-value="200"]').click();
    await page.locator('#open-loop').click();
    await page.locator('#loop-from').fill('2');
    await page.locator('#loop-to').fill('2');
    assert.equal(await page.locator('#loop-range').textContent(), 'Mesure 2');
    await page.locator('#loop-to').fill('6');
    await shot('20-passage');
    await page.locator('#loop-to').fill('2');
    await page.locator('#seg-turns [data-value="2"]').click();
    await page.locator('#start-loop').click();
    assert.equal(await turn(), 'Tour 1 sur 2');
    const play = async () => { for (const n of [67, 65, 64, 62]) { await key(n); await page.waitForTimeout(420); } };
    await page.waitForTimeout(1000);
    await key(61);
    await play();
    await page.locator('#loop-turn', { hasText: 'Tour 2 sur 2' }).waitFor();
    await page.waitForTimeout(1000);
    await shot('21-tour');
    await play();
    await page.locator('#result').waitFor();
    assert.match(await page.locator('#result-measures').textContent(), /Tour 11 erreurTour 2Sans erreur/);
    await shot('22-tours');
    // Recommencer, puis arrêter avant la fin du premier tour : retour à la fiche.
    await page.locator('#result-again').click();
    await page.locator('#stop-loop').click();
    assert.match(await page.locator('#sheet-best').textContent(), /Pas encore/);
    await page.locator('#open-loop').click();
    assert.match(await page.locator('#loop-last').textContent(), /sans erreur au dernier tour/);
  });
  await check('aucune erreur avec le passage', async () => assert.deepEqual(errors, []));
}

async function speeds() {
  const { page, errors, shot } = await open();
  await check('vitesse réussie : valide les vitesses inférieures, pas les autres mains', async () => {
    await page.evaluate(() => new Promise((done) => {
      const r = indexedDB.open('pianote');
      r.onsuccess = () => {
        const t = r.result.transaction('essais', 'readwrite');
        t.objectStore('essais').add({ song: 'hymne-a-la-joie', hands: 'both', speed: 75, score: 91, date: '' });
        t.oncomplete = () => { r.result.close(); done(); };
      };
    }));
    await page.reload();
    await page.locator('[data-song="hymne-a-la-joie"]').click();
    const valid = () => page.locator('#seg-speed .valid').allTextContents();
    assert.deepEqual(await valid(), ['25', '50', '75']);
    await shot('23-vitesses');
    await page.locator('#seg-hands [data-value="R"]').click();
    assert.deepEqual(await valid(), []);
  });
  await check('aucune erreur avec les vitesses', async () => assert.deepEqual(errors, []));
}

async function recordings() {
  const { page, errors, shot } = await open();
  const count = async () => Number(/\d+/.exec(await page.locator('#add-count').textContent())[0]);
  const upload = (name, buffer) => page.locator('#add-audio').setInputFiles({ name, mimeType: 'audio/wav', buffer });
  await check('enregistrement audio : converti en morceau jouable', async () => {
    await page.locator('#open-add').click();
    await shot('36-ajouter');
    await upload('abime.mp3', Buffer.from('rien'));
    await page.locator('#add-message', { hasText: 'ne peut pas être lu' }).waitFor();
    await upload('Ma_musique.wav', tuneWav());
    await page.locator('#add-convert').waitFor();
    await shot('37-conversion');
    await page.locator('#add-done').waitFor({ timeout: 60000 });
    assert.ok((await count()) >= 9 && (await count()) <= 16, `${await count()} notes au lieu de 10`);
    await shot('38-notes');
    await page.locator('#add-preview').click();
    assert.equal(await page.locator('#add-preview').textContent(), 'Arrêter');
    await page.locator('#add-create').click();
    await page.locator('#sheet').waitFor();
    assert.equal(await page.locator('#sheet-title').textContent(), 'Ma musique');
    await shot('39-converti');
    const found = await page.evaluate(() => new Promise((done) => {
      const r = indexedDB.open('pianote');
      r.onsuccess = () => { r.result.transaction('morceaux').objectStore('morceaux').getAll().onsuccess = (e) => done([...new Uint8Array(e.target.result[0].midi)]); };
    }));
    const heard = new Set(found.filter((_, i) => found[i - 1] === 0x90));
    for (const n of [...TUNE, 36, 43]) assert.ok(heard.has(n), `note ${n} absente`);
    await page.locator('[data-home]').click();
  });
  await check('annuler une conversion ne crée rien', async () => {
    const before = await page.locator('.song').count();
    await page.locator('#open-add').click();
    await upload('Autre.wav', tuneWav());
    await page.locator('#add [data-close]').click();
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('#add').isVisible(), false);
    assert.equal(await page.locator('.song').count(), before);
  });
  await check('aucune erreur avec les enregistrements', async () => assert.deepEqual(errors, []));
}

async function microphone() {
  const { page, errors, shot } = await open();
  await check('micro : la musique entendue devient un morceau', async () => {
    await page.locator('#open-add').click();
    await page.locator('#add-mic').click();
    await page.locator('#add-record').waitFor();
    await page.waitForTimeout(5000);
    await shot('40-micro');
    await page.locator('#mic-stop').click();
    await page.locator('#add-done').waitFor({ timeout: 60000 });
    await page.locator('#add-title').fill('Prise au micro');
    await page.locator('#add-create').click();
    await page.locator('#sheet').waitFor();
    assert.equal(await page.locator('#sheet-title').textContent(), 'Prise au micro');
  });
  await check('aucune erreur avec le micro', async () => assert.deepEqual(errors, []));
}

async function batch() {
  const { execFileSync } = await import('node:child_process');
  const { page, errors, shot } = await open();
  await page.screenshot({ path: `${SHOTS}/lot.png` });
  const zip = (name, sound) => {
    // Un vrai .zip compressé, fait par un autre outil que Pianote.
    execFileSync('python3', ['-c', `
import zipfile, json, sys
def midi(*notes):
    e = b''.join(bytes([0, 0x90, n, 80, 96, 0x80, n, 0]) for n in notes) + bytes([0, 255, 47, 0])
    return b'MThd' + bytes([0,0,0,6,0,0,0,1,0,96]) + b'MTrk' + len(e).to_bytes(4, 'big') + e
image = open('${SHOTS}/lot.png', 'rb').read()
with zipfile.ZipFile('${SHOTS}/${name}', 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('Générique étoilé.mid', midi(60, 64, 67))
    z.writestr('Générique étoilé.jpg', image)
    z.writestr('Générique étoilé fond.jpg', image)
    z.writestr('Niveau 1.mid', midi(62, 65))
    z.writestr('Eau calme.mid', midi(64, 71))
    z.writestr('Abîmé.mid', b'rien')
    if ${sound ? 'True' : 'False'}: z.write('${SHOTS}/micro.wav', 'Au piano.wav')
    z.writestr('morceaux.json', json.dumps([
      dict(fichier='Eau calme.mid', titre='Eau calme', artiste='Moi', categorie='Piano moderne', difficulte='Facile'),
      dict(fichier='Générique étoilé.mid', titre='Générique étoilé', artiste='Une série', categorie='Séries', difficulte='Facile'),
      dict(fichier='Niveau 1.mid', titre='Niveau 1', artiste='Un jeu', categorie='Jeux vidéo', difficulte='Avancé')], ensure_ascii=False))
`]);
    return `${SHOTS}/${name}`;
  };
  await check('lot : un .zip ajoute les morceaux, images et catégories, sans doublon', async () => {
    await page.locator('#open-add').click();
    await shot('41-ajouter');
    await page.locator('#add-batch').setInputFiles(zip('lot1.zip', true));
    await page.locator('#add-now', { hasText: 'Au piano' }).waitFor();
    await shot('42-lot');
    await page.locator('#add-report').waitFor({ timeout: 60000 });
    assert.match(await page.locator('#add-report').innerText(), /4 morceaux ajoutés[^]*1 point à vérifier/);
    await shot('43-lot-fini');
    await page.locator('#add-close').click();
    assert.equal(await page.locator('.card').count(), 6);
    await shot('44-bibliotheque');
    await page.locator('#order').selectOption('easy');
    const listed = () => page.locator('#songs').locator('h2, .card strong').allTextContents();
    const easy = await listed();
    assert.deepEqual(easy, ['Débutant', 'Au clair de la lune', 'Hymne à la joie', 'Facile', 'Eau calme', 'Générique étoilé', 'Avancé', 'Niveau 1', 'Difficulté non précisée', 'Au piano']);
    await shot('51-par-niveau');
    await page.reload();
    await page.locator('.card').first().waitFor();
    assert.deepEqual(await listed(), easy);
    await page.locator('#order').selectOption('hard');
    assert.deepEqual((await listed()).slice(0, 3), ['Avancé', 'Niveau 1', 'Facile']);
    await page.locator('#order').selectOption('title');
    assert.equal(await page.locator('#songs h2').count(), 0);
    await page.locator('#shelf button', { hasText: 'Piano moderne' }).click();
    assert.deepEqual(await page.locator('.song strong').allTextContents(), ['Eau calme']);
    await shot('53-piano-moderne');
    await page.locator('#shelf button', { hasText: 'Séries' }).click();
    assert.deepEqual(await page.locator('.song strong').allTextContents(), ['Générique étoilé']);
    assert.match(await page.locator('.art').first().getAttribute('style'), /blob:/);
    await page.locator('#shelf button', { hasText: 'Tous' }).click();
    await page.locator('#open-add').click();
    await page.locator('#add-batch').setInputFiles([zip('lot2.zip', false)]);
    await page.locator('#add-report').waitFor();
    assert.match(await page.locator('#add-report').innerText(), /3 morceaux déjà là/);
    await page.locator('#add-close').click();
    assert.equal(await page.locator('.card').count(), 6);
  });
  await check('lot : plusieurs fichiers choisis sans .zip', async () => {
    const midi = Buffer.from([...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from('MTrk'), 0, 0, 0, 12, 0, 0x90, 60, 80, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0]);
    await page.locator('#open-add').click();
    await page.locator('#add-batch').setInputFiles([{ name: 'Un.mid', mimeType: 'audio/midi', buffer: midi }, { name: 'Deux.mid', mimeType: 'audio/midi', buffer: midi }]);
    await page.locator('#add-report').waitFor();
    await page.locator('#add-close').click();
    assert.equal(await page.locator('.song', { hasText: 'Deux' }).count(), 1);
    // Le même contenu sous deux noms est la même musique : elle n'est ajoutée qu'une fois.
    assert.equal(await page.locator('.card').count(), 7);
  });
  await check('aucune erreur avec les lots', async () => assert.deepEqual(errors, []));
}

/** Ajoute des Examens déjà terminés, comme s'ils avaient été joués. */
const seed = (page, list) => page.evaluate((all) => new Promise((done) => {
  const r = indexedDB.open('pianote');
  r.onsuccess = () => {
    const t = r.result.transaction('essais', 'readwrite');
    for (const a of all) t.objectStore('essais').add({ hands: 'both', speed: 100, accuracy: a.score, counts: {}, missed: 0, wrong: 0, total: 9, tolerance: 'normale', source: 'piano', ...a });
    t.oncomplete = () => { r.result.close(); done(); };
  };
}), list);

async function shelves() {
  const { page, errors, shot } = await open();
  const pill = (name) => page.locator('#shelf button', { hasText: name });
  const cards = () => page.locator('.song strong').allTextContents();
  await check('favoris et collections : par profil, sans toucher aux morceaux', async () => {
    const all = await cards();
    await page.locator('.card .heart').first().click();
    assert.equal(await page.locator('.card .heart').first().getAttribute('aria-pressed'), 'true');
    await pill('Favoris').click();
    assert.deepEqual(await cards(), all.slice(0, 1));
    await page.locator('.song').first().click();
    await page.locator('#sheet-collections').click();
    await page.locator('#collection-name').fill('Du soir');
    await page.locator('#collection-save').click();
    assert.equal(await page.locator('#collection-list input').isChecked(), true);
    await shot('24-collections');
    await page.locator('#collections [data-close]').click();
    await page.locator('[data-home]').click();
    await page.reload();
    await pill('Du soir').click();
    assert.deepEqual(await cards(), all.slice(0, 1));
    await pill('Gérer').click();
    await page.locator('#collection-list .link', { hasText: 'Renommer' }).click();
    await page.locator('#collection-name').fill('Du matin');
    await page.locator('#collection-save').click();
    await shot('25-gerer');
    assert.equal(await pill('Du matin').count(), 1);
    const remove = page.locator('#collection-list .danger');
    await remove.click();
    await remove.click();
    assert.equal(await pill('Du matin').count(), 0);
    await page.locator('#collections [data-close]').click();
    assert.deepEqual(await cards(), all);
    await page.locator('#open-profiles').click();
    await page.locator('#profile-name').fill('Camille');
    await page.locator('#profile-save').click();
    await page.locator('#profiles [data-close]').click();
    assert.equal(await page.locator('.card .heart[aria-pressed=true]').count(), 0);
  });
  await check('aucune erreur avec les collections', async () => assert.deepEqual(errors, []));
}

async function trophies() {
  const { page, errors, shot, send } = await open();
  const song = 'au-clair-de-la-lune';
  await check('trophées : anciens Examens comptés, acquis pour toujours, statistiques justes', async () => {
    await seed(page, [
      { song, score: 62, speed: 50, date: '2026-12-20T10:00:00Z' },
      { song, score: 91, date: '2026-12-22T10:00:00Z' },
      { song, score: 78, hands: 'R', speed: 75, date: '2026-12-21T10:00:00Z' },
      { song: 'hymne-a-la-joie', score: 64, hands: 'L', speed: 50, date: '2026-12-23T10:00:00Z' },
      { song: 'exo-1', score: 95, date: '2026-12-24T10:00:00Z' },
    ]);
    await page.reload();
    const medals = page.locator(`[data-song="${song}"] .medal`);
    await medals.nth(2).waitFor();
    assert.equal(await medals.count(), 3);
    await shot('26-bibliotheque');
    await page.locator('#shelf-info .link').click();
    const text = await page.locator('#stats').innerText();
    // Les exercices des mains ne comptent pas dans les morceaux.
    assert.match(text, /Commencés\s+100\s%/);
    assert.match(text, /Terminés\s+50\s%/);
    assert.match(text, /Maîtrisés\s+50\s%/);
    assert.match(text, /Vitesses validées\s+25\s%\s+4 sur 16/);
    assert.match(text, /Trophées\s+50\s%\s+4 sur 8/);
    await shot('27-statistiques');
    await page.locator('#stats').evaluate((n) => n.scrollTo(0, 900));
    await shot('27-statistiques-suite');
    await page.locator('#stats-back').click();
    await page.locator(`[data-song="${song}"]`).click();
    await shot('28-fiche');
    await page.locator('#sheet-trophies').click();
    assert.match(await page.locator('#stats').innerText(), /Gagné le 22 déc/);
    await shot('29-stats-morceau');
    await page.locator('#stats-back').click();
    // Les Examens disparaissent, les trophées restent.
    await page.evaluate(() => new Promise((done) => {
      const r = indexedDB.open('pianote');
      r.onsuccess = () => { const t = r.result.transaction('essais', 'readwrite'); t.objectStore('essais').clear(); t.oncomplete = () => { r.result.close(); done(); }; };
    }));
    await page.reload();
    await medals.nth(2).waitFor();
    assert.equal(await medals.count(), 3);
  });
  await check('trophée annoncé à la fin de l’Examen', async () => {
    await addSmallSong(page);
    await page.evaluate(() => document.querySelector('#start-exam').addEventListener('click', () => {
      [60, 64, 67, 72].forEach((n, i) => setTimeout(() => {
        window.sim.send('e', 0x90, n, 80);
        setTimeout(() => window.sim.send('e', 0x80, n, 0), 440);
      }, 2500 + i * 500));
    }));
    await page.locator('#start-exam').click();
    await page.locator('#result').waitFor();
    assert.match(await page.locator('#result-trophies').textContent(), /Trophée Bronze gagné/);
    await page.waitForTimeout(500);
    await shot('30-trophee');
  });
  await check('aucune erreur avec les trophées', async () => assert.deepEqual(errors, []));
}

async function drills() {
  const { page, errors, shot, send } = await open();
  await check('exercices des mains : à part, avec leurs statistiques', async () => {
    await page.locator('#shelf button', { hasText: 'Exercices des mains' }).click();
    assert.equal(await page.locator('.drill').count(), 16);
    await shot('31-exercices');
    await page.locator('.drill').first().click();
    assert.equal(await page.locator('#sheet-trophies').isVisible(), false);
    assert.equal(await page.locator('#pick-cover').isVisible(), false);
    await shot('32-fiche-exercice');
    await page.locator('#start-exercise').click();
    await page.waitForTimeout(3000);
    await shot('33-exercice');
    await page.locator('#leave').click();
    await page.locator('[data-home]').click();
    await page.locator('#shelf-info .link').click();
    assert.match(await page.locator('#stats').innerText(), /Progression par famille/);
    await shot('34-stats-exercices');
  });
  await check('aucune erreur avec les exercices', async () => assert.deepEqual(errors, []));
}

async function backup() {
  const a = await open();
  const b = await open();
  await check('sauvegarde : tout se retrouve sur un autre iPad, sans doublon', async () => {
    await addSmallSong(a.page);
    await a.page.locator('#open-edit').click();
    await a.page.locator('#edit-level').selectOption('Facile');
    await a.page.locator('#sheet-info', { hasText: 'Facile' }).waitFor();
    await a.page.locator('#edit [data-close]').click();
    await a.page.locator('#sheet-favorite').click();
    await a.page.locator('[data-home]').click();
    await a.page.locator('#open-profiles').click();
    await a.page.locator('.profile .link', { hasText: 'Renommer' }).click();
    await a.page.locator('#profile-name').fill('Alex');
    await a.page.locator('#profile-save').click();
    await a.page.locator('#profiles [data-close]').click();
    await seed(a.page, [{ song: 'hymne-a-la-joie', score: 92, date: '2026-12-22T10:00:00Z' }]);
    await a.page.reload();
    await a.page.locator('[data-song="hymne-a-la-joie"] .medal').first().waitFor();
    await a.page.locator('#library [data-settings]').click();
    await a.page.locator('#set-speed').selectOption('75');
    await a.page.locator('#set-ahead').selectOption('5');
    await a.page.locator('#set-other').fill('40');
    await a.page.locator('#make-backup').click();
    await a.page.locator('#make-backup', { hasText: 'prêt' }).waitFor();
    await a.shot('35-sauvegarde');
    await a.page.evaluate(() => { navigator.canShare = undefined; });
    const [file] = await Promise.all([a.page.waitForEvent('download'), a.page.locator('#make-backup').click()]);
    const path = await file.path();
    const { readFileSync } = await import('node:fs');
    const load = async () => {
      if (!(await b.page.locator('#settings').isVisible())) await b.page.locator('#library [data-settings]').click();
      await Promise.all([b.page.waitForEvent('load'), b.page.locator('#load-backup').setInputFiles({ name: 's.json', mimeType: 'application/json', buffer: readFileSync(path) })]);
      await b.page.locator('[data-song="hymne-a-la-joie"] .medal').nth(2).waitFor();
    };
    await load();
    await load();
    assert.equal(await b.page.locator('#open-profiles span').textContent(), 'Alex');
    assert.equal(await b.page.locator('.song', { hasText: 'Petit' }).count(), 1);
    assert.equal(await b.page.locator('.card .heart[aria-pressed=true]').count(), 1);
    await b.page.locator('[data-song="hymne-a-la-joie"]').click();
    assert.match(await b.page.locator('#sheet-best').textContent(), /à 75\s%/);
    await b.page.locator('#sheet-stats').click();
    assert.match(await b.page.locator('#stats').innerText(), /Examens terminés\s+1\s/);
    // Le morceau ajouté est jouable, pas seulement affiché.
    await b.page.locator('#stats-back').click();
    await b.page.locator('[data-home]').click();
    await b.page.locator('.song', { hasText: 'Petit' }).click();
    assert.match(await b.page.locator('#sheet-info').textContent(), /Facile/);
  });
  await check('fichier quelconque refusé, rien n’est perdu', async () => {
    await b.page.locator('[data-home]').click();
    await b.page.locator('#library [data-settings]').click();
    await b.page.locator('#load-backup').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
    await b.page.locator('#backup-message', { hasText: 'pas une sauvegarde' }).waitFor();
  });
  await check('aucune erreur avec la sauvegarde', async () => assert.deepEqual([...a.errors, ...b.errors], []));
}

async function twoProfiles() {
  const { page, errors, shot } = await open();
  const best = () => page.locator('#sheet-best').textContent();
  const letters = () => page.locator('#set-letters').isChecked();
  await check('profils : scores et réglages séparés, morceaux communs', async () => {
    // Un résultat fait avant l'arrivée des profils.
    await page.evaluate(() => new Promise((done) => {
      const r = indexedDB.open('pianote');
      r.onsuccess = () => {
        const t = r.result.transaction('essais', 'readwrite');
        t.objectStore('essais').add({ song: 'hymne-a-la-joie', hands: 'both', speed: 100, score: 77, date: '' });
        t.oncomplete = () => { r.result.close(); done(); };
      };
    }));
    await page.reload();
    const song = () => page.locator('[data-song="hymne-a-la-joie"]').click();
    await song();
    assert.match(await best(), /77\s%/);
    await page.locator('[data-home]').click();
    await page.locator('#open-profiles').click();
    await page.locator('.profile .link', { hasText: 'Renommer' }).click();
    await page.locator('#profile-name').fill('Alex');
    await page.locator('#profile-save').click();
    await page.locator('#profile-name').fill('Camille');
    await page.locator('#profile-save').click();
    await shot('18-profils');
    await page.locator('#profiles [data-close]').click();
    assert.equal(await page.locator('#open-profiles span').textContent(), 'Camille');
    await shot('19-accueil');
    await song();
    assert.match(await best(), /Pas encore/);
    await page.locator('[data-home]').click();
    await page.locator('#library [data-settings]').click();
    await page.locator('#set-letters').click();
    await page.locator('#settings [data-close]').click();
    // À deux, le choix du profil s'affiche à l'ouverture.
    await page.reload();
    await page.locator('#profiles').waitFor();
    assert.equal(await letters(), false);
    await page.locator('.profile', { hasText: 'Alex' }).locator('button').first().click();
    assert.equal(await letters(), true);
    await song();
    assert.match(await best(), /77\s%/);
  });
  await check('aucune erreur avec les profils', async () => assert.deepEqual(errors, []));
}

async function unplugged() {
  const { page, errors, shot, status } = await open();
  const playing = async () => (await page.locator('#play').getAttribute('aria-label')) === 'Pause';
  const act = (name) => page.locator('#notice button', { hasText: name }).click();
  await check('piano débranché : pause, choix, décompte, reprise sans note manquée', async () => {
    // Notes espacées et coupure minutée dans la page : un ordinateur chargé ne la décale pas sur la note suivante.
    await addSmallSong(page, 120);
    await page.evaluate(() => document.querySelector('#start-exam').addEventListener('click', () => setTimeout(() => window.sim.unplug(), 2700), { once: true }));
    await page.locator('#start-exam').click();
    await page.locator('#notice').waitFor();
    assert.equal(await playing(), false);
    await shot('15-debranche');
    await page.locator('#play').click();
    assert.equal(await playing(), false);
    await page.evaluate(() => window.sim.plug());
    await act('Reprendre avec le piano');
    await page.waitForTimeout(500);
    await shot('16-decompte');
    // Nouvelle coupure pendant le décompte : il est annulé.
    await page.evaluate(() => window.sim.unplug());
    await page.waitForTimeout(3500);
    assert.equal(await playing(), false);
    await act('Continuer en tactile');
    assert.equal(await status(), 'Tactile');
    await page.waitForTimeout(3000);
    assert.equal(await playing(), true);
    await page.evaluate(() => window.sim.plug());
    assert.equal(await status(), 'Tactile');
    assert.equal(await playing(), true);
    await act('Rester en tactile');
    await page.locator('#result').waitFor();
    // La première note était en cours pendant la coupure : elle ne compte pas.
    assert.match(await page.locator('#result').innerText(), /Manquées\s*3/);
  });
  await check('aucune erreur au débranchement', async () => assert.deepEqual(errors, []));
}

async function sizes() {
  const { page, errors, shot } = await open();
  await check('fiche : tout tient sans défiler, quelle que soit la barre du navigateur', async () => {
    await addSmallSong(page);
    await page.locator('#open-edit').click();
    await page.locator('#edit-title').fill('Un titre de morceau vraiment assez long pour deux lignes');
    await page.locator('#edit-artist').fill('Une artiste');
    await page.locator('#edit-artist').blur();
    await page.locator('#sheet-artist', { hasText: 'Une artiste' }).waitFor();
    await page.locator('#edit [data-close]').click();
    await page.locator('#seg-hands [data-value="R"]').click();
    for (const [width, height] of [[1194, 834], [1194, 760], [1194, 700], [1194, 660], [1024, 700]]) {
      await page.setViewportSize({ width, height });
      const box = await page.locator('#sheet').evaluate((n) => [n.scrollHeight - n.clientHeight, n.scrollWidth - n.clientWidth]);
      assert.deepEqual(box, [0, 0], `${width} x ${height}`);
      await shot(`45-fiche-${width}-${height}`);
    }
  });
  await check('écoute : tout joue seul, puis « À toi de jouer » lance l’Exercice', async () => {
    await page.setViewportSize({ width: 1194, height: 760 });
    await page.locator('[data-home]').click();
    await page.locator('[data-song="hymne-a-la-joie"]').click();
    await page.locator('#seg-hands [data-value="both"]').click();
    await page.locator('#start-listen').click();
    await page.waitForTimeout(3300);
    await shot('46-ecoute');
    await page.locator('#try-song').click();
    const pressed = () => page.locator('#mode-bar button').evaluateAll((all) => all.map((b) => b.ariaPressed).join());
    assert.equal(await pressed(), 'false,true');
    await shot('49-a-toi-de-jouer');
    const before = await page.locator('#measure').textContent();
    await page.locator('#hear-song').click();
    assert.equal(await pressed(), 'true,false');
    assert.equal(await page.locator('#measure').textContent(), before);
    await page.locator('#try-song').click();
    assert.equal(await pressed(), 'false,true');
    await page.waitForTimeout(3500);
    // L'Exercice attend la note : le morceau n'avance plus seul.
    assert.match(await page.locator('#measure').textContent(), /Mesure [12]$/);
    await page.locator('#leave').click();
  });
  await check('aucune erreur avec ces écrans', async () => assert.deepEqual(errors, []));
}

async function backdrop() {
  const { page, errors, shot } = await open();
  await check('fond : l’image s’arrête au ras du clavier, à toutes les tailles', async () => {
    await page.locator('[data-song="hymne-a-la-joie"]').click();
    await page.locator('#start-listen').click();
    for (const [width, height] of [[1194, 834], [1194, 760], [1024, 700], [800, 340]]) {
      await page.setViewportSize({ width, height });
      const bottom = await page.locator('#backdrop').evaluate((e) => e.getBoundingClientRect().bottom);
      const wanted = height - Math.min(250, Math.max(110, height * 0.31));
      assert.ok(Math.abs(bottom - wanted) < 1, `${bottom} au lieu de ${wanted}`);
    }
    for (const width of [1024, 1194]) {
      await page.setViewportSize({ width, height: 760 });
      const [zoom, bar] = [await page.locator('#zoom').boundingBox(), await page.locator('#mode-bar').boundingBox()];
      assert.ok(zoom.x >= 0 && zoom.x + zoom.width <= bar.x, `zoom jusqu'à ${zoom.x + zoom.width}, barre à ${bar.x}`);
    }
    await page.waitForTimeout(500);
    await shot('48-fond');
  });
  await check('fond : les deux morceaux fournis ont le leur, et le flou suit le réglage', async () => {
    const drawn = [];
    for (const id of ['hymne-a-la-joie', 'au-clair-de-la-lune']) {
      await page.locator('#leave').click();
      await page.locator('[data-home]').click();
      const card = page.locator(`[data-song="${id}"]`).first();
      await card.click();
      await page.locator('#start-listen').click();
      await page.locator('#backdrop canvas').waitFor();
      drawn.push(await page.locator('#backdrop canvas').evaluate((e) => e.toDataURL()));
      await page.waitForTimeout(3500);
      await shot(`50-fond-${id}`);
    }
    assert.notEqual(drawn[0], drawn[1]);
    await page.locator('#game [data-settings]').click();
    await page.locator('#set-blur').fill('0');
    const sharp = await page.locator('#backdrop canvas').evaluate((e) => e.width);
    assert.ok(sharp > 2000, `${sharp} points de large sans flou`);
    await page.locator('#settings [data-close]').click();
  });
  await check('aucune erreur avec le fond', async () => assert.deepEqual(errors, []));
}

async function frozenSound() {
  const { page, errors, shot } = await open();
  await check('son figé comme sur l’iPad : le morceau avance quand même, puis le son revient', async () => {
    // Le moteur se dit « en marche », mais son horloge ne bouge pas.
    await page.evaluate(() => {
      const real = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime').get;
      window.made = 0;
      window.frozen = true;
      const Native = window.AudioContext;
      window.AudioContext = class extends Native {
        constructor(o) { super(o); this.n = ++window.made; }
        get currentTime() { return this.n === 1 || window.frozen ? 0 : real.call(this); }
      };
    });
    await page.locator('[data-song="hymne-a-la-joie"]').click();
    await page.locator('#start-listen').click();
    await page.locator('#notice', { hasText: 'son' }).waitFor();
    await page.waitForTimeout(5800);
    assert.match(await page.locator('#measure').textContent(), /Mesure [2-9]/);
    await shot('47-son-bloque');
    await page.evaluate(() => { window.frozen = false; });
    await page.locator('#notice-actions button').click();
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.made), 2);
    assert.equal(await page.locator('#notice').isVisible(), false);
    const m = Number((await page.locator('#measure').textContent()).split(' ')[1]);
    await page.waitForTimeout(2500);
    const after = Number((await page.locator('#measure').textContent()).split(' ')[1]);
    assert.ok(after > m && after <= m + 2, `${m} puis ${after}`);
  });
  await check('son : refait au toucher après un retour dans l’application, sans arrêter le morceau', async () => {
    const measure = async () => Number((await page.locator('#measure').textContent()).split(' ')[1]);
    const before = await measure();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.locator('#game [data-settings]').click();
    assert.equal(await page.evaluate(() => window.made), 3);
    await page.waitForTimeout(900);
    const after = await measure();
    assert.ok(after >= before && after <= before + 1, `${before} puis ${after}`);
    assert.equal(await page.locator('#notice').isVisible(), false);
    await page.locator('#open-diagnostic').click();
    await page.locator('#diag-test').click();
    await page.locator('#diag-sound', { hasText: 'son fabriqué : oui' }).waitFor({ timeout: 3000 });
    assert.match(await page.locator('#diag-sound').textContent(), /running.*refait 3 fois.*images par seconde/);
    await shot('52-diagnostic-son');
  });
  await check('aucune erreur avec le son figé', async () => assert.deepEqual(errors, []));
}

async function noMidi() {
  const safari = await browser.newContext({ viewport: { width: 1194, height: 790 } });
  await safari.addInitScript(() => { Navigator.prototype.requestMIDIAccess = undefined; });
  const p2 = await safari.newPage();
  await p2.goto(URL);
  await check('navigateur sans MIDI : message clair', async () =>
    assert.match(await p2.locator('#hint-text').textContent(), /MIDIWeb/));
}

try {
  // « node tests/ui.mjs exam » ne lance que ce groupe.
  const groups = { keyboard, songs, imports, recordings, microphone, batch, exercise, longNote, exam, loop, speeds, shelves, trophies, drills, backup, twoProfiles, unplugged, sizes, backdrop, frozenSound, noMidi };
  const chosen = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(groups);
  const results = await Promise.allSettled(chosen.map((name) => groups[name]()));
  const failed = results.filter((r) => r.status === 'rejected');
  failed.forEach((f) => console.error('✗', String(f.reason.stack).slice(0, 900)));
  if (failed.length) process.exitCode = 1;
  console.log(`${ok} vérifications réussies`);
} finally {
  await browser.close();
  process.kill(-server.pid);
}
