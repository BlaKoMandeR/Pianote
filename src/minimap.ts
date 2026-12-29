import { TINTS, drawKeyboard, fit } from './canvas';
import { WHITE_COUNT } from './notes';
import { FULL_VIEW, dragLeftEdge, dragRightEdge, move, type View } from './view';
import type { PressedKeys } from './keys-state';
import type { Settings } from './settings';

type Grip = 'left' | 'right' | 'body';
const EDGE = 18;
const PAD = 8;

/** Bande des 88 touches : seul endroit, avec les boutons, où l'on règle le zoom. */
export class Minimap {
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly pressed: PressedKeys,
    private readonly settings: Settings,
    private readonly onView: (view: View) => void,
  ) {
    this.bind();
  }

  draw(): void {
    const { ctx, w, h } = fit(this.canvas);
    if (w === 0) return;
    const inner = w - PAD * 2;
    ctx.clearRect(0, 0, w, h);
    drawKeyboard(ctx, {
      view: FULL_VIEW, letters: false, tint: (n) => (this.pressed.has(n) ? TINTS.played : null), x: PAD, y: 9, w: inner, h: h - 18,
    });
    const { start, size } = this.settings.view;
    const x1 = PAD + (start / WHITE_COUNT) * inner;
    const x2 = PAD + ((start + size) / WHITE_COUNT) * inner;
    ctx.fillStyle = 'rgb(16 17 22 / .7)';
    ctx.fillRect(PAD, 9, x1 - PAD, h - 18);
    ctx.fillRect(x2, 9, w - PAD - x2, h - 18);
    ctx.strokeStyle = this.settings.locked ? '#7b8594' : '#ffc247';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 2;
    ctx.strokeRect(x1, 6, x2 - x1, h - 12);
    if (!this.settings.locked) {
      for (const x of [x1, x2]) {
        ctx.beginPath();
        ctx.roundRect(x - 4, h / 2 - 11, 8, 22, 4);
        ctx.fill();
      }
    }
  }

  private bind(): void {
    let drag: { id: number; grip: Grip; x: number; view: View } | null = null;
    const toKeys = (px: number) => (px / (this.canvas.clientWidth - PAD * 2)) * WHITE_COUNT;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.settings.locked || drag) return;
      const x = e.clientX - this.canvas.getBoundingClientRect().left - PAD;
      const inner = this.canvas.clientWidth - PAD * 2;
      const { start, size } = this.settings.view;
      const dl = Math.abs(x - (start / WHITE_COUNT) * inner);
      const dr = Math.abs(x - ((start + size) / WHITE_COUNT) * inner);
      const grip: Grip = Math.min(dl, dr) > EDGE ? 'body' : dl < dr ? 'left' : 'right';
      let view = this.settings.view;
      // Toucher en dehors du cadre l'amène sous le doigt.
      const at = toKeys(x);
      if (grip === 'body' && (at < start || at > start + size)) {
        view = move(view, at - (start + size / 2));
        this.onView(view);
      }
      drag = { id: e.pointerId, grip, x: e.clientX, view };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (drag?.id !== e.pointerId) return;
      const delta = toKeys(e.clientX - drag.x);
      const { view, grip } = drag;
      if (grip === 'body') this.onView(move(view, delta));
      else if (grip === 'left') this.onView(dragLeftEdge(view, view.start + delta));
      else this.onView(dragRightEdge(view, view.start + view.size + delta));
    });
    const end = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) drag = null;
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }
}
