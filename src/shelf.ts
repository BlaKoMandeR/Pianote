/** Favoris et collections personnelles, propres à chaque profil. */
export interface Collection {
  id: string;
  name: string;
  songs: string[];
}
export interface ShelfData {
  favorites: string[];
  collections: Collection[];
}

export const shelfKey = (profile: string) => `pianote.etagere.${profile}`;

export class Shelf {
  private data: ShelfData = { favorites: [], collections: [] };

  constructor(private profile: string) {
    this.open(profile);
  }

  open(profile: string): void {
    this.profile = profile;
    this.data = { favorites: [], collections: [] };
    try {
      const saved = JSON.parse(localStorage.getItem(shelfKey(profile)) ?? '{}') as Partial<ShelfData>;
      if (Array.isArray(saved.favorites)) this.data.favorites = saved.favorites;
      if (Array.isArray(saved.collections)) this.data.collections = saved.collections;
    } catch {
      // Illisible : les favoris repartent de zéro, les morceaux et les scores ne sont pas touchés.
    }
  }

  get collections(): readonly Collection[] {
    return this.data.collections;
  }

  isFavorite(song: string): boolean {
    return this.data.favorites.includes(song);
  }

  toggleFavorite(song: string): void {
    this.data.favorites = toggle(this.data.favorites, song);
    this.save();
  }

  create(name: string, first?: string): Collection {
    const collection = { id: `c${Date.now()}`, name, songs: first ? [first] : [] };
    this.data.collections.push(collection);
    this.save();
    return collection;
  }

  toggleIn(id: string, song: string): void {
    const collection = this.data.collections.find((c) => c.id === id);
    if (collection) collection.songs = toggle(collection.songs, song);
    this.save();
  }

  rename(id: string, name: string): void {
    const collection = this.data.collections.find((c) => c.id === id);
    if (collection) collection.name = name;
    this.save();
  }

  /** Ajoute les favoris et collections d'une sauvegarde à ceux déjà là. */
  merge(other: Partial<ShelfData>): void {
    this.data.favorites = [...new Set([...this.data.favorites, ...(other.favorites ?? [])])];
    for (const c of other.collections ?? []) {
      const known = this.data.collections.find((k) => k.id === c.id);
      if (known) known.songs = [...new Set([...known.songs, ...c.songs])];
      else this.data.collections.push(c);
    }
    this.save();
  }

  /** Supprime la collection seulement : ni les morceaux, ni leurs résultats. */
  remove(id: string): void {
    this.data.collections = this.data.collections.filter((c) => c.id !== id);
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(shelfKey(this.profile), JSON.stringify(this.data));
    } catch {
      // Stockage indisponible : valable jusqu'à la fermeture.
    }
  }
}

const toggle = (list: string[], item: string) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
