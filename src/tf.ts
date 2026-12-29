/** Moteur de calcul, chargé seulement quand on convertit un enregistrement. */
import '@tensorflow/tfjs-backend-webgl';
import '@tensorflow/tfjs-backend-cpu';
import { ready, setBackend } from '@tensorflow/tfjs-core';

export { loadGraphModel } from '@tensorflow/tfjs-converter';
export { reshape, slice, tensor3d, tidy, Tensor } from '@tensorflow/tfjs-core';

export async function start(): Promise<void> {
  // La puce graphique si possible, sinon le processeur, bien plus lent.
  if (!(await setBackend('webgl').catch(() => false))) await setBackend('cpu');
  await ready();
}
