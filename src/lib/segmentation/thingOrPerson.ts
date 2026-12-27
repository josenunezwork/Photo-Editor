import { softmaxSix } from '@/lib/automation/spatial/localSegmentation';

type Frame = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

/** The person model's own least confidence, and that of hair and skin together: lower, so a doubtful face or hand counts too. */
const PERSON = 0.55, BODY = 0.3;

/** Hair and bare skin as a share of the person the model found, from its raw answer: about none of a bag taken for clothes. */
export function bodyShareOf(logits: Float32Array): number {
  let person = 0, body = 0;
  for (let offset = 0; offset < logits.length; offset += 6) {
    const [background, hair, bodySkin, faceSkin] = softmaxSix(logits, offset) as [number, number, number, number];
    if (1 - background >= PERSON) person += 1;
    if (hair + bodySkin + faceSkin >= BODY) body += 1;
  }
  return body / Math.max(1, person);
}

/** Hair and skin up to this share of the person found are none. Bags and shoes: at most 0.02; people, from a portrait to a walker far off: 0.45 and more. */
const NO_BODY_SHARE = 0.05;

/**
 * Whether what the person model found is a thing after all: it stands free of the frame (legs and a dressed back run out of it)
 * and shows no hair and no skin, neither in the photo nor cut out on white, where a small face reads larger. `alpha` is the
 * object model's outline on the frame's grid.
 */
export async function isThingAlone(frame: Frame, alpha: Uint8Array, readBodyShare: (frame: Frame) => Promise<number>): Promise<boolean> {
  const { width, height, rgba } = frame;
  if (alpha.some((value, i) => value >= 128 && (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1))) return false;
  if (await readBodyShare(frame) > NO_BODY_SHARE) return false;
  const alone = rgba.map((value, p) => { const a = p % 4 === 3 ? 255 : alpha[p >> 2]!; return Math.round((value * a + 255 * (255 - a)) / 255); });
  return await readBodyShare({ width, height, rgba: alone }) <= NO_BODY_SHARE;
}
