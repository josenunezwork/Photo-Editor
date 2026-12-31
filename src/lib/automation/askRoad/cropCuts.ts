/** Whether a crop goes through what the photo is about: measured before and after, for a look asks whether the wish was met, and “4:5” says nothing of a head that is gone. */
import { scaled } from '@/lib/automation/askChain/picture';
import { told } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { inPhoto, partOf } from '@/lib/automation/askLook/partOf';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** Somebody who wants only a part of a thing gets it. */
const ONLY_A_PART = /\b(?:close(?:r|ly|-?ups?)?|details?|corners?|parts?|only|just|zoom\w*|face|head ?shot|portrait|label|logo|crop (?:off|out|away|to the)|cut (?:off|out|away)|without|macro)\b/iu;
/** The copy a finder sees; from this cover on a place stands out; a piece of it counts from this share on; and what fills so much of the photo is no thing in it. */
const SEES = 1008, SOLID = 128, PIECE = 0.12, ALL = 0.92;
/** So much of its height or width may go, and so near to the photo's own edge the photo ended it already: there more may go, but at the top, where a head is, only so much. */
const NICK = 0.03, AT_EDGE = 0.012, HEAD = 0.06;
/** Light and dark lie alike to this degree: words on it, or a little more light, and it is still that part. */
const SAME_PART = 0.88;

/** The box of what stands out in a photo; null when nothing does, or all of it. */
async function subjectOf(photo: Pixels, find: (photo: Pixels) => Promise<Uint8Array | null>): Promise<Box | null> {
  const small = scaled(photo, SEES), cover = await find(small);
  if (cover?.length !== small.width * small.height) return null;
  const { components, labels } = labelComponents(Uint8Array.from(cover, (value) => Number(value >= SOLID)), small.width, small.height), most = components.reduce((sum, { pixels }) => Math.max(sum, pixels), 0), kept = new Set(components.filter(({ pixels }) => pixels >= most * PIECE).map(({ id }) => id));
  let left = small.width, top = small.height, right = 0, bottom = 0;
  labels.forEach((id, p) => { if (kept.has(id)) { const x = p % small.width, y = (p - x) / small.width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  if (right <= left || ((right - left) >= small.width * ALL && (bottom - top) >= small.height * ALL)) return null;
  const x = photo.width / small.width, y = photo.height / small.height;
  return { left: left * x, top: top * y, right: right * x, bottom: bottom * y };
}

export interface CropCut { /** For the person. */ readonly why: string; /** For whoever writes the program. */ readonly hint: string }
const listed = new Intl.ListFormat('en', { type: 'conjunction', style: 'long' });
/** What a finished picture that is a part of the photo lost of what the photo is about; null when nothing, or when that was asked for. */
export async function cropCuts(wish: string, now: Pixels, photo: Pixels, find: (photo: Pixels) => Promise<Uint8Array | null>): Promise<CropCut | null> {
  if (ONLY_A_PART.test(wish)) return null;
  const part = partOf(photo, now);
  if (!part || part.alike < SAME_PART) return null;
  const subject = await subjectOf(photo, find);
  if (!subject) return null;
  const shown = inPhoto({ left: 0, top: 0, right: now.width, bottom: now.height }, part), wide = subject.right - subject.left, high = subject.bottom - subject.top;
  const cut = ([['top', shown.top - subject.top, high, subject.top > photo.height * AT_EDGE || shown.top - subject.top > high * HEAD], ['bottom', subject.bottom - shown.bottom, high, subject.bottom < photo.height * (1 - AT_EDGE)], ['left side', shown.left - subject.left, wide, subject.left > photo.width * AT_EDGE], ['right side', subject.right - shown.right, wide, subject.right < photo.width * (1 - AT_EDGE)]] as const).filter(([, by, of, isWhole]) => isWhole && by > of * NICK);
  if (!cut.length) return null;
  const sides = listed.format(cut.map(([side]) => side)), fits = wide <= shown.right - shown.left && high <= shown.bottom - shown.top;
  return {
    why: `The crop cuts off the ${sides} of what the photo is about${fits ? ', though all of it fits into that shape' : ''}.`,
    hint: `On the small picture it lies whole in ${told(subject, photo)}. ${fits ? 'Move the crop so that this is all in it, with a little room.' : 'In that shape and size it does not fit: take the crop as large as the photo allows, or make the photo smaller in the new picture and let its ground go on at the sides (`widen` where it is even); where something must go, never the head of a person or the top of a product.'}`,
  };
}
