export type Hand = 'L' | 'R';

export interface SongNote {
  note: number;
  /** Temps en secondes, à la vitesse normale. */
  start: number;
  end: number;
  /** Fin du son, prolongée par la pédale. */
  soundEnd: number;
  velocity: number;
  hand: Hand;
  finger?: number;
}

export interface Song {
  /** Notes rangées par ordre de début. */
  notes: SongNote[];
  /** Début de chaque mesure, en secondes. */
  measures: number[];
  duration: number;
  /** Façon dont les mains ont été séparées. */
  handSource: 'connue' | 'pistes' | 'estimation';
}

export function finishSong(notes: SongNote[], measures: number[], handSource: Song['handSource']): Song {
  notes.sort((a, b) => a.start - b.start || a.note - b.note);
  const duration = notes.reduce((max, n) => Math.max(max, n.end), 0);
  return { notes, measures: measures.filter((m) => m < duration - 0.01), duration, handSource };
}

export const swapHands = (song: Song): Song => ({
  ...song,
  notes: song.notes.map((n) => ({ ...n, hand: n.hand === 'L' ? 'R' : 'L' })),
});

/** Garde seulement les mesures `from` à `to`, comptées à partir de 1, à leur place dans le morceau. */
export function excerpt(song: Song, from: number, to: number): Song & { start: number } {
  const start = song.measures[from - 1] ?? 0;
  const duration = song.measures[to] ?? song.duration;
  return {
    ...song,
    start,
    duration,
    notes: song.notes.filter((n) => n.start >= start - 0.02 && n.start < duration - 0.02),
    measures: song.measures.filter((m) => m < duration - 0.01),
  };
}

/** Numéro de la mesure en cours, à partir de 1. */
export function measureAt(song: Song, time: number): number {
  let low = 0;
  let high = song.measures.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (song.measures[mid]! <= time + 0.001) low = mid + 1;
    else high = mid;
  }
  return Math.max(1, low);
}

/** Position de la première note qui commence à `time` ou après. */
export function firstFrom(notes: SongNote[], time: number): number {
  let low = 0;
  let high = notes.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (notes[mid]!.start < time) low = mid + 1;
    else high = mid;
  }
  return low;
}
