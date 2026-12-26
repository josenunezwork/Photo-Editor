import { attachHistoryRecordedWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { CanvasSizeRequest } from '@/lib/document/canvasFrame';
import type { Document } from '@/model/Document';
import { commandPublishedForWitness, useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { refreshMaskTokens } from '@/state/maskOrigins';

/** Notes on the History step of a new canvas what the person asked for, so that a recording asks the same of a photo of another size. */
export function noteCanvasSizeAsked(committed: DocumentCommitWitness, { anchor, asked, height, width }: CanvasSizeRequest, before: Document | null): void {
  const { document: after, resourceBridge } = useEditorStore.getState();
  const command = commandPublishedForWitness(committed);
  if (!asked || !command || !before || !after) return;
  attachHistoryRecordedWitnessV1(command, { kind: 'resize-canvas', width, height, anchor, asked, of: { width: before.width, height: before.height } }, before, after);
  // The masks were stamped once more after the step was published; the next step is not what wrote them.
  refreshMaskTokens(after, resourceBridge);
}
