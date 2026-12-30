import './style.css';
import { AddSong } from './add';
import { CATEGORIES, LEVELS } from './art';
import { makeBackup, restoreBackup } from './backup';
import { fit } from './canvas';
import { Diagnostic } from './diagnostic';
import { PressedKeys } from './keys-state';
import { Exam, Exercise, QUALITY_LABEL, levelOf, type ExamResult, type Quality, type Tolerance } from './judge';
import { Library, type Entry } from './library';
import { MidiInput, type MidiState, type Received } from './midi';
import { Minimap } from './minimap';
import { frenchOf, isOnKeyboard, keyOf, letterOf, octaveOf } from './notes';
import { LEAD_IN, Player } from './player';
import { SPEEDS, TROPHIES, trophiesFor, validated, type Hands as HandChoice, type Trophy } from './progress';
import { FIRST, Profiles, type Profile } from './profiles';
import { loadSettings, saveSettings, type Order } from './settings';
import { excerpt, measureAt, type Hand, type SongNote } from './song';
import { Shelf } from './shelf';
import { Backdrop } from './backdrop';
import { Stage } from './stage';
import { drillStats, groupStats, medal, songStats, type StatItem } from './stats-view';
import {
  allAttempts, allLoops, allTrophies, saveAttempt, saveLoop, saveTrophy, trophyKey, type Attempt, type LoopRun, type TrophyWon,
} from './store';
import { Synth } from './synth';
import { button, el, h, input, plural } from './ui';
import { FULL_VIEW, isFull, MIN_SIZE, viewFor, zoom, type View } from './view';

const PIANO = 'piano';
const TOUCH_VELOCITY = 80;
const ZOOM_VISIBLE_MS = 3000;

const canvas = (id: string) => el<HTMLCanvasElement>(id);
const each = (selector: string, action: (e: HTMLElement) => void) =>
  document.querySelectorAll<HTMLElement>(selector).forEach(action);

type Mode = 'listen' | 'exercise' | 'exam';
type Source = 'piano' | 'touch';
const HANDS: Record<HandChoice, string> = { L: 'main gauche', R: 'main droite', both: 'deux mains' };
const TURNS = [2, 5, 10, 0];
/** Élan avant chaque tour d'un passage, en secondes de morceau. */
const LOOP_LEAD = 1.5;
/** En dessous de cet écart moyen, on ne donne pas de conseil de rythme. */
const DRIFT_MS = 25;
const COUNTDOWN = ['3', '2', '1', 'GO !'];
const COUNTDOWN_MS = 900;
/** Notes à ne pas compter avant une coupure : elle peut être détectée avec un peu de retard. */
const LOST_SECONDS = 2.5;
const choice: { hands: HandChoice; other: 'play' | 'mute'; speed: number } = { hands: 'both', other: 'play', speed: 100 };

/** Partie en cours. L'instrument ne change que si l'utilisateur le demande. */
interface Game {
  mode: Mode;
  hands: HandChoice;
  exercise: Exercise | null;
  exam: Exam | null;
  tolerance: Tolerance;
  source: Source;
  /** Le piano a disparu : le jeu attend un choix. */
  lost: boolean;
  /** Le passage au tactile a été refusé ou déjà proposé. */
  touchOffered: boolean;
  finished: boolean;
  loop: Loop | null;
}

/** Passage répété. `count` vaut 0 pour une répétition sans fin. */
interface Loop {
  from: number;
  to: number;
  count: number;
  /** Erreurs de chaque tour terminé. */
  turns: number[];
}
const passage = { from: 1, to: 1, count: 5 };
let loops: LoopRun[] = [];
let game: Game | null = null;
let attempts: Attempt[] = [];
let attemptsLoaded = false;
let won: TrophyWon[] = [];

const profiles = new Profiles();
const shelf = new Shelf(profiles.current.id);
const settings = loadSettings(profiles.current.id);
const pressed = new PressedKeys();
const synth = new Synth();
const library = new Library();
const player = new Player(synth, refreshPlayer);
const midi = new MidiInput(onMidi, refreshStatus, () => pressed.releaseSource(PIANO).forEach(keyUp));
const stage = new Stage(canvas('stage'), canvas('keys'), pressed, settings, player, {
  keyDown(note, id) {
    synth.unlock();
    if (settings.touchSound) synth.play(note, TOUCH_VELOCITY);
    pressed.press(note, `doigt-${id}`, TOUCH_VELOCITY);
    keyDown(note);
    judge(note, 'touch');
  },
  keyUp(note, id) {
    if (pressed.release(note, `doigt-${id}`)) keyUp(note);
    if (game?.source === 'touch') judgeRelease(note);
    synth.release(note);
  },
  setView,
  touchNotes: showZoom,
  settle: settleExercise,
});
const backdrop = new Backdrop(document.querySelector('#backdrop canvas')!, settings);
const minimap = new Minimap(canvas('minimap'), pressed, settings, (view) => {
  showZoom();
  setView(view);
});
const diagnostic = new Diagnostic(midi, pressed, () => STATUS[midi.state].long(), () => `${synth.report}. Défilement : ${stage.report}.`, () => {
  synth.renew();
  for (const note of [60, 64, 67, 72]) synth.play(note, 90, 0, 2.5);
});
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
      judge(e.note, 'piano');
    } else {
      if (pressed.release(e.note, PIANO)) keyUp(e.note);
      if (game?.source === 'piano') judgeRelease(e.note);
    }
  }
  if (e.type === 'pedal' && e.controller === 64 && game?.source === 'piano') {
    const down = e.value >= 64;
    showShort((game.exercise ?? game.exam)?.setPedal(down, player.position) ?? []);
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
  const touching = game && game.mode !== 'listen' && game.source === 'touch';
  if (touching) el('game').querySelector('[data-status] span')!.textContent = 'Tactile';
  el('hint-text').textContent = s.long();
  button('connect').hidden = !s.action;
  button('connect').textContent = s.action ?? '';
  el('hint').hidden = !!player.song || midi.state === 'live' || hasPlayed;
  if (diagnostic.dialog.open) diagnostic.draw();
  watchPiano();
}

// --- Écrans -----------------------------------------------------------------

function show(screen: 'library' | 'sheet' | 'stats' | 'game'): void {
  each('.screen', (s) => (s.hidden = s.id !== screen));
}

function message(id: 'library-message' | 'sheet-message' | 'edit-message' | 'backup-message', text = ''): void {
  el(id).textContent = text;
  el(id).hidden = !text;
  // Au bas des réglages, le message serait sinon hors de vue.
  if (text && id === 'backup-message') el(id).scrollIntoView({ block: 'nearest' });
}

function paint(node: HTMLElement, url: string): void {
  node.style.backgroundImage = `url("${url}")`;
}

