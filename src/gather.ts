/** Range les fichiers d'un dossier : une musique, sa bannière et son fond, d'après leurs noms. */
export interface Found<F> {
  /** Nom du fichier, sans son extension. */
  name: string;
  title: string;
  kind: 'audio' | 'midi';
  file: F;
  cover?: F;
  background?: F;
}

const AUDIO = /\.(mp3|m4a|wav|aac|flac|ogg|opus)$/i;
const MIDI = /\.midi?$/i;
const IMAGE = /\.(jpe?g|png|webp|avif|gif|bmp)$/i;
const BACKGROUND = /\b(fond|background|wallpaper|arriere plan)\b/;
const COVER = /\b(banniere|banner|pochette|cover|image)\b/;

export const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const without = (s: string, word: RegExp) => s.replace(word, ' ').replace(/\s+/g, ' ').trim();

export function gather<F>(files: { path: string; file: F }[]): { songs: Found<F>[]; lost: string[] } {
  const parts = files
    .filter(({ path }) => !path.split('/').some((p) => p.startsWith('.')))
    .map(({ path, file }) => {
      const at = path.lastIndexOf('/');
      const name = path.slice(at + 1);
      return { folder: path.slice(0, Math.max(0, at)), name, stem: name.replace(/\.[^.]+$/, ''), file };
    });
  const songs = new Map<string, Found<F> & { folder: string; key: string }>();
  for (const p of parts) {
    const kind = MIDI.test(p.name) ? 'midi' : AUDIO.test(p.name) ? 'audio' : null;
    if (!kind) continue;
    const key = plain(p.stem);
    const id = `${p.folder}/${key}`;
    // Un fichier MIDI est plus fidèle que l'enregistrement du même nom.
    if (songs.get(id)?.kind === 'midi') continue;
    songs.set(id, { name: p.stem, title: p.stem.replace(/_+/g, ' ').trim() || 'Sans titre', kind, file: p.file, folder: p.folder, key });
  }
  const all = [...songs.values()];
  const lost: string[] = [];
  for (const p of parts) {
    if (!IMAGE.test(p.name)) continue;
    const name = plain(p.stem);
    const inFolder = all.filter((s) => s.folder === p.folder);
    // Le titre complet d'abord : il peut lui-même contenir le mot « fond » ou « image ».
    const exact = inFolder.find((s) => s.key === name) ?? all.find((s) => s.key === name);
    const role = exact ? null : BACKGROUND.test(name) ? 'background' : COVER.test(name) ? 'cover' : null;
    const key = role ? without(name, role === 'background' ? BACKGROUND : COVER) : name;
    // Un dossier qui ne contient qu'une musique : ses images sont pour elle.
    const song = exact ?? inFolder.find((s) => s.key === key) ?? all.find((s) => s.key === key) ?? (p.folder.includes('/') && inFolder.length === 1 ? inFolder[0] : undefined);
    if (!song) lost.push(p.name);
    else if (role) song[role] = p.file;
    else if (!song.cover) song.cover = p.file;
    else song.background ??= p.file;
  }
  return {
    songs: all
      .map(({ folder: _, key: __, ...song }) => {
        // Une seule image sert à la fois de bannière et de fond.
        const cover = song.cover ?? song.background;
        const background = song.background ?? song.cover;
        return { ...song, ...(cover && { cover }), ...(background && { background }) };
      })
      .sort((a, b) => a.title.localeCompare(b.title, 'fr')),
    lost,
  };
}
