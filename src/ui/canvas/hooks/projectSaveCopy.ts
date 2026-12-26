import { countNoun } from '@/lib/shell/copyFormat';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';

/**
 * True in the desktop app, where a download is saved straight into the Downloads folder with no dialog,
 * so save and export words can say where the file went. A browser owns its downloads, so the web keeps
 * its "check your downloads" wording. Tests the capability (a host offering any desktop section), never
 * the platform name.
 */
export function savesGoStraightToDownloads(host: PlatformHost = getPlatformHost()): boolean {
  return Object.entries(host).some(([section, value]) => section !== 'window' && value !== null);
}

export function projectSaveTabChangedReason(fileName: string, destination: 'on-disk' | 'downloaded'): string {
  const lead = destination === 'on-disk' ? 'Saved on disk'
    : savesGoStraightToDownloads() ? 'Saved to Downloads' : 'Requested a browser download for';
  return `${lead} “${fileName}”, but the tab changed during save. Review the editor before saving again.`;
}

/** The browser wants a fresh click before its Save dialog; the prepared file is kept for that next try. */
export function projectSaveReadyReason(fileName: string): string {
  return `“${fileName}” is ready. Save again to choose where to keep it.`;
}

/** The same, on a card that stays until the person acts; its button opens the Save dialog. */
export const PROJECT_SAVE_WAITING_COPY = {
  message: (fileName: string): string => `“${fileName}” is not saved yet. Save to choose where to keep it.`,
  save: 'Save',
} as const;

/** The person picked a name the editor would not open again, or one that belongs to another kind of file. */
export function projectSaveNameReason(fileName: string, unsaved: boolean): string {
  return `“${fileName}” does not end in ${PROJECT_FILE_EXTENSION}, so the project was not saved there. ${chosenFileState(unsaved)} Save again with a name that ends in ${PROJECT_FILE_EXTENSION}.`;
}

/** The browser empties an existing file as it is chosen, so a save that stops after that has already cost its old contents. */
function chosenFileState(unsaved: boolean): string {
  return `The file you chose may now be empty. Your work is still open${unsaved ? ' and unsaved' : ''}.`;
}

/** The chosen file could not be written. */
export function projectSaveChosenFileFailedReason(fileName: string, stage: string, unsaved: boolean): string {
  const lead = stage === 'create-writable' ? `Could not open “${fileName}” for writing.`
    : stage === 'write' ? `Could not write “${fileName}”.`
      : `Could not finish saving “${fileName}”.`;
  const next = stage === 'write' ? 'Check available disk space, then save again or choose another place.' : 'Save again, or choose another place.';
  return `${lead} ${chosenFileState(unsaved)} ${next}`;
}

/** Another open document used the file chosen for this save. */
export function projectSaveReplacedNotice(title: string, fileName: string, certain: boolean): string {
  return certain
    ? `“${title}” is unsaved again, because its file “${fileName}” was chosen for another save.`
    : `“${title}” is marked unsaved, because “${fileName}” may be its file.`;
}

/** Another save took the file before this one could be confirmed, so nobody can say what it holds now. */
export function projectSaveOvertakenReason(fileName: string, unsaved: boolean): string {
  return `“${fileName}” was replaced by another save, so it may not hold your work. Your work is still open${unsaved ? ' and unsaved' : ''}. Save again, or choose another place.`;
}

/** The opened file is no longer the one this tab last saw. The tab lets go of it, so the next Save goes elsewhere. */
export function projectSaveChangedOnDiskReason(fileName: string): string {
  return `“${fileName}” was changed outside this editor since you opened it, so it was not replaced. Your work is still open. Save again, or use Save Project As… to choose a place.`;
}

/** The finish line after Save Project File sends the file as a download. */
export function projectSaveDownloadedCopy(fileName: string): string {
  return savesGoStraightToDownloads()
    ? `Saved ${fileName} to Downloads.`
    : `Sent ${fileName} to your browser downloads — check that it arrived; the browser owns the copy.`;
}

const layersWere = (layers: number): string => `${countNoun(layers, 'layer')} ${layers === 1 ? 'was' : 'were'}`;

