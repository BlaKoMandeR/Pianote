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

export const VALIDATION_SCORE = 90;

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

  constructor(
    private readonly song: Song,
    notes: SongNote[],
    private readonly tolerance: Tolerance,
  ) {
    this.steps = stepsOf(notes);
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

  release(pitch: number): void {
    this.held.delete(pitch);
    this.ahead.delete(pitch);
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
    for (const s of this.steps.slice(best)) for (const n of s.notes) this.done.delete(n);
    return this.steps[best]!.time;
  }

  releaseAll(): void {
    this.held.clear();
    this.ahead.clear();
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
    for (const n of step.notes) this.done.add(n);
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

export interface ExamResult {
  score: number;
  /** Part de notes justes, sans tenir compte du rythme. */
  accuracy: number;
  counts: Record<Quality, number>;
  missed: number;
  wrong: number;
  total: number;
  /** Erreurs par mesure : fausses notes et notes manquées. */
  errors: Map<number, number>;
}

/** Examen : le morceau avance seul, chaque note est comparée au moment prévu. */
export class Exam {
  private readonly expected: Expected[] = [];
  private readonly byNote = new Map<SongNote, Expected>();
  private readonly wrongIn = new Map<number, number>();
  private wrong = 0;
  private readonly window: number;

  constructor(
    private readonly song: Song,
    notes: SongNote[],
    private readonly tolerance: Tolerance,
  ) {
    this.window = (WINDOW_MS * FACTOR[tolerance]) / 1000;
    for (const n of notes) {
      let e = this.expected.findLast((x) => x.pitch === n.note && n.start - x.start <= CHORD_GAP);
      if (!e) this.expected.push((e = { notes: [], pitch: n.note, start: n.start, result: null }));
      e.notes.push(n);
      this.byNote.set(n, e);
    }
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
    const side = position < best.start ? 'early' : 'late';
    best.result = ms <= PERFECT_MS ? 'perfect' : ms <= GREAT_MS ? 'great' : ms <= GOOD_MS ? 'good' : side;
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
        points += POINTS[e.result];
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
      total,
      errors,
    };
  }
}
