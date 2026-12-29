import './style.css';
import { Diagnostic } from './diagnostic';
import { PressedKeys } from './keys-state';
import { MidiInput, type MidiState, type Received } from './midi';
import { Minimap } from './minimap';
import { frenchOf, isOnKeyboard, letterOf, octaveOf } from './notes';
import { loadSettings, saveSettings } from './settings';
import { Stage } from './stage';
import { Synth } from './synth';
import { FULL_VIEW, isFull, MIN_SIZE, zoom, type View } from './view';

const PIANO = 'piano';
const TOUCH_VELOCITY = 80;
const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const checkbox = (id: string) => document.getElementById(id) as HTMLInputElement;
const canvas = (id: string) => document.getElementById(id) as HTMLCanvasElement;

const settings = loadSettings();
const pressed = new PressedKeys();
const synth = new Synth();
let hasPlayed = false;

const midi = new MidiInput(onMidi, refreshStatus, () => pressed.releaseSource(PIANO).forEach(keyUp));
const stage = new Stage(canvas('stage'), pressed, settings, {
  down(note, id) {
    synth.unlock();
    if (settings.touchSound) synth.play(note, TOUCH_VELOCITY);
    pressed.press(note, `doigt-${id}`, TOUCH_VELOCITY);
    keyDown(note, TOUCH_VELOCITY);
  },
  up(note, id) {
    if (pressed.release(note, `doigt-${id}`)) keyUp(note);
    synth.stop(note);
  },
}, setView);
const minimap = new Minimap(canvas('minimap'), pressed, settings, setView);
const diagnostic = new Diagnostic(midi, pressed, () => STATUS[midi.state].long());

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

function onMidi(m: Received): void {
  const e = m.event;
  if ((e.type === 'on' || e.type === 'off') && isOnKeyboard(e.note)) {
    if (e.type === 'on') {
      pressed.press(e.note, PIANO, e.velocity);
      keyDown(e.note, e.velocity);
    } else if (pressed.release(e.note, PIANO)) keyUp(e.note);
  }
  diagnostic.receive(m);
}

function keyDown(note: number, velocity: number): void {
  if (!hasPlayed) {
    hasPlayed = true;
    refreshStatus();
  }
  stage.noteOn(note, velocity);
  minimap.draw();
  showLast();
}

function keyUp(note: number): void {
  stage.noteOff(note);
  minimap.draw();
  showLast();
}

function showLast(): void {
  const box = document.getElementById('last')!;
  const notes = pressed.notes();
  box.classList.toggle('show', notes.length > 0);
  if (notes.length === 0) return;
  const letters = document.createElement('small');
  letters.textContent = notes.map((n) => letterOf(n) + octaveOf(n)).join('  ');
  box.replaceChildren(notes.map(frenchOf).join(' '), letters);
}

function refreshStatus(): void {
  const s = STATUS[midi.state];
  const chip = button('status');
  chip.dataset.tone = s.tone;
  chip.querySelector('span')!.textContent = s.short;
  document.getElementById('hint-text')!.textContent = s.long();
  button('connect').hidden = !s.action;
  button('connect').textContent = s.action ?? '';
  // L'aide s'efface dès que l'on joue, sauf si une action est attendue pour le piano.
  document.getElementById('hint')!.hidden = midi.state === 'live' || hasPlayed;
  if (diagnostic.dialog.open) diagnostic.draw();
}

function setView(view: View): void {
  settings.view = view;
  applySettings();
}

function applySettings(): void {
  saveSettings(settings);
  const { locked, view } = settings;
  button('zoom-in').disabled = locked || view.size <= MIN_SIZE;
  button('zoom-out').disabled = button('zoom-full').disabled = locked || isFull(view);
  button('zoom-lock').setAttribute('aria-pressed', String(locked));
  button('zoom-lock').textContent = locked ? 'Verrouillé' : 'Verrouiller';
  checkbox('set-letters').checked = settings.letters;
  checkbox('set-sound').checked = settings.touchSound;
  stage.draw();
  minimap.draw();
}

button('zoom-in').onclick = () => setView(zoom(settings.view, 1 / 1.4));
button('zoom-out').onclick = () => setView(zoom(settings.view, 1.4));
button('zoom-full').onclick = () => setView({ ...FULL_VIEW });
button('zoom-lock').onclick = () => {
  settings.locked = !settings.locked;
  applySettings();
};
checkbox('set-letters').onchange = (e) => {
  settings.letters = (e.target as HTMLInputElement).checked;
  applySettings();
};
checkbox('set-sound').onchange = (e) => {
  settings.touchSound = (e.target as HTMLInputElement).checked;
  if (!settings.touchSound) synth.stopAll();
  applySettings();
};

const settingsDialog = document.getElementById('settings') as HTMLDialogElement;
button('open-settings').onclick = () => settingsDialog.showModal();
button('open-diagnostic').onclick = () => {
  settingsDialog.close();
  diagnostic.open();
};
button('status').onclick = () => diagnostic.open();
button('connect').onclick = () => void midi.connect();
button('reconnect').onclick = () => void midi.connect();
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((b) => {
  b.onclick = () => b.closest('dialog')!.close();
});

// Empêche le zoom de la page elle-même par pincement ou double appui.
for (const type of ['gesturestart', 'dblclick']) document.addEventListener(type, (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());

new ResizeObserver(() => {
  stage.draw();
  minimap.draw();
}).observe(document.body);

applySettings();
refreshStatus();
void midi.connect();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // Sans cette étape, l'application marche, mais seulement avec Internet.
  });
}
