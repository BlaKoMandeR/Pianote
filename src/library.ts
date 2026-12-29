import { CATEGORIES, artUrl, type Theme } from './art';
import { BUILTIN } from './builtin';
import { DRILLS } from './drills';
import { parseMidi } from './midifile';
import { swapHands, type Song } from './song';
import { allSongs, deleteSong, prepareImage, saveSong, type StoredSong } from './store';

/** Un morceau prêt à être affiché : fourni avec Pianote ou ajouté par l'utilisateur. */
export interface Entry {
  id: string;
  title: string;
  artist: string;
  category: string;
  level: string;
  own: boolean;
  /** Famille d'un exercice des mains. Absent pour un morceau. */
  family?: string;
  song: Song;
  cover: string;
  background: string;
  stored: StoredSong;
}

export class Library {
  entries: Entry[] = [];
  /** Exercices des mains, à part des morceaux et de leurs statistiques. */
  readonly drills: Entry[] = DRILLS.map((d) => ({
    id: d.id, title: d.title, artist: d.goal, category: 'Exercice des mains', level: d.level, own: false, family: d.family,
    song: d.song, cover: artUrl('classique'), background: artUrl('classique'), stored: { id: d.id },
  }));
  private urls: string[] = [];
  private last: Promise<void> = Promise.resolve();

  async load(): Promise<void> {
    const stored = await allSongs();
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    const extras = new Map(stored.map((s) => [s.id, s]));
    this.entries = BUILTIN.map((b) =>
      this.entry(extras.get(b.id) ?? { id: b.id }, { ...b, own: false }, b.theme),
    );
    const own = stored.filter((s) => s.midi).sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', 'fr'));
    for (const s of own) {
      try {
        const category = s.category ?? 'Autres';
        const base = { title: s.title ?? 'Sans titre', artist: s.artist ?? '', category, level: s.level ?? '', own: true, song: parseMidi(s.midi!) };
        this.entries.push(this.entry(s, base, CATEGORIES[category] ?? 'autres'));
      } catch (e) {
        console.warn('Morceau illisible', s.id, e);
      }
    }
  }

  private entry(stored: StoredSong, base: Omit<Entry, 'id' | 'cover' | 'background' | 'stored'>, theme: Theme): Entry {
    const url = (blob: Blob | undefined) => {
      if (!blob) return null;
      const u = URL.createObjectURL(blob);
      this.urls.push(u);
      return u;
    };
    const cover = url(stored.cover) ?? artUrl(theme);
    return {
      title: base.title,
      artist: base.artist,
      category: base.category,
      level: base.level,
      own: base.own,
      id: stored.id,
      stored,
      song: stored.swapped ? swapHands(base.song) : base.song,
      cover,
      background: url(stored.background) ?? artUrl(theme, 'background'),
    };
  }

  find(id: string): Entry | undefined {
    return this.entries.find((e) => e.id === id) ?? this.drills.find((e) => e.id === id);
  }

  /** Vérifie puis garde un fichier MIDI. Renvoie l'identifiant du nouveau morceau. */
  async add(file: File): Promise<string> {
    const midi = await file.arrayBuffer();
    parseMidi(midi);
    const id = `perso-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const title = file.name.replace(/\.midi?$/i, '').replace(/[_]+/g, ' ').trim() || 'Sans titre';
    await saveSong({ id, midi, title, artist: '', category: 'Autres' });
    await this.load();
    return id;
  }

  /** Les modifications passent l'une après l'autre, pour qu'aucune n'efface la précédente. */
  change(id: string, changes: Partial<StoredSong>): Promise<void> {
    const next = this.last.then(async () => {
      const entry = this.find(id);
      if (!entry) return;
      await saveSong({ ...entry.stored, ...changes });
      await this.load();
    });
    this.last = next.catch(() => {});
    return next;
  }

  async setImage(id: string, kind: 'cover' | 'background', file: File): Promise<void> {
    await this.change(id, { [kind]: await prepareImage(file) });
  }

  async remove(id: string): Promise<void> {
    await deleteSong(id);
    await this.load();
  }
}
