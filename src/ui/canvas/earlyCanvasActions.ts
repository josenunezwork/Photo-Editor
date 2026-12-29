import { pickDirectory, pickOpenFiles, supportsDirectoryPicker, supportsFileSystemAccess } from '@/lib/platform/fsAccess';

import type { CanvasActions } from './CanvasActionsContext';
import { OPEN_FILE_ACCEPT_TYPES, OPEN_FILE_INPUT_ACCEPT } from './hooks/openImportCopy';

/** A file from a file window; the handle is there where the browser gives one. */
export interface ChosenFile { readonly file: File; readonly handle: FileSystemFileHandle | null }

let present: CanvasActions | null = null;
let isAsked = false;
const waiting: Array<(actions: CanvasActions) => void> = [];
const askedListeners = new Set<() => void>();
const presenceListeners = new Set<() => void>();

/** The canvas registers what it can do, or null as it leaves; whatever was asked before runs now, in the order asked. */
export function publishCanvasPresence(actions: CanvasActions | null): void {
  const isNews = (present === null) !== (actions === null);
  present = actions;
  if (isNews) for (const listener of [...presenceListeners]) listener();
  if (!actions) return;
  for (const go of waiting.splice(0)) go(actions);
}

export const canvasIsHere = (): boolean => present !== null;
export function subscribeCanvasPresence(listener: () => void): () => void {
  presenceListeners.add(listener);
  return () => { presenceListeners.delete(listener); };
}

/**
 * Runs `task` in an idle moment once the canvas is here; returns a canceller. While the canvas is on its way the page only
 * looks idle: code fetched ahead of its first use would take the line and the processor from the first photo.
 */
export function atIdleAfterCanvas(task: () => void, timeout: number): () => void {
  let cancelIdle = (): void => undefined;
  const ask = (): void => {
    if (!canvasIsHere()) return;
    unsubscribe();
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(task, { timeout });
      cancelIdle = () => { window.cancelIdleCallback(idle); };
    } else {
      const timer = window.setTimeout(task, 300);
      cancelIdle = () => { window.clearTimeout(timer); };
    }
  };
  const unsubscribe = subscribeCanvasPresence(ask);
  ask();
  return () => { unsubscribe(); cancelIdle(); };
}

/** Resolves with the canvas's own actions. While its code is still on the way, the asking itself brings it. */
export function whenCanvasIsHere(): Promise<CanvasActions> {
  if (present) return Promise.resolve(present);
  return new Promise((resolve) => {
    waiting.push(resolve);
    if (isAsked) return;
    isAsked = true;
    for (const listener of [...askedListeners]) listener();
  });
}

/** True once somebody has pressed something only the canvas can do: from then on a failed load must be said. */
export const canvasIsAsked = (): boolean => isAsked;
export function subscribeCanvasAsked(listener: () => void): () => void {
  askedListeners.add(listener);
  return () => { askedListeners.delete(listener); };
}

type AnswersAtOnce<T> = T extends (...args: never[]) => infer Result
  ? unknown extends Result ? false : [Extract<Result, Promise<unknown>>] extends [never] ? ([Result] extends [void] ? false : true) : false
  : true;
/** The actions whose answer the caller reads at once, so that they cannot wait for the canvas. */
type ReadAtOnce = { [Key in keyof CanvasActions]-?: AnswersAtOnce<NonNullable<CanvasActions[Key]>> extends true ? Key : never }[keyof CanvasActions];

const nothing = (): null => null;
const no = (): false => false;

/** With no canvas there is no photo either. The compiler names a new action that needs its answer here. */
const NOTHING_OPEN: { readonly [Key in ReadAtOnce]: CanvasActions[Key] } = {
  renderPrecision: null, creativeStudioRendererGeneration: 0,
  documentTabs: [], activeDocumentTabId: '', documentTabsBusy: false, canAddDocumentTab: true, documentTabsMemoryLabel: '',
  readProjectSaveDestination: () => ({ tabId: '', documentId: null, documentEpoch: 0, kind: 'no-document', fileName: null, openedFileName: null }), readProjectSaveAttempt: nothing, deepColorExportAvailable: no,
  captureLayerPhotographicMerge: nothing, sampleMergedPixels: nothing, sampleActiveLayerPixels: nothing,
  previewLayerBlendMode: no, previewLookPreset: no, previewEffectSolo: no,
  previewTransientDocument: () => ({ code: 'unavailable' }), previewTransientResources: () => ({ code: 'unavailable' }),
  matchColorTo: { sample: () => Promise.resolve(null), keep: no },
  // Absent on a canvas without them, too, so every caller already asks first.
  canSaveCurrentDocumentInHub: undefined, copyShownPhoto: undefined, editActiveTextOnCanvas: undefined, finishInlineText: undefined,
  generalImage: undefined, hasInlineTextDraft: undefined, holdsCanvasWork: undefined, inlineTextStyle: undefined, isCanvasEditActive: undefined,
  photoLayouts: undefined, projectMethodRenderer: undefined, smallPhotoSource: undefined, startCropPreview: undefined, wearInlineTextStyle: undefined,
};

/** A file window opens only while the press still counts, so it opens now; what is chosen waits for the canvas. */
function chooseFiles(): Promise<readonly ChosenFile[] | null> {
  if (supportsFileSystemAccess()) return pickOpenFiles(OPEN_FILE_ACCEPT_TYPES);
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { accept: OPEN_FILE_INPUT_ACCEPT, multiple: true, type: 'file' });
    input.addEventListener('change', () => { resolve(Array.from(input.files ?? [], (file) => ({ file, handle: null }))); });
    input.addEventListener('cancel', () => { resolve(null); });
    input.click();
  });
}

const PRESSED_NOW: Partial<CanvasActions> = {
  openFilePicker: async () => { const choice = chooseFiles(); await (await whenCanvasIsHere()).openChosenFiles(choice); },
  openFolderPicker: async () => {
    if (!supportsDirectoryPicker()) return PRESSED_NOW.openFilePicker!();
    const choice = pickDirectory();
    await (await whenCanvasIsHere()).openChosenFolder(choice);
  },
};

const later = new Map<string, unknown>();

/**
 * What the start page and the menus hold until the canvas has arrived. Every action a person can ask for with no photo
 * open waits for the canvas and then runs there, so no press of the first second is lost.
 */
export const earlyCanvasActions: CanvasActions = new Proxy({ ...NOTHING_OPEN, ...PRESSED_NOW } as CanvasActions, {
  get: (target, name) => {
    // `then` would make an awaited value of this object wait for ever.
    if (typeof name !== 'string' || name === 'then' || Reflect.has(target, name)) return Reflect.get(target, name);
    if (!later.has(name)) {
      later.set(name, async (...args: unknown[]) => {
        const action: unknown = Reflect.get(await whenCanvasIsHere(), name);
        return typeof action === 'function' ? (action as (...given: unknown[]) => unknown)(...args) : undefined;
      });
    }
    return later.get(name);
  },
});
