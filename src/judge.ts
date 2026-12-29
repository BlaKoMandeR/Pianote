import { measureAt, type Song, type SongNote } from './song';

/** Règles d'évaluation. Tous les délais sont en millisecondes réelles. */
export type Tolerance = 'stricte' | 'normale' | 'souple';
const FACTOR: Record<Tolerance, number> = { stricte: 0.7, normale: 1, souple: 1.5 };

/** Écart maximal pour chaque qualité, en tolérance normale. */
const PERFECT_MS = 50;
const GREAT_MS = 100;
const GOOD_MS = 160;
const WINDOW_MS = 250;
/** Exercice : avance acceptée avant la ligne, et décalage permis entre les notes d'un accord. */
const EARLY_MS = 400;
const CHORD_MS = 250;
/** Deux notes aussi proches dans le morceau forment un accord. */
const CHORD_GAP = 0.05;
/** Rebond involontaire d'une touche juste après sa validation. */
const BOUNCE_MS = 150;

/** Une note écrite plus longue que cela, en secondes de morceau, doit être tenue. */
const LONG_NOTE = 0.7;
/** Part de la note à tenir. */
const HOLD: Record<Tolerance, number> = { stricte: 0.85, normale: 0.7, souple: 0.5 };
/** Une note juste mais relâchée trop tôt garde cette part de ses points. */
const SHORT_FACTOR = 0.5;

export type Quality = 'perfect' | 'great' | 'good' | 'early' | 'late';
export const QUALITY_LABEL: Record<Quality, string> = {
  perfect: 'Parfait',
  great: 'Très bon',
  good: 'Correct',
  early: 'En avance',
  late: 'En retard',
};
const POINTS: Record<Quality, number> = { perfect: 100, great: 95, good: 85, early: 60, late: 60 };

export function levelOf(score: number): string {
  if (score >= 98) return 'Perfection';
  if (score >= 90) return 'Excellence';
  if (score >= 75) return 'Maîtrise';
  if (score >= 60) return 'Apprentissage';
  if (score >= 50) return 'Découverte';
  return 'À retravailler';
}

export interface Step {
  time: number;
  notes: SongNote[];
}

export function stepsOf(notes: SongNote[]): Step[] {
  const steps: Step[] = [];
  for (const n of notes) {
    const last = steps.at(-1);
    if (last && n.start - last.time <= CHORD_GAP) last.notes.push(n);
    else steps.push({ time: n.start, notes: [n] });
  }
  return steps;
}

/** Suit les notes longues jusqu'à leur fin. La pédale forte les prolonge, comme sur un vrai piano. */
class Holds {
  readonly short = new Set<SongNote>();
  private waiting = new Map<number, { note: SongNote; until: number }>();
  /** Touches relâchées dont le son dure encore grâce à la pédale. */
  private sustained = new Set<number>();
  private pedal = false;

  constructor(private readonly tolerance: Tolerance) {}

  start(note: SongNote): void {
    const length = note.end - note.start;
    this.sustained.delete(note.note);
    if (length >= LONG_NOTE) this.waiting.set(note.note, { note, until: note.start + length * HOLD[this.tolerance] });
    else this.waiting.delete(note.note);
  }

  /** Renvoie la note si elle a été relâchée trop tôt. */
  release(pitch: number, position: number): SongNote | null {
    const hold = this.waiting.get(pitch);
    if (!hold) return null;
    if (this.pedal && position < hold.until) {
      this.sustained.add(pitch);
      return null;
    }
    this.waiting.delete(pitch);
    this.sustained.delete(pitch);
    if (position >= hold.until) return null;
    this.short.add(hold.note);
    return hold.note;
  }

  setPedal(down: boolean, position: number): SongNote[] {
    this.pedal = down;
    if (down) return [];
    return [...this.sustained].map((p) => this.release(p, position)).filter((n) => n !== null);
  }

  /** Pause, coupure ou défilement : les notes en cours ne sont pas pénalisées. */
  forget(): void {
    this.waiting.clear();
    this.sustained.clear();
  }
}

const countIn = (map: Map<number, number>, key: number) => map.set(key, (map.get(key) ?? 0) + 1);

/** Exercice : le morceau attend la note ou l'accord avant de continuer. */
export class Exercise {
  /** Nombre de fausses notes par mesure. */
  readonly errors = new Map<number, number>();
  private readonly steps: Step[];
  private index = 0;
  private done = new Set<SongNote>();
  private held = new Set<number>();
  /** Notes justes de l'accord attendu, avec l'heure de chaque appui. */
  private hits = new Map<number, number>();
  /** Bonne touche enfoncée trop tôt : elle comptera si elle est encore tenue à l'arrivée. */
  private ahead = new Set<number>();
  private finishedAt = -Infinity;
  /** Nombre de notes longues relâchées trop tôt, par mesure. */
  readonly shorts = new Map<number, number>();
  private readonly holds: Holds;

