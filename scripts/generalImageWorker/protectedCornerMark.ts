import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { samMaskSubtract } from './samMaskCleanup';

type ProtectedProduct = 'locker' | 'mailbox' | 'product' | 'item';

const CORNER_MARK_EDIT = /\b(?:replace|swap|remove|erase|change)\b[^.!?;]{0,65}\b(?:logos?|badges?|watermarks?)\b/iu;
const CORNER_OR_BACKDROP = /\bcorner\b|\b(?:top|bottom)[- ](?:left|right)\b|\b(?:on|in) (?:the )?(?:background|backdrop)\b/iu;
const PRODUCT = '(?:the )?(lockers?|mailbox(?:es)?|products?|items?)';
const PROTECTION = new RegExp(
  `\\b(?:without (?:changing|affecting|touching) ${PRODUCT}|(?:keep(?:ing)?|leav(?:e|ing)|preserv(?:e|ing)) ${PRODUCT}(?: and (?:the rest|everything else))? (?:exactly )?(?:unchanged|intact|the same|as (?:it is|they are)))\\b`,
  'iu',
);

/** The permission to change a corner mark leaves any separately named product protected. */
export function protectedCornerMarkProduct(goal: string, directions: readonly string[]): ProtectedProduct | null {
  const instructions = [goal, ...directions].join('\n');
  if (!instructions.split(/[.!?;\n]/u).some(text => CORNER_MARK_EDIT.test(text) && CORNER_OR_BACKDROP.test(text))) return null;
  const match = PROTECTION.exec(instructions);
  const word = (match?.[1] ?? match?.[2])?.toLowerCase();
  if (word === 'mailbox' || word === 'mailboxes') return 'mailbox';
  if (word === 'locker' || word === 'lockers') return 'locker';
  if (word === 'product' || word === 'products') return 'product';
  return word === 'item' || word === 'items' ? 'item' : null;
}

export function subtractProtectedCornerMarkProduct(permission: GeneralImagePixels, productMasks: readonly Uint8Array[]): GeneralImagePixels | null {
  const { width, height } = permission;
  const rgba = decodeGeneralImagePixels(permission);
  if (!rgba || productMasks.length === 0 || productMasks.some(mask => mask.length !== width * height)) return null;
  const support = new Uint8Array(width * height);
  for (let index = 0; index < support.length; index++) support[index] = rgba[index * 4 + 3]! > 0 ? 255 : 0;
  // Protect the antialiased product outline while retaining the original soft marks outside it.
  const margin = Math.max(2, Math.min(8, Math.round(2 * Math.max(width, height) / 1000)));
  const allowed = samMaskSubtract(support, productMasks, width, height, margin);
  if (!allowed.some(alpha => alpha > 0)) return null;
  for (let index = 0; index < allowed.length; index++) {
    if (allowed[index] === 0) rgba[index * 4 + 3] = 0;
  }
  return encodeGeneralImagePixels(width, height, rgba);
}
