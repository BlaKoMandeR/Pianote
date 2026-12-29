import type { Heard } from './heard';
import type { Synth } from './synth';

const SECONDS = 20;

/** Fait entendre le début d'un morceau converti, avec le son de Pianote. */
export class Preview {
  private timer = 0;
  private button: HTMLButtonElement | null = null;

  constructor(private readonly synth: Synth) {}

  toggle(button: HTMLButtonElement, notes: Heard[]): void {
    const same = this.button === button;
    this.stop();
    if (same || notes.length === 0) return;
    const first = notes[0]!.start;
    const part = notes.filter((n) => n.start < first + SECONDS);
    const ctx = this.synth.unlock();
    this.synth.prepare(part.map((n) => n.note));
    const at = ctx.currentTime + 0.2;
    for (const n of part) this.synth.play(n.note, 45 + 65 * Math.min(1, n.strength), at + n.start - first, n.end - n.start);
    button.textContent = 'Arrêter';
    this.button = button;
    this.timer = window.setTimeout(() => this.stop(), (SECONDS + 1) * 1000);
  }

  stop(): void {
    if (!this.button) return;
    window.clearTimeout(this.timer);
    this.synth.stopAll();
    this.button.textContent = 'Écouter le début';
    this.button = null;
  }
}