  constructor(
    private readonly song: Song,
    notes: SongNote[],
    private readonly tolerance: Tolerance,
  ) {
    this.steps = stepsOf(notes);
    this.holds = new Holds(tolerance);
  }

  /** Moment du morceau à ne pas dépasser. */
  get barrier(): number {
    return this.steps[this.index]?.time ?? Infinity;
  }

  isDone(note: SongNote): boolean {
    return this.done.has(note);
  }

  press(pitch: number, position: number, rate: number, now: number): 'good' | 'wrong' | 'ignored' {
    this.held.add(pitch);
    const step = this.steps[this.index];
    if (!step) return 'ignored';
    if (!step.notes.some((n) => n.note === pitch)) {
      const before = this.steps[this.index - 1];
      if (now - this.finishedAt < BOUNCE_MS && before?.notes.some((n) => n.note === pitch)) return 'ignored';
      countIn(this.errors, measureAt(this.song, step.time));
      return 'wrong';
    }
    if (!this.near(step, position, rate)) {
      this.ahead.add(pitch);
      return 'ignored';
    }
    this.hits.set(pitch, now);
    this.advance(step, now);
    return 'good';
  }

  isShort(note: SongNote): boolean {
    return this.holds.short.has(note);
  }

  /** Renvoie les notes relâchées trop tôt. */
  release(pitch: number, position: number): SongNote[] {
    this.held.delete(pitch);
    this.ahead.delete(pitch);
    return this.countShort([this.holds.release(pitch, position)]);
  }

  setPedal(down: boolean, position: number): SongNote[] {
    return this.countShort(this.holds.setPedal(down, position));
  }

  forgetHolds(): void {
    this.holds.forget();
  }

  private countShort(notes: (SongNote | null)[]): SongNote[] {
    const short = notes.filter((n) => n !== null);
    for (const n of short) countIn(this.shorts, measureAt(this.song, n.start));
    return short;
  }

  /** Prend en compte les touches tenues d'avance. Renvoie les notes ainsi validées. */
  update(position: number, rate: number, now: number): number[] {
    const step = this.steps[this.index];
    if (!step || this.ahead.size === 0 || !this.near(step, position, rate)) return [];
    const taken = [...this.ahead];
    for (const pitch of taken) this.hits.set(pitch, now);
    this.ahead.clear();
    this.advance(step, now);
    return taken;
  }

  /** Se place sur la note ou l'accord le plus proche et renvoie son moment. */
  goTo(time: number): number {
    let best = 0;
    this.steps.forEach((s, i) => {
      if (Math.abs(s.time - time) < Math.abs(this.steps[best]!.time - time)) best = i;
    });
    this.index = best;
    this.hits.clear();
    this.ahead.clear();
    this.holds.forget();
    for (const s of this.steps.slice(best)) {
      for (const n of s.notes) {
        this.done.delete(n);
        this.holds.short.delete(n);
      }
    }
    return this.steps[best]!.time;
  }

  releaseAll(): void {
    this.held.clear();
    this.ahead.clear();
    this.holds.forget();
  }

  private near(step: Step, position: number, rate: number): boolean {
    return ((step.time - position) / rate) * 1000 <= EARLY_MS * FACTOR[this.tolerance];
  }

  private advance(step: Step, now: number): void {
    const limit = CHORD_MS * FACTOR[this.tolerance];
    const ready = step.notes.every(({ note }) => {
      const at = this.hits.get(note);
      return at !== undefined && (this.held.has(note) || now - at <= limit);
    });
    if (!ready) return;
    for (const n of step.notes) {
      this.done.add(n);
      if (this.held.has(n.note)) this.holds.start(n);
    }
    this.hits.clear();
    this.index++;
    this.finishedAt = now;
  }
}

interface Expected {
  /** La même touche peut être écrite pour les deux mains. */
  notes: SongNote[];
  pitch: number;
  start: number;
  result: Quality | 'missed' | 'excused' | null;
}

const longest = (e: Expected) => e.notes.reduce((a, b) => (b.end > a.end ? b : a));

