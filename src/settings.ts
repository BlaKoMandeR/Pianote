import { FIRST } from './profiles';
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
  /** Score d'Examen qui valide une vitesse. */
  threshold: number;
  /** Vitesse proposée à l'ouverture. */
  speed: number;
  /** Volume de l'autre main, par rapport au reste. */
  otherVolume: number;
  /** Durée de morceau visible au-dessus du clavier, en secondes. */
  ahead: number;
  view: View;
  /** Ordre des morceaux dans la bibliothèque. */
  order: Order;
}

export type Order = 'title' | 'easy' | 'hard';

export const keyOf = (profile: string) => (profile === FIRST ? 'pianote.reglages' : `pianote.reglages.${profile}`);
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
  threshold: 90,
  speed: 100,
  otherVolume: 100,
  ahead: 3.4,
  view: FULL_VIEW,
  order: 'title',
};

export function loadSettings(profile: string): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(keyOf(profile)) ?? '{}') as Partial<Settings>;
    const merged = { ...DEFAULTS, ...saved };
    const { start, size } = merged.view;
    merged.view = Number.isFinite(start) && Number.isFinite(size) ? normalize(merged.view) : FULL_VIEW;
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(profile: string, settings: Settings): void {
  try {
    localStorage.setItem(keyOf(profile), JSON.stringify(settings));
  } catch {
    // Stockage indisponible : l'application reste utilisable, sans mémoire des réglages.
  }
}
