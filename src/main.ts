import './style.css';
import { CATEGORIES } from './art';
import { fit } from './canvas';
import { Diagnostic } from './diagnostic';
import { PressedKeys } from './keys-state';
import { Library, type Entry } from './library';
import { MidiInput, type MidiState, type Received } from './midi';
import { Minimap } from './minimap';
import { frenchOf, isOnKeyboard, keyOf, letterOf, octaveOf } from './notes';
import { LEAD_IN, Player } from './player';
import { loadSettings, saveSettings } from './settings';
import { measureAt, type Hand } from './song';
import { Stage } from './stage';
import { Synth } from './synth';
import { FULL_VIEW, isFull, MIN_SIZE, viewFor, zoom, type View } from './view';

const PIANO = 'piano';
const TOUCH_VELOCITY = 80;
const SPEEDS = [25, 50, 75, 100, 125, 150, 175, 200];
const ZOOM_VISIBLE_MS = 3000;

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => el<HTMLButtonElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
const canvas = (id: string) => el<HTMLCanvasElement>(id);
const each = (selector: string, action: (e: HTMLElement) => void) =>
  document.querySelectorAll<HTMLElement>(selector).forEach(action);

type HandChoice = 'L' | 'R' | 'both';
type SoundChoice = 'all' | 'other' | 'none';
const choice: { hands: HandChoice; sound: SoundChoice; speed: number } = { hands: 'both', sound: 'all', speed: 100 };

const settings = loadSettings();
const pressed = new PressedKeys();
const synth = new Synth();
const library = new Library();
const player = new Player(synth, refreshPlayer);
const midi = new MidiInput(onMidi, refreshStatus, () => pressed.releaseSource(PIANO).forEach(keyUp));
const stage = new Stage(canvas('stage'), pressed, settings, player, {
  keyDown(note, id) {
    synth.unlock();
    if (settings.touchSound) synth.play(note, TOUCH_VELOCITY);
    pressed.press(note, `doigt-${id}`, TOUCH_VELOCITY);
    keyDown(note);
  },
  keyUp(note, id) {
    if (pressed.release(note, `doigt-${id}`)) keyUp(note);
    synth.release(note);
  },
  setView,
  touchNotes: showZoom,
});
const minimap = new Minimap(canvas('minimap'), pressed, settings, (view) => {
  showZoom();
  setView(view);
});
const diagnostic = new Diagnostic(midi, pressed, () => STATUS[midi.state].long());
let current: Entry | null = null;
let hasPlayed = false;

const STATUS: Record<MidiState, { short: string; tone: string; long: () => string; action?: string }> = {
  unsupported: {
    short: 'Navigateur non compatible', tone: 'bad',
    long: () => 'Ce navigateur ne peut pas recevoir les notes du piano. Ouvre Pianote dans MIDIWeb Browser.',
  },
  waiting: {
    short: 'Piano non connecté', tone: 'wait', action: 'Connecter le piano',
    long: () => 'Branche le piano à l’iPad, puis autorise l’accès MIDI.',
  },
  denied: {
    short: 'Accès refusé', tone: 'bad', action: 'Réessayer',
    long: () => `L’accès MIDI a été refusé. Recharge la page et choisis « Autoriser ». ${midi.error}`.trim(),
  },
  none: {
    short: 'Aucun piano', tone: 'wait', action: 'Rechercher le piano',
    long: () => 'Aucun piano trouvé. Vérifie qu’il est allumé et que le câble est branché.',
  },
  detected: {
    short: 'Piano détecté', tone: 'wait',
    long: () => `${midi.deviceName} est détecté. Joue une touche pour vérifier que les notes arrivent.`,
  },
  live: {
    short: 'Piano connecté', tone: 'good',
    long: () => `${midi.deviceName} est connecté et ses notes arrivent.`,
  },
};

// --- Notes jouées -----------------------------------------------------------

function onMidi(m: Received): void {
  const e = m.event;
  if ((e.type === 'on' || e.type === 'off') && isOnKeyboard(e.note)) {
    if (e.type === 'on') {
      pressed.press(e.note, PIANO, e.velocity);
      keyDown(e.note);
    } else if (pressed.release(e.note, PIANO)) keyUp(e.note);
  }
  diagnostic.receive(m);
}

