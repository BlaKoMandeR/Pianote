import { firstFrom, type Hand, type Song } from './song';
import type { Synth } from './synth';

/** Temps laissé avant la première note, en secondes de morceau. */
export const LEAD_IN = 2.5;
const TICK_MS = 25;
/** Temps sans que l'horloge du son bouge avant de la croire bloquée. */
const FROZEN_MS = 500;
/** Avance avec laquelle les notes sont confiées au moteur audio. */
const AHEAD = 0.15;

const clockNow = () => performance.now() / 1000;
/** Durée, en secondes, sur laquelle on compare l'horloge du son à celle de l'appareil. */
const COMPARE = 0.25;

/**
 * Joue un morceau. Il avance avec l'horloge de l'appareil, toujours régulière : celle du son, sur iPad,
 * avance par à-coups ou se bloque. Chaque note est confiée au moteur de son à l'heure exacte de son horloge à lui.
 */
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

  /** Le son de l'iPad est bloqué : aucune note ne lui est confiée. */
  private silent = false;
  private seen = { context: null as AudioContext | null, time: 0, at: 0, moves: 0 };
  /** Avance de l'horloge du son sur celle de l'appareil : la plus grande vue récemment est la plus juste. */
  private lead = { now: -Infinity, before: -Infinity, since: 0 };

  /** Moment que le morceau ne dépasse pas : l'Exercice y attend la bonne note. */
  private limit = Infinity;
  private rate = 1;
  private anchorSong = -LEAD_IN;
  /** Heure de l'appareil, en secondes, où le morceau était à `anchorSong`. */
  private anchorTime = 0;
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
      this.anchorTime = clockNow();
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
    this.watch();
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

  /** Sur iPad, le moteur de son peut se figer en restant « en marche ». Le morceau ne doit pas se figer avec lui. */
  private watch(): void {
    const context = this.synth.context!;
    const { seen } = this;
    const at = performance.now();
    if (seen.context !== context) {
      // Le moteur est neuf ou vient d'être refait : son horloge est repartie de zéro.
      this.seen = { context, time: context.currentTime, at, moves: 0 };
      this.lead = { now: context.currentTime - at / 1000, before: -Infinity, since: at / 1000 };
      this.silent = false;
      return;
    }
    const { currentTime } = context;
    if (currentTime !== seen.time) {
      // Après un arrêt, l'ancienne comparaison ne vaut plus rien.
      if (at - seen.at > 1000 * COMPARE) this.lead = { now: -Infinity, before: -Infinity, since: at / 1000 };
      seen.time = currentTime;
      seen.at = at;
      if (++seen.moves === 5) {
        this.silent = this.synth.stuck = false;
        this.onSound(true);
      }
    } else if (at - seen.at > FROZEN_MS && !this.synth.stuck) {
      this.synth.stuck = this.silent = true;
      seen.moves = 0;
      this.onSound(false);
    }
    const { lead } = this;
    if (at / 1000 - lead.since > COMPARE) Object.assign(lead, { before: lead.now, now: -Infinity, since: at / 1000 });
    lead.now = Math.max(lead.now, currentTime - at / 1000);
  }

  private clock(): number {
    return this.playing ? Math.min(this.limit, this.raw()) : this.anchorSong;
  }

  private raw(): number {
    return this.anchorSong + (clockNow() - this.anchorTime) * this.rate;
  }

  private start(at: number): void {
    this.synth.stopAll();
    this.anchorSong = at;
    this.anchorTime = clockNow();
    this.next = firstFrom(this.song!.notes, at);
  }

  private schedule(): void {
    if (!this.playing) return;
    const { notes, duration } = this.song!;
    const now = this.clock();
    const lead = Math.max(this.lead.now, this.lead.before);
    while (this.next < notes.length && notes[this.next]!.start < Math.min(this.limit, now + AHEAD * this.rate)) {
      const n = notes[this.next++]!;
      if (this.silent || !this.audible(n.hand)) continue;
      const when = lead + this.anchorTime + (n.start - this.anchorSong) / this.rate;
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
