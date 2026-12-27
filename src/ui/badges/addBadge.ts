import { chosenBadgeColors, photoBadgeColors } from '@/lib/badge/badgeColors';
import { BADGE_DESIGNS, badgeMeasure } from '@/lib/badge/badgeDesigns';
import type { Document } from '@/model/Document';
import { createTextContent } from '@/model/Layer';
import { LONGEST_LABEL } from '@/state/labelGround';
import { useEditorStore } from '@/state/editorStore';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';

import { badgeForWords, badgeHolds, badgeNeighbours, findBadgePlace, makeBadge } from './makeBadge';

export interface AddBadgeValues {
  readonly words: string;
  readonly design: string;
  readonly colors: 'photo' | 'current';
}

const PICTURE_EDGE = 256;

/** Layer ▸ Add Badge with its values given: in the calmest free place, as long as its words need. Returns why not, or null. */
export async function addBadge(document: Document, { colors: from, design: id, words }: AddBadgeValues): Promise<string | null> {
  const { backgroundColor, foregroundColor, resourceBridge, toolOptions } = useEditorStore.getState();
  const frame = { w: document.width, h: document.height }, fontFamily = toolOptions.textFontFamily;
  const chosen = BADGE_DESIGNS.find((each) => each.id === id)!;
  const text = { ...createTextContent(frame.w, frame.h), content: words, fontFamily };
  if (!badgeHolds(chosen, text, frame)) return 'These words are too long for this badge: give fewer, or the design "pill", "block" or "price-tag", which grow with their words.';
  const design = badgeForWords(chosen, text, frame)?.design ?? chosen;
  const measure = Math.min(badgeMeasure(frame), (frame.w * LONGEST_LABEL) / design.w);

  const sample = await resourceBridge?.captureCompositeSampleAsync?.(PICTURE_EDGE).catch(() => null) ?? null;
  const picture = sample && { width: sample.width, height: sample.height, data: new Uint8ClampedArray(sample.data) };
  const found = findBadgePlace(design, frame, measure, picture, badgeNeighbours(document));
  const pairs = from === 'photo' && picture ? photoBadgeColors(await pictureMainColors(picture).catch(() => []), found.under) : [];
  const state = useEditorStore.getState();
  if (state.document !== document) return 'The photo changed while the badge looked for its place. Run the command again.';
  const made = makeBadge(document, {
    ...found, colors: pairs[0] ?? chosenBadgeColors(foregroundColor, backgroundColor), design, fontFamily, measure, words: words.trim(),
  }, resourceBridge?.maxTextureSize ?? Infinity);
  if (!made) return 'This badge cannot be drawn on this photo: give another design.';
  state.addShapeWithWords(made, 'Add badge', made.text.id);
  return null;
}
