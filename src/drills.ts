import { finishSong, type Hand, type Song, type SongNote } from './song';

/** Exercices pour rendre les deux mains indépendantes. Écrits pour Pianote, sur cinq touches. */
export interface Drill {
  id: string;
  family: string;
  title: string;
  goal: string;
  level: 'Débutant' | 'Facile' | 'Intermédiaire' | 'Avancé';
  bpm: number;
  song: Song;
}

/** Do, ré, mi, fa, sol sous les doigts 1 à 5 de la main droite, et 5 à 1 de la main gauche. */
const POSITION = [0, 2, 4, 5, 7];
const REPEATS = 4;

const beats = (text: string) => {
  const [a, b] = text.split('/').map(Number) as [number, number?];
  return b ? a / b : a;
};

/** Écriture « doigt:temps » : 0 est un silence, 1+3 un accord, 2/3 un tiers de deux temps. */
function part(pattern: string, side: Hand, beat: number): { notes: SongNote[]; length: number } {
  const notes: SongNote[] = [];
  let at = 0;
  for (const token of pattern.split(/[\s|]+/).filter(Boolean)) {
    const [fingers, time] = token.split(':') as [string, string];
    const start = at * beat;
    at += beats(time);
    if (fingers === '0') continue;
    const end = at * beat - 0.04;
    for (const finger of fingers.split('+').map(Number)) {
      const note = side === 'R' ? 60 + POSITION[finger - 1]! : 48 + POSITION[5 - finger]!;
      notes.push({ note, start, end, soundEnd: end, velocity: side === 'R' ? 84 : 72, hand: side, finger });
    }
  }
  return { notes, length: at };
}

/** Deux mesures répétées quatre fois, puis une note finale tenue. */
function build(bpm: number, right: string, left: string): Song {
  const beat = 60 / bpm;
  const full = (text: string, end: string) => `${`${text} `.repeat(REPEATS * (8 / part(text, 'R', 1).length))}${end}:4`;
  const bars = REPEATS * 2 + 1;
  const measures = Array.from({ length: bars }, (_, i) => i * 4 * beat);
  return finishSong([...part(full(right, '1'), 'R', beat).notes, ...part(full(left, '5'), 'L', beat).notes], measures, 'connue');
}

type Row = [family: string, title: string, level: Drill['level'], bpm: number, right: string, left: string, goal: string];
const UP_DOWN = '1:1 2:1 3:1 4:1 5:1 4:1 3:1 2:1';
const ALBERTI = '5:.5 1:.5 3:.5 1:.5';

const ROWS: Row[] = [
  ['Une main bouge, l’autre tient', 'La droite marche', 'Débutant', 70, UP_DOWN, '5:4 1:4', 'La main gauche tient sa note pendant que la droite monte et descend.'],
  ['Une main bouge, l’autre tient', 'La gauche marche', 'Débutant', 70, '1:4 5:4', '5:1 4:1 3:1 2:1 1:1 2:1 3:1 4:1', 'La main droite tient sa note pendant que la gauche travaille.'],
  ['Chacune son tour', 'Question, réponse', 'Débutant', 80, '1:1 2:1 3:1 4:1 0:4', '0:4 5:1 4:1 3:1 2:1', 'Les mains jouent l’une après l’autre, sans trou entre les deux.'],
  ['Chacune son tour', 'Ping-pong', 'Intermédiaire', 70, '1:.5 0:.5 2:.5 0:.5 3:.5 0:.5 4:.5 0:.5', '0:.5 5:.5 0:.5 4:.5 0:.5 3:.5 0:.5 2:.5', 'Une note à droite, une note à gauche, très régulières.'],
  ['Mouvements différents', 'En miroir', 'Facile', 70, UP_DOWN, UP_DOWN, 'Les mêmes doigts jouent ensemble, mais les mains s’éloignent.'],
  ['Mouvements différents', 'En parallèle', 'Facile', 70, UP_DOWN, '5:1 4:1 3:1 2:1 1:1 2:1 3:1 4:1', 'Les mains vont dans le même sens, avec des doigts différents.'],
  ['Rythmes différents', 'Deux fois plus vite', 'Facile', 70, UP_DOWN, '5:2 1:2', 'La droite joue deux notes pendant que la gauche en joue une.'],
  ['Rythmes différents', 'Croches contre noires', 'Intermédiaire', 66, '1:.5 2:.5 3:.5 4:.5 5:.5 4:.5 3:.5 2:.5', '5:1 3:1 1:1 3:1', 'La droite file en croches, la gauche garde le temps.'],
  ['Doigts indépendants', 'Doigts croisés', 'Facile', 66, '1:1 3:1 2:1 4:1 3:1 5:1 4:1 2:1', '5:1 3:1 4:1 2:1 3:1 1:1 2:1 4:1', 'Les doigts ne se suivent plus : garde chaque note bien égale.'],
  ['Doigts indépendants', 'Grands écarts', 'Avancé', 66, '1:.5 4:.5 2:.5 5:.5 3:.5 5:.5 2:.5 4:.5', '5:1 2:1 4:1 1:1', 'La droite saute d’un doigt à l’autre, la gauche va à son rythme.'],
  ['Motifs répétés', 'Accompagnement qui tourne', 'Intermédiaire', 60, '1:1 3:1 2:1 4:1 3:1 5:1 4:1 2:1', ALBERTI, 'La gauche tourne sans s’arrêter sous la mélodie.'],
  ['Motifs répétés', 'Mélodie pointée', 'Avancé', 66, '1:1.5 3:.5 5:1 3:1', ALBERTI, 'La droite allonge certaines notes sans déranger la gauche.'],
  ['Décalages', 'Entre les temps', 'Intermédiaire', 60, '0:.5 1:1 2:1 3:1 4:.5', '5:1 3:1 1:1 3:1', 'La droite tombe toujours entre deux notes de la gauche.'],
  ['Décalages', 'Trois contre deux', 'Avancé', 56, '1:2/3 3:2/3 5:2/3 4:2/3 3:2/3 2:2/3', '5:1 1:1 5:1 1:1', 'Trois notes à droite pendant deux notes à gauche.'],
  ['Tout ensemble', 'Mélodie et accords', 'Intermédiaire', 66, '3:1 2:1 1:1 2:1 3:1 4:1 5:2', '5+3+1:2 5+2:2', 'La gauche plaque des accords sous la mélodie.'],
  ['Tout ensemble', 'Contretemps', 'Avancé', 60, '1:.5 3:.5 5:1 4:.5 2:.5 3:1', '0:1 5+1:1 0:1 3+1:1', 'Les accords de la gauche arrivent sur le deuxième et le quatrième temps.'],
];

export const DRILLS: Drill[] = ROWS.map(([family, title, level, bpm, right, left, goal], i) => ({
  id: `exo-${i + 1}`,
  family,
  title,
  goal,
  level,
  bpm,
  song: build(bpm, right, left),
}));
