import type { Attempt } from './store';

/** Règles des trophées et des indicateurs, validées par Anthony (« Équilibrée »). */
export type Hands = 'L' | 'R' | 'both';
export type Trophy = 'bronze' | 'argent' | 'or' | 'platine';
export const TROPHIES: { id: Trophy; name: string; rule: string }[] = [
  { id: 'bronze', name: 'Bronze', rule: '60\u00a0% à un Examen, à une ou deux mains, dès 50\u00a0% de vitesse.' },
  { id: 'argent', name: 'Argent', rule: '75\u00a0% à deux mains, dès 75\u00a0% de vitesse.' },
  { id: 'or', name: 'Or', rule: '90\u00a0% à deux mains, à 100\u00a0% de vitesse ou plus.' },
  { id: 'platine', name: 'Platine', rule: '98\u00a0% à deux mains, et 90\u00a0% avec chaque main seule, à 100\u00a0% de vitesse ou plus.' },
];
export const SPEEDS = [25, 50, 75, 100, 125, 150, 175, 200];

export type Result = Pick<Attempt, 'hands' | 'speed' | 'score'>;

/** Trophées mérités par des Examens. `available` : mains qui ont des notes dans ce morceau. */
export function trophiesFor(results: Result[], available: { L: boolean; R: boolean }): Trophy[] {
  // Un morceau écrit pour une seule main se joue forcément avec elle.
  const both = (r: Result) => r.hands === 'both' || (r.hands === 'L' ? !available.R : !available.L);
  const has = (score: number, speed: number, ok: (r: Result) => boolean) =>
    results.some((r) => r.score >= score && r.speed >= speed && ok(r));
  const each = (['L', 'R'] as const).every((side) => !available[side] || has(90, 100, (r) => r.hands === side));
  const won: Trophy[] = [];
  if (has(60, 50, () => true)) won.push('bronze');
  if (has(75, 75, both)) won.push('argent');
  if (has(90, 100, both)) won.push('or');
  if (has(98, 100, both) && each) won.push('platine');
  return won;
}

/** Plus haute vitesse réussie : elle valide aussi toutes celles en dessous. */
export const validated = (results: Result[], hands: Hands, threshold: number): number =>
  Math.max(0, ...results.filter((r) => r.hands === hands && r.score >= threshold).map((r) => r.speed));

export const bestOf = (results: Result[], hands: Hands, speed: number): number | null => {
  const scores = results.filter((r) => r.hands === hands && r.speed === speed).map((r) => r.score);
  return scores.length ? Math.max(...scores) : null;
};

export interface Card {
  results: Result[];
  /** Au moins un passage travaillé en boucle. */
  worked: boolean;
  trophies: Trophy[];
}

export interface Summary {
  total: number;
  started: number;
  finished: number;
  mastered: number;
  /** Vitesses validées à deux mains, sur 8 par morceau. */
  speeds: number;
  trophies: Record<Trophy, number>;
  trophyCount: number;
}

/** Chaque indicateur est séparé, comme demandé au chapitre 18. */
export function summarize(cards: Card[], threshold: number): Summary {
  const trophies: Record<Trophy, number> = { bronze: 0, argent: 0, or: 0, platine: 0 };
  let speeds = 0;
  for (const c of cards) {
    for (const t of c.trophies) trophies[t]++;
    const top = validated(c.results, 'both', threshold);
    speeds += SPEEDS.filter((s) => s <= top).length;
  }
  return {
    total: cards.length,
    started: cards.filter((c) => c.worked || c.results.length > 0).length,
    finished: cards.filter((c) => c.results.some((r) => r.hands === 'both')).length,
    mastered: cards.filter((c) => c.trophies.includes('or')).length,
    speeds,
    trophies,
    trophyCount: Object.values(trophies).reduce((a, b) => a + b, 0),
  };
}
