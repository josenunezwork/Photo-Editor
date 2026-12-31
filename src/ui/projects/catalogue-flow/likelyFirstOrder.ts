/** What a small picture says about how a look run will go. Null when the photo has no picture to read. */
export interface PhotoGlance {
  /** 0 to 1: how even the picture's edge is. Products on a plain ground come out of a run without a question far more often. */
  readonly plain: number;
  /** Mean colors (0 to 1) of the edge, the middle and the whole, and the shape: near for two shots of one scene, however cropped or mirrored. */
  readonly traits: readonly number[];
}

/** How many are picked to differ: about twice the dozen a person sees first, as a whole series can be held. */
export const FIRST_PICKS = 24;
/** A preference among the plain ones holds only while it leaves this many to pick from. */
const ENOUGH = 12;
/** An edge this even counts as a plain ground. */
export const PLAIN_ENOUGH = 0.6;

export function glanceAtPixels({ width, height, data }: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }): PhotoGlance | null {
  if (width < 4 || height < 4 || data.length !== width * height * 4) return null;
  const sums = { edge: [0, 0, 0, 0], middle: [0, 0, 0, 0], whole: [0, 0, 0, 0] };
  const squares = [0, 0, 0];
  const add = (sum: number[], at: number) => { for (let c = 0; c < 3; c++) sum[c]! += data[at + c]! / 255; sum[3]! += 1; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4;
    add(sums.whole, at);
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
      add(sums.edge, at);
      for (let c = 0; c < 3; c++) squares[c]! += (data[at + c]! / 255) ** 2;
    } else if (x > width * 0.3 && x < width * 0.7 && y > height * 0.3 && y < height * 0.7) add(sums.middle, at);
  }
  const mean = (sum: number[]) => sum.slice(0, 3).map(value => value / Math.max(1, sum[3]!));
  const edge = mean(sums.edge);
  const spread = Math.max(...edge.map((value, c) => Math.sqrt(Math.max(0, squares[c]! / sums.edge[3]! - value ** 2))));
  return { plain: Math.max(0, 1 - spread / 0.19), traits: [...edge, ...mean(sums.middle), ...mean(sums.whole), Math.min(2, width / height) / 2] };
}

const distance = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + (value - b[i]!) ** 2, 0);

export interface RunPhoto {
  readonly id: string;
  /** Null when its picture could not be read. */
  readonly glance: PhotoGlance | null;
  readonly pixels: number;
  /** Large enough that a product in it will likely fill the look's frame without being enlarged. */
  readonly roomy: boolean;
}

/**
 * The order a run takes its photos in, so that a person soon sees finished results instead of questions: first a few
 * plain, roomy ones that differ most from each other, then the other such ones, then the rest, both in the order
 * given. The first few come from the lighter half: a run holds a fixed sum of pixels at once, so large files first
 * would go nearly one by one. Every id comes back exactly once. With nothing known the order given stays.
 */
export function likelyFirstOrder(photos: readonly RunPhoto[]): readonly string[] {
  const prefer = <T>(from: readonly T[], test: (photo: T) => boolean) => {
    const kept = from.filter(test);
    return kept.length >= ENOUGH ? kept : from;
  };
  const plain = photos.flatMap(photo => photo.glance && photo.glance.plain >= PLAIN_ENOUGH ? [{ ...photo, ...photo.glance, nearest: Infinity }] : []);
  const likely = prefer(plain, photo => photo.roomy);
  const middle = likely.map(photo => photo.pixels).sort((a, b) => a - b)[Math.floor((likely.length - 1) / 2)] ?? 0;
  const from = prefer(likely, photo => photo.pixels <= middle);
  const first = new Set<string>();
  while (first.size < Math.min(FIRST_PICKS, from.length)) {
    // Before the first pick all are equally far, and the plainest goes first.
    const next = from.reduce((best, photo) => photo.nearest > best.nearest || (photo.nearest === best.nearest && photo.plain > best.plain) ? photo : best);
    first.add(next.id);
    for (const photo of from) photo.nearest = first.has(photo.id) ? -1 : Math.min(photo.nearest, distance(photo.traits, next.traits));
  }
  return [...new Set([...first, ...likely.map(photo => photo.id), ...photos.map(photo => photo.id)])];
}
