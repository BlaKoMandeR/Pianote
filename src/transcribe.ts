/**
 * Reconnaît les notes d'un enregistrement, entièrement sur l'iPad.
 * Le modèle est Basic Pitch, de Spotify (licence Apache 2.0, dans public/modele).
 */
import type { Activity } from './heard';

export const RATE = 22050;
const STEP = 256;
const WINDOW = 2 * RATE - STEP;
const FRAMES = 172;
/** Images ignorées à chaque bord d'une fenêtre, où le modèle manque de contexte. */
const EDGE = 15;
const KEPT = FRAMES - 2 * EDGE;
const HOP = WINDOW - 2 * EDGE * STEP;
const KEYS = 88;
const MAX_MINUTES = 12;

/** Lit un fichier audio en un seul canal, à la cadence attendue par le modèle. */
export async function readAudio(file: Blob): Promise<Float32Array> {
  let audio: AudioBuffer;
  try {
    audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error('Cet enregistrement ne peut pas être lu. Essaie un fichier MP3, M4A ou WAV.');
  }
  if (audio.duration > MAX_MINUTES * 60) throw new Error(`Cet enregistrement est trop long. La limite est de ${MAX_MINUTES} minutes.`);
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i]! += data[i]! / audio.numberOfChannels;
  }
  // Un son faible, pris au micro par exemple, est remonté.
  const peak = mono.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  if (peak < 0.003) throw new Error('Cet enregistrement est vide ou presque silencieux.');
  for (let i = 0; i < mono.length; i++) mono[i]! *= 0.9 / peak;
  return mono;
}

export class Cancelled extends Error {}

const MODEL = new URL('modele/model.json', document.baseURI).href;

/** Télécharge le modèle et le moteur, que l'application garde ensuite pour les fois sans Internet. */
export async function prepare(): Promise<void> {
  await Promise.all([import('./tf'), fetch(MODEL), fetch(new URL('group1-shard1of1.bin', MODEL))]);
}

/** Écoute l'enregistrement par tranches de deux secondes. */
export async function listen(audio: Float32Array, progress: (part: number) => void, cancelled: () => boolean): Promise<Activity> {
  const tf = await import('./tf');
  await tf.start();
  const model = await tf.loadGraphModel(MODEL).catch(() => {
    throw new Error('La première conversion a besoin d’Internet. Connecte l’iPad, puis réessaie.');
  });
  try {
    const windows = Math.ceil(audio.length / HOP);
    const frames = new Float32Array(windows * KEPT * KEYS);
    const onsets = new Float32Array(windows * KEPT * KEYS);
    const times = new Float32Array(windows * KEPT);
    for (let w = 0; w < windows; w++) {
      if (cancelled()) throw new Cancelled();
      progress(w / windows);
      const from = w * HOP - EDGE * STEP;
      const input = new Float32Array(WINDOW);
      input.set(audio.subarray(Math.max(0, from), from + WINDOW), Math.max(0, -from));
      const [f, o] = tf.tidy(() => {
        const out = model.execute(tf.tensor3d(input, [1, WINDOW, 1]), ['Identity_1', 'Identity_2']) as InstanceType<typeof tf.Tensor>[];
        return out.map((t) => tf.reshape(tf.slice(t, [0, EDGE, 0], [1, KEPT, KEYS]), [KEPT, KEYS]));
      }) as [InstanceType<typeof tf.Tensor>, InstanceType<typeof tf.Tensor>];
      frames.set(await f.data<'float32'>(), w * KEPT * KEYS);
      onsets.set(await o.data<'float32'>(), w * KEPT * KEYS);
      f.dispose();
      o.dispose();
      for (let i = 0; i < KEPT; i++) times[w * KEPT + i] = (w * HOP + i * STEP) / RATE;
    }
    progress(1);
    return { frames, onsets, times };
  } finally {
    model.dispose();
  }
}


