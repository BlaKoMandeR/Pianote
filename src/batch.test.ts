import { expect, it, vi } from 'vitest';
import type { StoredSong } from './store';

vi.mock('./store', () => ({ prepareImage: async (f: Blob) => f }));
const { addAll, readList } = await import('./batch');

const midi = (...notes: number[]) => {
  const events = [...notes.flatMap((n) => [0, 0x90, n, 80, 96, 0x80, n, 0]), 0, 0xff, 0x2f, 0];
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
  return new Uint8Array([...text('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...text('MTrk'), 0, 0, 0, events.length, ...events]);
};
const file = (name: string, content: string | Uint8Array<ArrayBuffer>) => ({ path: name, file: new File([content], name) });
const list = (rows: object[]) => file('morceaux.json', JSON.stringify(rows));
const row = { fichier: 'Été.mid', titre: 'Été', artiste: 'Moi', categorie: 'jeux video', difficulte: 'Facile' };

async function run(stored: StoredSong[], ...files: ReturnType<typeof file>[]) {
  const report = await addAll(files, { stored: [...stored], builtin: [{ title: 'Au clair de la lune', artist: 'Chanson traditionnelle' }] }, {
    save: async (s) => {
      const i = stored.findIndex((x) => x.id === s.id);
      if (i < 0) stored.push(s);
      else stored[i] = s;
    },
    convert: async () => midi(60).buffer, progress: () => {}, cancelled: () => false,
  });
  return report;
}

it('range le morceau, puis ne recrée rien au lot suivant', async () => {
  const db: StoredSong[] = [];
  const first = [list([row]), file('Été.mid', midi(60, 64)), file('Été.jpg', 'a'), file('Été fond.jpg', 'b')];
  expect((await run(db, ...first)).added).toEqual(['Été']);
  expect(db[0]).toMatchObject({ title: 'Été', artist: 'Moi', category: 'Jeux vidéo', level: 'Facile' });
  const { id } = db[0]!;
  // Titre, catégorie et bannière changés à la main sur l'iPad.
  const mine = new Blob(['photo']);
  Object.assign(db[0]!, { title: 'Mon été', category: 'Films', cover: mine });
  expect(await run(db, ...first)).toEqual({ added: [], updated: [], same: ['Été'], problems: [] });
  expect(db[0]).toMatchObject({ title: 'Mon été', category: 'Films' });
  // Nouveau fond dans le lot : lui seul change.
  const report = await run(db, ...first.slice(0, 3), file('Été fond.jpg', 'c'), file('Lune.mid', midi(62)));
  expect([report.updated, report.added]).toEqual([['Été'], ['Lune']]);
  expect(db).toHaveLength(2);
  expect(db[0]!.id).toBe(id);
  expect(db[0]!.cover).toBe(mine);
  expect(await db[0]!.background!.text()).toBe('c');
});

it('corrige le niveau quand le lot le change, sans toucher à un niveau choisi à la main', async () => {
  const db: StoredSong[] = [];
  const lot = (difficulte: string) => run(db, list([{ ...row, difficulte }]), file('Été.mid', midi(60)));
  await lot('Facile');
  expect((await lot('Avancé')).updated).toEqual(['Été']);
  expect(db[0]!.level).toBe('Avancé');
  db[0]!.level = 'Débutant';
  expect((await lot('Avancé')).same).toEqual(['Été']);
  expect(db[0]!.level).toBe('Débutant');
  // Morceau ajouté avant que Pianote retienne le niveau du lot.
  delete db[0]!.given!.level;
  expect((await lot('Facile')).updated).toEqual(['Été']);
  expect(db[0]).toMatchObject({ level: 'Facile', given: { level: 'Facile' } });
});

it('corrige la catégorie quand le lot la change, sans toucher à celle choisie à la main', async () => {
  const db: StoredSong[] = [];
  const lot = (categorie: string) => run(db, list([{ ...row, categorie }]), file('Été.mid', midi(60)));
  await lot('Inconnue');
  expect(db[0]!.category).toBe('Autres');
  expect((await lot('piano moderne')).updated).toEqual(['Été']);
  expect(db[0]!.category).toBe('Piano moderne');
  expect((await lot('Films')).updated).toEqual(['Été']);
  db[0]!.category = 'Séries';
  expect((await lot('Films')).same).toEqual(['Été']);
  expect(db[0]!.category).toBe('Séries');
  // Morceau ajouté avant que Pianote retienne la catégorie du lot : elle a pu être choisie à la main.
  delete db[0]!.given!.category;
  expect((await lot('Films')).same).toEqual(['Été']);
  expect(db[0]).toMatchObject({ category: 'Séries', given: { category: 'Films' } });
});

it('garde la musique ajoutée à la main et complète ses images', async () => {
  const music = midi(70).buffer;
  const db: StoredSong[] = [{ id: 'x', title: 'été', artist: 'MOI', midi: music, category: 'Autres' }];
  expect((await run(db, list([row]), file('Été.mid', midi(60)), file('Été.jpg', 'a'))).updated).toEqual(['Été']);
  expect(db[0]!.midi).toBe(music);
  expect(db[0]!.cover).toBeDefined();
});

it('un fichier abîmé n’empêche pas les autres', async () => {
  const db: StoredSong[] = [];
  const report = await run(db, file('A.mid', 'rien'), file('B.mid', midi(60)), file('C.mp3', 'son'), file('Au clair de la lune.mid', midi(60)));
  expect(report.added).toEqual(['B', 'C']);
  expect(report.same).toEqual(['Au clair de la lune']);
  expect(report.problems).toEqual(['A : Ce fichier n’est pas un fichier MIDI.']);
});

it('accepte les différentes écritures de la liste', () => {
  const info = readList('{"morceaux":[{"Nom du fichier":"x/Île.mid","Titre":"Île","Catégorie":"POP / ROCK","Difficulté":"debutant"}]}').get('ile');
  expect(info).toEqual({ title: 'Île', artist: undefined, category: 'Pop / Rock', level: 'Débutant' });
});
