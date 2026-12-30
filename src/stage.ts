import { BLACK_HEIGHT, FONT, TINTS, drawKeyboard, fit, type Tint } from './canvas';
import { keyOf, noteAt, type Key } from './notes';
import { firstFrom, type Hand, type SongNote } from './song';
import { pinch, type View } from './view';
import type { PressedKeys } from './keys-state';
import type { Player } from './player';
import type { Settings } from './settings';

interface Trail {
  note: number;
  start: number;
  end: number | null;
}
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  born: number;
  color: string;
}

/** Note jugée : couleur de la touche, et mot affiché au-dessus. */
interface Hit {
  note: number;
  good: boolean;
  label: string;
  born: number;
  fresh: boolean;
}

const FLASH_MS = 260;
const LABEL_MS = 800;
/** Vitesse des traînées sans morceau, en points par seconde. */
const TRAIL_SPEED = 170;
const SPARK_MS = 650;
/** Glissement minimal, en points, avant de faire défiler le morceau. */
const DRAG_START = 8;
const RAIL = 6;

const tintOf = (k: Key, hand: Hand): Tint =>
  hand === 'R' ? (k.black ? TINTS.rightBlack : TINTS.right) : k.black ? TINTS.leftBlack : TINTS.left;

export interface StageActions {
  keyDown: (note: number, id: number) => void;
  keyUp: (note: number, id: number) => void;
  setView: (view: View) => void;
  /** Un doigt touche la zone des notes. */
  touchNotes: () => void;
  /** Le défilement au doigt est fini. */
  settle: () => void;
}

