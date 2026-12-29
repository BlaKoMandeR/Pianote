import { allAttempts, allLoops, allSongs, allTrophies, saveAttempt, saveLoop, saveSong, saveTrophy } from './store';
import { trophyKey, type Attempt, type LoopRun, type StoredSong, type TrophyWon } from './store';
import { FIRST, KEY as PROFILES_KEY, type Profile } from './profiles';
import { keyOf as settingsKey } from './settings';
import { Shelf, shelfKey, type ShelfData } from './shelf';

/** Sauvegarde complète dans un seul fichier, à garder hors de MIDIWeb. */
interface Backup {
  app: 'pianote';
  version: 1;
  date: string;
  local: Record<string, string>;
  songs: (Omit<StoredSong, 'midi' | 'cover' | 'background'> & { midi?: string; cover?: string; background?: string })[];
  attempts: Attempt[];
  loops: LoopRun[];
  trophies: TrophyWon[];
}

const toUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

function toBlob(url: string): Blob {
  const [head, data] = url.split(',') as [string, string];
  const type = /^data:([^;,]*)/.exec(head)?.[1] ?? '';
  return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type });
}

export async function makeBackup(): Promise<File> {
  const local: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    if (key.startsWith('pianote.')) local[key] = localStorage.getItem(key)!;
  }
  const songs = await Promise.all(
    (await allSongs()).map(async ({ midi, cover, background, ...rest }) => ({
      ...rest,
      ...(midi && { midi: await toUrl(new Blob([midi], { type: 'audio/midi' })) }),
      ...(cover && { cover: await toUrl(cover) }),
      ...(background && { background: await toUrl(background) }),
    })),
  );
  const date = new Date().toISOString();
  const backup: Backup = {
    app: 'pianote', version: 1, date, local, songs,
    attempts: await allAttempts(), loops: await allLoops(), trophies: await allTrophies(),
  };
  return new File([JSON.stringify(backup)], `pianote-${date.slice(0, 10)}.json`, { type: 'application/json' });
}

const DEFAULT_NAME = 'Joueur 1';
const signature = (x: Attempt | LoopRun) => JSON.stringify([x.profile ?? FIRST, x.song, x.hands, x.speed, x.date]);
const read = <T>(json: string | null | undefined): T | null => {
  try {
    return JSON.parse(json ?? 'null') as T | null;
  } catch {
    return null;
  }
};

/** Le premier profil a le même numéro sur tous les iPad : on vérifie que c'est bien la même personne. */
export function targetOfFirst(
  mine: { name: string; attempts: Attempt[] },
  theirs: { name: string; attempts: Attempt[] },
): string {
  const seen = new Set(mine.attempts.map(signature));
  const same = mine.name === theirs.name || !mine.attempts.length || !theirs.attempts.length || theirs.attempts.some((a) => seen.has(signature(a)));
  // Toujours le même numéro pour la même sauvegarde, pour qu'une deuxième reprise ne fasse pas de doublon.
  return same ? FIRST : `p-${theirs.attempts.map((a) => a.date).sort()[0]!}`;
}

/** Ajoute le contenu d'une sauvegarde. Ce qui est déjà présent est gardé, jamais remplacé. */
export async function restoreBackup(file: File): Promise<void> {
  const b = read<Backup>(await file.text());
  if (b?.app !== 'pianote' || b.version !== 1 || ![b.songs, b.attempts, b.loops, b.trophies].every(Array.isArray)) {
    throw new Error('Ce fichier n’est pas une sauvegarde de Pianote.');
  }
  const now = await Promise.all([allSongs(), allAttempts(), allLoops(), allTrophies()]);
  const isFirst = (x: { profile?: string }) => (x.profile ?? FIRST) === FIRST;
  type Saved = { list: Profile[]; current: string };
  const empty: Saved = { list: [{ id: FIRST, name: DEFAULT_NAME }], current: FIRST };
  const mine = read<Saved>(localStorage.getItem(PROFILES_KEY)) ?? empty;
  const theirs = read<Saved>(b.local[PROFILES_KEY]) ?? empty;
  const nameIn = (saved: Saved) => saved.list.find((p) => p.id === FIRST)?.name ?? DEFAULT_NAME;
  const first = targetOfFirst(
    { name: nameIn(mine), attempts: now[1].filter(isFirst) },
    { name: nameIn(theirs), attempts: b.attempts.filter(isFirst) },
  );
  const to = (profile?: string) => (!profile || profile === FIRST ? first : profile);

  const songs = new Set(now[0].map((s) => s.id));
  for (const { midi, cover, background, ...rest } of b.songs) {
    if (songs.has(rest.id)) continue;
    await saveSong({
      ...rest,
      ...(midi && { midi: await toBlob(midi).arrayBuffer() }),
      ...(cover && { cover: toBlob(cover) }),
      ...(background && { background: toBlob(background) }),
    });
  }
  const attempts = new Set(now[1].map(signature));
  for (const old of b.attempts) {
    const a = { ...old, profile: to(old.profile) };
    if (!attempts.has(signature(a))) await saveAttempt(a);
  }
  const loops = new Set(now[2].map(signature));
  for (const old of b.loops) {
    const l = { ...old, profile: to(old.profile) };
    if (!loops.has(signature(l))) await saveLoop(l);
  }
  const won = new Set(now[3].map((t) => t.key));
  for (const old of b.trophies) {
    const profile = to(old.profile);
    const t = { ...old, profile, key: trophyKey(profile, old.song, old.trophy) };
    if (!won.has(t.key)) await saveTrophy(t);
  }

  // Un iPad où personne n'a encore joué reprend aussi les réglages de la sauvegarde.
  const fresh = now[1].length === 0;
  for (const p of theirs.list) {
    const id = to(p.id);
    const known = mine.list.find((q) => q.id === id);
    if (!known) mine.list.push({ id, name: p.name });
    else if (known.name === DEFAULT_NAME) known.name = p.name;
    const settings = b.local[settingsKey(p.id)];
    if (settings && (fresh || !known)) localStorage.setItem(settingsKey(id), settings);
    const shelf = read<Partial<ShelfData>>(b.local[shelfKey(p.id)]);
    if (shelf) new Shelf(id).merge(shelf);
  }
  localStorage.setItem(PROFILES_KEY, JSON.stringify(mine));
}
