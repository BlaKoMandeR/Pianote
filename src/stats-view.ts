import { levelOf } from './judge';
import { SPEEDS, TROPHIES, bestOf, summarize, validated, type Hands, type Trophy } from './progress';
import type { Attempt } from './store';
import { h, percent as pct, plural } from './ui';

export interface StatItem {
  title: string;
  category: string;
  attempts: Attempt[];
  worked: boolean;
  trophies: Trophy[];
  dates: Partial<Record<Trophy, string>>;
}

const HANDS: [Hands, string][] = [['L', 'Main gauche'], ['R', 'Main droite'], ['both', 'Deux mains']];
const day = (date: string) =>
  date ? new Date(date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date inconnue';
const pc = (n: number) => `${n}\u00a0%`;

/** Médaille : une feuille de plus à chaque trophée. */
export function medal(trophy: Trophy, won: boolean): HTMLElement {
  const angles = { bronze: [0], argent: [-38, 38], or: [-65, 0, 65], platine: [0, 90, 180, 270] }[trophy];
  const y = trophy === 'platine' ? 16 : 22;
  const leaves = angles
    .map((a) => `<path transform="translate(16 ${y}) rotate(${a})" d="M0 0C-5-3-4.5-9.5 0-12.5C4.5-9.5 5-3 0 0Z"/>`)
    .join('');
  const node = h('span', { class: `medal ${trophy}${won ? '' : ' missing'}` });
  node.innerHTML = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15"/>${leaves}</svg>`;
  return node;
}

/** Barre de proportion. Le nombre est toujours écrit à côté. */
const meter = (value: number) => h('span', { class: 'meter' }, h('i', { style: `width:${value}%` }));

const tile = (label: string, value: string, note: string, part?: number) =>
  h('div', { class: 'tile' }, h('small', {}, label), h('b', {}, value), part === undefined ? null : meter(part), h('span', {}, note));

const block = (title: string, ...content: (Node | null)[]) => h('section', { class: 'block' }, h('h3', {}, title), ...content);

function grid(cell: (hands: Hands, speed: number) => { text: string; valid: boolean }, caption: string): HTMLElement {
  const table = h('table', { class: 'grid' }, h('caption', {}, caption));
  table.append(h('tr', {}, h('th', {}, ''), ...SPEEDS.map((s) => h('th', {}, pc(s)))));
  for (const [hands, name] of HANDS) {
    table.append(
      h('tr', {}, h('th', {}, name), ...SPEEDS.map((s) => {
        const { text, valid } = cell(hands, s);
        return h('td', { class: valid ? 'valid' : '' }, text);
      })),
    );
  }
  return table;
}

function history(rows: { a: Attempt; title: string }[], withTitle: boolean): HTMLElement {
  if (rows.length === 0) return h('p', { class: 'soft' }, 'Aucun Examen terminé pour l’instant.');
  return h('div', { class: 'history' }, ...rows.map(({ a, title }) =>
    h('div', {},
      h('span', {}, withTitle ? title : day(a.date),
        h('small', {}, `${withTitle ? `${day(a.date)}, ` : ''}${HANDS.find(([x]) => x === a.hands)![1].toLowerCase()} à ${pc(a.speed)}`)),
      meter(a.score), h('b', {}, pc(a.score)))));
}

const newest = (a: Attempt, b: Attempt) => b.date.localeCompare(a.date);

export function songStats(item: StatItem, threshold: number, isDrill: boolean): HTMLElement[] {
  const list = [...item.attempts].sort(newest);
  const scores = list.map((a) => a.score);
  const best = Math.max(0, ...scores);
  const accuracy = list.map((a) => a.accuracy ?? 0);
  const out: HTMLElement[] = [
    h('div', { class: 'tiles' },
      tile('Meilleur score', list.length ? pc(best) : 'Aucun', list.length ? `Niveau ${levelOf(best)}` : 'Termine un Examen'),
      tile('Dernier score', list.length ? pc(scores[0]!) : 'Aucun', list.length ? day(list[0]!.date) : ''),
      tile('Examens terminés', String(list.length), item.worked ? 'Des passages ont été travaillés' : ''),
      tile('Justesse moyenne', list.length ? pc(Math.round(accuracy.reduce((a, b) => a + b, 0) / list.length)) : 'Aucune',
        list.length ? `Au mieux ${pc(Math.max(...accuracy))}` : ''),
    ),
  ];
  if (!isDrill) {
    out.push(block('Trophées', h('div', { class: 'trophies' }, ...TROPHIES.map((t) => {
      const won = item.trophies.includes(t.id);
      return h('div', { class: won ? '' : 'missing' }, medal(t.id, won),
        h('p', {}, h('b', {}, t.name), h('small', {}, t.rule), won ? h('small', { class: 'won' }, `Gagné${item.dates[t.id] ? ` le ${day(item.dates[t.id]!)}` : ''}`) : null));
    }))));
  }
  out.push(
    block('Meilleurs scores par main et par vitesse', grid((hands, speed) => {
      const score = bestOf(list, hands, speed);
      return { text: score === null ? '' : pc(score), valid: validated(list, hands, threshold) >= speed };
    }, 'Un point vert marque une vitesse validée, par un Examen à cette vitesse ou à une vitesse supérieure.')),
    block('Derniers Examens', history(list.slice(0, 12).map((a) => ({ a, title: item.title })), false)),
  );
  return out;
}

export function groupStats(items: StatItem[], threshold: number, byTheme: boolean): HTMLElement[] {
  const s = summarize(items.map((i) => ({ ...i, results: i.attempts })), threshold);
  const share = (n: number) => pct(n, s.total);
  const all = items.flatMap((i) => i.attempts.map((a) => ({ a, title: i.title })));
  const themes = [...new Set(items.map((i) => i.category))];
  const top = items
    .filter((i) => i.attempts.length)
    .map((i) => ({ title: i.title, a: [...i.attempts].sort((x, y) => y.score - x.score || newest(x, y))[0]! }))
    .sort((x, y) => y.a.score - x.a.score);
  return [
    h('div', { class: 'tiles' },
      tile('Commencés', pc(share(s.started)), `${s.started} sur ${plural(s.total, 'morceau', 'morceaux')}`, share(s.started)),
      tile('Terminés', pc(share(s.finished)), `${s.finished} sur ${s.total}`, share(s.finished)),
      tile('Maîtrisés', pc(share(s.mastered)), `${s.mastered} sur ${s.total}`, share(s.mastered)),
      tile('Vitesses validées', pc(pct(s.speeds, s.total * 8)), `${s.speeds} sur ${s.total * 8}`, pct(s.speeds, s.total * 8)),
      tile('Trophées', pc(pct(s.trophyCount, s.total * 4)), `${s.trophyCount} sur ${s.total * 4}`, pct(s.trophyCount, s.total * 4)),
      tile('Examens terminés', String(all.length), ''),
    ),
    block('Trophées', h('div', { class: 'medals' }, ...TROPHIES.map((t) =>
      h('div', {}, medal(t.id, s.trophies[t.id] > 0), h('b', {}, String(s.trophies[t.id])), h('small', {}, t.name))))),
    block('Morceaux validés par main et par vitesse', grid((hands, speed) => {
      const n = items.filter((i) => validated(i.attempts, hands, threshold) >= speed).length;
      return { text: n ? `${n} sur ${s.total}` : '', valid: n > 0 && n === s.total };
    }, 'Un point vert marque une vitesse validée pour tous les morceaux.')),
    ...(byTheme && themes.length > 1
      ? [block('Progression par thème', h('div', { class: 'history' }, ...themes.map((theme) => {
          const of = items.filter((i) => i.category === theme);
          const mastered = of.filter((i) => i.trophies.includes('or')).length;
          return h('div', {}, h('span', {}, theme, h('small', {}, `${mastered} sur ${plural(of.length, 'morceau maîtrisé', 'morceaux maîtrisés')}`)),
            meter(pct(mastered, of.length)), h('b', {}, pc(pct(mastered, of.length))));
        })))]
      : []),
    block('Meilleurs scores', history(top.slice(0, 5), true)),
    block('Derniers Examens', history(all.sort((x, y) => newest(x.a, y.a)).slice(0, 8), true)),
    h('p', { class: 'rules' },
      'Commencé : au moins un Examen terminé ou un passage travaillé. Terminé : au moins un Examen à deux mains terminé. ' +
      'Maîtrisé : trophée Or gagné. Vitesses validées : à deux mains, sur 8 vitesses par morceau. Trophées : sur 4 par morceau.'),
  ];
}

/** Les exercices des mains ont leurs propres chiffres, sans trophées. */
export function drillStats(items: StatItem[], threshold: number): HTMLElement[] {
  const s = summarize(items.map((i) => ({ ...i, results: i.attempts })), threshold);
  const good = (i: StatItem) => validated(i.attempts, 'both', threshold) > 0;
  const all = items.flatMap((i) => i.attempts.map((a) => ({ a, title: i.title })));
  const succeeded = items.filter(good).length;
  const accuracy = all.reduce((sum, { a }) => sum + (a.accuracy ?? 0), 0);
  return [
    h('div', { class: 'tiles' },
      tile('Commencés', pc(pct(s.started, s.total)), `${s.started} sur ${s.total}`, pct(s.started, s.total)),
      tile('Réussis', pc(pct(succeeded, s.total)), `${succeeded} sur ${s.total}`, pct(succeeded, s.total)),
      tile('Meilleur score', all.length ? pc(Math.max(...all.map(({ a }) => a.score))) : 'Aucun', ''),
      tile('Justesse moyenne', all.length ? pc(Math.round(accuracy / all.length)) : 'Aucune', ''),
      tile('Examens terminés', String(all.length), ''),
    ),
    block('Progression par famille', h('div', { class: 'history' }, ...[...new Set(items.map((i) => i.category))].map((family) => {
      const of = items.filter((i) => i.category === family);
      const n = of.filter(good).length;
      return h('div', {}, h('span', {}, family, h('small', {}, `${n} sur ${plural(of.length, 'exercice réussi', 'exercices réussis')}`)),
        meter(pct(n, of.length)), h('b', {}, pc(pct(n, of.length))));
    }))),
    block('Derniers Examens', history(all.sort((x, y) => newest(x.a, y.a)).slice(0, 8), true)),
    h('p', { class: 'rules' }, `Commencé : au moins un Examen terminé ou un passage travaillé. Réussi : au moins ${pc(threshold)} à un Examen à deux mains, à n’importe quelle vitesse. Ces résultats restent à part des morceaux et des trophées.`),
  ];
}
