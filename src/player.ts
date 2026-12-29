import { firstFrom, type Hand, type Song } from './song';
import type { Synth } from './synth';

/** Temps laissé avant la première note, en secondes de morceau. */
export const LEAD_IN = 2.5;
const TICK_MS = 25;
/** Avance avec laquelle les notes sont confiées au moteur audio. */
const AHEAD = 0.15;

/** Joue un morceau. L'horloge du son sert de référence, pour que l'image et le son restent ensemble. */
export class Player {
  song: Song | null = null;
  playing = false;
  /** Décide si Pianote joue le son de cette main. */
  audible: (hand: Hand) => boolean = () => true;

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
    this.anchorSong = -LEAD_IN;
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
    const latency = Math.min(0.3, ctx.outputLatency || ctx.baseLatency || 0);
    return Math.max(this.anchorSong, this.clock() - latency * this.rate);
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
    this.synth.prepare(this.song.notes.map((n) => n.note));
    this.start(this.ended ? -LEAD_IN : this.anchorSong);
    this.playing = true;
    this.timer = window.setInterval(() => this.schedule(), TICK_MS);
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

  private clock(): number {
    if (!this.playing) return this.anchorSong;
    return this.anchorSong + (this.synth.context!.currentTime - this.anchorAudio) * this.rate;
  }

  private start(at: number): void {
    this.synth.stopAll();
    this.anchorSong = at;
    this.anchorAudio = this.synth.context!.currentTime;
    this.next = firstFrom(this.song!.notes, at);
  }

  private schedule(): void {
    const { notes, duration } = this.song!;
    const now = this.clock();
    while (this.next < notes.length && notes[this.next]!.start < now + AHEAD * this.rate) {
      const n = notes[this.next++]!;
      if (!this.audible(n.hand)) continue;
      const when = this.anchorAudio + (n.start - this.anchorSong) / this.rate;
      this.synth.play(n.note, n.velocity, when, (n.soundEnd - n.start) / this.rate);
    }
    if (now > duration + 0.6) {
      this.pause();
      this.anchorSong = duration;
      this.onChange();
    }
  }
}
