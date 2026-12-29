import { describe, expect, it } from 'vitest';
import { DRILLS } from './drills';
import { summarize, trophiesFor, validated, type Result } from './progress';

const r = (hands: Result['hands'], speed: number, score: number): Result => ({ hands, speed, score });
const two = { L: true, R: true };

describe('trophées', () => {
  it('suivent les règles choisies', () => {
    expect(trophiesFor([r('R', 25, 100)], two)).toEqual([]);
    expect(trophiesFor([r('R', 50, 60)], two)).toEqual(['bronze']);
    expect(trophiesFor([r('R', 100, 99)], two)).toEqual(['bronze']);
    expect(trophiesFor([r('both', 75, 75)], two)).toEqual(['bronze', 'argent']);
    expect(trophiesFor([r('both', 100, 98)], two)).toEqual(['bronze', 'argent', 'or']);
    expect(trophiesFor([r('both', 100, 98), r('L', 100, 90), r('R', 125, 95)], two)).toHaveLength(4);
  });
  it('restent possibles pour un morceau écrit pour une seule main', () => {
    expect(trophiesFor([r('R', 100, 98)], { L: false, R: true })).toHaveLength(4);
  });
});

describe('indicateurs', () => {
  it('sont comptés séparément, et baissent en part quand la collection grandit', () => {
    const done = { results: [r('both', 100, 92)], worked: false, trophies: trophiesFor([r('both', 100, 92)], two) };
    const fresh = { results: [], worked: false, trophies: [] };
    const looped = { results: [], worked: true, trophies: [] };
    expect(summarize([done], 90)).toMatchObject({ total: 1, mastered: 1, speeds: 4, trophyCount: 3 });
    expect(summarize([done, fresh, looped], 90)).toMatchObject({ total: 3, started: 2, finished: 1, mastered: 1 });
  });
  it('une vitesse réussie ne valide pas les vitesses supérieures', () => {
    expect(validated([r('both', 75, 91), r('both', 100, 80), r('R', 200, 99)], 'both', 90)).toBe(75);
  });
});

describe('exercices des mains', () => {
  it('sont complets : deux mains, mêmes longueurs, cinq doigts, notes sans chevauchement', () => {
    expect(new Set(DRILLS.map((d) => d.id)).size).toBe(DRILLS.length);
    for (const d of DRILLS) {
      for (const side of ['L', 'R'] as const) {
        const notes = d.song.notes.filter((n) => n.hand === side);
        expect(notes.length, d.title).toBeGreaterThan(3);
        expect(notes.every((n) => n.finger! >= 1 && n.finger! <= 5)).toBe(true);
        for (const a of notes) for (const b of notes) if (a !== b && a.note === b.note && a.start <= b.start) expect(a.end).toBeLessThan(b.start);
      }
      expect(d.song.measures).toHaveLength(9);
      expect(d.song.duration, d.title).toBeCloseTo((36 * 60) / d.bpm - 0.04, 1);
    }
  });
});