/** Zone de jeu : notes qui descendent, clavier et effets. */
export class Stage {
  /** Mains affichées. */
  shows: (hand: Hand) => boolean = () => true;
  /** Le défilement au doigt est permis. Il ne l'est pas en Examen. */
  canScrub = true;
  /** Avancement de chaque note dans un Exercice ou un Examen. */
  mark: (note: SongNote) => 'good' | 'missed' | null = () => null;
  /** Les éclats suivent le morceau en Écoute, et les bonnes notes sinon. */
  autoSparks = true;
  private hits: Hit[] = [];
  private scrubbed = false;
  private trails: Trail[] = [];
  private sparks: Spark[] = [];
  private lit = new Set<SongNote>();
  private scheduled = false;
  private drawn = new Map<number, Tint>();
  private keyboardKey = '';
  private glide = 0;
  private lastFrame = 0;
  private longest = 0;
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly keys: HTMLCanvasElement,
    private readonly pressed: PressedKeys,
    private readonly settings: Settings,
    private readonly player: Player,
    private readonly actions: StageActions,
  ) {
    this.bindKeys();
    this.bindNotes();
  }

  private moving = false;
  private pace = { frames: 0, time: 0, worst: 0 };

  /** Fluidité du dernier morceau, pour le diagnostic. */
  get report(): string {
    const { frames, time, worst } = this.pace;
    return frames ? `${Math.round((frames * 1000) / time)} images par seconde, plus longue attente ${Math.round(worst)} ms` : 'aucun morceau joué';
  }

  /** À appeler quand le morceau change. */
  reset(): void {
    if (this.player.song) this.pace = { frames: 0, time: 0, worst: 0 };
    this.moving = false;
    this.trails = [];
    this.sparks = [];
    this.hits = [];
    this.scrubbed = false;
    this.lit.clear();
    this.glide = 0;
    this.longest = Math.max(0, ...(this.player.song?.notes.map((n) => n.end - n.start) ?? []));
    this.draw();
  }

  noteOn(note: number): void {
    if (!this.player.song) this.trails.push({ note, start: performance.now(), end: null });
    this.draw();
  }

  noteOff(note: number): void {
    for (const t of this.trails) if (t.note === note && t.end === null) t.end = performance.now();
    this.draw();
  }

  hit(note: number, good: boolean, label = ''): void {
    this.hits.push({ note, good, label, born: performance.now(), fresh: true });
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

  /** À garder égal au bas de #backdrop dans style.css. */
  private keyboardHeight(h: number): number {
    return Math.min(250, Math.max(110, h * 0.31));
  }

  private render(): void {
    const { ctx, w, h } = fit(this.canvas);
    if (w === 0) return;
    const now = performance.now();
    const gap = now - this.lastFrame;
    const elapsed = Math.min(0.05, gap / 1000);
    if (this.moving) {
      this.pace.frames++;
      this.pace.time += gap;
      this.pace.worst = Math.max(this.pace.worst, gap);
    }
    this.moving = this.player.playing;
    this.lastFrame = now;
    const { view } = this.settings;
    const unit = w / view.size;
    const top = h - this.keyboardHeight(h);
    const tints = new Map<number, Tint>();

    ctx.clearRect(0, 0, w, h);
    this.drawGuides(ctx, unit, top);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, top);
    ctx.clip();
    if (this.player.song) {
      this.advanceGlide(elapsed, top);
      this.drawSong(ctx, unit, top, w, tints, now);
    } else this.drawTrails(ctx, unit, top, now);
    this.updateHits(unit, top, now);
    this.drawSparks(ctx, now);
    ctx.restore();

    for (const note of this.pressed.notes()) tints.set(note, TINTS.played);
    for (const hit of this.hits) {
      // La couleur du jugement reste tant que la touche est tenue, avec une durée minimale.
      if (now - hit.born < FLASH_MS || this.pressed.has(hit.note)) tints.set(hit.note, hit.good ? TINTS.good : TINTS.wrong);
    }
    this.drawLabels(ctx, unit, top, now);
    this.drawKeys(ctx, tints, top, w);
    this.drawHidden(ctx, w, top, tints);

    if (this.player.playing || this.trails.length || this.sparks.length || this.hits.length || this.glide !== 0) this.draw();
  }

  private drawGuides(ctx: CanvasRenderingContext2D, unit: number, top: number): void {
    for (let note = 24; note <= 108; note++) {
      const step = note % 12;
      if (step !== 0 && step !== 5) continue;
      ctx.fillStyle = step === 0 ? 'rgb(255 255 255 / .18)' : 'rgb(255 255 255 / .07)';
      ctx.fillRect(Math.round((keyOf(note)!.x - this.settings.view.start) * unit), 0, 1, top);
    }
  }

  private drawSong(
    ctx: CanvasRenderingContext2D,
    unit: number,
    top: number,
    w: number,
    tints: Map<number, Tint>,
    now: number,
  ): void {
    const { notes, measures } = this.player.song!;
    const time = this.player.position;
    const scale = top / this.settings.ahead;
    const yOf = (t: number) => top - (t - time) * scale;

    ctx.fillStyle = 'rgb(255 255 255 / .15)';
    for (const m of measures) {
      if (m >= time && m <= time + this.settings.ahead) ctx.fillRect(0, Math.round(yOf(m)), w, 1);
    }

    let next = Infinity;
    const sounding = new Set<SongNote>();
    for (let i = firstFrom(notes, time - this.longest - 0.01); i < notes.length; i++) {
      const n = notes[i]!;
      if (n.start > time + this.settings.ahead) break;
      if (n.end <= time || !this.shows(n.hand)) continue;
      const k = keyOf(n.note)!;
      const mark = this.mark(n);
      const tint = mark ? TINTS[mark] : tintOf(k, n.hand);
      if (mark) {
        this.drawNote(ctx, n, k, tint, unit, yOf(n.end) + 3, yOf(n.start), top);
        continue;
      }
      if (n.start <= time) {
        sounding.add(n);
        tints.set(n.note, tint);
        if (this.autoSparks && !this.lit.has(n) && this.player.playing) this.burst(k, unit, top, tint.from, now);
      } else if (n.start < next - 0.03 && next === Infinity) next = n.start;
      if (n.start > time && n.start < next + 0.03 && !tints.has(n.note)) {
        tints.set(n.note, n.hand === 'R' ? TINTS.nextRight : TINTS.nextLeft);
      }
      this.drawNote(ctx, n, k, tint, unit, yOf(n.end) + 3, yOf(n.start), top);
    }
    this.lit = sounding;
  }

  private drawNote(
    ctx: CanvasRenderingContext2D,
    n: SongNote,
    k: Key,
    tint: Tint,
    unit: number,
    y1: number,
    y2: number,
    top: number,
  ): void {
    const width = k.width * unit * (k.black ? 1 : 0.86);
    const x = (k.x + k.width / 2 - this.settings.view.start) * unit - width / 2;
    if (x + width < 0 || x > this.canvas.clientWidth) return;
    const height = Math.max(6, y2 - y1);
    const g = ctx.createLinearGradient(0, y1, 0, y1 + height);
    g.addColorStop(0, tint.from);
    g.addColorStop(1, tint.to);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(x, y1, width, height, Math.min(10, width * 0.24, height / 2));
    ctx.fill();
    if (!this.settings.letters) return;
    // La lettre reste visible au bas de la note tant que celle-ci sonne.
    const size = Math.min(17, width * (k.black ? 0.46 : 0.6));
    const base = Math.min(y2, top) - size * 0.6;
    if (size < 8 || base - size < y1) return;
    ctx.textAlign = 'center';
    ctx.fillStyle = tint.ink;
    ctx.font = `650 ${size}px ${FONT}`;
    ctx.fillText(k.letter, x + width / 2, base);
    if (n.finger && base - size * 2.1 > y1) {
      ctx.globalAlpha = 0.68;
      ctx.font = `600 ${size * 0.78}px ${FONT}`;
      ctx.fillText(String(n.finger), x + width / 2, base - size * 1.2);
      ctx.globalAlpha = 1;
    }
  }

  private drawTrails(ctx: CanvasRenderingContext2D, unit: number, top: number, now: number): void {
    const yOf = (t: number) => top - ((now - t) / 1000) * TRAIL_SPEED;
    this.trails = this.trails.filter((t) => t.end === null || yOf(t.end) > 0);
    for (const t of this.trails) {
      const k = keyOf(t.note)!;
      const y1 = yOf(t.start);
      const y2 = t.end === null ? top : yOf(t.end);
      const width = k.width * unit * (k.black ? 1 : 0.86);
      ctx.globalAlpha = Math.min(1, (y2 / top) * 1.4);
      ctx.fillStyle = TINTS.played.to;
      ctx.beginPath();
      ctx.roundRect((k.x + k.width / 2 - this.settings.view.start) * unit - width / 2, y1, width, Math.max(6, y2 - y1), Math.min(10, width * 0.24));
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private updateHits(unit: number, top: number, now: number): void {
    this.hits = this.hits.filter((h) => now - h.born < LABEL_MS || this.pressed.has(h.note));
    // Un nouvel appui remplace le jugement précédent de la même touche.
    this.hits = this.hits.filter((h, i) => !this.hits.some((o, j) => j > i && o.note === h.note));
    for (const h of this.hits) {
      if (h.fresh && h.good) this.burst(keyOf(h.note)!, unit, top, TINTS.good.from, now);
      h.fresh = false;
    }
  }

  private drawLabels(ctx: CanvasRenderingContext2D, unit: number, top: number, now: number): void {
    ctx.textAlign = 'center';
    ctx.font = `650 16px ${FONT}`;
    for (const h of this.hits) {
      const age = (now - h.born) / LABEL_MS;
      if (!h.label || age >= 1) continue;
      const k = keyOf(h.note)!;
      const half = ctx.measureText(h.label).width / 2 + 11;
      const x = Math.min(this.canvas.clientWidth - half, Math.max(half, (k.x + k.width / 2 - this.settings.view.start) * unit));
      const y = top - 44 - (this.calm.matches ? 0 : age * 26);
      ctx.globalAlpha = Math.min(1, (1 - age) * 2);
      ctx.fillStyle = 'rgb(16 17 22 / .82)';
      ctx.beginPath();
      ctx.roundRect(x - half, y - 19, half * 2, 28, 14);
      ctx.fill();
      ctx.fillStyle = h.good ? TINTS.good.from : TINTS.wrong.from;
      ctx.fillText(h.label, x, y);
    }
    ctx.globalAlpha = 1;
  }

  private burst(k: Key, unit: number, top: number, color: string, now: number): void {
    if (!this.settings.effects || this.calm.matches) return;
    const x = (k.x + k.width / 2 - this.settings.view.start) * unit;
    for (let i = 0; i < 14; i++) {
      const angle = Math.PI * (1.1 + Math.random() * 0.8);
      const speed = 60 + Math.random() * 170;
      this.sparks.push({
        x: x + (Math.random() - 0.5) * unit * 0.6,
        y: top - RAIL,
        vx: Math.cos(angle) * speed * 0.7,
        vy: Math.sin(angle) * speed,
        size: 1 + Math.random() * 2,
        born: now,
        color,
      });
    }
  }

  private drawSparks(ctx: CanvasRenderingContext2D, now: number): void {
    this.sparks = this.sparks.filter((s) => now - s.born < SPARK_MS);
    for (const s of this.sparks) {
      const age = (now - s.born) / 1000;
      ctx.globalAlpha = 1 - (age * 1000) / SPARK_MS;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x + s.vx * age, s.y + s.vy * age + 150 * age * age, s.size, 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Le clavier a son propre calque, où seules les touches qui changent sont redessinées. */
  private drawKeys(ctx: CanvasRenderingContext2D, tints: Map<number, Tint>, top: number, w: number): void {
    const { view, letters } = this.settings;
    const { ctx: k, w: kw, h: kh, ratio } = fit(this.keys);
    const options = { view, letters, tint: (n: number) => tints.get(n) ?? null, x: 0, y: 0, w: kw, h: kh };
    const key = [kw, kh, ratio, view.start, view.size, letters].join('|');
    if (key !== this.keyboardKey) {
      this.keyboardKey = key;
      drawKeyboard(k, options);
    } else {
      for (const note of new Set([...tints.keys(), ...this.drawn.keys()])) {
        if (tints.get(note) === this.drawn.get(note)) continue;
        const { x, width } = keyOf(note)!;
        drawKeyboard(k, { ...options, part: [x, x + width] });
      }
    }
    this.drawn = tints;
    const rail = ctx.createLinearGradient(0, top - RAIL, 0, top);
    rail.addColorStop(0, '#e9eaf0');
    rail.addColorStop(1, '#7f828d');
    ctx.fillStyle = rail;
    ctx.fillRect(0, top - RAIL, w, RAIL);
  }

  /** Flèche au bord de l'écran quand une touche à jouer ou jouée est hors de la zone visible. */
  private drawHidden(ctx: CanvasRenderingContext2D, w: number, top: number, tints: Map<number, Tint>): void {
    const { start, size } = this.settings.view;
    for (const [note, tint] of tints) {
      const middle = keyOf(note)!.x + keyOf(note)!.width / 2;
      const side = middle < start ? -1 : middle > start + size ? 1 : 0;
      if (side === 0) continue;
      const x = side < 0 ? 14 : w - 14;
      ctx.fillStyle = tint.to;
      ctx.beginPath();
      ctx.moveTo(x, top - 40);
      ctx.lineTo(x - 18 * side, top - 56);
      ctx.lineTo(x - 18 * side, top - 24);
      ctx.fill();
    }
  }

  private advanceGlide(elapsed: number, top: number): void {
    if (this.glide === 0) return;
    this.player.seek(this.player.position + (this.glide * elapsed * this.settings.ahead) / top);
    this.glide *= Math.exp(-elapsed * 4);
    if (Math.abs(this.glide) < 12) {
      this.glide = 0;
      this.settle();
    }
  }

  private settle(): void {
    if (!this.scrubbed) return;
    this.scrubbed = false;
    this.actions.settle();
  }

  /** Sur les touches : chaque doigt joue sa propre note, et rien ne zoome. */
  private bindKeys(): void {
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
      if (before !== null) this.actions.keyUp(before, id);
      fingers.set(id, note);
      if (note !== null) this.actions.keyDown(note, id);
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      const note = e.button === 0 ? noteUnder(e) : null;
      if (note === null) return;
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

  /** Dans la zone des notes : un doigt fait défiler le morceau, deux doigts zooment. */
  private bindNotes(): void {
    const fingers = new Map<number, { x: number; y: number }>();
    let zoom: { view: View; at: [number, number] } | null = null;
    let drag: { y: number; from: number; moved: boolean; speed: number; at: number } | null = null;
    const where = (e: PointerEvent) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width, y: e.clientY - r.top, h: r.height };
    };
    const spread = () => [...fingers.values()].map((f) => f.x) as [number, number];

    this.canvas.addEventListener('pointerdown', (e) => {
      const p = where(e);
      if (e.button !== 0 || fingers.size === 2 || p.y >= p.h - this.keyboardHeight(p.h)) return;
      this.canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, p);
      this.glide = 0;
      this.actions.touchNotes();
      drag = null;
      zoom = null;
      if (fingers.size === 2) {
        if (!this.settings.locked) zoom = { view: this.settings.view, at: spread() };
      } else if (this.player.song && this.canScrub) {
        drag = { y: p.y, from: this.player.position, moved: false, speed: 0, at: e.timeStamp };
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const before = fingers.get(e.pointerId);
      if (!before) return;
      const p = where(e);
      fingers.set(e.pointerId, p);
      this.actions.touchNotes();
      if (zoom) this.actions.setView(pinch(zoom.view, zoom.at, spread()));
      if (!drag) return;
      if (!drag.moved) {
        if (Math.abs(p.y - drag.y) < DRAG_START) return;
        this.player.pause();
        this.scrubbed = true;
        drag = { ...drag, moved: true, y: p.y, from: this.player.position };
      }
      const dt = Math.max(1, e.timeStamp - drag.at) / 1000;
      drag.speed = drag.speed * 0.6 + ((p.y - before.y) / dt) * 0.4;
      drag.at = e.timeStamp;
      // Les notes suivent le doigt : vers le bas on avance, vers le haut on revient.
      const top = p.h - this.keyboardHeight(p.h);
      this.player.seek(drag.from + ((p.y - drag.y) * this.settings.ahead) / top);
    });
    const end = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      if (drag?.moved && e.type === 'pointerup' && e.timeStamp - drag.at < 60) {
        this.glide = this.calm.matches ? 0 : drag.speed;
        this.draw();
      }
      drag = null;
      zoom = null;
      if (fingers.size === 0 && this.glide === 0) this.settle();
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }
}
