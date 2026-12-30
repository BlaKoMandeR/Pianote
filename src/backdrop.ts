/** Flou visé dans l'image réduite : assez doux pour être agrandie sans défaut, assez petit pour être calculé vite. */
const SOFT = 3;
/** Part du haut qu'on coupe quand l'image est trop haute : plutôt le ciel que le premier plan. */
const CROP = 0.85;

/** Moyenne glissante sur une ligne ou une colonne. Trois passages valent un vrai flou. */
function smooth(from: Uint8ClampedArray, to: Uint8ClampedArray, count: number, length: number, step: number, line: number, r: number): void {
  for (let l = 0; l < count; l++) {
    for (let c = 0; c < 3; c++) {
      const at = (i: number) => l * line + Math.min(length - 1, Math.max(0, i)) * step + c;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += from[at(i)]!;
      for (let i = 0; i < length; i++) {
        to[at(i)] = sum / (2 * r + 1);
        sum += from[at(i + r + 1)]! - from[at(i - r)]!;
      }
    }
  }
}

function blur(ctx: CanvasRenderingContext2D, w: number, h: number, r: number): void {
  const image = ctx.getImageData(0, 0, w, h);
  const spare = new Uint8ClampedArray(image.data);
  for (let pass = 0; pass < 3; pass++) {
    smooth(image.data, spare, h, w, 4, w * 4, r);
    smooth(spare, image.data, w, h, w * 4, 4, r);
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * Image de fond du jeu. Le flou et l'assombrissement sont calculés une seule fois :
 * faits par le navigateur, ils seraient refaits à chaque image et le défilement deviendrait saccadé.
 */
export class Backdrop {
  private image: HTMLImageElement | null = null;
  private done = '';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly look: { dim: number; blur: number },
  ) {}

  async load(url: string): Promise<void> {
    const image = new Image();
    this.image = null;
    this.done = '';
    this.canvas.hidden = true;
    image.src = url;
    try {
      await image.decode();
    } catch {
      // Image illisible : le jeu garde son fond uni.
      return;
    }
    // Un autre morceau a pu être ouvert entre-temps.
    if (this.image) return;
    this.image = image;
    this.draw();
  }

  draw(): void {
    const { image, canvas } = this;
    const box = canvas.parentElement!;
    const [w, h] = [box.clientWidth, box.clientHeight];
    if (!image || !w || !h) return;
    const soft = this.look.blur;
    const scale = soft ? Math.min(1, SOFT / soft) : Math.min(2, window.devicePixelRatio || 1);
    const key = [w, h, scale, soft, this.look.dim].join();
    if (key === this.done) return;
    this.done = key;
    const cw = (canvas.width = Math.max(1, Math.round(w * scale)));
    const ch = (canvas.height = Math.max(1, Math.round(h * scale)));
    const ctx = canvas.getContext('2d')!;
    const { naturalWidth: iw, naturalHeight: ih } = image;
    const zoom = Math.max(cw / iw, ch / ih);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (cw - iw * zoom) / 2, (ch - ih * zoom) * CROP, iw * zoom, ih * zoom);
    if (soft) {
      try {
        blur(ctx, cw, ch, Math.max(1, Math.round(soft * scale)));
      } catch {
        // Lecture refusée par le navigateur : l'image réduite reste douce.
      }
    }
    ctx.fillStyle = `rgb(10 11 14 / ${this.look.dim}%)`;
    ctx.fillRect(0, 0, cw, ch);
    canvas.hidden = false;
  }
}