const minutes = (seconds: number) =>
  `${Math.floor(seconds / 60)} min ${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** Ce que la bibliothèque montre : tout, les favoris, un thème, une collection ou les exercices. */
let filter = 'all';
const DRILLS_FILTER = 'drills';

const resultsOf = (id: string) => attemptsOf(profiles.current).filter((a) => a.song === id);
const workedOn = (id: string) => loops.some((l) => l.profile === profiles.current.id && l.song === id);
const handsOf = ({ song }: Entry) => ({ L: song.notes.some((n) => n.hand === 'L'), R: song.notes.some((n) => n.hand === 'R') });

/** Trophées du profil : ceux déjà gagnés le restent, même si une règle change un jour. */
function trophiesOf(entry: Entry): Trophy[] {
  if (entry.family) return [];
  const kept = won.filter((t) => t.profile === profiles.current.id && t.song === entry.id).map((t) => t.trophy);
  const earned = trophiesFor(resultsOf(entry.id), handsOf(entry));
  return TROPHIES.map((t) => t.id).filter((t) => kept.includes(t) || earned.includes(t));
}

/** Garde les trophées mérités qui ne le sont pas encore, et les renvoie. */
function award(entry: Entry): Trophy[] {
  if (entry.family) return [];
  const profile = profiles.current.id;
  const results = resultsOf(entry.id).sort((a, b) => a.date.localeCompare(b.date));
  const fresh: Trophy[] = [];
  results.forEach((last, i) => {
    for (const trophy of trophiesFor(results.slice(0, i + 1), handsOf(entry))) {
      const key = trophyKey(profile, entry.id, trophy);
      if (won.some((t) => t.key === key)) continue;
      const trophyWon = { key, profile, song: entry.id, trophy, date: last.date };
      won.push(trophyWon);
      fresh.push(trophy);
      // En cas d'échec, il sera retrouvé à partir des Examens à la prochaine ouverture.
      saveTrophy(trophyWon).catch(() => {});
    }
  });
  return fresh;
}

const statItem = (entry: Entry): StatItem => ({
  title: entry.title,
  category: entry.family ?? entry.category,
  attempts: resultsOf(entry.id),
  worked: workedOn(entry.id),
  trophies: trophiesOf(entry),
  dates: Object.fromEntries(won.filter((t) => t.profile === profiles.current.id && t.song === entry.id).map((t) => [t.trophy, t.date])),
});

const icon = (name: string) => {
  const box = h('span');
  box.innerHTML = `<svg><use href="#i-${name}" /></svg>`;
  return box.firstElementChild!;
};

function heart(entry: Entry): HTMLButtonElement {
  const node = h('button', { class: 'glass round heart', label: `Favori : ${entry.title}`, onclick: () => {
    shelf.toggleFavorite(entry.id);
    renderLibrary();
  } }, icon('heart'));
  node.setAttribute('aria-pressed', String(shelf.isFavorite(entry.id)));
  return node;
}

function songCard(entry: Entry): HTMLElement {
  const art = h('span', { class: 'art' });
  paint(art, entry.cover);
  const scores = resultsOf(entry.id).map((a) => a.score);
  const about = [entry.artist || entry.category, scores.length ? `${Math.max(...scores)}\u00a0%` : ''].filter(Boolean).join(', ');
  const trophies = trophiesOf(entry);
  const medals = h('span', { class: 'medals-row' }, ...trophies.map((t) => medal(t, true)));
  if (trophies.length) {
    medals.setAttribute('role', 'img');
    medals.setAttribute('aria-label', `Trophées : ${TROPHIES.filter((t) => trophies.includes(t.id)).map((t) => t.name).join(', ')}`);
  }
  const card = h('button', { class: 'song', onclick: () => openSheet(entry.id) },
    art, h('strong', {}, entry.title), h('small', {}, about), trophies.length ? medals : null);
  card.dataset.song = entry.id;
  return h('div', { class: 'card' }, card, heart(entry));
}

function drillList(): HTMLElement {
  const families = [...new Set(library.drills.map((d) => d.family!))];
  return h('div', { class: 'drills' }, ...families.map((family) =>
    h('section', {}, h('h3', {}, family), ...library.drills.filter((d) => d.family === family).map((d) => {
      const scores = resultsOf(d.id).map((a) => a.score);
      const row = h('button', { class: 'drill', onclick: () => openSheet(d.id) },
        h('span', {}, d.title, h('small', {}, d.level)), h('b', {}, scores.length ? `${Math.max(...scores)}\u00a0%` : ''));
      row.dataset.song = d.id;
      return row;
    }))));
}

/** Morceaux du filtre choisi, avec son nom. Une collection suit les ajouts et les suppressions d'elle-même. */
function shown(): { name: string; entries: Entry[] } {
  const { entries } = library;
  const collection = shelf.collections.find((c) => c.id === filter);
  if (collection) return { name: collection.name, entries: entries.filter((e) => collection.songs.includes(e.id)) };
  if (filter === 'favorites') return { name: 'Favoris', entries: entries.filter((e) => shelf.isFavorite(e.id)) };
  const theme = filter.startsWith('theme:') ? filter.slice(6) : '';
  if (theme && entries.some((e) => e.category === theme)) return { name: theme, entries: entries.filter((e) => e.category === theme) };
  filter = 'all';
  return { name: 'Tous les morceaux', entries };
}

function renderShelf(): void {
  const themes = Object.keys(CATEGORIES).filter((c) => library.entries.some((e) => e.category === c));
  const pills: [string, string][] = [
    ['all', 'Tous'], ['favorites', 'Favoris'], [DRILLS_FILTER, 'Exercices des mains'],
    ...themes.map((c): [string, string] => [`theme:${c}`, c]),
    ...shelf.collections.map((c): [string, string] => [c.id, c.name]),
  ];
  const nav = el('shelf');
  const { scrollLeft } = nav;
  nav.replaceChildren(
    ...pills.map(([id, name]) => {
      const pill = h('button', { onclick: () => {
        filter = id;
        renderLibrary();
      } }, name);
      pill.setAttribute('aria-pressed', String(id === filter));
      return pill;
    }),
    h('button', { class: 'new', onclick: () => openCollections(null) }, 'Gérer les collections'),
  );
  nav.scrollLeft = scrollLeft;
}

const ORDERS: [Order, string][] = [['title', 'Par titre'], ['easy', 'Du plus facile au plus difficile'], ['hard', 'Du plus difficile au plus facile']];

function orderChoice(): HTMLElement {
  const select = h('select', { label: 'Trier les morceaux' }, ...ORDERS.map(([id, name]) => new Option(name, id)));
  select.id = 'order';
  select.value = settings.order;
  select.onchange = () => {
    settings.order = select.value as Order;
    applySettings();
    renderLibrary();
  };
  return h('label', { class: 'order' }, 'Trier :', select);
}

/** Les cartes dans l'ordre choisi. Par difficulté, chaque niveau a son titre ; les morceaux sans niveau sont à la fin. */
function ordered(entries: Entry[]): HTMLElement[] {
  const sorted = [...entries].sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  if (settings.order === 'title') return sorted.map(songCard);
  const levels = settings.order === 'easy' ? LEVELS : [...LEVELS].reverse();
  const groups: [string, Entry[]][] = [
    ...levels.map((l): [string, Entry[]] => [l, sorted.filter((e) => e.level === l)]),
    ['Difficulté non précisée', sorted.filter((e) => !LEVELS.includes(e.level))],
  ];
  return groups.flatMap(([name, songs]) => (songs.length ? [h('h2', { class: 'level' }, name), ...songs.map(songCard)] : []));
}

function renderLibrary(): void {
  if (filter === DRILLS_FILTER) {
    renderShelf();
    const items = library.drills.map(statItem);
    const good = items.filter((i) => validated(i.attempts, 'both', settings.threshold) > 0).length;
    el('shelf-info').replaceChildren(
      `${items.length} exercices pour séparer tes deux mains, ${plural(good, 'réussi')}`,
      h('button', { class: 'link', onclick: () => openStats('Exercices des mains', () => drillStats(library.drills.map(statItem), settings.threshold)) }, 'Statistiques'),
    );
    el('songs').replaceChildren(drillList());
    return;
  }
  const { name, entries } = shown();
  renderShelf();
  const everything = filter === 'all';
  const mastered = entries.filter((e) => trophiesOf(e).includes('or')).length;
  el('shelf-info').replaceChildren(
    entries.length
      ? `${plural(entries.length, 'morceau', 'morceaux')}, ${plural(mastered, 'maîtrisé')}`
      : filter === 'favorites' ? 'Touche le cœur d’un morceau pour le retrouver ici.' : 'Aucun morceau ici. Ouvre un morceau, puis touche Collections.',
    ...(entries.length
      ? [h('button', { class: 'link', onclick: () => openStats(name, () => groupStats(entries.map(statItem), settings.threshold, everything)) }, 'Statistiques'), orderChoice()]
      : []),
  );
  const cards = ordered(entries);
  const plus = h('span', { class: 'art' }, '+');
  plus.setAttribute('aria-hidden', 'true');
  const add = h('button', { class: 'song add', onclick: () => addSong.open() }, plus, h('strong', {}, 'Ajouter un morceau'), h('small', {}, 'Musique, micro ou fichier MIDI'));
  add.id = 'open-add';
  el('songs').replaceChildren(...cards, ...(everything ? [add] : []));
}

const addSong = new AddSong(async (file) => {
  const id = await library.add(file);
  filter = 'all';
  renderLibrary();
  openSheet(id);
}, async () => {
  await library.load();
  filter = 'all';
  renderLibrary();
}, synth);

/** L'écran des statistiques revient là d'où il a été ouvert. */
function openStats(title: string, content: () => HTMLElement[], from: 'library' | 'sheet' = 'library'): void {
  el('stats-title').textContent = title;
  el('stats-body').replaceChildren(...content());
  button('stats-back').onclick = () => show(from);
  show('stats');
  el('stats').scrollTop = 0;
}

const songStatistics = () => {
  if (!current) return;
  const item = statItem(current);
  openStats(item.title, () => songStats(item, settings.threshold, !!current!.family), 'sheet');
};

/** Collection en cours de renommage, ou null pour en créer une. */
let renamingCollection: string | null = null;
let collectionSong: Entry | null = null;

/** Depuis un morceau, on coche ses collections. Depuis la bibliothèque, on les renomme ou on les supprime. */
function openCollections(entry: Entry | null): void {
  collectionSong = entry;
  renamingCollection = null;
  input('collection-name').value = '';
  refreshCollections();
  el<HTMLDialogElement>('collections').showModal();
}

function refreshCollections(): void {
  el('collection-label').textContent = renamingCollection ? 'Nouveau nom' : 'Nouvelle collection';
  button('collection-save').textContent = renamingCollection ? 'Enregistrer' : 'Créer';
  el('collection-list').replaceChildren(...shelf.collections.map((c) => {
    if (collectionSong) {
      const box = h('input');
      box.type = 'checkbox';
      box.setAttribute('role', 'switch');
      box.checked = c.songs.includes(collectionSong.id);
      const id = collectionSong.id;
      box.onchange = () => shelf.toggleIn(c.id, id);
      return h('label', { class: 'pick' }, c.name, box);
    }
    const remove = h('button', { class: 'link danger', onclick: () => {
      if (remove.textContent === 'Supprimer') {
        remove.textContent = 'Toucher encore';
        return;
      }
      shelf.remove(c.id);
      renamingCollection = null;
      refreshCollections();
      renderLibrary();
    } }, 'Supprimer');
    return h('div', { class: 'pick' }, c.name, h('span', {},
      h('button', { class: 'link', onclick: () => {
        renamingCollection = c.id;
        input('collection-name').value = c.name;
        refreshCollections();
        input('collection-name').focus();
      } }, 'Renommer'), ' ', remove));
  }));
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
    current.family ?? current.category,
    current.level,
    minutes(song.duration),
    `${song.measures.length} mesure${song.measures.length > 1 ? "s" : ""}`,
  ].filter(Boolean).join(', ');
  const drill = !!current.family;
  el('sheet-left').hidden = button('open-edit').hidden = drill;
  button('sheet-collections').hidden = button('sheet-favorite').hidden = button('sheet-trophies').hidden = drill;
  button('sheet-favorite').setAttribute('aria-pressed', String(shelf.isFavorite(id)));
  const trophies = trophiesOf(current);
  button('sheet-trophies').replaceChildren(...TROPHIES.map((t) => medal(t.id, trophies.includes(t.id))));
  el('sheet-fields').hidden = !current.own;
  // Un champ en cours de saisie n'est pas remis à son ancienne valeur.
  for (const [field, value] of [['edit-title', current.title], ['edit-artist', current.artist]] as const) {
    if (document.activeElement !== input(field)) input(field).value = value;
  }
  el<HTMLSelectElement>('edit-category').value = current.category;
  el<HTMLSelectElement>('edit-level').value = current.level;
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
    message('edit-message');
    await action(id);
    // L'utilisateur a pu quitter la fiche pendant l'enregistrement.
    if (!el('sheet').hidden && current?.id === id) openSheet(id);
  } catch (error) {
    message('edit-message', error instanceof Error ? error.message : 'La modification n’a pas pu être enregistrée.');
  }
}

function startSong(mode: Mode, from?: number, loop: Loop | null = null): void {
  if (!current) return;
  const { background } = current;
  const part = loop && excerpt(current.song, loop.from, loop.to);
  const song = part ?? current.song;
  const { hands } = choice;
  const mine = (hand: Hand) => hands === 'both' || hand === hands;
  const toPlay = song.notes.filter((n) => mine(n.hand));
  if (toPlay.length === 0) return message('sheet-message', `Il n’y a aucune note à jouer ici, ${HANDS[hands]}.`);
  message('sheet-message');
  stopCountdown();
  hideNotice();
  const exercise = mode === 'exercise' ? new Exercise(song, toPlay, settings.tolerance) : null;
  const exam = mode === 'exam' ? new Exam(song, toPlay, settings.tolerance) : null;
  game = { mode, hands, exercise, exam, tolerance: settings.tolerance, source: pianoHere() ? 'piano' : 'touch', lost: false, touchOffered: false, finished: false, loop };
  player.load(song);
  // En Écoute, Pianote joue aussi les mains choisies. L'autre main dépend du choix de l'utilisateur.
  player.audible = (hand) => (mine(hand) ? mode === 'listen' : choice.other === 'play');
  player.level = (hand) => (mine(hand) ? 1 : settings.otherVolume / 100);
  // En Écoute, on voit tout ce qu'on entend.
  stage.shows = (hand) => mine(hand) || (mode === 'listen' && player.audible(hand));
  stage.canScrub = mode !== 'exam';
  stage.autoSparks = mode === 'listen';
  stage.mark = (n) => {
    // L'Exercice est remplacé à chaque tour d'un passage.
    if ((game?.exercise ?? exam)?.isShort(n)) return 'missed';
    if (game?.exercise) return game.exercise.isDone(n) ? 'good' : null;
    const result = exam?.resultOf(n);
    if (!result || result === 'excused') return null;
    return result === 'missed' ? 'missed' : 'good';
  };
  void backdrop.load(background);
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
  showTurn();
  if (exercise) {
    if (from !== undefined) player.seek(exercise.goTo(from));
    if (part) player.seek(part.start - LOOP_LEAD);
    player.barrier = exercise.barrier;
  } else if (from !== undefined) player.seek(from);
  player.play();
}

function openFree(): void {
  game = null;
  showTurn();
  player.pause();
  player.song = null;
  synth.unlock();
  enterGame(false);
}

function enterGame(withSong: boolean): void {
  el('backdrop').hidden = !withSong || !settings.showBackground;
  for (const id of ['play', 'timeline', 'speed-pill']) el(id).hidden = !withSong;
  el<HTMLSelectElement>('speed').disabled = game?.mode === 'exam';
  el('timeline').setAttribute('aria-disabled', String(game?.mode === 'exam'));
  void keepAwake();
  el('free-title').hidden = withSong;
  show('game');
  stage.reset();
  backdrop.draw();
  minimap.draw();
  refreshStatus();
  refreshPlayer();
  showLast();
  showZoom();
}

function leaveGame(): void {
  stopCountdown();
  hideNotice();
  game = null;
  player.pause();
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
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
  if (player.playing) requestTimeline();
  const ticks = canvas('ticks');
  // La bande ne change qu'un point à la fois : inutile de la redessiner à chaque image.
  const state = [song.duration, measure, Math.round((time / song.duration) * ticks.clientWidth * 2), ticks.clientWidth].join();
  if (state === timelineState) return;
  timelineState = state;
  const { ctx, w, h } = fit(ticks);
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
}

let timelineState = '';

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
  const locked = () => game?.mode === 'exam';
  const seek = (e: PointerEvent) => {
    const r = canvas('ticks').getBoundingClientRect();
    const part = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    player.seek(part === 0 ? -LEAD_IN : part * player.song!.duration);
  };
  bar.addEventListener('pointerdown', (e) => {
    if (locked()) return;
    // En Exercice, le morceau reprendra sur la note la plus proche, au relâchement.
    if (game?.mode === 'exercise') player.pause();
    finger = e.pointerId;
    bar.setPointerCapture(finger);
    seek(e);
  });
  bar.addEventListener('pointermove', (e) => e.pointerId === finger && seek(e));
  for (const type of ['pointerup', 'pointercancel'] as const) {
    bar.addEventListener(type, () => {
      if (finger === null) return;
      finger = null;
      settleExercise();
    });
  }
  bar.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const { song } = player;
    if (!step || !song || locked()) return;
    const m = measureAt(song, player.position) - 1 + step;
    player.seek(song.measures[Math.min(song.measures.length - 1, Math.max(0, m))]!);
    settleExercise();
  });
}

// --- Profils ------------------------------------------------------------------

const attemptsOf = (p: Profile) => attempts.filter((a) => (a.profile ?? FIRST) === p.id);
/** Profil en cours de renommage, ou null pour en ajouter un. */
let renaming: string | null = null;

function avatar(node: HTMLElement, profile: Profile): void {
  node.textContent = [...profile.name][0]?.toUpperCase() ?? '';
  node.style.background = profiles.color(profile);
}

function refreshProfiles(): void {
  const chip = el('open-profiles');
  avatar(chip.querySelector('i')!, profiles.current);
  chip.querySelector('span')!.textContent = profiles.current.name;
  el('profile-label').textContent = renaming ? 'Nouveau nom' : 'Nouveau profil';
  button('profile-save').textContent = renaming ? 'Enregistrer' : 'Ajouter';
  el('profile-list').replaceChildren(
    ...profiles.list.map((profile) => {
      const row = document.createElement('div');
      row.className = 'profile';
      const pick = document.createElement('button');
      const face = document.createElement('i');
      face.className = 'avatar';
      avatar(face, profile);
      const exams = attemptsOf(profile).length;
      const about = document.createElement('small');
      about.textContent = exams ? plural(exams, 'Examen terminé', 'Examens terminés') : 'Aucun Examen terminé';
      const text = document.createElement('span');
      text.append(profile.name, about);
      pick.append(face, text);
      pick.onclick = () => {
        useProfile(profile.id);
        el<HTMLDialogElement>('profiles').close();
      };
      const rename = document.createElement('button');
      rename.className = 'link';
      rename.textContent = 'Renommer';
      rename.onclick = () => {
        renaming = profile.id;
        input('profile-name').value = profile.name;
        refreshProfiles();
        input('profile-name').focus();
      };
      row.append(pick, rename);
      // Un profil qui a des scores ne se supprime pas, pour ne jamais perdre une progression.
      if (attemptsLoaded && exams === 0 && profiles.list.length > 1) {
        const remove = document.createElement('button');
        remove.className = 'link danger';
        remove.textContent = 'Supprimer';
        remove.onclick = () => {
          profiles.remove(profile.id);
          renaming = null;
          useProfile(profiles.current.id);
        };
        row.append(remove);
      }
      return row;
    }),
  );
}

/** Retrouve les trophées mérités par les Examens passés avant l'arrivée des trophées. */
function awardAll(): void {
  if (attemptsLoaded && library.entries.length) library.entries.forEach(award);
}

function useProfile(id: string): void {
  profiles.choose(id);
  Object.assign(settings, loadSettings(id));
  shelf.open(id);
  filter = 'all';
  choice.speed = settings.speed;
  applySettings();
  refreshProfiles();
  awardAll();
  renderLibrary();
}

button('open-profiles').onclick = () => {
  renaming = null;
  input('profile-name').value = '';
  refreshProfiles();
  el<HTMLDialogElement>('profiles').showModal();
};
el('profile-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = input('profile-name').value.trim();
  if (!name) return;
  if (renaming) profiles.rename(renaming, name);
  else useProfile(profiles.add(name).id);
  renaming = null;
  input('profile-name').value = '';
  refreshProfiles();
});

// --- Exercice et Examen ------------------------------------------------------

const pianoHere = () => midi.state === 'detected' || midi.state === 'live';

/** Compare une touche jouée au morceau. Seul l'instrument choisi pour la partie compte. */
function judge(note: number, from: Source): void {
  if (!game || game.mode === 'listen' || game.finished) return;
  if (from !== game.source) {
    if (from === 'touch' && player.playing && !game.touchOffered) offerTouch();
    return;
  }
  if (!player.playing) return;
  const { position, speed } = player;
  if (game.exercise) {
    const result = game.exercise.press(note, position, speed, performance.now());
    if (result !== 'ignored') stage.hit(note, result === 'good');
    player.barrier = game.exercise.barrier;
  } else if (game.exam) {
    const result = game.exam.press(note, position, speed);
    if (result === 'wrong') stage.hit(note, false);
    else stage.hit(note, true, QUALITY_LABEL[result]);
  }
}

function judgeRelease(note: number): void {
  showShort((game?.exercise ?? game?.exam)?.release(note, player.position) ?? []);
}

function showShort(notes: SongNote[]): void {
  for (const n of notes) stage.hit(n.note, false, 'Trop court');
}

player.onTick = () => {
  if (!game) return;
  game.exam?.update(player.position, player.speed);
  if (game.exercise) {
    for (const note of game.exercise.update(player.position, player.speed, performance.now())) stage.hit(note, true);
    player.barrier = game.exercise.barrier;
  }
};

/** Après un défilement, l'Exercice se cale sur la note la plus proche et l'attend. */
function settleExercise(): void {
  if (!game?.exercise || game.finished) return;
  stopCountdown();
  player.pause();
  player.seek(game.exercise.goTo(player.position));
  player.barrier = game.exercise.barrier;
  if (!game.lost) player.play();
}

function pauseGame(seconds?: number): void {
  stopCountdown();
  if (player.playing) game?.exam?.excuse(player.position, player.speed, seconds);
  (game?.exercise ?? game?.exam)?.forgetHolds();
  player.pause();
}

function togglePlay(): void {
  if (game?.lost) return;
  if (player.playing) return pauseGame();
  if (countdownTimer) return stopCountdown();
  if (game?.exam && player.ended) return finishGame();
  // En Examen, le décompte laisse le temps de replacer les mains.
  if (game?.exam) return countdown();
  player.play();
}

let countdownTimer = 0;
function stopCountdown(): void {
  window.clearTimeout(countdownTimer);
  countdownTimer = 0;
  el('countdown').hidden = true;
}

/** 3, 2, 1, GO ! Le morceau repart exactement où il s'était arrêté. */
function countdown(step = 0): void {
  if (step === 0) stopCountdown();
  const label = COUNTDOWN[step];
  el('countdown').textContent = label ?? '';
  el('countdown').hidden = !label;
  if (step === COUNTDOWN.length - 1) player.play();
  countdownTimer = label ? window.setTimeout(() => countdown(step + 1), COUNTDOWN_MS) : 0;
}

function notice(text: string, actions: [string, () => void][]): void {
  el('notice-text').textContent = text;
  el('notice-actions').replaceChildren(
    ...actions.map(([label, action]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => {
        hideNotice();
        action();
      };
      return b;
    }),
  );
  el('notice').hidden = false;
}

function hideNotice(): void {
  el('notice').hidden = true;
}

function resumeWith(source: Source): void {
  if (!game) return;
  game.source = source;
  game.lost = false;
  game.exercise?.releaseAll();
  refreshStatus();
  countdown();
}

function offerTouch(): void {
  game!.touchOffered = true;
  notice('Pianote écoute ton piano pour cette partie. Les touches de l’écran ne comptent pas.', [
    ['Garder le piano', () => {}],
    ['Passer au tactile', () => {
      pauseGame();
      resumeWith('touch');
    }],
  ]);
}

let pianoWasHere = false;
/** Réagit au piano débranché ou rebranché, sans jamais changer d'instrument tout seul. */
function watchPiano(): void {
  const here = pianoHere();
  if (here === pianoWasHere) return;
  pianoWasHere = here;
  if (!game || game.mode === 'listen' || game.finished) return;
  if (!here && game.source === 'piano') {
    pauseGame(LOST_SECONDS);
    game.lost = true;
    game.exercise?.releaseAll();
    notice('La connexion avec le piano est perdue. Ta partie est en pause. Rebranche le piano, ou continue sur l’écran.', [
      ['Continuer en tactile', () => resumeWith('touch')],
    ]);
  } else if (here && game.lost) {
    notice('Le piano est de nouveau là.', [
      ['Reprendre avec le piano', () => resumeWith('piano')],
      ['Continuer en tactile', () => resumeWith('touch')],
    ]);
  } else if (here) {
    notice('Le piano est disponible.', [
      ['Jouer avec le piano', () => {
        pauseGame();
        resumeWith('piano');
      }],
      ['Rester en tactile', () => {}],
    ]);
  } else hideNotice();
}

player.onSound = (works) => {
  if (works) {
    if (soundLost) hideNotice();
  } else if (el('notice').hidden) notice('Le son de l’iPad est bloqué. Le morceau continue sans lui. S’il ne revient pas, ferme complètement MIDIWeb, puis rouvre-le.', [['Remettre le son', () => {}]]);
  soundLost = !works;
};
let soundLost = false;
// Chaque toucher relance un moteur de son endormi ou bloqué : l'iPad ne l'accepte qu'à ce moment-là.
for (const type of ['touchend', 'click']) {
  document.addEventListener(type, () => synth.touched(), { capture: true });
}
// Au retour d'une autre application ou du choix d'un fichier, l'iPad a pu couper le son sans le dire.
for (const type of ['pageshow', 'focus']) window.addEventListener(type, () => (synth.suspect = true));
player.onEnd = finishGame;
function finishGame(): void {
  if (!game || !current || game.mode === 'listen' || game.finished) return;
  if (game.loop && nextTurn(game.loop)) return;
  game.finished = true;
  hideNotice();
  showTurn();
  el('result-trophies').replaceChildren();
  if (game.loop) showLoop(game.loop, game, current);
  else if (game.exam) showExam(game.exam.finish(), game, current);
  else showExercise(game.exercise!);
  el<HTMLDialogElement>('result').showModal();
}

/** Note le tour qui vient de finir et lance le suivant. Renvoie faux quand tous les tours sont faits. */
function nextTurn(loop: Loop): boolean {
  const done = game!.exercise!;
  loop.turns.push([...done.errors.values(), ...done.shorts.values()].reduce((a, b) => a + b, 0));
  if (loop.count && loop.turns.length >= loop.count) return false;
  const part = excerpt(current!.song, loop.from, loop.to);
  game!.exercise = new Exercise(part, part.notes.filter((n) => stage.shows(n.hand)), game!.tolerance);
  player.barrier = game!.exercise.barrier;
  player.seek(part.start - LOOP_LEAD);
  showTurn();
  player.play();
  return true;
}

function showTurn(): void {
  const loop = game?.loop;
  // L'Examen et les passages répétés vont jusqu'au bout : on n'y change pas de mode.
  el('mode-bar').hidden = !game || game.mode === 'exam' || !!loop || game.finished;
  button('hear-song').ariaPressed = String(game?.mode === 'listen');
  button('try-song').ariaPressed = String(game?.mode === 'exercise');
  el('loop-bar').hidden = !loop || game!.finished;
  if (loop) el('loop-turn').textContent = `Tour ${loop.turns.length + 1}${loop.count ? ` sur ${loop.count}` : ''}`;
}

/** Arrête le passage. Le tour en cours, incomplet, ne compte pas. */
function stopLoop(): void {
  if (!game?.loop || !current) return;
  pauseGame();
  hideNotice();
  if (game.loop.turns.length === 0) return leaveGame();
  game.finished = true;
  showTurn();
  showLoop(game.loop, game, current);
  el<HTMLDialogElement>('result').showModal();
}

const rangeName = (from: number, to: number) => (from === to ? `Mesure ${from}` : `Mesures ${from} à ${to}`);
const errorCount = (n: number) => (n ? plural(n, 'erreur') : 'Sans erreur');

function showLoop({ from, to, turns }: Loop, g: Game, entry: Entry): void {
  const last = turns.at(-1)!;
  el('result-mode').textContent = `${rangeName(from, to)}, ${HANDS[g.hands]} à ${choice.speed}\u00a0%`;
  el('result-title').textContent = plural(turns.length, 'tour terminé', 'tours terminés');
  el('result-text').textContent = last === 0
    ? 'Le dernier tour est sans erreur.'
    : last < turns[0]! ? 'Tu fais moins d’erreurs qu’au premier tour.' : 'Essaie une vitesse plus lente ou un passage plus court.';
  el('result-details').replaceChildren();
  el('result-measures-title').textContent = '';
  el('result-measures').replaceChildren(
    ...turns.map((errors, i) => {
      const item = document.createElement('span');
      const detail = document.createElement('small');
      detail.textContent = errorCount(errors);
      item.append(`Tour ${i + 1}`, detail);
      return item;
    }),
  );
  const run: LoopRun = {
    profile: profiles.current.id, song: entry.id, hands: g.hands, speed: choice.speed, from, to, turns, date: new Date().toISOString(),
  };
  loops.push(run);
  saveLoop(run).catch(() => {
    el('result-text').textContent += ' Ce travail n’a pas pu être enregistré sur l’iPad.';
  });
}

function openLoop(): void {
  if (!current) return;
  const count = current.song.measures.length;
  for (const id of ['loop-from', 'loop-to']) input(id).max = String(count);
  passage.from = Math.min(passage.from, count);
  if (passage.to === 1 || passage.to > count) passage.to = Math.min(count, passage.from + 1);
  refreshLoop();
  el<HTMLDialogElement>('loop').showModal();
}

function refreshLoop(): void {
  const { from, to, count } = passage;
  input('loop-from').value = String(from);
  input('loop-to').value = String(to);
  el('loop-range').textContent = rangeName(from, to);
  // Les curseurs font 34 points de large : la bande colorée suit leur centre.
  const at = (m: number) => {
    const part = (m - 1) / Math.max(1, Number(input('loop-to').max) - 1);
    return `calc(17px + ${part} * (100% - 34px))`;
  };
  el('loop-track').style.setProperty('--a', at(from));
  el('loop-track').style.setProperty('--b', at(to));
  // Les deux curseurs au même endroit, à droite : celui de début doit rester attrapable.
  input('loop-from').style.zIndex = from === to && from > 1 ? '1' : '';
  el('seg-turns').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === String(count))));
  const last = loops.findLast(
    (l) => l.profile === profiles.current.id && l.song === current?.id && l.hands === choice.hands && l.from === from && l.to === to,
  );
  el('loop-last').textContent = last
    ? `La dernière fois, à ${last.speed}\u00a0% : ${errorCount(last.turns.at(-1)!).toLowerCase()} au dernier tour.`
    : 'Tu n’as pas encore travaillé ce passage.';
}

function bindLoop(): void {
  input('loop-from').oninput = () => {
    passage.from = Number(input('loop-from').value);
    passage.to = Math.max(passage.to, passage.from);
    refreshLoop();
  };
  input('loop-to').oninput = () => {
    passage.to = Number(input('loop-to').value);
    passage.from = Math.min(passage.from, passage.to);
    refreshLoop();
  };
  button('open-loop').onclick = openLoop;
  button('stop-loop').onclick = stopLoop;
  button('start-loop').onclick = () => {
    el<HTMLDialogElement>('loop').close();
    startSong('exercise', undefined, { ...passage, turns: [] });
  };
}

/** Plus haute vitesse réussie en Examen pour les mains choisies. Elle valide aussi toutes celles en dessous. */
const validatedSpeed = () => (current ? validated(resultsOf(current.id), choice.hands, settings.threshold) : 0);

/** Une étiquette par mesure à retravailler, avec ses erreurs en toutes lettres. */
function showMeasures(details: Map<number, string>, open: ((measure: number) => void) | null): void {
  el('result-measures').replaceChildren(
    ...[...details].sort((a, b) => a[0] - b[0]).map(([measure, text]) => {
      const item = document.createElement(open ? 'button' : 'span');
      const detail = document.createElement('small');
      detail.textContent = text;
      item.append(`Mesure ${measure}`, detail);
      if (open) item.onclick = () => open(measure);
      return item;
    }),
  );
}

function showExercise({ errors, shorts }: Exercise): void {
  const details = new Map<number, string>();
  for (const m of new Set([...errors.keys(), ...shorts.keys()])) {
    const parts = [];
    if (errors.has(m)) parts.push(plural(errors.get(m)!, 'fausse note', 'fausses notes'));
    if (shorts.has(m)) parts.push(plural(shorts.get(m)!, 'note trop courte', 'notes trop courtes'));
    details.set(m, parts.join(', '));
  }
  el('result-mode').textContent = 'Exercice terminé';
  el('result-title').textContent = details.size ? 'À retravailler' : 'Aucune fausse note';
  el('result-text').textContent = details.size ? 'Touche une mesure pour la rejouer.' : 'Tu as joué tout le passage sans te tromper.';
  el('result-details').replaceChildren();
  el('result-measures-title').textContent = '';
  showMeasures(details, (measure) => {
    el<HTMLDialogElement>('result').close();
    startSong('exercise', current!.song.measures[measure - 1]);
  });
}

function showExam(r: ExamResult, g: Game, entry: Entry): void {
  const speed = choice.speed;
  const before = attemptsOf(profiles.current).filter((a) => a.song === entry.id && a.hands === g.hands && a.speed === speed);
  const best = Math.max(-1, ...before.map((a) => a.score));
  el('result-mode').textContent = `${profiles.current.name}, Examen, ${HANDS[g.hands]} à ${speed}\u00a0%`;
  el('result-title').textContent = `${r.score}\u00a0%, ${levelOf(r.score)}`;
  el('result-text').textContent = [
    r.score >= settings.threshold
      ? `Vitesse ${speed}\u00a0% validée${speed > SPEEDS[0]! ? ', avec toutes celles en dessous' : ''}.`
      : `Il faut ${settings.threshold}\u00a0% pour valider cette vitesse.`,
    best >= 0 && r.score > best ? `Nouveau record, l’ancien était de ${best}\u00a0%.` : '',
    best >= 0 && r.score <= best ? `Ton record est de ${best}\u00a0%.` : '',
    Math.abs(r.drift) >= DRIFT_MS ? `Tu joues plutôt en ${r.drift < 0 ? 'avance' : 'retard'}, de ${Math.abs(r.drift)} millièmes de seconde en moyenne.` : '',
  ].filter(Boolean).join(' ');
  const rows: [string, string][] = [
    ...(Object.keys(QUALITY_LABEL) as Quality[]).map((q): [string, string] => [QUALITY_LABEL[q], String(r.counts[q])]),
    ['Manquées', String(r.missed)],
    ['Fausses notes', String(r.wrong)],
    ['Trop courtes', String(r.short)],
    ['Justesse', `${r.accuracy}\u00a0%`],
  ];
  el('result-details').replaceChildren(
    ...rows.flatMap(([name, value]) => {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = name;
      dd.textContent = value;
      return [dt, dd];
    }),
  );
  el('result-measures-title').textContent = r.errors.size ? 'Mesures à retravailler' : '';
  showMeasures(new Map([...r.errors].map(([m, n]) => [m, plural(n, 'erreur')])), null);
  const { score, accuracy, counts, missed, wrong, short, total } = r;
  const attempt: Attempt = {
    profile: profiles.current.id,
    song: entry.id, hands: g.hands, speed, score, accuracy, counts, missed, wrong, short, total,
    tolerance: g.tolerance, source: g.source, date: new Date().toISOString(),
  };
  attempts.push(attempt);
  el('result-trophies').replaceChildren(...award(entry).map((t) =>
    h('div', {}, medal(t, true), `Trophée ${TROPHIES.find((x) => x.id === t)!.name} gagné`)));
  saveAttempt(attempt).catch(() => {
    el('result-text').textContent += ' Ce résultat n’a pas pu être enregistré sur l’iPad.';
  });
}

let wakeLock: WakeLockSentinel | null = null;
/** Empêche l'iPad de se mettre en veille : jouer sur le piano ne touche pas l'écran. */
async function keepAwake(): Promise<void> {
  try {
    wakeLock = (await navigator.wakeLock?.request('screen')) ?? null;
  } catch {
    // Refusé par l'iPad, par exemple en économie d'énergie : le jeu continue.
  }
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
  for (const [id, value] of [['seg-hands', choice.hands], ['seg-other', choice.other], ['seg-speed', choice.speed]] as const) {
    el(id).querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === String(value))));
  }
  el('other-hand').hidden = choice.hands === 'both';
  const reached = validatedSpeed();
  el('seg-speed').querySelectorAll('button').forEach((b) => b.classList.toggle('valid', Number(b.dataset.value) <= reached));
  const scores = attemptsOf(profiles.current).filter((a) => a.song === current?.id && a.hands === choice.hands && a.speed === choice.speed).map((a) => a.score);
  const best = scores.length
    ? `Meilleur Examen, ${HANDS[choice.hands]} à ${choice.speed}\u00a0% : ${Math.max(...scores)}\u00a0%`
    : `Pas encore d’Examen, ${HANDS[choice.hands]} à ${choice.speed}\u00a0%.`;
  el('sheet-best').textContent = reached ? `${best}${scores.length ? '.' : ''} Vitesses validées jusqu’à ${reached}\u00a0%.` : best;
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
  saveSettings(profiles.current.id, settings);
  const { locked, view } = settings;
  button('zoom-in').disabled = locked || view.size <= MIN_SIZE;
  button('zoom-out').disabled = button('zoom-full').disabled = locked || isFull(view);
  button('zoom-lock').setAttribute('aria-pressed', String(locked));
  button('zoom-lock').textContent = locked ? 'Verrouillé' : 'Verrouiller';
  input('set-letters').checked = settings.letters;
  input('set-effects').checked = settings.effects;
  input('set-sound').checked = settings.touchSound;
  input('set-background').checked = settings.showBackground;
  el<HTMLSelectElement>('set-tolerance').value = settings.tolerance;
  el<HTMLSelectElement>('set-threshold').value = String(settings.threshold);
  input('set-volume').value = String(settings.volume);
  input('set-other').value = String(settings.otherVolume);
  el<HTMLSelectElement>('set-speed').value = String(settings.speed);
  el<HTMLSelectElement>('set-ahead').value = String(settings.ahead);
  input('set-dim').value = String(settings.dim);
  input('set-blur').value = String(settings.blur);
  synth.volume = settings.volume / 100;
  el('backdrop').hidden = !player.song || !settings.showBackground;
  backdrop.draw();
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
  el('set-tolerance').onchange = () => {
    // S'applique à la prochaine partie, pour ne pas fausser celle en cours.
    settings.tolerance = el<HTMLSelectElement>('set-tolerance').value as Tolerance;
    applySettings();
  };
  el('set-threshold').onchange = () => {
    settings.threshold = Number(el<HTMLSelectElement>('set-threshold').value);
    applySettings();
    refreshChoices();
  };
  el('set-speed').onchange = () => {
    settings.speed = Number(el<HTMLSelectElement>('set-speed').value);
    applySettings();
    // Une partie en cours garde sa vitesse.
    if (el('game').hidden) setSpeed(settings.speed);
  };
  el('set-ahead').onchange = () => {
    settings.ahead = Number(el<HTMLSelectElement>('set-ahead').value);
    applySettings();
  };
  const sliders = { 'set-volume': 'volume', 'set-other': 'otherVolume', 'set-dim': 'dim', 'set-blur': 'blur' } as const;
  for (const [id, key] of Object.entries(sliders)) {
    input(id).oninput = () => {
      settings[key] = Number(input(id).value);
      applySettings();
    };
  }
}

// --- Branchements -----------------------------------------------------------

segmented<HandChoice>('seg-hands', [['L', 'Gauche'], ['R', 'Droite'], ['both', 'Les deux']], (v) => (choice.hands = v));
segmented<'play' | 'mute'>('seg-other', [['play', 'Par Pianote'], ['mute', 'Silencieuse']], (v) => (choice.other = v));
segmented<number>('seg-speed', SPEEDS.map((s) => [s, String(s)]), setSpeed);
for (const id of ['speed', 'set-speed']) el(id).replaceChildren(...SPEEDS.map((s) => new Option(`${s}\u00a0%`, String(s))));
el('speed').onchange = () => setSpeed(Number(el<HTMLSelectElement>('speed').value));
el('edit-category').replaceChildren(...Object.keys(CATEGORIES).map((c) => new Option(c, c)));

button('open-free').onclick = openFree;
button('sheet-stats').onclick = button('sheet-trophies').onclick = songStatistics;
button('open-edit').onclick = () => {
  message('edit-message');
  button('delete-song').textContent = 'Supprimer';
  el<HTMLDialogElement>('edit').showModal();
};
button('sheet-collections').onclick = () => openCollections(current);
button('sheet-favorite').onclick = () => {
  if (!current) return;
  shelf.toggleFavorite(current.id);
  button('sheet-favorite').setAttribute('aria-pressed', String(shelf.isFavorite(current.id)));
};
el('collection-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = input('collection-name').value.trim();
  if (!name) return;
  if (renamingCollection) shelf.rename(renamingCollection, name);
  else shelf.create(name, collectionSong?.id);
  renamingCollection = null;
  input('collection-name').value = '';
  refreshCollections();
  renderLibrary();
});

/** Sauvegarde préparée : l'iPad n'accepte le partage que juste après un toucher. */
let backup: File | null = null;
const backupButton = button('make-backup');
backupButton.onclick = async () => {
  try {
    if (!backup) {
      backupButton.disabled = true;
      message('backup-message', 'Préparation de la sauvegarde.');
      backup = await makeBackup();
      backupButton.textContent = 'Enregistrer le fichier prêt';
      return message('backup-message', 'La sauvegarde est prête. Touche le bouton, puis « Enregistrer dans Fichiers ».');
    }
    if (navigator.canShare?.({ files: [backup] })) await navigator.share({ files: [backup] });
    else {
      const url = URL.createObjectURL(backup);
      const link = h('a');
      link.href = url;
      link.download = backup.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    message('backup-message', 'Vérifie que le fichier se trouve bien dans Fichiers.');
    resetBackup();
  } catch (error) {
    // Partage refermé sans rien choisir : la sauvegarde reste prête.
    if (error instanceof DOMException && error.name === 'AbortError') return;
    resetBackup();
    message('backup-message', 'La sauvegarde n’a pas pu être faite. Tes données sur l’iPad ne sont pas touchées.');
  } finally {
    backupButton.disabled = false;
  }
};
function resetBackup(): void {
  backup = null;
  backupButton.textContent = 'Sauvegarder mes données dans un fichier';
}
input('load-backup').onchange = async () => {
  const file = input('load-backup').files?.[0];
  input('load-backup').value = '';
  if (!file) return;
  message('backup-message', 'Lecture de la sauvegarde.');
  try {
    await restoreBackup(file);
    location.reload();
  } catch (error) {
    message('backup-message', error instanceof Error ? error.message : 'Cette sauvegarde n’a pas pu être reprise.');
  }
};
each('[data-home]', (b) => (b.onclick = goHome));
button('start-exercise').onclick = () => startSong('exercise');
/** Passe de l'Écoute à l'Exercice ou l'inverse, sans quitter l'endroit du morceau. */
for (const [id, mode] of [['hear-song', 'listen'], ['try-song', 'exercise']] as const) {
  button(id).onclick = () => {
    if (game?.mode === mode) return;
    const at = player.ended ? undefined : player.position;
    player.pause();
    startSong(mode, at);
  };
}
button('start-exam').onclick = () => startSong('exam');
button('start-listen').onclick = () => startSong('listen');
button('leave').onclick = leaveGame;
button('play').onclick = togglePlay;
bindTimeline();

input('edit-title').onchange = () => void changeCurrent((id) => library.change(id, { title: input('edit-title').value.trim() || 'Sans titre' }));
input('edit-artist').onchange = () => void changeCurrent((id) => library.change(id, { artist: input('edit-artist').value.trim() }));
el('edit-category').onchange = () => void changeCurrent((id) => library.change(id, { category: el<HTMLSelectElement>('edit-category').value }));
el('edit-level').onchange = () => void changeCurrent((id) => library.change(id, { level: el<HTMLSelectElement>('edit-level').value }));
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
  el<HTMLDialogElement>('edit').close();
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
  pauseGame();
  resetBackup();
  message('backup-message');
  settingsDialog.showModal();
}));
each('[data-status]', (b) => (b.onclick = () => {
  pauseGame();
  diagnostic.open();
}));
button('open-diagnostic').onclick = () => {
  settingsDialog.close();
  diagnostic.open();
};
button('connect').onclick = () => void midi.connect();
button('reconnect').onclick = () => void midi.connect();
each('[data-close]', (b) => (b.onclick = () => b.closest('dialog')!.close()));
segmented<number>('seg-turns', TURNS.map((n) => [n, n ? String(n) : 'Sans fin']), (n) => {
  passage.count = n;
  refreshLoop();
});
bindLoop();
bindSettings();

button('result-again').onclick = () => {
  el<HTMLDialogElement>('result').close();
  startSong(game!.mode, undefined, game!.loop && { ...game!.loop, turns: [] });
};
button('result-leave').onclick = () => {
  el<HTMLDialogElement>('result').close();
  leaveGame();
};
el('result').addEventListener('cancel', (e) => e.preventDefault());

// Empêche le zoom de la page elle-même par pincement ou double appui.
for (const type of ['gesturestart', 'dblclick']) document.addEventListener(type, (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseGame();
  else {
    synth.suspect = true;
    if (!el('game').hidden) void keepAwake();
  }
});
new ResizeObserver(() => {
  backdrop.draw();
  stage.draw();
  minimap.draw();
  drawTimeline();
}).observe(document.body);

choice.speed = settings.speed;
applySettings();
refreshStatus();
refreshProfiles();
// À deux, on choisit qui joue à l'ouverture : un score ne va pas au mauvais profil.
if (profiles.list.length > 1) el<HTMLDialogElement>('profiles').showModal();
const loading = Promise.all([
  Promise.all([allAttempts(), allLoops(), allTrophies()])
    .then(([a, l, t]) => {
      attempts = a;
      loops = l;
      won = t;
      attemptsLoaded = true;
      refreshProfiles();
    })
    .catch(() => {}),
  library
    .load()
    .catch(() => message('library-message', 'Tes morceaux ajoutés n’ont pas pu être chargés. Le stockage de l’application est peut-être bloqué.')),
]);
void loading.then(() => {
  awardAll();
  renderLibrary();
});
// Demande à l'iPad de ne pas effacer ces données pour gagner de la place.
void navigator.storage?.persist?.().catch(() => {});
void midi.connect();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // Sans cette étape, l'application marche, mais seulement avec Internet.
  });
}
