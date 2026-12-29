import { expect, it } from 'vitest';
import { targetOfFirst } from './backup';
import type { Attempt } from './store';

const exam = (song: string, date: string) => ({ song, hands: 'both', speed: 100, date }) as Attempt;

it('une autre personne ne mélange pas ses scores avec le premier profil', () => {
  const mine = { name: 'Alex', attempts: [exam('a', '2026-01-01')] };
  const other = { name: 'Camille', attempts: [exam('b', '2026-02-02'), exam('a', '2026-02-01')] };
  expect(targetOfFirst(mine, other)).toBe('p-2026-02-01');
  // Même personne après un changement de nom.
  expect(targetOfFirst(mine, { name: 'Al', attempts: [exam('a', '2026-01-01')] })).toBe('1');
  expect(targetOfFirst({ name: 'Joueur 1', attempts: [] }, other)).toBe('1');
});
