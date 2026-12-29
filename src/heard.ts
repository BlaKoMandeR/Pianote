/** Passe de ce que le modèle entend à un morceau jouable au piano. */
const KEYS = 88;
const LOWEST = 21;

/** Présence et départ de chaque touche, image par image. */
export interface Activity {
  frames: Float32Array;
  onsets: Float32Array;
  /** Moment de chaque image, en secondes. */
  times: Float32Array;
}

export interface Heard {
  note: number;
  start: number;
  end: number;
  /** Présence moyenne, de 0 à 1. */
  strength: number;
}

/** Combien de notes garder : les plus sûres, le réglage normal, ou presque tout. */
export type Amount = 'less' | 'normal' | 'more';
const LEVELS: Record<Amount, { onset: number; again: number; frame: number; strength: number; hand: number }> = {
  less: { onset: 0.6, again: 0.75, frame: 0.35, strength: 0.42, hand: 2 },
  normal: { onset: 0.5, again: 0.65, frame: 0.3, strength: 0.3, hand: 4 },
  more: { onset: 0.38, again: 0.55, frame: 0.25, strength: 0.2, hand: 5 },
};

/** Images sans la note avant de la considérer comme finie. */
const PATIENCE = 8;
/** Écart minimal entre deux départs de la même touche. */
const SAME = 8;
const MIN_FRAMES = 6;

export function notesFrom({ frames, onsets, times }: Activity, amount: Amount): Heard[] {
  const level = LEVELS[amount];
  const count = times.length;
  const notes: Heard[] = [];
  for (let k = 0; k < KEYS; k++) {
    const on = (i: number) => (i < 0 || i >= count ? 0 : onsets[i * KEYS + k]!);
    const starts: number[] = [];
    for (let i = 0; i < count; i++) {
      if (on(i) < level.onset || on(i) <= on(i - 1) || on(i) < on(i + 1)) continue;
      const before = starts.at(-1);
      if (before !== undefined) {
        // Le même départ, entendu deux fois : on garde le plus net.
        if (i - before < SAME) {
          if (on(i) > on(before)) starts[starts.length - 1] = i;
          continue;
        }
        // Une corde qui sonne encore peut tromper le modèle : il faut un départ plus net pour la rejouer.
        const ringing = Math.min(frames[(i - 2) * KEYS + k]!, frames[(i - 3) * KEYS + k]!) >= level.frame;
        if (ringing && on(i) < level.again) continue;
      }
      starts.push(i);
    }
    starts.forEach((from, index) => {
      const limit = Math.min(count - 1, starts[index + 1] ?? Infinity);
      let last = from;
      let sum = 0;
      for (let i = from; i < limit && i - last <= PATIENCE; i++) {
        if (frames[i * KEYS + k]! >= level.frame) last = i;
      }
      for (let i = from; i <= last; i++) sum += frames[i * KEYS + k]!;
      const strength = sum / (last - from + 1);
      if (last - from < MIN_FRAMES || strength < level.strength) return;
      notes.push({ note: k + LOWEST, start: times[from]!, end: times[last]!, strength });
    });
  }
  notes.sort((a, b) => a.start - b.start || a.note - b.note);
  return playable(withoutEchoes(alignChords(notes)), level.hand);
}

const CHORD = 0.035;

/** Les notes d'un accord, entendues à quelques millièmes près, commencent ensemble. */
function alignChords(notes: Heard[]): Heard[] {
  let from = -1;
  return notes.map((n) => {
    if (n.start - from > CHORD) from = n.start;
    return { ...n, start: from };
  });
}

/** Une corde grave fait résonner des notes plus aiguës, qui n'ont pas été jouées. */
function withoutEchoes(notes: Heard[]): Heard[] {
  return notes.filter((n) => !notes.some((low) =>
    [12, 19, 24, 28].includes(n.note - low.note) && low.start === n.start && n.strength < low.strength * 0.55));
}

/** Limite chaque accord à ce que deux mains peuvent jouer : les extrémités, puis les notes les plus nettes. */
function playable(notes: Heard[], perHand: number): Heard[] {
  const out: Heard[] = [];
  for (let i = 0; i < notes.length; ) {
    let j = i;
    while (j < notes.length && notes[j]!.start === notes[i]!.start) j++;
    const chord = notes.slice(i, j).sort((a, b) => a.note - b.note);
    const ends = new Set([chord[0]!, chord.at(-1)!]);
    const kept = [...chord].sort((a, b) => Number(ends.has(b)) - Number(ends.has(a)) || b.strength - a.strength).slice(0, perHand * 2);
    out.push(...kept.sort((a, b) => a.note - b.note));
    i = j;
  }
  return out;
}

/** Résolution du suivi de la pulsation. */
const GRID = 0.01;

