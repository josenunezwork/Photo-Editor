/** A graphics card can take every step of a cut-out model and still answer nonsense: a disc on a pale ground, whose right mask is known, tells at each start. */
import { SALIENT_OBJECT_SIZE as SIZE, type SalientObjectProbability } from './salientObjectModel';

const RADIUS = SIZE * 0.3, EDGE = SIZE * 0.02, THING = [0.7, 0.16, 0.1], GROUND = [0.88, 0.88, 0.86];
const fromMiddle = (p: number): number => Math.hypot(p % SIZE - SIZE / 2, Math.floor(p / SIZE) - SIZE / 2);

/** As preprocessForSalientObject gives a photo. */
export function discInput(): Float32Array {
  const plane = SIZE * SIZE, input = new Float32Array(3 * plane);
  for (let p = 0; p < plane; p += 1) for (let k = 0; k < 3; k += 1) input[k * plane + p] = (fromMiddle(p) < RADIUS ? THING : GROUND)[k]! - 0.5;
  return input;
}

export function isDisc({ alpha }: SalientObjectProbability): boolean {
  let seen = 0, right = 0;
  for (let p = 0; p < alpha.length; p += 7) { const off = fromMiddle(p) - RADIUS; if (Math.abs(off) < EDGE) continue; seen += 1; if ((alpha[p]! >= 128) === (off < 0)) right += 1; }
  return right > seen * 0.99;
}
