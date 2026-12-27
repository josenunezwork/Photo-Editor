import { shopReadyPort, type ShopReadyFinderQuestion } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { invertSelection, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { doubtNeedsMending, type CutoutDoubt, type CutoutMend } from '@/tools/paint/cutoutMend';

import { BACKGROUND_BLUR_COPY as COPY } from './backgroundBlurCopy';

export interface StaysSharp {
  readonly selection: Selection;
  readonly doubt: CutoutDoubt | null;
  /** The mending so far, so a second look goes on from it. */
  readonly mend: CutoutMend | null;
}

/** Someone who has selected the background wants the rest to stay sharp: a thing seldom fills both upper corners and half of the photo's rim. */
function isBackground({ data, height, width }: Selection): boolean {
  let rim = 0;
  for (let x = 0; x < width; x += 1) rim += data[x]! + data[(height - 1) * width + x]!;
  for (let y = 0; y < height; y += 1) rim += data[y * width]! + data[(y + 1) * width - 1]!;
  return data[0]! > 0.5 && data[width - 1]! > 0.5 && rim > width + height;
}

/** What will be soft shows faintly over this: pale on a photo of any color, and not white, which a white thing would be lost on. */
const PALE = '#ffe0e0';

/** A person shows on the photo what stays sharp. Null when they leave it. */
export function showWhatStaysSharp(from: Omit<StaysSharp, 'selection'> & { readonly selection: Selection | null }): Promise<StaysSharp | null> {
  return new Promise((resolve) => {
    void shopReadyPort()?.mend({
      found: from.selection, doubt: from.doubt, mend: from.mend, history: COPY.title, action: COPY.use, backdrop: PALE,
      accept: (selection, mend) => resolve({ selection, doubt: null, mend }), back: () => resolve(null),
    });
  });
}

/** What stays sharp by the photo's selection, or null when nothing is selected. */
export function sharpSelection(document: Document | null): Selection | null {
  const selection = document?.selection;
  return !selection?.bounds ? null : isBackground(selection) ? invertSelection(selection, selection.width, selection.height) : selection;
}

/** What is selected, or else the thing the app finds; where it cannot tell, a person shows it. Null when that was stopped, which has then been said. */
export async function findWhatStaysSharp(question?: ShopReadyFinderQuestion): Promise<StaysSharp | null> {
  const selection = sharpSelection(useEditorStore.getState().document);
  if (selection) return { selection, doubt: null, mend: null };
  const found = await shopReadyPort()?.find(question);
  if (!found) return null;
  return found.selection && !doubtNeedsMending(found.doubt) ? { selection: found.selection, doubt: found.doubt, mend: null } : showWhatStaysSharp({ ...found, mend: null });
}