function keyDown(note: number): void {
  if (!hasPlayed) {
    hasPlayed = true;
    refreshStatus();
  }
  stage.noteOn(note);
  minimap.draw();
  showLast();
}

function keyUp(note: number): void {
  stage.noteOff(note);
  minimap.draw();
  showLast();
}

/** Nom des notes jouées, seulement sur le clavier sans morceau. */
function showLast(): void {
  const notes = player.song ? [] : pressed.notes();
  el('last').classList.toggle('show', notes.length > 0);
  if (notes.length === 0) return;
  const letters = document.createElement('small');
  letters.textContent = notes.map((n) => letterOf(n) + octaveOf(n)).join('  ');
  el('last').replaceChildren(notes.map(frenchOf).join(' '), letters);
}

function refreshStatus(): void {
  const s = STATUS[midi.state];
  each('[data-status]', (chip) => {
    chip.dataset.tone = s.tone;
    chip.querySelector('span')!.textContent = s.short;
  });
  el('hint-text').textContent = s.long();
  button('connect').hidden = !s.action;
  button('connect').textContent = s.action ?? '';
  el('hint').hidden = !!player.song || midi.state === 'live' || hasPlayed;
  if (diagnostic.dialog.open) diagnostic.draw();
}

// --- Écrans -----------------------------------------------------------------

function show(screen: 'library' | 'sheet' | 'game'): void {
  each('.screen', (s) => (s.hidden = s.id !== screen));
}

function message(id: 'library-message' | 'sheet-message', text = ''): void {
  el(id).textContent = text;
  el(id).hidden = !text;
}

function paint(node: HTMLElement, url: string): void {
  node.style.backgroundImage = `url("${url}")`;
}

const minutes = (seconds: number) =>
  `${Math.floor(seconds / 60)} min ${String(Math.round(seconds % 60)).padStart(2, '0')}`;

function renderLibrary(): void {
  const cards = library.entries.map((entry) => {
    const card = document.createElement('button');
    card.className = 'song';
    card.dataset.song = entry.id;
    const art = document.createElement('span');
    art.className = 'art';
    paint(art, entry.cover);
    const title = document.createElement('strong');
    title.textContent = entry.title;
    const about = document.createElement('small');
    about.textContent = entry.artist || entry.category;
    card.append(art, title, about);
    card.onclick = () => openSheet(entry.id);
    return card;
  });
  const add = document.createElement('label');
  add.className = 'song add';
  add.innerHTML =
    '<span class="art" aria-hidden="true">+</span><strong>Ajouter un morceau</strong><small>Fichier MIDI</small><input id="add-song" type="file" accept=".mid,.midi,audio/midi,audio/x-midi" />';
  add.querySelector('input')!.onchange = async (e) => {
    const field = e.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
    message('library-message');
    try {
      const id = await library.add(file);
      renderLibrary();
      openSheet(id);
    } catch (error) {
      message('library-message', error instanceof Error ? error.message : 'Ce morceau n’a pas pu être ajouté.');
    }
  };
  el('songs').replaceChildren(...cards, add);
}

function goHome(): void {
  message('sheet-message');
  message('library-message');
  renderLibrary();
  show('library');
}

function openSheet(id: string): void {
  current = library.find(id) ?? null;
  if (!current) return goHome();
  const { song } = current;
  paint(el('sheet-art'), current.background);
  paint(el('sheet-cover'), current.cover);
  el('sheet-title').textContent = current.title;
  el('sheet-artist').textContent = current.artist;
  el('sheet-info').textContent = [
    current.category,
    current.level,
    minutes(song.duration),
    `${song.measures.length} mesure${song.measures.length > 1 ? "s" : ""}`,
  ].filter(Boolean).join(', ');
  el('sheet-fields').hidden = !current.own;
  input('edit-title').value = current.title;
  input('edit-artist').value = current.artist;
  el<HTMLSelectElement>('edit-category').value = current.category;
  button('reset-art').hidden = !current.stored.cover && !current.stored.background;
  button('delete-song').hidden = !current.own;
  button('delete-song').textContent = 'Supprimer';
  el('hands-note').hidden = !current.own;
  el('hands-note').querySelector('span')!.textContent =
    song.handSource === 'estimation' ? 'Mains séparées par estimation.' : 'Mains lues dans le fichier.';
  refreshChoices();
  show('sheet');
}

