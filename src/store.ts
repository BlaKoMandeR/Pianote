/** Morceaux et images gardés sur l'iPad, dans l'espace de l'application. */
export interface StoredSong {
  id: string;
  /** Absent pour un morceau fourni avec Pianote dont on n'a changé que les images. */
  midi?: ArrayBuffer;
  title?: string;
  artist?: string;
  category?: string;
  level?: string;
  swapped?: boolean;
  /** Empreintes des fichiers reçus en lot, pour reconnaître ce qui a changé au lot suivant. */
  given?: { key: string; music: string; level?: string; category?: string; cover?: string; background?: string };
  cover?: Blob;
  background?: Blob;
}

const NAME = 'pianote';
const SONGS = 'morceaux';
const ATTEMPTS = 'essais';
const LOOPS = 'boucles';
const TROPHIES = 'trophees';

/** Trophée gagné. Il reste acquis, même si les règles changent un jour. */
export interface TrophyWon {
  /** Profil, morceau et trophée. */
  key: string;
  profile: string;
  song: string;
  trophy: 'bronze' | 'argent' | 'or' | 'platine';
  date: string;
}

export const trophyKey = (profile: string, song: string, trophy: string) => `${profile}|${song}|${trophy}`;

/** Travail d'un passage, gardé à part des résultats du morceau. */
export interface LoopRun {
  profile: string;
  song: string;
  hands: 'L' | 'R' | 'both';
  speed: number;
  from: number;
  to: number;
  /** Erreurs à chaque tour terminé. */
  turns: number[];
  date: string;
}

/** Un Examen terminé. Rien n'est jamais effacé, pour les statistiques et les trophées à venir. */
export interface Attempt {
  /** Absent des essais faits avant les profils : ils appartiennent au premier. */
  profile?: string;
  song: string;
  hands: 'L' | 'R' | 'both';
  speed: number;
  score: number;
  accuracy: number;
  counts: Record<string, number>;
  missed: number;
  wrong: number;
  /** Absent des essais faits avant la version 0.4. */
  short?: number;
  total: number;
  tolerance: string;
  source: 'piano' | 'touch';
  date: string;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 4);
    request.onupgradeneeded = () => {
      const has = request.result.objectStoreNames;
      if (!has.contains(SONGS)) request.result.createObjectStore(SONGS, { keyPath: 'id' });
      if (!has.contains(TROPHIES)) request.result.createObjectStore(TROPHIES, { keyPath: 'key' });
      if (!has.contains(LOOPS)) request.result.createObjectStore(LOOPS, { autoIncrement: true });
      if (!has.contains(ATTEMPTS)) request.result.createObjectStore(ATTEMPTS, { autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      const request = action(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const allSongs = () => run<StoredSong[]>(SONGS, 'readonly', (s) => s.getAll());
export const saveSong = (song: StoredSong) => run(SONGS, 'readwrite', (s) => s.put(song));
export const deleteSong = (id: string) => run(SONGS, 'readwrite', (s) => s.delete(id));
export const allAttempts = () => run<Attempt[]>(ATTEMPTS, 'readonly', (s) => s.getAll());
export const allLoops = () => run<LoopRun[]>(LOOPS, 'readonly', (s) => s.getAll());
export const allTrophies = () => run<TrophyWon[]>(TROPHIES, 'readonly', (s) => s.getAll());
export const saveTrophy = (won: TrophyWon) => run(TROPHIES, 'readwrite', (s) => s.put(won));
export const saveLoop = (loop: LoopRun) => run(LOOPS, 'readwrite', (s) => s.add(loop));
export const saveAttempt = (attempt: Attempt) => run(ATTEMPTS, 'readwrite', (s) => s.add(attempt));

const MAX_SIDE = 2000;

/** Réduit une photo avant de la garder, pour ménager la place et la fluidité. */
export async function prepareImage(file: Blob, side = MAX_SIDE): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.86));
    if (!blob) throw new Error('Image illisible');
    return blob;
  } catch {
    throw new Error('Cette image ne peut pas être ouverte.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
