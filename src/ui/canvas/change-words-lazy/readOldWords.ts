import { fontOptions } from '@/lib/text/changeWords/fontOptions';
import { cropAround } from '@/lib/text/changeWords/strokeMask';
import type { FontMatches, Quad4 } from '@/lib/text/changeWords/types';
import type { Document } from '@/model/Document';
import { readSeenDocumentAsync } from '@/ui/canvas/pixelOps/seenPixels';

import { CHANGE_WORDS_COPY as COPY } from './changeWordsCopy';
import { analyzeWordsInWorker, fillOldWordStrokes, rankFontsInWorker, type FilledStrokePatch } from './changeWordsWorkerHost';

interface OldWords { readonly matches: FontMatches; readonly patch: FilledStrokePatch }
interface Steps { readonly onBox?: (quad: Quad4) => void; readonly onProgress?: (fraction: number) => void }

/**
 * Reads the old words in the box, then looks for the nearest fonts and fills the old strokes at the same time.
 * Returns why it could not, and null once it is stopped.
 */
export async function readOldWords(source: Document, quad: Quad4, drawnByHand: boolean, signal: AbortSignal, { onBox, onProgress }: Steps = {}): Promise<OldWords | string | null> {
  const cropRect = cropAround(quad, { x: 0, y: 0, w: source.width, h: source.height });
  const cropPixels = await readSeenDocumentAsync(source, cropRect, signal);
  if (signal.aborted) return null;
  if (!cropPixels) return COPY.unreadable;

  const analysis = await analyzeWordsInWorker(cropPixels.data, cropRect, quad, drawnByHand, signal);
  if (signal.aborted) return null;
  if (!analysis?.style) return COPY.noLetters;
  onBox?.(analysis.style.tightQuad);

  const [matches, patch] = await Promise.all([
    rankFontsInWorker(analysis.style, fontOptions(), signal),
    fillOldWordStrokes(source, analysis.stroke, signal, onProgress),
  ]);
  if (signal.aborted) return null;
  return patch && matches ? { matches, patch } : COPY.fillFailed;
}
