// Files the installed web app or the Mac app is opened with (Finder's Open With, Explorer, a double click). The browser
// hands them over through `window.launchQueue`; the types it offers are `file_handlers` in public/manifest.webmanifest.
// The Mac app hands over whole files, without a handle (`openLaunchedFiles`).
//
// They go to the functions File > Open calls, never to the drop handler: a photo dropped on an open document is
// placed into it, and opening a file from Finder must not change the document on screen.

import { imageImportIntent } from '@/lib/document/imageImportIntent';
import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { countNoun } from '@/lib/shell/copyFormat';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { beginHubOpeningPhoto, settleHubOpeningPhoto } from '@/ui/hub/hubOpeningPhotoStore';
import { rememberFileFromFinder } from './openFileTab';
import { OPEN_BATCH_NOTICE_POLICY } from './openImportCopy';

export type LaunchedFileActions = Pick<CanvasActions, 'openFileByMode' | 'openFileList' | 'showToast'>;

export const LAUNCH_WAIT_POLL_MS = 150;
const NAMES_SHOWN = 3;

function named(names: readonly string[]): string {
  const shown = names.slice(0, NAMES_SHOWN).map((name) => `“${name}”`).join(', ');
  return names.length > NAMES_SHOWN ? `${shown} and ${(names.length - NAMES_SHOWN).toString()} more` : shown;
}

export const LAUNCHED_FILES_COPY = {
  waiting: (names: readonly string[]) => `${names.length === 1 ? named(names) : countNoun(names.length, 'file')} will open when you close this dialog.`,
  unreadable: (names: readonly string[]) => `${named(names)} ${names.length === 1 ? 'was' : 'were'} not opened because the browser could not read ${names.length === 1 ? 'it' : 'them'}. Your open work is unchanged. Use File > Open to choose ${names.length === 1 ? 'the file' : 'the files'}.`,
} as const;

function tabsAreBusy(): boolean {
  const { busy, transitioning } = useDocumentTabsStore.getState();
  return busy || transitioning;
}

/**
 * An open that starts during another tab's load is refused, and File > Open cannot be reached behind a dialog.
 * A launch can come at either moment and the person cannot repeat it from here, so it waits instead.
 */
async function untilOpenIsPossible(names: readonly string[], showToast: LaunchedFileActions['showToast']): Promise<void> {
  let told = false;
  while (tabsAreBusy() || hasOpenModalLayer()) {
    if (!told && hasOpenModalLayer()) {
      told = true;
      showToast(LAUNCHED_FILES_COPY.waiting(names), 'info');
    }
    await new Promise<void>((resolve) => { setTimeout(resolve, LAUNCH_WAIT_POLL_MS); });
  }
}

type LaunchedFile = FileSystemFileHandle | File;

async function openLaunch(handles: readonly LaunchedFile[], readActions: () => LaunchedFileActions): Promise<void> {
  await untilOpenIsPossible(handles.map(({ name }) => name), (...args) => readActions().showToast(...args));

  const files: File[] = [];
  const readable: (FileSystemFileHandle | null)[] = [];
  const unreadable: string[] = [];
  for (const handle of handles) {
    try {
      // Read access comes with the launch once the person has allowed it. Asking again needs a click, so a
      // refusal is reported instead.
      // A picture from the clipboard is a new photo each time it is asked for.
      if (handle instanceof File && !handle.name.startsWith(`${PASTED_IMAGE_NAME}.`)) rememberFileFromFinder(handle);
      files.push(handle instanceof File ? handle : await handle.getFile());
      readable.push(handle instanceof File ? null : handle);
    } catch {
      unreadable.push(handle.name);
    }
  }

  const { openFileByMode, openFileList, showToast } = readActions();
  const [file] = files;
  try {
    if (file && handles.length === 1) {
      const editor = useEditorStore.getState();
      const openingPhoto = editor.hubOpen && imageImportIntent(editor) === 'open' ? beginHubOpeningPhoto(file) : null;
      try {
        await openFileByMode(file, 'open', { goToOpenTab: true }, readable[0] ?? undefined);
      } finally {
        settleHubOpeningPhoto(openingPhoto, !useEditorStore.getState().hubOpen);
      }
    } else if (file) {
      await openFileList(files, {}, readable);
    }
  } finally {
    // After the opens: a notice shown before a new tab appears is hidden by it.
    if (unreadable.length > 0) showToast(LAUNCHED_FILES_COPY.unreadable(unreadable), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
  }
}

let last = Promise.resolve();

/** Opens files the Mac app was asked to open, after every launch before them. */
export function openLaunchedFiles(files: readonly LaunchedFile[], readActions: () => LaunchedFileActions): void {
  if (files.length === 0) return;
  // The open functions report their own failures; a throw must not stop the launches behind it.
  last = last.then(() => openLaunch(files, readActions)).catch(() => undefined);
}

/** Takes every launch the browser is holding and every later one, one at a time. `readActions` returns the live actions. */
export function receiveLaunchedFiles(queue: LaunchQueue, readActions: () => LaunchedFileActions): void {
  queue.setConsumer(({ files = [] }) => {
    openLaunchedFiles(files.filter((handle): handle is FileSystemFileHandle => handle.kind === 'file'), readActions);
  });
}
