import { BLACK_KEYS, WHITE_KEYS, octaveOf, type Key } from './notes';
import type { View } from './view';

export const FONT = "-apple-system, system-ui, 'Segoe UI', sans-serif";

/** Dégradé clair vers soutenu, et couleur du texte posé dessus. */
export interface Tint {
  from: string;
  to: string;
  ink: string;
}

export const TINTS = {
  right: { from: '#ffd26a', to: '#ffb02e', ink: '#231703' },
  rightBlack: { from: '#f8a548', to: '#e67a1c', ink: '#231003' },
  left: { from: '#c9b2ff', to: '#a583f5', ink: '#1e0f45' },
  leftBlack: { from: '#9f7cf0', to: '#7a52d6', ink: '#ffffff' },
  played: { from: '#8cc4ff', to: '#4a9dff', ink: '#06224a' },
  good: { from: '#7df0c0', to: '#3ddc97', ink: '#06301f' },
  wrong: { from: '#ff9a92', to: '#ff5b50', ink: '#3d0905' },
  missed: { from: '#6a6d79', to: '#4d505b', ink: '#d6d8df' },
  nextRight: { from: '#ffe9c2', to: '#ffd88f', ink: '#5b4212' },
  nextLeft: { from: '#ece3ff', to: '#d5c4ff', ink: '#3f2b78' },
} satisfies Record<string, Tint>;

/** Ajuste la résolution du dessin à l'écran et renvoie la taille en points. */
export function fit(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number; ratio: number } {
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
  return { ctx, w, h, ratio };
}

export const BLACK_HEIGHT = 0.62;

interface KeyboardOptions {
  view: View;
  tint: (note: number) => Tint | null;
  letters: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Ne redessine que cette partie du clavier, en touches blanches. */
  part?: [number, number];
}

export function drawKeyboard(ctx: CanvasRenderingContext2D, o: KeyboardOptions): void {
  const unit = o.w / o.view.size;
  const left = (k: Key) => o.x + (k.x - o.view.start) * unit;
  const [from, to] = o.part ?? [-Infinity, Infinity];
  const visible = (k: Key) => k.x + k.width > Math.max(from, o.view.start) && k.x < Math.min(to, o.view.start + o.view.size);
  const radius = Math.min(8, unit * 0.18);
  const vertical = (from: string, to: string) => {
    const g = ctx.createLinearGradient(0, o.y, 0, o.y + o.h);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    return g;
  };
  // Une touche annoncée se colore sans s'enfoncer : seule celle qui joue descend.
  const isDown = (t: Tint | null) => !!t && t !== TINTS.nextRight && t !== TINTS.nextLeft;
  const ivory = vertical('#dcdde3', '#f3f3f6');
  ivory.addColorStop(0.12, '#ffffff');

  ctx.save();
  ctx.beginPath();
  if (o.part) {
    // Bords calés sur les points de l'écran, pour ne laisser aucune trace.
    const ratio = ctx.getTransform().a;
    const [x1, x2] = [Math.floor((o.x + (from - o.view.start) * unit) * ratio) / ratio, Math.ceil((o.x + (to - o.view.start) * unit) * ratio) / ratio];
    ctx.rect(x1, o.y, x2 - x1, o.h);
  } else ctx.rect(o.x, o.y, o.w, o.h);
  ctx.clip();
  ctx.fillStyle = '#000';
  ctx.fillRect(o.x, o.y, o.w, o.h);
  ctx.textAlign = 'center';

  for (const k of WHITE_KEYS) {
    if (!visible(k)) continue;
    const x = left(k);
    const tint = o.tint(k.note);
    ctx.fillStyle = tint ? vertical(tint.from, tint.to) : ivory;
    ctx.beginPath();
    ctx.roundRect(x + 0.6, o.y, unit - 1.2, o.h - (isDown(tint) ? 0 : 9), [0, 0, radius, radius]);
    ctx.fill();
    if (isDown(tint)) {
      // Ombre du haut : la touche passe sous ses voisines.
      const shade = ctx.createLinearGradient(0, o.y, 0, o.y + o.h * 0.22);
      shade.addColorStop(0, 'rgb(0 0 0 / .5)');
      shade.addColorStop(1, 'rgb(0 0 0 / 0)');
      ctx.fillStyle = shade;
      ctx.fillRect(x + 0.6, o.y, unit - 1.2, o.h * 0.22);
    }
    if (!o.letters) continue;
    const isC = k.note % 12 === 0;
    ctx.fillStyle = tint ? tint.ink : '#6c6e78';
    ctx.font = `600 ${Math.min(19, unit * (isC ? 0.44 : 0.5))}px ${FONT}`;
    ctx.fillText(isC ? k.letter + octaveOf(k.note) : k.letter, x + unit / 2, o.y + o.h - (isDown(tint) ? 13 : 22));
  }
  for (const k of BLACK_KEYS) {
    if (!visible(k)) continue;
    const x = left(k);
    const w = k.width * unit;
    const h = o.h * BLACK_HEIGHT;
    const edge = Math.min(2, w * 0.1);
    const tint = o.tint(k.note);
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.roundRect(x, o.y, w, h, [0, 0, radius, radius]);
    ctx.fill();
    if (tint) ctx.fillStyle = vertical(tint.from, tint.to);
    else {
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, '#454751');
      g.addColorStop(0.25, '#25262d');
      g.addColorStop(1, '#15161b');
      ctx.fillStyle = g;
    }
    ctx.beginPath();
    ctx.roundRect(x + edge, o.y, w - edge * 2, h - (isDown(tint) ? 2 : Math.min(11, h * 0.1)), [0, 0, radius, radius]);
    ctx.fill();
    // Sous 20 points de large, « C# » serait illisible.
    if (o.letters && w >= 20) {
      ctx.fillStyle = tint ? tint.ink : '#b9bcc6';
      ctx.font = `500 ${Math.min(14, w * 0.42)}px ${FONT}`;
      ctx.fillText(k.letter, x + w / 2, o.y + h - 20);
    }
  }
  ctx.restore();
}
