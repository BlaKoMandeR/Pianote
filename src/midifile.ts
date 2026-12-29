import { isOnKeyboard } from './notes';
import { finishSong, type Hand, type Song, type SongNote } from './song';

interface RawNote {
  note: number;
  start: number;
  end: number;
  velocity: number;
  track: number;
  channel: number;
}

const DRUMS = 9;
const LEFT = /\b(left|gauche|l\.?h\.?|bass|basse|main g)\b/i;
const RIGHT = /\b(right|droite|r\.?h\.?|treble|main d)\b/i;

class Reader {
  pos = 0;
  constructor(private readonly view: DataView) {}
  get done() {
    return this.pos >= this.view.byteLength;
  }
  u8() {
    return this.view.getUint8(this.pos++);
  }
  u16() {
    this.pos += 2;
    return this.view.getUint16(this.pos - 2);
  }
  u32() {
    this.pos += 4;
    return this.view.getUint32(this.pos - 4);
  }
  text(length: number) {
    let s = '';
    for (let i = 0; i < length; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  varlen() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      value = (value << 7) | (b & 0x7f);
      if (b < 0x80) break;
    }
    return value;
  }
}

/** Lit un fichier MIDI standard. Lève une erreur claire si le fichier est illisible. */
export function parseMidi(buffer: ArrayBuffer): Song {
  try {
    return parse(buffer);
  } catch (e) {
    if (e instanceof RangeError) throw new Error('Ce fichier MIDI est incomplet ou abîmé.');
    throw e;
  }
}

function parse(buffer: ArrayBuffer): Song {
  const r = new Reader(new DataView(buffer));
  if (buffer.byteLength < 14 || r.text(4) !== 'MThd') throw new Error('Ce fichier n’est pas un fichier MIDI.');
  const headerEnd = r.u32() + r.pos;
  const format = r.u16();
  const trackCount = r.u16();
  const division = r.u16();
  if (format === 2) throw new Error('Ce type de fichier MIDI (format 2) n’est pas pris en charge.');
  if (division & 0x8000 || division === 0) throw new Error('Ce fichier MIDI utilise un minutage non pris en charge.');
  r.pos = headerEnd;

  const notes: RawNote[] = [];
  const tempos: { tick: number; us: number }[] = [];
  const meters: { tick: number; length: number }[] = [];
  const pedals: { tick: number; down: boolean; channel: number }[] = [];
  const names: string[] = [];
  let lastTick = 0;

  for (let track = 0; track < trackCount && !r.done; track++) {
    const id = r.text(4);
    const end = r.u32() + r.pos;
    if (id !== 'MTrk') {
      r.pos = end;
      track--;
      continue;
    }
    let tick = 0;
    let status = 0;
    const open = new Map<number, RawNote[]>();
    while (r.pos < end) {
      tick += r.varlen();
      let first = r.u8();
      if (first === 0xff) {
        const type = r.u8();
        const length = r.varlen();
        const next = r.pos + length;
        if (type === 0x51) tempos.push({ tick, us: (r.u8() << 16) | (r.u8() << 8) | r.u8() });
        else if (type === 0x58) meters.push({ tick, length: (r.u8() * 4 * division) / 2 ** r.u8() });
        else if (type === 0x03) names[track] = r.text(length);
        r.pos = next;
        if (type === 0x2f) break;
        continue;
      }
      if (first === 0xf0 || first === 0xf7) {
        const length = r.varlen();
        r.pos += length;
        continue;
      }
      if (first & 0x80) {
        status = first;
        first = r.u8();
      }
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : r.u8();
      const key = channel * 128 + first;
      if (kind === 0x90 && second > 0) {
        const note = { note: first, start: tick, end: -1, velocity: second, track, channel };
        const list = open.get(key) ?? [];
        list.push(note);
        open.set(key, list);
        if (channel !== DRUMS && isOnKeyboard(first)) notes.push(note);
      } else if (kind === 0x80 || kind === 0x90) {
        const note = open.get(key)?.shift();
        if (note) note.end = tick;
      } else if (kind === 0xb0 && first === 64) {
        pedals.push({ tick, down: second >= 64, channel });
      }
    }
    lastTick = Math.max(lastTick, tick);
    // Une note jamais relâchée s'arrête à la fin de sa piste.
    for (const list of open.values()) for (const n of list) n.end = tick;
    r.pos = end;
  }
  if (notes.length === 0) throw new Error('Ce fichier MIDI ne contient aucune note de piano.');

  const toSeconds = tempoMap(tempos, division);
  const { hands, source } = splitHands(notes, names);
  pedals.sort((a, b) => a.tick - b.tick);
  const result: SongNote[] = notes.map((n, i) => {
    const start = toSeconds(n.start);
    const end = Math.max(start + 0.05, toSeconds(n.end));
    return {
      note: n.note,
      start,
      end,
      soundEnd: Math.max(end, toSeconds(pedalEnd(pedals, n, lastTick))),
      velocity: n.velocity,
      hand: hands[i]!,
    };
  });
  return finishSong(result, measureStarts(meters, division, lastTick).map(toSeconds), source);
}

