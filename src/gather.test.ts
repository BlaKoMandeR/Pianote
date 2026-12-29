import { expect, it } from 'vitest';
import { gather } from './gather';

const run = (...paths: string[]) => gather(paths.map((path) => ({ path, file: path.split('/').at(-1)! })));

it('associe les images à la musique du même nom', () => {
  const { songs, lost } = run('M/Été.mp3', 'M/ete - bannière.jpg', 'M/Eté fond.png', 'M/Lune.wav', 'M/lune.webp', 'M/vacances.jpg', 'M/.DS_Store');
  expect(songs).toEqual([
    { name: 'Été', title: 'Été', kind: 'audio', file: 'Été.mp3', cover: 'ete - bannière.jpg', background: 'Eté fond.png' },
    { name: 'Lune', title: 'Lune', kind: 'audio', file: 'Lune.wav', cover: 'lune.webp', background: 'lune.webp' },
  ]);
  expect(lost).toEqual(['vacances.jpg']);
});

it('accepte un sous-dossier par musique et préfère le fichier MIDI', () => {
  const { songs } = run('M/A/titre.mp3', 'M/A/titre.mid', 'M/A/fond.jpg', 'M/A/photo.jpg', 'M/B/autre.m4a', 'M/B/fond.jpg');
  expect(songs).toEqual([
    { name: 'autre', title: 'autre', kind: 'audio', file: 'autre.m4a', cover: 'fond.jpg', background: 'fond.jpg' },
    { name: 'titre', title: 'titre', kind: 'midi', file: 'titre.mid', cover: 'photo.jpg', background: 'fond.jpg' },
  ]);
});

it('garde un titre qui contient le mot fond', () => {
  const { songs, lost } = run('M/Au fond.mp3', 'M/Au fond.jpg');
  expect([songs[0]!.cover, lost]).toEqual(['Au fond.jpg', []]);
});
