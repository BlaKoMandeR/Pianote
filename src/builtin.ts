import { finishSong, type Hand, type Song, type SongNote } from './song';
import type { Theme } from './art';

export interface BuiltinSong {
  id: string;
  title: string;
  artist: string;
  category: string;
  level: string;
  theme: Theme;
  song: Song;
}

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Écriture « note/durée en temps/doigt », par exemple E4/1/3. Les barres sont décoratives. */
function hand(text: string, side: Hand, beat: number, velocity: number): SongNote[] {
  const notes: SongNote[] = [];
  let at = 0;
  for (const token of text.split(/[\s|]+/).filter(Boolean)) {
    const [name, beats, finger] = token.split('/') as [string, string, string];
    const start = at * beat;
    at += Number(beats);
    const end = at * beat - 0.04;
    const note = STEPS[name[0]!]! + (name[1] === '#' ? 1 : 0) + 12 * (Number(name.at(-1)) + 1);
    notes.push({ note, start, end, soundEnd: end, velocity, hand: side, finger: Number(finger) });
  }
  return notes;
}

function compose(bpm: number, bars: number, right: string, left: string): Song {
  const beat = 60 / bpm;
  const measures = Array.from({ length: bars }, (_, i) => i * 4 * beat);
  return finishSong([...hand(right, 'R', beat, 88), ...hand(left, 'L', beat, 66)], measures, 'connue');
}

// Mélodies du domaine public, dans des arrangements faciles écrits pour Pianote.
const JOY_A = 'E4/1/3 E4/1/3 F4/1/4 G4/1/5 | G4/1/5 F4/1/4 E4/1/3 D4/1/2 | C4/1/1 C4/1/1 D4/1/2 E4/1/3 |';
const JOY_END = `${JOY_A} D4/1.5/2 C4/0.5/1 C4/2/1 |`;
const JOY_LEFT = 'C3/4/5 | G3/4/1 | C3/4/5 |';

const MOON_A = 'C4/1/1 C4/1/1 C4/1/1 D4/1/2 | E4/2/3 D4/2/2 | C4/1/1 E4/1/3 D4/1/2 D4/1/2 | C4/4/1 |';
const MOON_LEFT = 'C3/4/1 | C3/2/1 G2/2/4 | C3/2/1 G2/2/4 | C3/4/1 |';

export const BUILTIN: BuiltinSong[] = [
  {
    id: 'hymne-a-la-joie',
    title: 'Hymne à la joie',
    artist: 'Ludwig van Beethoven',
    category: 'Classique',
    level: 'Débutant',
    theme: 'joie',
    song: compose(
      100,
      16,
      `${JOY_A} E4/1.5/3 D4/0.5/2 D4/2/2 | ${JOY_END}
       D4/1/2 D4/1/2 E4/1/3 C4/1/1 | D4/1/2 E4/0.5/3 F4/0.5/4 E4/1/3 C4/1/1 |
       D4/1/2 E4/0.5/3 F4/0.5/4 E4/1/3 D4/1/2 | C4/1/2 D4/1/3 G3/2/1 | ${JOY_END}`,
      `${JOY_LEFT} G3/4/1 | ${JOY_LEFT} G3/2/1 C3/2/5 | G3/4/1 | G3/2/1 C3/2/5 | G3/4/1 |
       D3/2/1 G2/2/5 | ${JOY_LEFT} G3/2/1 C3/2/5`,
    ),
  },
  {
    id: 'au-clair-de-la-lune',
    title: 'Au clair de la lune',
    artist: 'Chanson traditionnelle',
    category: 'Variétés',
    level: 'Débutant',
    theme: 'lune',
    song: compose(
      96,
      16,
      `${MOON_A} ${MOON_A} D4/1/5 D4/1/5 D4/1/5 D4/1/5 | A3/2/2 A3/2/2 | D4/1/5 C4/1/4 B3/1/3 A3/1/2 | G3/4/1 | ${MOON_A}`,
      `${MOON_LEFT} ${MOON_LEFT} D3/4/1 | D3/4/1 | D3/4/1 | G2/4/4 | ${MOON_LEFT}`,
    ),
  },
];
