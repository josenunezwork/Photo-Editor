import { useCallback } from 'react';

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { useEditorStore } from '@/state/editorStore';
import { type ShowNotification } from '@/lib/platform/notifications';

import { openFailureReason, placeBatchStoppedMessage } from './documentOpenFailure';
import type { BatchOpenFileOptions, DocumentIOActions, PlaceFilesOptions } from './documentIoContracts';
import { OPEN_BATCH_INFO_POLICY, OPEN_BATCH_NOTICE_POLICY, openBatchFailureMessage, type OpenBatchFailure } from './openImportCopy';
import { FileOpenRefusal, MemoryLimitRefusal, OpenEditRefusal } from './fileOpenRefusal';
import { beginPlacedSet, framePlaced, placedSetUndone, settlePlacedSet } from './placedSet';

/** How often, and how many times, a file asks again for a photo somebody is working on: about ten seconds in all. */
const BUSY_PHOTO_WAIT_MS = 200, BUSY_PHOTO_TRIES = 50;

/** The photo was being edited, or changed while the file was read. Nothing is wrong with the file, so it can be placed a moment later. */
const photoWasBusy = (error: unknown): boolean => error instanceof FileOpenRefusal && !(error instanceof MemoryLimitRefusal) && !error.reason;

export function usePlaceFiles(
  openFileByMode: (file: File, mode: 'place', options: BatchOpenFileOptions) => Promise<unknown>, showToast: ShowNotification,
): DocumentIOActions['placeFiles'] {
  return useCallback(async (openable: readonly File[], failures: OpenBatchFailure[], options?: PlaceFilesOptions): Promise<void> => {
    // Place as Layer with several files places each into the document that
    // was active when they were picked, side by side in one History step, and
    // never opens a tab. Refused and failed files share one notice at the end.
    const start = useEditorStore.getState().document!;
    const targetId = start.id;
    const signal = options?.signal ?? options?.join?.signal;
    // A photo still loading its full pixels refuses edits: say so once, not per file.
    const blocked = fullResolutionBlockReason(targetId);
    if (blocked) {
      showToast(blocked, 'info');
      return;
    }
    const showFrame = framePlaced();
    const join = options?.join ? { ...options.join, ...(signal ? { signal } : {}) } : undefined;
    const placedSet = openable.length > 1 || join ? beginPlacedSet(start, openable.length, join) : undefined;
    let index = 0;
    let cancelled = signal?.aborted === true;
    let editOpen = false;
    let undone = false;
    files: for (; index < openable.length && !cancelled; index += 1) {
      const file = openable[index]!;
      for (let tries = 1; ; tries += 1) {
        let busy = false;
        editOpen = false;
        if (signal?.aborted) { cancelled = true; break files; }
        // Before every try: a file that waited must not land in the photo the person went to meanwhile.
        if (useEditorStore.getState().document?.id !== targetId) break files;
        undone = placedSet !== undefined && placedSetUndone(placedSet);
        if (undone) break files;
        await openFileByMode(file, 'place', {
          placedSet,
          intoFrame: 'next',
          onCancelled: () => { cancelled = true; },
          onOpenFailure: (error) => {
            if (signal?.aborted) { cancelled = true; return; }
            busy = photoWasBusy(error);
            editOpen = error instanceof OpenEditRefusal;
            if (!busy) failures.push({ name: file.name, reason: openFailureReason(error, file.name) });
          },
        });
        if (signal?.aborted) { cancelled = true; break files; }
        if (!busy || cancelled) break;
        // An edit that was open before the first file came waits for the person, so no waiting here ends it.
        if (tries === BUSY_PHOTO_TRIES || (editOpen && index === 0 && tries === 1)) break files;
        await new Promise((resolve) => { setTimeout(resolve, BUSY_PHOTO_WAIT_MS); });
      }
    }
    if (cancelled) return;
    if (placedSet) settlePlacedSet(placedSet);
    showFrame();
    const unplaced = openable.slice(index).map((file) => file.name);
    const notice = [
      ...(failures.length > 0 ? [openBatchFailureMessage(failures)] : []),
      ...(unplaced.length > 0 ? [placeBatchStoppedMessage(unplaced, editOpen, undone)] : []),
    ].join(' ');
    if (!notice) return;
    if (undone && failures.length === 0) showToast(notice, 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    else showToast(notice, 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
  }, [openFileByMode, showToast]);
}
