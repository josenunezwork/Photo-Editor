type Frame = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

/** Hair and skin up to this share of the person found are none. Bags and shoes: at most 0.02; people, from a portrait to a walker far off: 0.45 and more. */
const NO_BODY_SHARE = 0.05;
const MARKED_ALL_OVER = 0.8, MOSTLY_BODY = 0.5;

const onWhite = ({ width, height, rgba }: Frame, alpha: Uint8Array): Frame =>
  ({ width, height, rgba: rgba.map((value, p) => { const a = p % 4 === 3 ? 255 : alpha[p >> 2]!; return Math.round((value * a + 255 * (255 - a)) / 255); }) });

/**
 * Whether what the person model found is a thing after all: it stands free of the frame (legs and a dressed back run out of it)
 * and shows no hair and no skin, neither in the photo nor cut out on white, where a small face reads larger. `alpha` is the
 * object model's outline on the frame's grid.
 */
export async function isThingAlone(frame: Frame, alpha: Uint8Array, readBodyShare: (frame: Frame) => Promise<number>): Promise<boolean> {
  const { width, height } = frame;
  if (alpha.some((value, i) => value >= 128 && (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1))) return false;
  if (await readBodyShare(frame) > NO_BODY_SHARE) return false;
  return await readBodyShare(onWhite(frame, alpha)) <= NO_BODY_SHARE;
}

/**
 * Whether what was cut out is alive though the person model hardly marked it in the photo, as with a dog. Cut out on white it is
 * marked all over, and most of that is hair and skin: a dog 0.91 and 0.64, people the same or more; things meet at most one of the two.
 */
export async function isAliveAlone(frame: Frame, alpha: Uint8Array, readPeople: (frame: Frame) => Promise<Uint8Array | null>, readBodyShare: (frame: Frame) => Promise<number>): Promise<boolean> {
  const alone = onWhite(frame, alpha), people = await readPeople(alone);
  if (!people) return false;
  let area = 0, marked = 0;
  alpha.forEach((value, i) => { if (value >= 128) { area += 1; if (people[i]! >= 128) marked += 1; } });
  return marked > area * MARKED_ALL_OVER && await readBodyShare(alone) > MOSTLY_BODY;
}
