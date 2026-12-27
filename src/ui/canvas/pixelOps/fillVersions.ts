import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Command } from '@/state/history';
import { commandPublishedForWitness, useEditorStore, type DocumentCommitWitness, type LayerResourceBridge } from '@/state/editorStore';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { offerOtherVersion } from '@/ui/canvas/otherVersion';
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
  readonly commit: WholeLayerPixelOpRun['commitLayerTileCommand'];
  readonly plan: (layerId: string, backupId: string, rect: FillVersions['rect'], width: number, height: number) => ReturnType<SelectionFillHistorySettlement['fallbackSyncPlan']>;
  readonly stage: (bridge: LayerResourceBridge, layerId: string) => string;
  readonly settle: (opts: Omit<SelectionFillHistorySettlement, 'isCurrent' | 'registerPendingCommit'> & { readonly documentId: string }) => Promise<void>;
}

/** The notice of a finished fill, with "Other version" beside Undo where the place was filled two ways. */
export function tellOfFill(fill: FillVersions): void {
  const { notify, message, witness, output, other } = fill;
  if (!other) showDocumentEditSuccess(notify, message, witness);
  else offerOtherVersion(notify, commandPublishedForWitness(witness), { message, lay: [() => layFill(fill, output), () => layFill(fill, other)] });
}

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
