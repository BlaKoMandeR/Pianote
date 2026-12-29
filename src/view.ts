import { WHITE_COUNT } from './notes';

/** Zone visible du clavier, en nombre de touches blanches. */
export interface View {
  start: number;
  size: number;
}

/** Une octave : au-delà, l'agrandissement n'apporte plus rien. */
export const MIN_SIZE = 7;
export const FULL_VIEW: View = { start: 0, size: WHITE_COUNT };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function normalize(view: View): View {
  const size = clamp(view.size, MIN_SIZE, WHITE_COUNT);
  return { size, start: clamp(view.start, 0, WHITE_COUNT - size) };
}

export const isFull = (view: View): boolean => view.size >= WHITE_COUNT - 0.01;
export const move = (view: View, delta: number): View =>
  normalize({ ...view, start: view.start + delta });

/** Agrandit ou réduit autour du centre. */
export function zoom(view: View, factor: number): View {
  const size = clamp(view.size * factor, MIN_SIZE, WHITE_COUNT);
  return normalize({ size, start: view.start + (view.size - size) / 2 });
}

export function dragLeftEdge(view: View, x: number): View {
  const end = view.start + view.size;
  const start = clamp(x, 0, end - MIN_SIZE);
  return { start, size: end - start };
}

export function dragRightEdge(view: View, x: number): View {
  const end = clamp(x, view.start + MIN_SIZE, WHITE_COUNT);
  return { start: view.start, size: end - view.start };
}
