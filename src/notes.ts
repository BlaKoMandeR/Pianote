/** Les 88 touches : numéros MIDI 21 (la le plus grave) à 108 (do le plus aigu). */
export const FIRST_NOTE = 21;
export const LAST_NOTE = 108;
export const WHITE_COUNT = 52;

const LETTERS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FRENCH = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const BLACK = new Set([1, 3, 6, 8, 10]);
const BLACK_WIDTH = 0.6;
/** Les touches noires ne sont pas exactement centrées sur la séparation des blanches. */
const BLACK_SHIFT: Record<number, number> = { 1: -0.09, 3: 0.09, 6: -0.12, 8: 0, 10: 0.12 };

export interface Key {
  note: number;
  black: boolean;
  /** Position et largeur, en nombre de touches blanches depuis la gauche. */
  x: number;
  width: number;
  letter: string;
}

export const isBlack = (note: number): boolean => BLACK.has(note % 12);
export const letterOf = (note: number): string => LETTERS[note % 12]!;
export const frenchOf = (note: number): string => FRENCH[note % 12]!;
/** Octave en notation internationale : le do central (60) est C4. */
export const octaveOf = (note: number): number => Math.floor(note / 12) - 1;
export const isOnKeyboard = (note: number): boolean => note >= FIRST_NOTE && note <= LAST_NOTE;

export const KEYS: readonly Key[] = (() => {
  const keys: Key[] = [];
  let whites = 0;
  for (let note = FIRST_NOTE; note <= LAST_NOTE; note++) {
    const black = isBlack(note);
    keys.push({
      note,
      black,
      x: black ? whites - BLACK_WIDTH / 2 + BLACK_SHIFT[note % 12]! : whites,
      width: black ? BLACK_WIDTH : 1,
      letter: letterOf(note),
    });
    if (!black) whites++;
  }
  return keys;
})();

export const WHITE_KEYS = KEYS.filter((k) => !k.black);
export const BLACK_KEYS = KEYS.filter((k) => k.black);
export const keyOf = (note: number): Key | undefined => KEYS[note - FIRST_NOTE];

/** Touche située à la position donnée. `inBlackZone` : le doigt est assez haut pour toucher une noire. */
export function noteAt(x: number, inBlackZone: boolean): number | null {
  if (inBlackZone) {
    const black = BLACK_KEYS.find((k) => x >= k.x && x < k.x + k.width);
    if (black) return black.note;
  }
  return WHITE_KEYS[Math.floor(x)]?.note ?? null;
}
