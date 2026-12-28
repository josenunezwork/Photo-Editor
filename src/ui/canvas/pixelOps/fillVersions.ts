import { flushSync } from 'react-dom';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { undoableNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { Command } from '@/state/history';
import { commandPublishedForWitness, useEditorStore, type DocumentCommitWitness, type LayerResourceBridge } from '@/state/editorStore';
import { showDocumentEditSuccess, undoNotificationAction } from '@/ui/canvas/documentEditNotifications';
import { offerOtherVersion } from '@/ui/canvas/otherVersion';
import { rememberRemoval, selectRest } from './lastRemoval';
import type { RestOfThing } from './restOfThing';
import type { SelectionFillHistorySettlement } from './selectionFill';
import type { WholeLayerPixelOpRun } from './wholeLayerPixelOpRun';

export interface FillVersions {
  readonly notify: ShowNotification;
  readonly message: string;
  readonly witness: DocumentCommitWitness | null;
  readonly label: string;
  readonly documentId: string;
  readonly layerId: string;
  readonly width: number;
  readonly height: number;
  readonly rect: SelectionFillHistorySettlement['rect'];
  /** The fill that is on the photo, and the one that is not, where there is one. */
  readonly output: Uint8Array;
  readonly other: Uint8Array | null;
  /** What the mark left out of the thing in it, as in `SelectionFillOutcome`, and the same fill once more, of what is selected then. */
  readonly rest?: RestOfThing | null | undefined;
  readonly again?: () => void;
  readonly commit: WholeLayerPixelOpRun['commitLayerTileCommand'];
  readonly plan: (layerId: string, backupId: string, rect: FillVersions['rect'], width: number, height: number) => ReturnType<SelectionFillHistorySettlement['fallbackSyncPlan']>;
  readonly stage: (bridge: LayerResourceBridge, layerId: string) => string;
  readonly settle: (opts: Omit<SelectionFillHistorySettlement, 'isCurrent' | 'registerPendingCommit'> & { readonly documentId: string }) => Promise<void>;
}

/**
 * The notice of a finished fill. Where a piece of the thing still stands beside the mark, it says so and one press takes
 * that out too; else there is "Other Version" beside Undo where the place was filled two ways.
 */
export function tellOfFill(fill: FillVersions): void {
  const { again, documentId, layerId, notify, message, witness, output, other, rest } = fill, command = commandPublishedForWitness(witness);
  if (command) rememberRemoval(command, { documentId, layerId, rest });
  const { document, documentReplacementEpoch, history } = useEditorStore.getState();
  if (rest && again && command && document && history.undoStack.at(-1) === command) {
    // The canvas ends a fill when the document changes, so it has to have seen the new selection before the next one starts.
    const takeOut = (): void => { if (flushSync(() => selectRest(command, { documentId, layerId, rest }))) again(); };
    notify(PIECE_LEFT, 'success', { ...undoNotificationAction(document, documentReplacementEpoch, command), second: { label: 'Remove It Too', run: takeOut } }, undefined, undoableNotificationPolicy(document.id, command));
  } else if (!other) showDocumentEditSuccess(notify, message, witness);
  else offerOtherVersion(notify, command, { message, lay: [() => layFill(fill, output), () => layFill(fill, other)] });
}
const PIECE_LEFT = 'Filled. A piece of it is still there, just outside your selection.';

/** Lays a fill on the layer again as one step. Null, and the layer as it was, when that is no longer possible. */
async function layFill({ commit, documentId, height, label, layerId, plan, rect, settle, stage, width }: FillVersions, output: Uint8Array): Promise<Command | null> {
  const { document, resourceBridge: bridge } = useEditorStore.getState();
  if (document?.id !== documentId || !bridge?.applyImageRegion) return null;
  const backupId = stage(bridge, layerId);
  let made: Command | null = null;
  if (!bridge.applyImageRegion(layerId, 'layer', backupId, width, height, rect, output, 1, true)) { bridge.disposeBackup(backupId); return null; }
  shopReadyPort()?.markDirty();
  await settle({
    documentId, layerId, backupId, rect, width, height, bridge, fallbackSyncPlan: () => plan(layerId, backupId, rect, width, height),
    publish: (planned) => {
      if (planned.status === 'tiles') made = commandPublishedForWitness(commit(label, layerId, planned.diff));
      else { bridge.restoreLayer(backupId, layerId); shopReadyPort()?.markDirty(); }
      bridge.disposeBackup(backupId);
    },
  });
  return made;
}