function tempoMap(tempos: { tick: number; us: number }[], division: number): (tick: number) => number {
  tempos.sort((a, b) => a.tick - b.tick);
  const points = [{ tick: 0, seconds: 0, us: 500_000 }];
  for (const t of tempos) {
    const last = points[points.length - 1]!;
    const seconds = last.seconds + ((t.tick - last.tick) * last.us) / division / 1e6;
    if (t.tick === last.tick) last.us = t.us;
    else points.push({ tick: t.tick, seconds, us: t.us });
  }
  return (tick) => {
    let i = points.length - 1;
    while (i > 0 && points[i]!.tick > tick) i--;
    const p = points[i]!;
    return p.seconds + ((tick - p.tick) * p.us) / division / 1e6;
  };
}

function measureStarts(meters: { tick: number; length: number }[], division: number, lastTick: number): number[] {
  meters.sort((a, b) => a.tick - b.tick);
  const starts: number[] = [];
  let length = division * 4;
  let tick = 0;
  let next = 0;
  while (tick <= lastTick) {
    while (next < meters.length && meters[next]!.tick <= tick) length = Math.max(1, meters[next++]!.length);
    starts.push(tick);
    const change = meters[next]?.tick ?? Infinity;
    tick = Math.min(tick + length, change > tick ? change : Infinity);
  }
  return starts;
}

function pedalEnd(
  pedals: { tick: number; down: boolean; channel: number }[],
  n: RawNote,
  lastTick: number,
): number {
  let down = false;
  for (const p of pedals) {
    if (p.channel !== n.channel) continue;
    if (p.tick <= n.end) down = p.down;
    else if (!down) return n.end;
    else if (!p.down) return p.tick;
  }
  return down ? lastTick : n.end;
}

const average = (notes: RawNote[]) => notes.reduce((s, n) => s + n.note, 0) / notes.length;

/**
 * Répartit les notes entre les deux mains : d'abord par le nom des pistes, puis par piste
 * ou canal s'il y en a exactement deux, sinon par une estimation selon la hauteur.
 */
export function splitHands(notes: RawNote[], names: string[]): { hands: Hand[]; source: Song['handSource'] } {
  const tracks = [...new Set(notes.map((n) => n.track))];
  const left = tracks.filter((t) => LEFT.test(names[t] ?? ''));
  const right = tracks.filter((t) => RIGHT.test(names[t] ?? ''));
  if (left.length > 0 && right.length > 0 && left.length + right.length === tracks.length) {
    return { hands: notes.map((n) => (left.includes(n.track) ? 'L' : 'R')), source: 'pistes' };
  }
  for (const by of ['track', 'channel'] as const) {
    const groups = [...new Set(notes.map((n) => n[by]))];
    if (groups.length !== 2) continue;
    const [a, b] = groups as [number, number];
    const low =
      average(notes.filter((n) => n[by] === a)) <= average(notes.filter((n) => n[by] === b)) ? a : b;
    return { hands: notes.map((n) => (n[by] === low ? 'L' : 'R')), source: 'pistes' };
  }
  return { hands: estimateHands(notes), source: 'estimation' };
}

/** Suit la position probable de chaque main au fil du morceau. */
function estimateHands(notes: RawNote[]): Hand[] {
  const hands: Hand[] = new Array(notes.length);
  const order = notes.map((_, i) => i).sort((a, b) => notes[a]!.start - notes[b]!.start || notes[a]!.note - notes[b]!.note);
  let left = 48;
  let right = 69;
  for (let i = 0; i < order.length; ) {
    const start = notes[order[i]!]!.start;
    let j = i;
    while (j < order.length && notes[order[j]!]!.start === start) j++;
    const chord = order.slice(i, j);
    // Meilleure coupure de l'accord : les plus graves à gauche, les plus aiguës à droite.
    let best = 0;
    let bestCost = Infinity;
    for (let cut = 0; cut <= chord.length; cut++) {
      const cost = chord.reduce(
        (s, k, index) => s + Math.abs(notes[k]!.note - (index < cut ? left : right)),
        0,
      );
      if (cost < bestCost) [best, bestCost] = [cut, cost];
    }
    chord.forEach((k, index) => {
      const hand: Hand = index < best ? 'L' : 'R';
      hands[k] = hand;
      const pitch = notes[k]!.note;
      if (hand === 'L') left = Math.min(62, left + (pitch - left) * 0.25);
      else right = Math.max(56, right + (pitch - right) * 0.25);
    });
    i = j;
  }
  return hands;
}
