import { CATEGORIES, LEVELS } from './art';
import { gather, plain, type Found } from './gather';
import { parseMidi } from './midifile';
import { prepareImage, type StoredSong } from './store';
import { unzip, type Packed } from './zip';

/** Ajoute plusieurs morceaux d'un coup, sans jamais recréer ceux qui sont déjà là. */
export interface Report {
  added: string[];
  updated: string[];
  same: string[];
  /** Morceaux ou images qui n'ont pas pu être ajoutés, avec la raison. */
  problems: string[];
}

interface Info {
  title?: string;
  artist?: string;
  category?: string;
  level?: string;
}

const COVER_SIDE = 1000;

/** Rassemble les fichiers choisis, avec le contenu des .zip. */
export async function open(files: File[]): Promise<Packed[]> {
  const all = await Promise.all(files.map(async (file) => (/\.zip$/i.test(file.name) ? unzip(file) : [{ path: file.name, file }])));
  return all.flat();
}

const pick = (value: unknown, choices: string[]) => choices.find((c) => plain(c) === plain(String(value ?? '')));

/** Lit la liste « morceaux.json » : titre, artiste, catégorie et difficulté de chaque fichier. */
export function readList(text: string): Map<string, Info> {
  const list = new Map<string, Info>();
  const data = JSON.parse(text) as unknown;
  const rows = Array.isArray(data) ? data : (data as { morceaux?: unknown })?.morceaux;
  if (!Array.isArray(rows)) throw new Error('liste absente');
  for (const row of rows as Record<string, unknown>[]) {
    const field = (...names: string[]) => {
      const key = Object.keys(row).find((k) => names.includes(plain(k)));
      const value = key && row[key];
      return typeof value === 'string' && value.trim() ? value.trim() : undefined;
    };
    const title = field('titre', 'title');
    const file = field('fichier', 'nom du fichier', 'file', 'midi') ?? title;
    if (!file) continue;
    list.set(plain(file.replace(/^.*\//, '').replace(/\.(midi?|mp3|m4a|wav|aac|flac|ogg|opus)$/i, '')), {
      title, artist: field('artiste', 'artist'),
      category: pick(field('categorie', 'category'), Object.keys(CATEGORIES)),
      level: pick(field('difficulte', 'niveau', 'level'), LEVELS),
    });
  }
  return list;
}

const nameKey = (title: string, artist: string) => `${plain(title)}|${plain(artist)}`;

async function print(blob: Blob): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Shelfful {
  stored: StoredSong[];
  /** Morceaux fournis avec Pianote. */
  builtin: { title: string; artist: string }[];
}

export interface Tools {
  save: (song: StoredSong) => Promise<unknown>;
  /** Trouve les notes d'un enregistrement. */
  convert: (audio: File) => Promise<ArrayBuffer>;
  progress: (index: number, count: number, title: string) => void;
  cancelled: () => boolean;
}

export async function addAll(files: Packed[], { stored, builtin }: Shelfful, tools: Tools): Promise<Report> {
  const report: Report = { added: [], updated: [], same: [], problems: [] };
  const lists = files.filter(({ path }) => /(^|\/)[^/.][^/]*\.json$/i.test(path));
  const infos = new Map<string, Info>();
  for (const { path, file } of lists) {
    try {
      for (const [key, info] of readList(await file.text())) infos.set(key, info);
    } catch {
      report.problems.push(`La liste « ${path} » n’a pas pu être lue. Vérifie les titres et les catégories.`);
    }
  }
  const { songs, lost } = gather(files);
  if (songs.length === 0) throw new Error('Aucune musique trouvée. Choisis le fichier .zip, ou les fichiers MIDI ou audio avec leurs images.');
  for (const name of lost) report.problems.push(`Image « ${name} » : aucune musique du même nom.`);

  const known = [...stored];
  for (const [index, found] of songs.entries()) {
    if (tools.cancelled()) break;
    const info = infos.get(plain(found.name));
    const title = info?.title ?? found.title;
    tools.progress(index, songs.length, title);
    try {
      await addOne(found, title, info, known, builtin, tools, report);
    } catch (e) {
      if (tools.cancelled()) break;
      report.problems.push(`${title} : ${e instanceof Error && e.message ? e.message : 'ce morceau n’a pas pu être ajouté.'}`);
    }
  }
  return report;
}

async function addOne(
  found: Found<File>, title: string, info: Info | undefined, known: StoredSong[], builtin: Shelfful['builtin'], tools: Tools, report: Report,
): Promise<void> {
  const artist = info?.artist ?? '';
  const key = nameKey(title, artist);
  const music = await print(found.file);
  const given = {
    key, music,
    ...(info?.level && { level: info.level }),
    ...(info?.category && { category: info.category }),
    ...(found.cover && { cover: await print(found.cover) }),
    ...(found.background && { background: await print(found.background) }),
  };
  if (builtin.some((b) => nameKey(b.title, b.artist) === key || (!artist && plain(b.title) === plain(title)))) {
    report.same.push(title);
    return;
  }
  const old =
    known.find((s) => s.given?.key === key) ??
    known.find((s) => s.midi && nameKey(s.title ?? '', s.artist ?? '') === key) ??
    known.find((s) => s.given?.music === music);

  const next: StoredSong = old ? { ...old } : { id: `perso-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  let changed = false;
  // Un morceau ajouté à la main garde sa musique. Un morceau venu d'un lot suit la nouvelle version du lot.
  if (!old || (old.given && old.given.music !== music)) {
    const midi = found.kind === 'midi' ? await found.file.arrayBuffer() : await tools.convert(found.file);
    parseMidi(midi);
    next.midi = midi;
    // Les mains inversées corrigeaient l'ancienne version.
    delete next.swapped;
    changed = true;
  }
  if (!old) {
    next.title = title;
    next.artist = artist;
    next.category = info?.category ?? 'Autres';
  }
  // Un niveau choisi à la main reste, tant que le lot ne change pas le sien.
  if (info?.level && (old?.given ? old.given.level !== info.level : !old?.level) && next.level !== info.level) {
    next.level = info.level;
    changed = true;
  }
  for (const kind of ['cover', 'background'] as const) {
    const image = found[kind];
    // Une image choisie à la main reste, tant que le lot ne change pas la sienne.
    if (!image || (old?.given ? old.given[kind] === given[kind] : old?.[kind])) continue;
    try {
      next[kind] = await prepareImage(image, kind === 'cover' ? COVER_SIDE : undefined);
      changed = true;
    } catch {
      delete given[kind];
      report.problems.push(`${title} : l’image « ${image.name} » ne peut pas être ouverte.`);
    }
  }
  if (tools.cancelled()) return;
  next.given = { ...old?.given, ...given, music };
  // Même règle pour la catégorie. Celle d'un lot d'avant la 1.5 n'était pas notée : on ne corrige alors que « Autres ».
  const before = old?.given?.category;
  if (old && info?.category && next.category !== info.category && (before ? before !== info.category : (old.category ?? 'Autres') === 'Autres')) {
    next.category = info.category;
    changed = true;
  }
  // Les anciens lots n'avaient pas noté leur niveau ni leur catégorie : on les retient, sans rien annoncer.
  if (changed || (old?.given && ((info?.level && !old.given.level) || (info?.category && !before)))) {
    await tools.save(next);
    if (old) known[known.indexOf(old)] = next;
    else known.push(next);
  }
  report[!old ? 'added' : changed ? 'updated' : 'same'].push(title);
}
