import { firstFrom, type Hand, type Song } from './song';
import type { Synth } from './synth';

/** Temps laissé avant la première note, en secondes de morceau. */
export const LEAD_IN = 2.5;
const TICK_MS = 25;
/** Temps sans que l'horloge du son bouge avant de s'en passer. */
const FROZEN_MS = 500;
/** Avance avec laquelle les notes sont confiées au moteur audio. */
const AHEAD = 0.15;

/** Joue un morceau. L'horloge du son sert de référence, pour que l'image et le son restent ensemble. */
export class Player {
  song: Song | null = null;
  playing = false;
  /** Décide si Pianote joue le son de cette main. */
  audible: (hand: Hand) => boolean = () => true;
  /** Volume des notes jouées par Pianote pour cette main, de 0 à 1. */
  level: (hand: Hand) => number = () => 1;
  /** Appelé régulièrement pendant la lecture. */
  onTick: () => void = () => {};
  /** Le morceau est allé jusqu'au bout de lui-même. */
  onEnd: () => void = () => {};
  /** Le son s'est bloqué, ou il est revenu. */
  onSound: (works: boolean) => void = () => {};

  /** Le son de l'iPad est bloqué : le morceau avance avec l'horloge de l'appareil, sans attendre. */
  private silent = false;
  private seen = { context: null as AudioContext | null, time: 0, at: 0, moves: 0 };

  /** Moment que le morceau ne dépasse pas : l'Exercice y attend la bonne note. */
  private limit = Infinity;
  private rate = 1;
  private anchorSong = -LEAD_IN;
  private anchorAudio = 0;
  private next = 0;
  private timer = 0;

  constructor(
    private readonly synth: Synth,
    private readonly onChange: () => void,
  ) {}

  load(song: Song): void {
    this.pause();
    this.song = song;
    this.limit = Infinity;
    this.anchorSong = -LEAD_IN;
  }

  get barrier(): number {
    return this.limit;
  }

  set barrier(time: number) {
    if (time === this.limit) return;
    if (this.playing && this.raw() >= this.limit) {
      // Le morceau attendait : il repart exactement d'ici, sans couper les notes qui résonnent.
      this.anchorSong = this.limit;
      this.anchorAudio = this.now();
    }
    this.limit = time;
    if (this.playing) this.schedule();
  }

  get speed(): number {
    return this.rate;
  }

  set speed(rate: number) {
    const at = this.clock();
    this.rate = rate;
    if (this.playing) this.start(at);
    this.onChange();
  }

  /** Position entendue en ce moment, en secondes de morceau. */
  get position(): number {
    if (!this.playing) return this.anchorSong;
    const ctx = this.synth.context!;
    const latency = this.silent ? 0 : Math.min(0.3, ctx.outputLatency || ctx.baseLatency || 0);
    return Math.min(this.limit, Math.max(this.anchorSong, this.raw() - latency * this.rate));
  }

  get ended(): boolean {
    return !!this.song && !this.playing && this.anchorSong >= this.song.duration;
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  play(): void {
    if (!this.song || this.playing) return;
    this.synth.unlock();
    this.silent = false;
    this.seen = { context: null, time: 0, at: 0, moves: 0 };
    this.synth.prepare(this.song.notes.map((n) => n.note));
    this.start(this.ended ? -LEAD_IN : this.anchorSong);
    this.playing = true;
    this.timer = window.setInterval(() => {
      this.watch();
      this.schedule();
      this.onTick();
    }, TICK_MS);
    this.schedule();
    this.onChange();
  }

  pause(): void {
    if (!this.playing) return;
    this.anchorSong = this.position;
    this.playing = false;
    window.clearInterval(this.timer);
    this.synth.stopAll();
    this.onChange();
  }

  seek(time: number): void {
    if (!this.song) return;
    const at = Math.min(this.song.duration, Math.max(-LEAD_IN, time));
    if (this.playing) this.start(at);
    else this.anchorSong = at;
    this.onChange();
  }

  private now(): number {
    return this.silent ? performance.now() / 1000 : this.synth.context!.currentTime;
  }

  /** Sur iPad, le moteur de son peut se figer en restant « en marche ». Le morceau ne doit pas se figer avec lui. */
  private watch(): void {
    const context = this.synth.context!;
    const { seen } = this;
    const at = performance.now();
    if (seen.context !== context) {
      this.seen = { context, time: context.currentTime, at, moves: 0 };
      // Le moteur vient d'être refait : son horloge repart de zéro.
      if (seen.context && !this.silent) this.swap(true);
      return;
    }
    if (context.currentTime !== seen.time) {
      seen.time = context.currentTime;
      seen.at = at;
      if (this.silent && ++seen.moves > 4) this.swap(false);
    } else if (at - seen.at > FROZEN_MS) {
      this.synth.stuck = true;
      seen.moves = 0;
      if (!this.silent) this.swap(true);
    }
  }

  private swap(silent: boolean): void {
    const at = this.position;
    this.silent = silent;
    if (!silent) this.synth.stuck = false;
    this.start(at);
    this.onSound(!silent);
  }

  private clock(): number {
    return this.playing ? Math.min(this.limit, this.raw()) : this.anchorSong;
  }

  private raw(): number {
    return this.anchorSong + (this.now() - this.anchorAudio) * this.rate;
  }

  private start(at: number): void {
    this.synth.stopAll();
    this.anchorSong = at;
    this.anchorAudio = this.now();
    this.next = firstFrom(this.song!.notes, at);
  }

  private schedule(): void {
    if (!this.playing) return;
    const { notes, duration } = this.song!;
    const now = this.clock();
    while (this.next < notes.length && notes[this.next]!.start < Math.min(this.limit, now + AHEAD * this.rate)) {
      const n = notes[this.next++]!;
      if (this.silent || !this.audible(n.hand)) continue;
      const when = this.anchorAudio + (n.start - this.anchorSong) / this.rate;
      this.synth.play(n.note, n.velocity, when, (n.soundEnd - n.start) / this.rate, this.level(n.hand));
    }
    if (now > duration + 0.6) {
      this.pause();
      this.anchorSong = duration;
      this.onChange();
      this.onEnd();
    }
  }
}
