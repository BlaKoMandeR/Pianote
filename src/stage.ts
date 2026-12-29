import { BLACK_HEIGHT, COLORS, drawKeyboard, fit } from './canvas';
import { keyOf, noteAt } from './notes';
import type { PressedKeys } from './keys-state';
import type { Settings } from './settings';
import { pinch, type View } from './view';

interface Trail {
  note: number;
  start: number;
  end: number | null;
  strength: number;
}

/** Vitesse des traînées, en points par seconde. */
const SPEED = 170;

/** Zone de jeu : le clavier en bas, et la trace des notes jouées qui monte au-dessus. */
export class Stage {
  private trails: Trail[] = [];
  private scheduled = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly pressed: PressedKeys,
    private readonly settings: Settings,
    private readonly touch: { down: (note: number, id: number) => void; up: (note: number, id: number) => void },
    private readonly onView: (view: View) => void,
  ) {
    this.bindTouch();
    this.bindPinch();
  }

  noteOn(note: number, velocity: number): void {
    this.trails.push({ note, start: performance.now(), end: null, strength: velocity / 127 });
    this.draw();
  }

  noteOff(note: number): void {
    for (const t of this.trails) if (t.note === note && t.end === null) t.end = performance.now();
    this.draw();
  }

  draw(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.render();
    });
  }

  private keyboardHeight(h: number): number {
    return Math.min(250, Math.max(110, h * 0.34));
  }

  private render(): void {
    const { ctx, w, h } = fit(this.canvas);
    if (w === 0) return;
    const { view, letters } = this.settings;
    const unit = w / view.size;
    const top = h - this.keyboardHeight(h);
    const now = performance.now();
    ctx.clearRect(0, 0, w, h);

    // Repères verticaux sur chaque do, pour relier la zone des notes au clavier.
    ctx.fillStyle = '#1a202a';
    for (let note = 24; note <= 108; note += 12) {
      ctx.fillRect(Math.round((keyOf(note)!.x - view.start) * unit), 0, 1, top);
    }

    this.trails = this.trails.filter((t) => t.end === null || top - ((now - t.end) / 1000) * SPEED > 0);
    for (const t of this.trails) {
      const k = keyOf(t.note)!;
      const y1 = top - ((now - t.start) / 1000) * SPEED;
      const y2 = t.end === null ? top : top - ((now - t.end) / 1000) * SPEED;
      const width = k.width * unit * (k.black ? 0.9 : 0.72);
      const x = (k.x + k.width / 2 - view.start) * unit - width / 2;
      ctx.globalAlpha = (0.45 + 0.55 * t.strength) * Math.min(1, Math.max(0, y2 / top) * 1.4);
      ctx.fillStyle = k.black ? COLORS.blueDeep : COLORS.blue;
      ctx.beginPath();
      ctx.roundRect(x, y1, width, Math.max(6, y2 - y1), Math.min(6, width / 2));
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    drawKeyboard(ctx, { view, letters, pressed: (n) => this.pressed.has(n), x: 0, y: top, w, h: h - top });
    ctx.fillStyle = COLORS.amber;
    ctx.fillRect(0, top - 2, w, 2);
    this.drawHidden(ctx, w, top);
    if (this.trails.length > 0) this.draw();
  }

  /** Flèche au bord de l'écran quand une touche jouée est hors de la zone visible. */
  private drawHidden(ctx: CanvasRenderingContext2D, w: number, top: number): void {
    const { start, size } = this.settings.view;
    const notes = this.pressed.notes();
    const left = notes.some((n) => keyOf(n)!.x + 0.5 < start);
    const right = notes.some((n) => keyOf(n)!.x + 0.5 > start + size);
    ctx.fillStyle = COLORS.blue;
    for (const [show, x, dir] of [[left, 14, 1], [right, w - 14, -1]] as const) {
      if (!show) continue;
      ctx.beginPath();
      ctx.moveTo(x, top - 40);
      ctx.lineTo(x + 18 * dir, top - 56);
      ctx.lineTo(x + 18 * dir, top - 24);
      ctx.fill();
    }
  }

  private bindTouch(): void {
    const fingers = new Map<number, number | null>();
    const noteUnder = (e: PointerEvent): number | null => {
      const r = this.canvas.getBoundingClientRect();
      const kh = this.keyboardHeight(r.height);
      const y = e.clientY - r.top - (r.height - kh);
      if (y < 0) return null;
      const { start, size } = this.settings.view;
      return noteAt(start + ((e.clientX - r.left) / r.width) * size, y < kh * BLACK_HEIGHT);
    };
    const set = (id: number, note: number | null) => {
      const before = fingers.get(id) ?? null;
      if (before === note) return;
      if (before !== null) this.touch.up(before, id);
      fingers.set(id, note);
      if (note !== null) this.touch.down(note, id);
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const note = noteUnder(e);
      if (note === null) return;
      // Chaque doigt joue sa propre note : aucun geste sur les touches ne zoome.
      this.canvas.setPointerCapture(e.pointerId);
      set(e.pointerId, note);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (fingers.has(e.pointerId)) set(e.pointerId, noteUnder(e));
    });
    const end = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return;
      set(e.pointerId, null);
      fingers.delete(e.pointerId);
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }


  /** Pincement dans la zone des notes. Un doigt posé sur les touches n'y participe jamais. */
  private bindPinch(): void {
    const fingers = new Map<number, number>();
    let start: { view: View; at: [number, number] } | null = null;
    const positions = (): [number, number] => [...fingers.values()] as [number, number];
    const restart = () => {
      start = fingers.size === 2 ? { view: this.settings.view, at: positions() } : null;
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || this.settings.locked || fingers.size === 2) return;
      const r = this.canvas.getBoundingClientRect();
      if (e.clientY - r.top >= r.height - this.keyboardHeight(r.height)) return;
      this.canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, (e.clientX - r.left) / r.width);
      restart();
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      const r = this.canvas.getBoundingClientRect();
      fingers.set(e.pointerId, (e.clientX - r.left) / r.width);
      if (start) this.onView(pinch(start.view, start.at, positions()));
    });
    const end = (e: PointerEvent) => {
      if (fingers.delete(e.pointerId)) restart();
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }
}
