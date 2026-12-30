import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Player } from './player';
import type { Song } from './song';
import type { Synth } from './synth';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  vi.stubGlobal('window', globalThis);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const notes = Array.from({ length: 20 }, (_, i) => ({ note: 60, velocity: 80, start: i / 2, end: i / 2 + 0.4, soundEnd: i / 2 + 0.4, hand: 'R' as const }));
const song = { notes, measures: [0], duration: 10 } as unknown as Song;

function setup() {
  /** Horloge du son : par blocs de 85 ms, décalée de 7 s, et arrêtable. */
  const audio = { stopped: null as number | null, lost: 0 };
  const real = () => (audio.stopped ?? performance.now()) - audio.lost;
  const context = { get currentTime() { return 7 + (Math.floor(real() / 85) * 85) / 1000; } };
  const played: { when: number; at: number }[] = [];
  const synth = {
    context, stuck: false, unlock: () => context, prepare: () => {}, stopAll: () => {},
    play: (_n: number, _v: number, when: number) => played.push({ when: when - 7, at: performance.now() / 1000 }),
  };
  const player = new Player(synth as unknown as Synth, () => {});
  player.load(song);
  return { audio, player, played, real };
}

it('avance régulièrement même si l’horloge du son avance par à-coups, et garde les notes à l’heure', () => {
  const { player, played } = setup();
  player.play();
  const start = performance.now() / 1000;
  let before = player.position;
  for (let i = 0; i < 400; i++) {
    vi.advanceTimersByTime(16);
    expect(player.position - before).toBeCloseTo(0.016, 5);
    before = player.position;
  }
  expect(played.length).toBeGreaterThan(5);
  played.forEach(({ when }, i) => expect(Math.abs(when - (start + 2.5 + i / 2))).toBeLessThan(0.03));
});

it('continue sans son quand il se bloque, puis reprend à l’heure', () => {
  const { audio, player, played, real } = setup();
  const sound: boolean[] = [];
  player.onSound = (works) => sound.push(works);
  player.play();
  vi.advanceTimersByTime(4000);
  audio.stopped = performance.now();
  vi.advanceTimersByTime(2000);
  expect(sound).toEqual([true, false]);
  expect(player.position).toBeCloseTo(3.5, 1);
  audio.lost = performance.now() - audio.stopped;
  audio.stopped = null;
  vi.advanceTimersByTime(1000);
  expect(sound).toEqual([true, false, true]);
  const count = played.length;
  vi.advanceTimersByTime(1500);
  expect(played.length).toBeGreaterThan(count);
  // Écart entre l'heure demandée au moteur et celle où la note passe à l'écran.
  const last = played.at(-1)!;
  const due = notes.map((n) => n.start).filter((s) => s < player.position + 0.15).at(-1)!;
  expect(Math.abs(last.when - real() / 1000 - (due - player.position))).toBeLessThan(0.03);
});