/** What a person reads when a file cannot keep a 16-bit photo's depth. The open photo still has it at that moment. */
export const DOCUMENT_DEPTH_COPY = {
  deviceEditsIn8Bit: 'This file holds 16 bits per channel, but this device edits in 8. Saving it here keeps 8.',
  recoveredIn8Bit: 'The recovery copy held 8 bits per channel for part of this 16-bit photo, so those layers came back in 8.',
  recoveredOn8BitDevice: 'This photo holds 16 bits per channel, but this device edits in 8, so it came back in 8.',
  depthUnusable: (layers: number): string =>
    `The 16-bit values of ${countNoun(layers, 'layer')} in this file are damaged or do not match its 8-bit pixels, so ${layersWere(layers)} opened in 8 bits.`,
  duplicateReduced: (layers: number): string =>
    `The copy was too large to keep 16 bits per channel, so ${layersWere(layers)} copied in 8 bits. The original still has 16.`,
  savedReduced: (fileName: string, layers: number): string =>
    `“${fileName}” was too large to keep 16 bits per channel, so ${layersWere(layers)} saved in 8 bits. The open photo still has 16. The document stays unsaved. Export a 16-bit TIFF to keep them.`,
};

export const SHOW_IN_FINDER_LABEL = 'Show in Finder';

/**
 * The "Show in Finder" toast action for a file just saved to Downloads, only when the host offers a
 * reveal (the desktop app); undefined on the web, so the toast carries no action. The host is asked by
 * file name only: it reveals a file it saved itself in this session, or does nothing.
 */
export function revealSavedFileAction(
  fileName: string,
  host: PlatformHost = getPlatformHost(),
): { readonly label: string; readonly run: () => void } | undefined {
  const reveal = host.files?.reveal;
  if (typeof reveal !== 'function') return undefined;
  return {
    label: SHOW_IN_FINDER_LABEL,
    run: () => { void reveal({ name: fileName }).catch(() => undefined); },
  };
}

/** Capacity refusals from the Library snapshot gate; the button name matches the dialog's confirm label. */
export const SNAPSHOT_CAPACITY_COPY = {
  offerFlattened: 'This photo is too large to save with its layers on this device. Choose Save Flattened to continue.',
  /** Read per use: the desktop app has no browser to blame. */
  storageUnavailable(host: PlatformHost = getPlatformHost()): string {
    return savesGoStraightToDownloads(host)
      ? 'Projects can’t save on this device right now. Restart the app and try again.'
      : 'Projects can’t save in this browser. Use Save Project As… to keep a file.';
  },
};

const lostMasks = (names: readonly string[]): string => names.length === 1
  ? `The mask on “${names[0]!}” was lost` : `The masks on ${countNoun(names.length, 'layer')} were lost`;

const unreadMasks = (names: readonly string[]): string => names.length === 1
  ? `The mask on “${names[0]!}” couldn’t be read` : `The masks on ${countNoun(names.length, 'layer')} couldn’t be read`;

export const MISSING_MASK_COPY = {
  noticed: (names: readonly string[]): string => `${lostMasks(names)}.`,
  older: (names: readonly string[]): string => names.length === 1 ? `${lostMasks(names)}. An earlier version was put back, so check it.`
    : `${lostMasks(names)}. Earlier versions were put back, so check them.`,
  fitted: (names: readonly string[]): string => names.length === 1 ? `The mask on “${names[0]!}” didn’t fit the canvas. It was put back in place, so check it.`
    : `The masks on ${countNoun(names.length, 'layer')} didn’t fit the canvas. They were put back in place, so check them.`,
  unreadSaved: (names: readonly string[]): string => `${unreadMasks(names)}, so the file was saved without ${names.length === 1 ? 'it. Try again, or delete the mask' : 'them. Try again, or delete the masks'}.`,
  unreadGeometry: (names: readonly string[]): string => `${unreadMasks(names)}, so nothing was changed. Try again, or delete the ${names.length === 1 ? 'mask' : 'masks'}.`,
  unreadRestored: (names: readonly string[]): string => `${unreadMasks(names)}, so ${names.length === 1 ? 'it isn’t' : 'they aren’t'} shown. The recovery copy was kept.`,
  saved: (names: readonly string[]): string => `${lostMasks(names)}, so the file was saved without ${names.length === 1 ? 'it' : 'them'}.`,
};

/** Closing waits for a save, because the chosen file may be empty until the save ends. */
export const PROJECT_SAVE_CLOSE_REASON = 'A save is still running or its Save dialog is open. Wait for the save to finish, or reload the window and recover the work.';
