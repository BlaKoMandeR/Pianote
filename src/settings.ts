import { FULL_VIEW, normalize, type View } from './view';

export interface Settings {
  letters: boolean;
  touchSound: boolean;
  locked: boolean;
  view: View;
}

const KEY = 'pianote.reglages';
const DEFAULTS: Settings = { letters: true, touchSound: true, locked: false, view: FULL_VIEW };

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
