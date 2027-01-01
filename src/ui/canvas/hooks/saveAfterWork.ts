import { useCallback, useRef } from 'react';

import { ensureReadWritePermission } from '@/lib/platform/fsAccess';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { hasLiveRasterGesture, hasPendingRasterCommit, liveRasterGestureSettled, useEditorStore } from '@/state/editorStore';
import { notSavedNotice } from '@/ui/canvas/keyHeldForNextPhoto';

const POLL_MS = 30;
/** Work goes on in steps: the next of several placed photos, or the change itself a frame after it was worked out. Each begins well within this. */
const AT_REST_MS = 120;
/** An edit that hangs must not keep the photo from being saved. */
const LONGEST_EDIT_MS = 60_000;

const edits = new Set<Promise<unknown>>();
let waiting: Promise<boolean> | null = null;

/** Names an edit that takes a while and is not on the canvas's own list of work, such as a resize, so that Save waits for it. */
export function countAsWork<Result>(edit: Promise<Result>): Promise<Result> {
  const end = () => { clearTimeout(timer); edits.delete(edit); };
  const timer = setTimeout(end, LONGEST_EDIT_MS);
  edits.add(edit);
  edit.then(end, end);
  return edit;
}

/** While a Save waits, its photo stays in front: the change it waits for would be lost, and with it the Save. */
export const saveIsWaiting = (): boolean => waiting !== null;

interface SavePorts {
  readonly save: () => Promise<boolean>;
  /** Applies words still being typed on the photo, as a click away does. */
  readonly applyOpenText: () => void;
  readonly canvasIsAtWork: () => boolean;
  /** The opened file this Save will write to; none for a photo of a project. */
  readonly fileToWrite: () => FileSystemFileHandle | undefined;
  readonly showSaving: (photo: Document, isSaving: boolean) => void;
  readonly say: (message: string) => void;
}

/** The photo a person means: the one on its way while the photos change, since its picture is already on screen. */
function photoInFront(): Document | null {
  const { arrivingTabId, tabs } = useDocumentTabsStore.getState();
  return arrivingTabId === null ? useEditorStore.getState().document
    : tabs.find(({ id }) => id === arrivingTabId)?.session?.document ?? null;
}

async function workEnded(isAtWork: () => boolean): Promise<void> {
  let restedMs = isAtWork() ? 0 : AT_REST_MS;
  while (restedMs < AT_REST_MS) {
    await new Promise((resolve) => { setTimeout(resolve, POLL_MS); });
    restedMs = isAtWork() ? 0 : restedMs + POLL_MS;
  }
  // Without a limit: at its limit it would take the stroke back.
  await liveRasterGestureSettled(Infinity);
  if (isAtWork()) await workEnded(isAtWork);
}

/**
 * Save asked for while the photo is still being changed: a stroke with the pointer down or not yet finished, a filter, a fill, a resize or a
 * placed photo at work, or the photo itself on its way to the front. It runs by itself once that has ended, with the
 * result in it, and the status bar says Saving until then. Asking again meanwhile is the same Save. An edit that waits
 * for the person, such as an open crop, is not work: `save` says what is in its way.
 */
export function saveAfterWork(readPorts: () => SavePorts): Promise<boolean> {
  if (waiting) return waiting;
  readPorts().applyOpenText();
  const isAtWork = () => readPorts().canvasIsAtWork() || hasPendingRasterCommit() || edits.size > 0 || useDocumentTabsStore.getState().arrivingTabId !== null;
  if (!hasLiveRasterGesture() && !isAtWork()) return readPorts().save();
  const photo = photoInFront();
  if (photo) readPorts().showSaving(photo, true);
  // The browser asks for write access only just after a press, which this wait may outlast. The save itself says when there is
  // none. A stroke is short, and a question in the middle of it would end it.
  const file = hasLiveRasterGesture() ? undefined : readPorts().fileToWrite();
  const asked = file ? ensureReadWritePermission(file).catch(() => false) : Promise.resolve(true);
  waiting = asked.then(() => workEnded(isAtWork)).then(() => {
    waiting = null;
    if (useEditorStore.getState().document?.id === photo?.id) return readPorts().save();
    // Another photo that opened meanwhile was not the one to save. One that was closed has been asked about.
    if (photo && useDocumentTabsStore.getState().tabs.some(({ session }) => session?.document?.id === photo.id)) readPorts().say(notSavedNotice(photo.name));
    return false;
  }).finally(() => { if (photo) readPorts().showSaving(photo, false); });
  return waiting;
}

export function useSaveAfterWork(ports: SavePorts): () => Promise<boolean> {
  const portsRef = useRef(ports);
  portsRef.current = ports;
  return useCallback(() => saveAfterWork(() => portsRef.current), []);
}
