/** The product of a set's photo, cut out by the one tool that cuts out for all of Ask (cutTool/cutOut.ts). */
import { boxOf, printOf } from '@/lib/automation/askChain/picture';
import { cutOut, SAM_HINTS, type CutAsk, type CutThing } from '@/lib/automation/cutTool/cutOut';
import { mayBeAPart } from '@/lib/automation/cutTool/cutReport';

import type { PlainCutter } from './plainAside';
import { bringsItsCut, withoutBits } from './photoFacts';
import type { Box, Pixels } from './types';

export interface ProductCut {
  readonly cover: Uint8Array;
  /** Absent when the photo came cut out, when nothing was found, and when the tool itself says that its cut cannot be used. */
  readonly made?: Pick<CutThing, 'left' | 'top' | 'pixels'>;
  /** What still speaks against it, for whoever looks at the result. */
  readonly doubt: string;
  readonly isRefused: boolean;
  /** The finder saw only a part of it, as the print on a cloth, and the tool is not sure of what the colors told it: on an even ground the ground itself tells more. */
  readonly isByColors?: true;
  /** Somebody has seen old ground in its openings, and it was taken out there. */
  readonly isMended?: true;
}
export interface CutHands {
  /** The free finder's soft mask, as large as the picture. `key`: the same for the same picture. */
  readonly cover: (picture: Pixels, key: string, signal: AbortSignal) => Promise<Uint8Array>;
  readonly sam?: CutAsk['sam'];
  /** The same tool away from the window, where there is a window to keep free. */
  readonly cut?: typeof cutOut;
  /** The cut along a plain ground, where no worker of its own does it. */
  readonly plain?: PlainCutter;
}

const SOLID = 128;
function coverOf({ left, pixels: { data, height, width }, top }: Pick<CutThing, 'left' | 'top' | 'pixels'>, photo: Pixels): Uint8Array {
  const cover = new Uint8Array(photo.width * photo.height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) cover[(y + top) * photo.width + x + left] = data[(y * width + x) * 4 + 3]!;
  return cover;
}

/** `looked`: where the product is, when somebody has said so. Else it is what stands out, and the tool gets a box around that: in a whole photo it would take a small product for a part of one. */
export async function cutProduct(photo: Pixels, print: string, looked: Box | undefined, { cover, cut = cutOut, sam }: CutHands, signal: AbortSignal): Promise<ProductCut> {
  const none = (): Uint8Array => new Uint8Array(photo.width * photo.height);
  if (bringsItsCut(photo)) return { cover: none(), doubt: '', isRefused: false };
  const isWhole = (part: Pixels): boolean => part.width === photo.width && part.height === photo.height, find: CutAsk['find'] = (part, stop) => cover(part, isWhole(part) ? print : `${print}-${printOf(new Uint8Array(part.data.buffer, part.data.byteOffset, part.data.byteLength))}`, stop);
  const raw = looked ? none() : await find(photo, signal), box = looked ?? boxOf(withoutBits(raw, photo.width).cover, photo.width, SOLID);
  if (!box) return { cover: raw, doubt: '', isRefused: false };
  const made = await cut({ photo, thing: 'the product', box, find, sam: sam ?? null }, signal);
  if (!made.ok) return { cover: raw, doubt: '', isRefused: true };
  const doubt = made.say.filter((one) => !SAM_HINTS.has(one)).join(' ');
  return made.use === 'no' || mayBeAPart(made.report) ? { cover: coverOf(made, photo), doubt, isRefused: true } : { cover: coverOf(made, photo), made, doubt, isRefused: false, ...(made.use !== 'yes' && made.report.by === 'colors' ? { isByColors: true as const } : {}) };
}
