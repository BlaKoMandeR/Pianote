import { BLACK_KEYS, WHITE_KEYS, type Key } from './notes';
import type { View } from './view';

export const COLORS = {
  ground: '#11151c', ivory: '#f1ece2', ivoryEdge: '#c9c2b4', ebony: '#1c1f26', ebonyTop: '#343944',
  blue: '#58a6ff', blueDeep: '#2f7fdb', line: '#2f3845', amber: '#e9b45f',
};

/** Ajuste la résolution du dessin à l'écran et renvoie la taille en points. */
export function fit(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const pw = Math.round(w * ratio);
  const ph = Math.round(h * ratio);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, w, h };
}

export const BLACK_HEIGHT = 0.62;

interface KeyboardOptions {
  view: View;
  pressed: (note: number) => boolean;
  letters: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function drawKeyboard(ctx: CanvasRenderingContext2D, o: KeyboardOptions): void {
  const unit = o.w / o.view.size;
  const left = (k: Key) => o.x + (k.x - o.view.start) * unit;
  const visible = (k: Key) => k.x + k.width > o.view.start && k.x < o.view.start + o.view.size;
  const radius = Math.min(6, unit * 0.16);

  ctx.save();
  ctx.beginPath();
  ctx.rect(o.x, o.y, o.w, o.h);
  ctx.clip();
  ctx.fillStyle = '#07090d';
  ctx.fillRect(o.x, o.y, o.w, o.h);
  ctx.textAlign = 'center';

  for (const k of WHITE_KEYS) {
    if (!visible(k)) continue;
    const x = left(k);
    const on = o.pressed(k.note);
    ctx.fillStyle = on ? COLORS.blue : COLORS.ivory;
    ctx.beginPath();
    ctx.roundRect(x + 0.5, o.y, unit - 1, o.h - (on ? 0 : 3), [0, 0, radius, radius]);
    ctx.fill();
    if (o.letters) {
      const size = Math.min(22, unit * 0.52);
      ctx.fillStyle = on ? '#08223f' : '#4a4d55';
      ctx.font = `600 ${size}px -apple-system, system-ui, sans-serif`;
      ctx.fillText(k.letter, x + unit / 2, o.y + o.h - 14);
      // Repère discret sur le do central.
      if (k.note === 60) {
        ctx.fillStyle = on ? '#08223f' : COLORS.amber;
        ctx.fillRect(x + unit * 0.3, o.y + o.h - 9, unit * 0.4, 2.5);
      }
    }
  }
  for (const k of BLACK_KEYS) {
    if (!visible(k)) continue;
    const x = left(k);
    const w = k.width * unit;
    const h = o.h * BLACK_HEIGHT;
    const on = o.pressed(k.note);
    ctx.fillStyle = '#07090d';
    ctx.beginPath();
    ctx.roundRect(x, o.y, w, h, [0, 0, radius, radius]);
    ctx.fill();
    ctx.fillStyle = on ? COLORS.blueDeep : COLORS.ebonyTop;
    ctx.beginPath();
    ctx.roundRect(x + w * 0.1, o.y, w * 0.8, h - (on ? 2 : 6), [0, 0, radius, radius]);
    ctx.fill();
    // Sous 20 points de large, « C# » serait illisible.
    if (o.letters && w >= 20) {
      ctx.fillStyle = on ? '#fff' : '#b9c0cb';
      ctx.font = `500 ${Math.min(15, w * 0.42)}px -apple-system, system-ui, sans-serif`;
      ctx.fillText(k.letter, x + w / 2, o.y + h - 16);
    }
  }
  ctx.restore();
}