/** Suit la pulsation du morceau, même si le tempo bouge un peu. Renvoie le moment de chaque temps. */
export function findBeats(notes: Heard[]): number[] {
  if (notes.length < 2) return [];
  const first = notes[0]!.start;
  const size = Math.ceil((notes.at(-1)!.start - first) / GRID) + 1;
  const energy = new Float32Array(size);
  for (const n of notes) {
    const at = Math.round((n.start - first) / GRID);
    // Les basses marquent plus souvent la pulsation.
    const weight = n.strength * (n.note < 55 ? 1.5 : 1);
    for (let d = -3; d <= 3; d++) if (energy[at + d] !== undefined) energy[at + d]! += weight * Math.exp((-d * d) / 4);
  }
  for (let i = 0; i < size; i++) energy[i] = Math.sqrt(energy[i]!);

  let period = 0.55 / GRID;
  let best = -1;
  for (let lag = 30; lag <= Math.min(120, size - 1); lag++) {
    let sum = 0;
    for (const [multiple, part] of [[1, 1], [2, 0.6], [4, 0.4]] as const) {
      let s = 0;
      for (let i = lag * multiple; i < size; i++) s += energy[i]! * energy[i - lag * multiple]!;
      sum += (part * s * size) / Math.max(size / 4, size - lag * multiple);
    }
    // À égalité, on préfère un tempo courant, autour de 105.
    sum *= Math.exp(-0.5 * (Math.log2((lag * GRID) / 0.57) / 0.6) ** 2);
    if (sum > best) [best, period] = [sum, lag];
  }

  // Meilleur enchaînement de temps : sur les départs de notes, et régulier.
  const mean = energy.reduce((a, b) => a + b, 0) / size;
  const score = new Float32Array(size);
  const previous = new Int32Array(size).fill(-1);
  for (let i = 0; i < size; i++) {
    let top = 0;
    for (let gap = Math.round(period / 1.6); gap <= period * 1.6 && gap <= i; gap++) {
      const s = score[i - gap]! - 60 * mean * Math.log(gap / period) ** 2;
      if (s > top) [top, previous[i]] = [s, i - gap];
    }
    score[i] = energy[i]! + top;
  }
  let at = size - 1;
  for (let i = Math.max(0, Math.floor(size - period)); i < size; i++) if (score[i]! > score[at]!) at = i;
  const beats: number[] = [];
  for (; at >= 0; at = previous[at]!) beats.unshift(first + at * GRID);
  return beats;
}

const DIVISION = 480;
const BAR = 4;

/** Écrit un fichier MIDI dont chaque temps suit la pulsation trouvée, pour que les mesures tombent juste. */
export function writeMidi(notes: Heard[]): ArrayBuffer {
  let beats = findBeats(notes);
  if (beats.length < 2) beats = [notes[0]!.start, notes[0]!.start + 0.6];
  // Le premier temps d'une mesure porte souvent les basses et les accords.
  const weight = (b: number) => notes.filter((n) => Math.abs(n.start - b) < 0.06).reduce((s, n) => s + n.strength * (n.note < 55 ? 2 : 1), 0);
  const phases = Array.from({ length: BAR }, (_, p) => beats.filter((_, i) => i % BAR === p).reduce((s, b) => s + weight(b), 0));
  const down = phases.indexOf(Math.max(...phases));
  // Une mesure entière est placée avant le premier « premier temps », pour ne perdre aucune note.
  const step = beats[1]! - beats[0]!;
  for (let missing = (BAR - down) % BAR; missing > 0; missing--) beats.unshift(beats[0]! - step);
  while (beats[0]! > notes[0]!.start + 0.02) for (let i = 0; i < BAR; i++) beats.unshift(beats[0]! - step);
  const end = Math.max(...notes.map((n) => n.end));
  const pace = beats.at(-1)! - beats.at(-2)!;
  while (beats.at(-1)! < end) beats.push(beats.at(-1)! + pace);

  const tick = (time: number) => {
    let i = beats.findIndex((b) => b > time) - 1;
    if (i < 0) i = time < beats[0]! ? 0 : beats.length - 2;
    return Math.max(0, Math.round((i + (time - beats[i]!) / (beats[i + 1]! - beats[i]!)) * DIVISION));
  };
  const events: { tick: number; order: number; bytes: number[] }[] = [];
  for (let i = 0; i + 1 < beats.length; i++) {
    const us = Math.round((beats[i + 1]! - beats[i]!) * 1e6);
    events.push({ tick: i * DIVISION, order: 0, bytes: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
  }
  for (const n of notes) {
    const from = tick(n.start);
    events.push({ tick: from, order: 2, bytes: [0x90, n.note, Math.round(45 + 65 * Math.min(1, n.strength))] });
    events.push({ tick: Math.max(from + 20, tick(n.end)), order: 1, bytes: [0x80, n.note, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const track: number[] = [];
  let at = 0;
  for (const e of events) {
    track.push(...varlen(e.tick - at), ...e.bytes);
    at = e.tick;
  }
  track.push(0, 0xff, 0x2f, 0);
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
  return new Uint8Array([...text('MThd'), ...u32(6), 0, 0, 0, 1, DIVISION >> 8, DIVISION & 255, ...text('MTrk'), ...u32(track.length)].concat(track)).buffer;
}

function varlen(n: number): number[] {
  const bytes = [n & 0x7f];
  while ((n >>= 7) > 0) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}