/** Applique une modification au morceau ouvert, puis réaffiche sa fiche. */
async function changeCurrent(action: (id: string) => Promise<void>): Promise<void> {
  if (!current) return;
  const { id } = current;
  try {
    message('sheet-message');
    await action(id);
    // L'utilisateur a pu quitter la fiche pendant l'enregistrement.
    if (!el('sheet').hidden && current?.id === id) openSheet(id);
  } catch (error) {
    message('sheet-message', error instanceof Error ? error.message : 'La modification n’a pas pu être enregistrée.');
  }
}

function startSong(): void {
  if (!current) return;
  const { song, background } = current;
  player.load(song);
  player.audible = (hand) =>
    choice.sound === 'all' || (choice.sound === 'other' && choice.hands !== 'both' && hand !== choice.hands);
  stage.shows = (hand: Hand) => choice.hands === 'both' || hand === choice.hands;
  paint(el('backdrop').firstElementChild as HTMLElement, background);
  el('timeline').setAttribute('aria-valuemax', String(song.measures.length));
  el('measures').textContent = String(song.measures.length);
  enterGame(true);
  if (!settings.locked) {
    const notes = song.notes.filter((n) => stage.shows(n.hand)).map((n) => n.note);
    if (notes.length) {
      const last = keyOf(Math.max(...notes))!;
      setView(viewFor(keyOf(Math.min(...notes))!.x, last.x + last.width));
    }
  }
  player.play();
}

function openFree(): void {
  player.pause();
  player.song = null;
  synth.unlock();
  enterGame(false);
}

function enterGame(withSong: boolean): void {
  el('backdrop').hidden = !withSong || !settings.showBackground;
  for (const id of ['play', 'timeline', 'speed-pill']) el(id).hidden = !withSong;
  el('free-title').hidden = withSong;
  show('game');
  stage.reset();
  minimap.draw();
  refreshStatus();
  refreshPlayer();
  showLast();
  showZoom();
}

function leaveGame(): void {
  player.pause();
  synth.stopAll();
  const hadSong = !!player.song;
  player.song = null;
  if (hadSong && current) openSheet(current.id);
  else goHome();
}

// --- Lecture ----------------------------------------------------------------

function refreshPlayer(): void {
  const icon = player.playing ? 'pause' : player.ended ? 'again' : 'play';
  el('play-icon').setAttribute('href', `#i-${icon}`);
  button('play').setAttribute('aria-label', { pause: 'Pause', again: 'Recommencer', play: 'Lecture' }[icon]);
  drawTimeline();
  stage.draw();
}

function drawTimeline(): void {
  const { song } = player;
  if (!song || el('game').hidden) return;
  const time = Math.max(0, player.position);
  const measure = measureAt(song, time);
  const label = `Mesure ${measure}`;
  if (el('measure').textContent !== label) {
    el('measure').textContent = label;
    el('timeline').setAttribute('aria-valuenow', String(measure));
  }
  const { ctx, w, h } = fit(canvas('ticks'));
  ctx.clearRect(0, 0, w, h);
  // Quatre traits par mesure, ou moins si le morceau est long.
  const { measures, duration } = song;
  const per = [4, 2, 1].find((n) => measures.length * n * 5 < w) ?? 0;
  const count = per ? measures.length * per : Math.floor(w / 5);
  for (let i = 0; i < count; i++) {
    const m = Math.floor(i / per);
    const from = per ? measures[m]! : 0;
    const to = per ? (measures[m + 1] ?? duration) : 0;
    const at = per ? from + ((to - from) * (i % per)) / per : (i / count) * duration;
    ctx.fillStyle = at <= time ? '#ffc247' : 'rgb(255 255 255 / .3)';
    const tall = per > 0 && i % per === 0;
    ctx.beginPath();
    ctx.roundRect((at / duration) * (w - 6) + 1.5, h / 2 - (tall ? 6 : 4), 2.5, tall ? 12 : 8, 1.2);
    ctx.fill();
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.roundRect((time / duration) * (w - 6), h / 2 - 11, 5, 22, 2.5);
  ctx.fill();
  if (player.playing) requestTimeline();
}

let timelineFrame = 0;
function requestTimeline(): void {
  if (timelineFrame) return;
  timelineFrame = requestAnimationFrame(() => {
    timelineFrame = 0;
    drawTimeline();
  });
}

function bindTimeline(): void {
  const bar = el('timeline');
  let finger: number | null = null;
  const seek = (e: PointerEvent) => {
    const r = canvas('ticks').getBoundingClientRect();
    const part = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    player.seek(part === 0 ? -LEAD_IN : part * player.song!.duration);
  };
  bar.addEventListener('pointerdown', (e) => {
    finger = e.pointerId;
    bar.setPointerCapture(finger);
    seek(e);
  });
  bar.addEventListener('pointermove', (e) => e.pointerId === finger && seek(e));
  for (const type of ['pointerup', 'pointercancel'] as const) bar.addEventListener(type, () => (finger = null));
  bar.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const { song } = player;
    if (!step || !song) return;
    const m = measureAt(song, player.position) - 1 + step;
    player.seek(song.measures[Math.min(song.measures.length - 1, Math.max(0, m))]!);
  });
}

