import { useCallback } from 'react';

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { useEditorStore } from '@/state/editorStore';
import { type ShowNotification } from '@/lib/platform/notifications';

import { openFailureReason, placeBatchStoppedMessage } from './documentOpenFailure';
import type { BatchOpenFileOptions, DocumentIOActions } from './documentIoContracts';
import { OPEN_BATCH_NOTICE_POLICY, openBatchFailureMessage, type OpenBatchFailure } from './openImportCopy';
import { beginPlacedSet, settlePlacedSet } from './placedSet';

export function usePlaceFiles(
  openFileByMode: (file: File, mode: 'place', options: BatchOpenFileOptions) => Promise<unknown>, showToast: ShowNotification,
): DocumentIOActions['placeFiles'] {
  return useCallback(async (openable: readonly File[], failures: OpenBatchFailure[]): Promise<void> => {
    // Place as Layer with several files places each into the document that
    // was active when they were picked, side by side in one History step, and
    // never opens a tab. Refused and failed files share one notice at the end.
    const start = useEditorStore.getState().document!;
    const targetId = start.id;
    // A photo still loading its full pixels refuses edits: say so once, not per file.
    const blocked = fullResolutionBlockReason(targetId);
    if (blocked) {
      showToast(blocked, 'info');
      return;
    }
    const placedSet = openable.length > 1 ? beginPlacedSet(start, openable.length) : undefined;
    let index = 0;
    let cancelled = false;
    for (; index < openable.length && !cancelled; index += 1) {
      if (useEditorStore.getState().document?.id !== targetId) break;
      const file = openable[index]!;
      await openFileByMode(file, 'place', {
        placedSet,
        intoFrame: 'next',
        onCancelled: () => { cancelled = true; },
        onOpenFailure: (error) => { failures.push({ name: file.name, reason: openFailureReason(error, file.name) }); },
      });
    }
    if (placedSet) settlePlacedSet(placedSet);
    const unplaced = cancelled ? [] : openable.slice(index).map((file) => file.name);
    const notice = [
      ...(failures.length > 0 ? [openBatchFailureMessage(failures)] : []),
      ...(unplaced.length > 0 ? [placeBatchStoppedMessage(unplaced)] : []),
    ].join(' ');
    if (notice) showToast(notice, 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
  }, [openFileByMode, showToast]);
}
