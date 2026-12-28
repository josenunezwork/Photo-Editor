import type { OpPresetNode } from '@/engine/ops/presets';
import { documentWithAdjustments } from '@/lib/effect/copiedAdjustments';
import { createId } from '@/model/Layer';
import type { CopiedAdjustment } from '@/state/adjustmentClipboardStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';

import { LEARN_FROM_PAIR_COPY as COPY, stepName } from './learnFromPairCopy';

/** The steps as copied adjustments: one adjustment layer over the photo, for this one and for those of its project. */
export const stepsAsCopied = (steps: readonly OpPresetNode[]): CopiedAdjustment[] => steps.map(({ params, type }) => ({
  node: { id: createId('adj'), type, enabled: true, params: params ?? {} }, label: stepName({ type }), bound: null,
  layer: { id: 'learn-from-pair', name: COPY.lookName, opacity: 1, blendMode: 'normal', clipToBelow: false },
}));

/** Lays the steps over the open photo in one step of History; the same steps never lie there twice. Why it was refused, or nothing. */
export function layStepsDown(steps: readonly OpPresetNode[]): string {
  flushPendingRasterCommit();
  const { commitDocumentChange, document } = useEditorStore.getState();
  if (!document) return COPY.refused;
  const laid = documentWithAdjustments(document, stepsAsCopied(steps));
  if (!laid.ok) return laid.reason === 'already' ? COPY.already : COPY.refused;
  return commitDocumentChange(COPY.step, document, laid.document) ? '' : COPY.refused;
}
