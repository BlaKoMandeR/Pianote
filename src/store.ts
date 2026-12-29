/** Morceaux et images gardés sur l'iPad, dans l'espace de l'application. */
export interface StoredSong {
  id: string;
  /** Absent pour un morceau fourni avec Pianote dont on n'a changé que les images. */
  midi?: ArrayBuffer;
  title?: string;
  artist?: string;
  category?: string;
  swapped?: boolean;
  cover?: Blob;
  background?: Blob;
}

const NAME = 'pianote';
const STORE = 'morceaux';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const allSongs = () => run<StoredSong[]>('readonly', (s) => s.getAll());
export const saveSong = (song: StoredSong) => run('readwrite', (s) => s.put(song));
export const deleteSong = (id: string) => run('readwrite', (s) => s.delete(id));

const MAX_SIDE = 2000;

/** Réduit une photo avant de la garder, pour ménager la place et la fluidité. */
export async function prepareImage(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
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
