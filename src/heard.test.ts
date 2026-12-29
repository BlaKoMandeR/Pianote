import { expect, it } from 'vitest';
import { findBeats, notesFrom, writeMidi, type Heard } from './heard';
import { parseMidi } from './midifile';

/** 100 battements par minute : basse sur le premier temps, mélodie en croches, à quelques millièmes près. */
const played: Heard[] = Array.from({ length: 64 }, (_, i) => {
  const start = 1.3 + i * 0.3 + ((i * 7) % 5 - 2) * 0.004;
  const melody = { note: 72 + (i % 5), start, end: start + 0.25, strength: 0.6 };
  return i % 8 === 0 ? [{ note: 40, start, end: start + 1, strength: 0.8 }, melody] : [melody];
}).flat();

it('trouve la pulsation malgré un jeu irrégulier', () => {
  const beats = findBeats(played);
  const step = (beats.at(-1)! - beats[0]!) / (beats.length - 1);
  expect(60 / step).toBeCloseTo(100, 0);
});

it('écrit un fichier que Pianote relit, avec le bon rythme et les mesures sur les basses', () => {
  const song = parseMidi(writeMidi(played));
  expect(song.notes).toHaveLength(played.length);
  const shift = song.notes[0]!.start - played[0]!.start;
  song.notes.forEach((n, i) => expect(n.start - shift).toBeCloseTo(played[i]!.start, 1));
  const bass = song.notes.filter((n) => n.note === 40);
  for (const n of bass) expect(Math.min(...song.measures.map((m) => Math.abs(m - n.start)))).toBeLessThan(0.05);
});

it('ne rejoue pas une corde qui sonne encore', () => {
  const count = 100;
  const frames = new Float32Array(count * 88);
  const onsets = new Float32Array(count * 88);
  for (let i = 10; i < 90; i++) frames[i * 88 + 39] = 0.7;
  onsets[10 * 88 + 39] = 0.9;
  onsets[40 * 88 + 39] = 0.55;
  const activity = { frames, onsets, times: Float32Array.from({ length: count }, (_, i) => i * 0.0116) };
  expect(notesFrom(activity, 'normal')).toHaveLength(1);
  onsets[40 * 88 + 39] = 0.8;
  expect(notesFrom(activity, 'normal')).toHaveLength(2);
});
