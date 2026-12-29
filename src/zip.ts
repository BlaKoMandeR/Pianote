/** Lit un fichier .zip sans outil extérieur. */
export interface Packed {
  path: string;
  file: File;
}

const MAX_BYTES = 1_000_000_000;
const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mid: 'audio/midi', midi: 'audio/midi' };
const broken = () => new Error('Ce fichier .zip est incomplet ou abîmé.');

export async function unzip(zip: Blob): Promise<Packed[]> {
  const buffer = await zip.arrayBuffer();
  try {
    return await read(buffer);
  } catch (e) {
    throw e instanceof RangeError || e instanceof TypeError ? broken() : e;
  }
}

async function read(buffer: ArrayBuffer): Promise<Packed[]> {
  const view = new DataView(buffer);
  // Le sommaire est à la fin, parfois suivi d'un commentaire.
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (at === 0xffffffff) throw new Error('Ce fichier .zip est trop gros. Fais plusieurs lots plus petits.');
  const out: Packed[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw broken();
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const path = nameOf(new Uint8Array(buffer, at + 46, nameLength)).replace(/\\/g, '/');
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (!name) continue;
    if (flags & 1) throw new Error('Ce fichier .zip est protégé par un mot de passe.');
    total += size;
    if (total > MAX_BYTES) throw new Error('Ce fichier .zip est trop gros. Fais plusieurs lots plus petits.');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = new Uint8Array(buffer, start, packed);
    if (method !== 0 && method !== 8) throw new Error('Ce fichier .zip utilise une compression non prise en charge.');
    const data = method === 0 ? raw : await inflate(raw);
    if (data.byteLength !== size) throw broken();
    const type = TYPES[name.split('.').at(-1)!.toLowerCase()] ?? '';
    out.push({ path, file: new File([data], name, { type }) });
  }
  return out;
}

const inflate = async (raw: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());

function nameOf(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Ancien .zip de Windows : les accents peuvent être faux, mais ils le sont partout pareil.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
