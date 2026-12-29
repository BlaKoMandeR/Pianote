import { describe, expect, it } from 'vitest';
import { BUILTIN } from './builtin';
import { parseMidi } from './midifile';
import { excerpt, firstFrom, measureAt } from './song';

const varlen = (n: number) => (n < 128 ? [n] : [0x80 | (n >> 7), n & 127]);
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const track = (...events: number[][]) => {
  const body = [...events.flat(), 0, 0xff, 0x2f, 0];
  return [...text('MTrk'), ...u32(body.length), ...body];
};
const file = (format: number, ...tracks: number[][]) =>
  new Uint8Array([...text('MThd'), 0, 0, 0, 6, 0, format, 0, tracks.length, 0, 96, ...tracks.flat()]).buffer;
const name = (s: string) => [0, 0xff, 3, s.length, ...text(s)];
const note = (delay: number, pitch: number, length: number, channel = 0) => [
  ...varlen(delay), 0x90 | channel, pitch, 80, ...varlen(length), 0x80 | channel, pitch, 0,
];

describe('fichier MIDI', () => {
  it('convertit les temps, même quand le tempo change', () => {
    // Une noire à 120, puis une noire à 60.
    const s = parseMidi(file(0, track(note(0, 60, 96), [0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40], note(0, 62, 96))));
    expect(s.notes.map((n) => [n.note, n.start, n.end])).toEqual([[60, 0, 0.5], [62, 0.5, 1.5]]);
  });
  it('lit le statut abrégé et la force nulle comme relâchement', () => {
    const s = parseMidi(file(0, track([0, 0x90, 60, 80, 96, 60, 0, 0, 64, 70, 96, 64, 0])));
    expect(s.notes.map((n) => [n.note, n.end])).toEqual([[60, 0.5], [64, 1]]);
  });
  it('compte les mesures à trois temps', () => {
    const s = parseMidi(file(0, track([0, 0xff, 0x58, 4, 3, 2, 24, 8], note(0, 60, 96), note(480, 62, 96))));
    expect(s.measures).toEqual([0, 1.5, 3]);
    expect(measureAt(s, 1.6)).toBe(2);
  });
  it('sépare les mains par le nom des pistes', () => {
    const s = parseMidi(file(1, track(name('Left hand'), note(0, 72, 96)), track(name('Right hand'), note(0, 60, 96))));
    expect(s.notes.map((n) => n.hand)).toEqual(['R', 'L']);
  });
  it('sépare deux pistes sans nom selon leur hauteur', () => {
    const s = parseMidi(file(1, track(note(0, 72, 96)), track(note(0, 48, 96))));
    expect(s.notes.map((n) => n.hand)).toEqual(['L', 'R']);
    expect(s.handSource).toBe('pistes');
  });
  it('estime les mains sur une seule piste', () => {
    const chord = [0, 0x90, 48, 80, 0, 52, 80, 0, 72, 80, 0, 76, 80, 96, 48, 0, 0, 52, 0, 0, 72, 0, 0, 76, 0];
    const s = parseMidi(file(0, track(chord)));
    expect(s.notes.map((n) => n.hand)).toEqual(['L', 'L', 'R', 'R']);
    expect(s.handSource).toBe('estimation');
  });
  it('prolonge le son avec la pédale', () => {
    const s = parseMidi(file(0, track([0, 0xb0, 64, 127], note(0, 60, 96), [96, 0xb0, 64, 0])));
    expect(s.notes[0]).toMatchObject({ end: 0.5, soundEnd: 1 });
  });
  it('ignore la batterie et refuse les mauvais fichiers', () => {
    expect(() => parseMidi(file(0, track(note(0, 60, 96, 9))))).toThrow('aucune note');
    expect(() => parseMidi(new Uint8Array(40).buffer)).toThrow('pas un fichier MIDI');
    expect(() => parseMidi(file(0, track(note(0, 60, 96))).slice(0, 30))).toThrow('abîmé');
  });
});

describe('morceaux fournis', () => {
  it.each(BUILTIN.map((b) => [b.title, b] as const))('%s : 16 mesures remplies pour chaque main', (_, b) => {
    const { notes, measures, duration } = b.song;
    expect(measures).toHaveLength(16);
    const bar = measures[1]!;
    for (const hand of ['L', 'R']) {
      const own = notes.filter((n) => n.hand === hand);
      for (const m of measures) expect(own.some((n) => Math.abs(n.start - m) < 1e-6)).toBe(true);
      expect(Math.max(...own.map((n) => n.end))).toBeCloseTo(bar * 16 - 0.04);
    }
    expect(duration).toBeCloseTo(bar * 16 - 0.04);
    expect(notes.every((n) => n.finger! >= 1 && n.finger! <= 5)).toBe(true);
    // Les deux mains ne demandent jamais la même touche en même temps.
    for (const l of notes.filter((n) => n.hand === 'L'))
      for (const r of notes.filter((n) => n.hand === 'R'))
        if (l.note === r.note) expect(l.end <= r.start || r.end <= l.start).toBe(true);
  });
  it('retrouve une note par son temps', () => {
    const { notes } = BUILTIN[0]!.song;
    expect(notes[firstFrom(notes, 0)]!.start).toBe(0);
    expect(firstFrom(notes, 999)).toBe(notes.length);
  });
});

describe('passage', () => {
  it('garde les mesures choisies, à leur place', () => {
    const song = BUILTIN[0]!.song;
    const part = excerpt(song, 2, 3);
    expect(part.start).toBe(song.measures[1]);
    expect(part.duration).toBe(song.measures[3]);
    expect(new Set(part.notes.map((n) => measureAt(song, n.start)))).toEqual(new Set([2, 3]));
    expect(excerpt(song, 1, song.measures.length).notes).toHaveLength(song.notes.length);
  });
});
