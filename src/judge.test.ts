import { describe, expect, it } from 'vitest';
import { Exam, Exercise, stepsOf } from './judge';
import { finishSong, type SongNote } from './song';

const n = (note: number, start: number): SongNote => ({ note, start, end: start + 0.5, soundEnd: start + 0.5, velocity: 80, hand: 'R' });
const song = (...notes: SongNote[]) => finishSong(notes, [0, 2, 4], 'connue');

describe('Exercice', () => {
  const make = () => {
    const s = song(n(60, 0), n(64, 1), n(67, 1.02), n(60, 2));
    return new Exercise(s, s.notes, 'normale');
  };
  it('regroupe les accords', () => expect(stepsOf(song(n(60, 0), n(64, 1), n(67, 1.02)).notes).map((s) => s.notes.length)).toEqual([1, 2]));
  it('attend la bonne note et compte les fausses par mesure', () => {
    const e = make();
    expect(e.press(61, 0, 1, 0)).toBe('wrong');
    expect(e.barrier).toBe(0);
    expect(e.press(60, 0, 1, 500)).toBe('good');
    expect(e.barrier).toBe(1);
    expect([...e.errors]).toEqual([[1, 1]]);
  });
  it('accepte un accord décalé, mais pas des notes jouées séparément', () => {
    const e = make();
    e.press(60, 0, 1, 0); e.release(60, 0);
    e.press(64, 1, 1, 1000); e.release(64, 1);
    e.press(67, 1, 1, 2000);
    expect(e.barrier).toBe(1);
    e.press(64, 1, 1, 2100);
    expect(e.barrier).toBe(2);
  });
  it('garde une touche tenue trop tôt et la valide à l’arrivée', () => {
    const e = make();
    expect(e.press(60, -2, 1, 0)).toBe('ignored');
    expect(e.update(-1, 1, 1000)).toEqual([]);
    expect(e.update(-0.1, 1, 1900)).toEqual([60]);
    expect(e.barrier).toBe(1);
    expect(e.errors.size).toBe(0);
  });
  it('une note tenue ne valide pas sa répétition', () => {
    const s = song(n(60, 0), n(60, 0.2));
    const e = new Exercise(s, s.notes, 'normale');
    e.press(60, 0, 1, 0);
    e.update(0.2, 1, 300);
    expect(e.barrier).toBe(0.2);
  });
  it('revient en arrière sur la note la plus proche', () => {
    const e = make();
    e.press(60, 0, 1, 0);
    expect(e.goTo(0.3)).toBe(0);
    expect(e.barrier).toBe(0);
    expect(e.goTo(99)).toBe(2);
  });
});

describe('Notes longues', () => {
  const long = (note: number, start: number, end: number): SongNote => ({ ...n(note, start), end });
  it('signale une note longue relâchée trop tôt, sans bloquer l’Exercice', () => {
    const s = song(long(60, 0, 2), n(64, 2));
    const e = new Exercise(s, s.notes, 'normale');
    e.press(60, 0, 1, 0);
    expect(e.release(60, 0.8)).toEqual([s.notes[0]]);
    expect(e.isShort(s.notes[0]!)).toBe(true);
    expect([...e.shorts]).toEqual([[1, 1]]);
    expect(e.barrier).toBe(2);
    e.goTo(0);
    e.press(60, 0, 1, 5000);
    expect(e.release(60, 1.5)).toEqual([]);
  });
  it('la pédale forte prolonge la note jusqu’à ce qu’elle soit relevée', () => {
    const s = song(long(60, 0, 2));
    for (const [up, count] of [[0.9, 1], [1.6, 0]] as const) {
      const e = new Exam(s, s.notes, 'normale');
      e.setPedal(true, 0);
      e.press(60, 0, 1);
      expect(e.release(60, 0.5)).toEqual([]);
      expect(e.setPedal(false, up)).toHaveLength(count);
    }
  });
  it('compte la moitié des points en Examen, et ignore les notes brèves et les pauses', () => {
    const s = song(long(60, 0, 2), long(62, 2, 4), n(64, 4));
    const e = new Exam(s, s.notes, 'normale');
    e.press(60, 0, 1); e.release(60, 0.5);
    e.press(62, 2, 1); e.forgetHolds(); e.release(62, 2.2);
    e.press(64, 4, 1); e.release(64, 4.05);
    expect(e.finish()).toMatchObject({ score: 83, short: 1, accuracy: 100 });
  });
});

describe('Examen', () => {
  it('juge le moment de chaque note, à la vitesse choisie', () => {
    const s = song(n(60, 0), n(62, 1), n(64, 2), n(65, 3), n(67, 4));
    const e = new Exam(s, s.notes, 'normale');
    // À 50 %, 0,1 s de morceau dure 0,2 s réelle.
    expect(e.press(60, 0.02, 0.5)).toBe('perfect');
    expect(e.press(62, 0.9, 0.5)).toBe('early');
    expect(e.press(64, 2.07, 0.5)).toBe('good');
    expect(e.press(65, 3.11, 0.5)).toBe('late');
    expect(e.press(30, 3.2, 0.5)).toBe('wrong');
    const r = e.finish();
    expect([r.missed, r.wrong, r.total]).toEqual([1, 1, 5]);
    expect(r.score).toBe(Math.floor((100 + 60 + 85 + 60) / 6));
    expect([...r.errors]).toEqual([[2, 1], [3, 1]]);
  });
  it('sans-faute : 100 %', () => {
    const s = song(n(60, 0), n(60, 0.3));
    const e = new Exam(s, s.notes, 'normale');
    e.press(60, 0, 1); e.press(60, 0.3, 1);
    expect(e.finish().score).toBe(100);
  });
  it('ne compte pas comme manquées les notes d’une coupure', () => {
    const s = song(n(60, 0), n(62, 1), n(64, 5));
    const e = new Exam(s, s.notes, 'normale');
    e.press(60, 0, 1);
    e.update(1.5, 1);
    e.excuse(1.5, 1, 2.5);
    e.press(64, 5, 1);
    expect(e.finish()).toMatchObject({ score: 100, missed: 0, total: 2 });
  });
});