// --- Choix et réglages ------------------------------------------------------

function segmented<T extends string | number>(id: string, options: [T, string][], pick: (value: T) => void): void {
  el(id).replaceChildren(
    ...options.map(([value, label]) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'radio');
      b.dataset.value = String(value);
      b.textContent = label;
      b.onclick = () => {
        pick(value);
        refreshChoices();
      };
      return b;
    }),
  );
}

function refreshChoices(): void {
  // « L'autre main » n'a de sens que si une seule main est affichée.
  if (choice.hands === 'both' && choice.sound === 'other') choice.sound = 'all';
  for (const [id, value] of [['seg-hands', choice.hands], ['seg-sound', choice.sound], ['seg-speed', choice.speed]] as const) {
    el(id).querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === String(value))));
  }
  el('seg-sound').querySelector<HTMLButtonElement>('[data-value="other"]')!.disabled = choice.hands === 'both';
  el<HTMLSelectElement>('speed').value = String(choice.speed);
}

function setSpeed(value: number): void {
  choice.speed = value;
  player.speed = value / 100;
}

function setView(view: View): void {
  settings.view = view;
  applySettings();
}

let zoomTimer = 0;
/** Le zoom reste affiché sur le clavier seul, et s'efface pendant un morceau. */
function showZoom(): void {
  el('zoom').classList.remove('away');
  window.clearTimeout(zoomTimer);
  if (player.song) zoomTimer = window.setTimeout(() => el('zoom').classList.add('away'), ZOOM_VISIBLE_MS);
}

function applySettings(): void {
  saveSettings(settings);
  const { locked, view } = settings;
  button('zoom-in').disabled = locked || view.size <= MIN_SIZE;
  button('zoom-out').disabled = button('zoom-full').disabled = locked || isFull(view);
  button('zoom-lock').setAttribute('aria-pressed', String(locked));
  button('zoom-lock').textContent = locked ? 'Verrouillé' : 'Verrouiller';
  input('set-letters').checked = settings.letters;
  input('set-effects').checked = settings.effects;
  input('set-sound').checked = settings.touchSound;
  input('set-background').checked = settings.showBackground;
  input('set-volume').value = String(settings.volume);
  input('set-dim').value = String(settings.dim);
  input('set-blur').value = String(settings.blur);
  synth.volume = settings.volume / 100;
  const backdrop = el('backdrop');
  backdrop.hidden = !player.song || !settings.showBackground;
  backdrop.style.setProperty('--dim', String(settings.dim / 100));
  const image = backdrop.firstElementChild as HTMLElement;
  image.style.filter = settings.blur ? `blur(${settings.blur}px)` : '';
  // L'image déborde un peu, pour que le flou ne laisse pas de bord clair.
  image.style.inset = `${-2 * settings.blur}px`;
  stage.draw();
  minimap.draw();
}