export interface ExamResult {
  score: number;
  /** Part de notes justes, sans tenir compte du rythme. */
  accuracy: number;
  counts: Record<Quality, number>;
  missed: number;
  wrong: number;
  /** Notes longues justes, mais relâchées trop tôt. */
  short: number;
  total: number;
  /** Écart moyen en millisecondes : négatif en avance, positif en retard. */
  drift: number;
  /** Erreurs par mesure : fausses notes, notes manquées ou trop courtes. */
  errors: Map<number, number>;
}

/** Examen : le morceau avance seul, chaque note est comparée au moment prévu. */
export class Exam {
  private readonly expected: Expected[] = [];
  private readonly byNote = new Map<SongNote, Expected>();
  private readonly wrongIn = new Map<number, number>();
  private wrong = 0;
  private gaps: number[] = [];
  private readonly holds: Holds;
  private readonly window: number;

  constructor(
    private readonly song: Song,
    notes: SongNote[],
    private readonly tolerance: Tolerance,
  ) {
    this.holds = new Holds(tolerance);
    this.window = (WINDOW_MS * FACTOR[tolerance]) / 1000;
    for (const n of notes) {
      let e = this.expected.findLast((x) => x.pitch === n.note && n.start - x.start <= CHORD_GAP);
      if (!e) this.expected.push((e = { notes: [], pitch: n.note, start: n.start, result: null }));
      e.notes.push(n);
      this.byNote.set(n, e);
    }
  }

  isShort(note: SongNote): boolean {
    const e = this.byNote.get(note);
    return !!e && this.holds.short.has(longest(e));
  }

  release(pitch: number, position: number): SongNote[] {
    const short = this.holds.release(pitch, position);
    return short ? [short] : [];
  }

  setPedal(down: boolean, position: number): SongNote[] {
    return this.holds.setPedal(down, position);
  }

  forgetHolds(): void {
    this.holds.forget();
  }

  resultOf(note: SongNote): Expected['result'] {
    return this.byNote.get(note)?.result ?? null;
  }

  press(pitch: number, position: number, rate: number): Quality | 'wrong' {
    let best: Expected | null = null;
    let gap = this.window;
    for (const e of this.expected) {
      if (e.result || e.pitch !== pitch) continue;
      const d = Math.abs(position - e.start) / rate;
      if (d <= gap) {
        best = e;
        gap = d;
      }
    }
    if (!best) {
      this.wrong++;
      countIn(this.wrongIn, measureAt(this.song, position));
      return 'wrong';
    }
    const ms = (gap * 1000) / FACTOR[this.tolerance];
    this.gaps.push(((position - best.start) / rate) * 1000);
    const side = position < best.start ? 'early' : 'late';
    best.result = ms <= PERFECT_MS ? 'perfect' : ms <= GREAT_MS ? 'great' : ms <= GOOD_MS ? 'good' : side;
    this.holds.start(longest(best));
    return best.result;
  }

  /** Marque les notes que l'on ne peut plus jouer à temps. */
  update(position: number, rate: number): void {
    for (const e of this.expected) {
      if (e.start >= position - this.window * rate) break;
      e.result ??= 'missed';
    }
  }

  /** Retire du calcul les notes touchées par une coupure ou une pause. */
  excuse(position: number, rate: number, seconds = this.window): void {
    for (const e of this.expected) {
      const recent = e.start <= position && e.start >= position - seconds * rate;
      if (recent && (e.result === null || e.result === 'missed')) e.result = 'excused';
    }
  }

  finish(): ExamResult {
    const counts: Record<Quality, number> = { perfect: 0, great: 0, good: 0, early: 0, late: 0 };
    const errors = new Map(this.wrongIn);
    let short = 0;
    let missed = 0;
    let total = 0;
    let points = 0;
    for (const e of this.expected) {
      e.result ??= 'missed';
      if (e.result === 'excused') continue;
      total++;
      if (e.result === 'missed') {
        missed++;
        countIn(errors, measureAt(this.song, e.start));
      } else {
        counts[e.result]++;
        const cut = this.holds.short.has(longest(e));
        points += POINTS[e.result] * (cut ? SHORT_FACTOR : 1);
        if (cut) {
          short++;
          countIn(errors, measureAt(this.song, e.start));
        }
      }
    }
    // Une fausse note pèse autant qu'une note manquée. Arrondi vers le bas : 100 % reste un sans-faute.
    const base = Math.max(1, total + this.wrong);
    return {
      score: Math.floor(points / base),
      accuracy: Math.floor(((total - missed) * 100) / base),
      counts,
      missed,
      wrong: this.wrong,
      short,
      total,
      drift: Math.round(this.gaps.reduce((a, b) => a + b, 0) / Math.max(1, this.gaps.length)),
      errors,
    };
  }
}
