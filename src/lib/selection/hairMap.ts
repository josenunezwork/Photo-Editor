/** Where a person's hair is, over the whole photo: how far what lies nearest is hair and not skin or cloth, 0 to 255. */
export interface HairMap { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** Cells round about that are asked, step by step, until some of the person is met: a loose lock ends well outside the hair the model names. */
const REACH = [2, 5, 11, 20];
/** The model gives every class a little everywhere, plain ground too, up to 0.08 in all: that is no sight of a person. */
const seen = (share: number) => Math.max(0, share - 0.1);

/** The map from what the people model says per cell: `hair`, and all else of the person (`other`), 0 to 1. Null where it saw no hair. */
export function hairMapOf(hair: Float32Array, other: Float32Array, width: number, height: number): HairMap | null {
  if (!hair.some((share) => share > 0.5)) return null;
  const near = (cells: Float32Array, reach: number) => {
    let from = cells;
    for (const [lines, length, stride, next] of [[height, width, 1, width], [width, height, width, 1]] as const) {
      const to = new Float32Array(from.length);
      for (let line = 0; line < lines; line += 1) for (let k = 0; k < length; k += 1) for (let o = Math.max(0, k - reach); o <= Math.min(length - 1, k + reach); o += 1) to[line * next + k * stride]! += from[line * next + o * stride]! / (2 * reach + 1);
      from = to;
    }
    return from;
  };
  const data = new Uint8Array(width * height), open = new Uint8Array(data.length).fill(1);
  for (const reach of REACH) {
    const mine = near(hair.map(seen), reach), others = near(other.map(seen), reach);
    for (let i = 0; i < data.length; i += 1) if (open[i] && mine[i]! + others[i]! > 0.04) { data[i] = Math.round(mine[i]! / (mine[i]! + others[i]!) * 255); open[i] = 0; }
  }
  return { width, height, data };
}
