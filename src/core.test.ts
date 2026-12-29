import { describe, expect, it } from 'vitest';
import { BLACK_KEYS, KEYS, WHITE_KEYS, keyOf, letterOf, noteAt, octaveOf } from './notes';
import { Deduplicator, decode, split } from './midi';
import { PressedKeys } from './keys-state';
import { FULL_VIEW, MIN_SIZE, dragLeftEdge, dragRightEdge, move, pinch, zoom } from './view';

describe('clavier', () => {
  it('compte 88 touches, dont 52 blanches et 36 noires', () => {
    expect([KEYS.length, WHITE_KEYS.length, BLACK_KEYS.length]).toEqual([88, 52, 36]);
  });
  it('va du la grave au do aigu, avec le do central en C4', () => {
    expect(KEYS[0]!.letter + octaveOf(21)).toBe('A0');
    expect(KEYS[87]!.letter + octaveOf(108)).toBe('C8');
    expect(letterOf(60) + octaveOf(60)).toBe('C4');
  });
  it('retrouve chaque touche depuis sa position', () => {
    for (const k of KEYS) expect(noteAt(k.x + k.width / 2, k.black)).toBe(k.note);
  });
  it('ne touche jamais une noire dans le bas du clavier', () => {
    const cSharp = keyOf(61)!;
    expect([60, 62]).toContain(noteAt(cSharp.x + 0.3, false));
  });
});

describe('messages MIDI', () => {
  it('lit note jouée, relâchée et force nulle', () => {
    expect(decode([0x90, 60, 80])).toMatchObject({ type: 'on', note: 60, velocity: 80, channel: 1 });
    expect(decode([0x80, 60, 40])).toMatchObject({ type: 'off', note: 60 });
    expect(decode([0x93, 60, 0])).toMatchObject({ type: 'off', note: 60, channel: 4 });
  });
  it('lit la pédale', () => {
    expect(decode([0xb0, 64, 127])).toMatchObject({ type: 'pedal', controller: 64, value: 127 });
  });
  it('sépare un accord reçu en un seul paquet', () => {
    expect(split([0x90, 60, 80, 0x90, 64, 80, 0xfe, 0x90, 67, 80])).toHaveLength(4);
  });
  it('ignore un message incomplet', () => {
    expect(split([0x90, 60])).toEqual([]);
  });
  it('écarte un doublon venant d’une autre entrée, pas une note répétée', () => {
    const d = new Deduplicator();
    expect(d.isDuplicate([0x90, 60, 80], 'a', 0)).toBe(false);
    expect(d.isDuplicate([0x90, 60, 80], 'b', 5)).toBe(true);
    expect(d.isDuplicate([0x90, 60, 80], 'a', 20)).toBe(false);
    expect(d.isDuplicate([0x90, 60, 80], 'b', 500)).toBe(false);
  });
});

describe('touches tenues', () => {
  it('reste enfoncée tant qu’une source la tient', () => {
    const p = new PressedKeys();
    p.press(60, 'piano', 80);
    p.press(60, 'doigt', 50);
    expect(p.release(60, 'piano')).toBe(false);
    expect(p.has(60)).toBe(true);
    expect(p.release(60, 'doigt')).toBe(true);
    expect(p.has(60)).toBe(false);
  });
  it('relâche tout ce que tenait le piano débranché', () => {
    const p = new PressedKeys();
    p.press(60, 'piano', 80);
    p.press(64, 'piano', 80);
    p.press(67, 'doigt', 80);
    expect(p.releaseSource('piano')).toEqual([60, 64]);
    expect(p.notes()).toEqual([67]);
  });
});

describe('zoom', () => {
  it('reste dans les limites du clavier', () => {
    expect(zoom(FULL_VIEW, 2)).toEqual(FULL_VIEW);
    expect(zoom(FULL_VIEW, 0.01).size).toBe(MIN_SIZE);
    expect(move({ start: 40, size: 10 }, 50)).toEqual({ start: 42, size: 10 });
  });
  it('pince autour des doigts et suit leur déplacement', () => {
    const v = pinch(FULL_VIEW, [0.4, 0.6], [0.3, 0.7]);
    expect(v.size).toBeCloseTo(26);
    expect(v.start).toBeCloseTo(13);
    expect(pinch({ start: 10, size: 20 }, [0.4, 0.6], [0.5, 0.7]).start).toBeCloseTo(8);
  });
  it('tire un bord sans bouger l’autre', () => {
    expect(dragLeftEdge({ start: 10, size: 20 }, 15)).toEqual({ start: 15, size: 15 });
    expect(dragRightEdge({ start: 10, size: 20 }, 99)).toEqual({ start: 10, size: 42 });
  });
});