function bindSettings(): void {
  const toggles = { 'set-letters': 'letters', 'set-effects': 'effects', 'set-sound': 'touchSound', 'set-background': 'showBackground' } as const;
  for (const [id, key] of Object.entries(toggles)) {
    input(id).onchange = () => {
      settings[key] = input(id).checked;
      applySettings();
    };
  }
  const sliders = { 'set-volume': 'volume', 'set-dim': 'dim', 'set-blur': 'blur' } as const;
  for (const [id, key] of Object.entries(sliders)) {
    input(id).oninput = () => {
      settings[key] = Number(input(id).value);
      applySettings();
    };
  }
}

// --- Branchements -----------------------------------------------------------

segmented<HandChoice>('seg-hands', [['L', 'Gauche'], ['R', 'Droite'], ['both', 'Les deux']], (v) => (choice.hands = v));
segmented<SoundChoice>('seg-sound', [['all', 'Tout'], ['other', 'L’autre main'], ['none', 'Rien']], (v) => (choice.sound = v));
segmented<number>('seg-speed', SPEEDS.map((s) => [s, String(s)]), setSpeed);
el('speed').replaceChildren(...SPEEDS.map((s) => new Option(`${s} %`, String(s))));
el('speed').onchange = () => setSpeed(Number(el<HTMLSelectElement>('speed').value));
el('edit-category').replaceChildren(...Object.keys(CATEGORIES).map((c) => new Option(c, c)));

button('open-free').onclick = openFree;
each('[data-home]', (b) => (b.onclick = goHome));
button('start').onclick = startSong;
button('leave').onclick = leaveGame;
button('play').onclick = () => player.toggle();
bindTimeline();

input('edit-title').onchange = () => void changeCurrent((id) => library.change(id, { title: input('edit-title').value.trim() || 'Sans titre' }));
input('edit-artist').onchange = () => void changeCurrent((id) => library.change(id, { artist: input('edit-artist').value.trim() }));
el('edit-category').onchange = () => void changeCurrent((id) => library.change(id, { category: el<HTMLSelectElement>('edit-category').value }));
button('swap-hands').onclick = () => void changeCurrent((id) => library.change(id, { swapped: !current?.stored.swapped }));
button('reset-art').onclick = () => void changeCurrent((id) => library.change(id, { cover: undefined, background: undefined }));
for (const [id, kind] of [['pick-cover', 'cover'], ['pick-background', 'background']] as const) {
  input(id).onchange = () => {
    const file = input(id).files?.[0];
    input(id).value = '';
    if (file) void changeCurrent((song) => library.setImage(song, kind, file));
  };
}
button('delete-song').onclick = async () => {
  const b = button('delete-song');
  if (b.textContent === 'Supprimer') {
    b.textContent = 'Toucher encore pour supprimer';
    return;
  }
  if (current) await library.remove(current.id);
  goHome();
};

button('zoom-in').onclick = () => setView(zoom(settings.view, 1 / 1.4));
button('zoom-out').onclick = () => setView(zoom(settings.view, 1.4));
button('zoom-full').onclick = () => setView({ ...FULL_VIEW });
button('zoom-lock').onclick = () => {
  settings.locked = !settings.locked;
  applySettings();
};
el('zoom').addEventListener('pointerdown', showZoom);

const settingsDialog = el<HTMLDialogElement>('settings');
each('[data-settings]', (b) => (b.onclick = () => {
  player.pause();
  settingsDialog.showModal();
}));
each('[data-status]', (b) => (b.onclick = () => {
  player.pause();
  diagnostic.open();
}));
button('open-diagnostic').onclick = () => {
  settingsDialog.close();
  diagnostic.open();
};
button('connect').onclick = () => void midi.connect();
button('reconnect').onclick = () => void midi.connect();
each('[data-close]', (b) => (b.onclick = () => b.closest('dialog')!.close()));
bindSettings();

// Empêche le zoom de la page elle-même par pincement ou double appui.
for (const type of ['gesturestart', 'dblclick']) document.addEventListener(type, (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => document.hidden && player.pause());
new ResizeObserver(() => {
  stage.draw();
  minimap.draw();
  drawTimeline();
}).observe(document.body);

applySettings();
refreshStatus();
library
  .load()
  .catch(() => message('library-message', 'Tes morceaux ajoutés n’ont pas pu être chargés. Le stockage de l’application est peut-être bloqué.'))
  .finally(renderLibrary);
void midi.connect();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // Sans cette étape, l'application marche, mais seulement avec Internet.
  });
}
