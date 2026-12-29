import type { Tolerance } from './judge';
import { FULL_VIEW, normalize, type View } from './view';

export interface Settings {
  letters: boolean;
  touchSound: boolean;
  locked: boolean;
  effects: boolean;
  volume: number;
  showBackground: boolean;
  /** Assombrissement du fond, de 0 à 90 %. */
  dim: number;
  /** Flou du fond, en points. */
  blur: number;
  tolerance: Tolerance;
  view: View;
}

const KEY = 'pianote.reglages';
const DEFAULTS: Settings = {
  letters: true,
  touchSound: true,
  locked: false,
  effects: true,
  volume: 80,
  showBackground: true,
  dim: 60,
  blur: 6,
  tolerance: 'normale',
  view: FULL_VIEW,
};

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const merged = { ...DEFAULTS, ...saved };
    const { start, size } = merged.view;
    merged.view = Number.isFinite(start) && Number.isFinite(size) ? normalize(merged.view) : FULL_VIEW;
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Stockage indisponible : l'application reste utilisable, sans mémoire des réglages.
  }
}
