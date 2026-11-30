import { useSyncExternalStore } from 'react';
import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

export type AskAreaToolMode = 'idle' | 'point' | 'brush';

export interface AskMarkedAreaBinding {
  readonly documentId: string;
  readonly revision: number;
  readonly width: number;
  readonly height: number;
}

export interface ActiveAskArea {
  readonly hasArea: boolean;
  readonly source: 'ask' | 'selection' | null;
  readonly featheredMask: Float32Array | null;
  /** True when the open document still carries a selection that the person detached from Ask. */
  readonly ignoredDocumentSelection: boolean;
}

export interface AskPendingAreaRequest {
  readonly key: string;
  readonly text: string;
  readonly prompt: string;
  readonly mode?: Exclude<AskAreaToolMode, 'idle'>;
  readonly pointTarget?: 'area';
}

export interface AskAreaSnapshot extends ActiveAskArea {
  readonly toolMode: AskAreaToolMode;
  readonly finding: boolean;
  readonly pendingRequest: AskPendingAreaRequest | null;
}

interface InternalAskAreaState {
  readonly entry: (AskMarkedAreaBinding & { readonly featheredMask: Float32Array }) | null;
  readonly ignoredSelection: Selection | null;
  readonly toolMode: AskAreaToolMode;
  readonly finding: boolean;
  readonly pendingRequest: AskPendingAreaRequest | null;
}

let state: InternalAskAreaState = {
  entry: null,
  ignoredSelection: null,
  toolMode: 'idle',
  finding: false,
  pendingRequest: null,
};

const listeners = new Set<() => void>();
const pendingCompleteListeners = new Set<(completed: AskPendingAreaRequest) => void>();
const featheredSelectionCache = new WeakMap<Selection, Float32Array | null>();
let engineOverlayHolders = 0;

function emit(): void {
  for (const listener of [...listeners]) listener();
}

/** Keeps the shared canvas area overlay active while an engine surface (such as the Send card) uses Ask area tools. */
export function acquireAskAreaEngineOverlay(): () => void {
  engineOverlayHolders += 1;
  if (engineOverlayHolders === 1) emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    engineOverlayHolders = Math.max(0, engineOverlayHolders - 1);
    if (engineOverlayHolders === 0) emit();
  };
}

export function useAskAreaEngineOverlayActive(): boolean {
  return useSyncExternalStore(
    subscribeAskAreaState,
    () => engineOverlayHolders > 0,
    () => false,
  );
}

export function subscribeAskAreaState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAskAreaRawState(): InternalAskAreaState {
  return state;
}

/** Installs a transient Ask-marked area bound to one exact document revision without writing History. */
export function setAskMarkedArea(binding: AskMarkedAreaBinding, featheredMask: Float32Array): void {
  if (
    binding.width <= 0
    || binding.height <= 0
    || featheredMask.length !== binding.width * binding.height
  ) {
    return;
  }
  let hasEditable = false;
  let hasProtected = false;
  for (let i = 0; i < featheredMask.length; i += 1) {
    const v = featheredMask[i]!;
    if (v > 0.001) hasEditable = true;
    if (v < 0.999) hasProtected = true;
    if (hasEditable && hasProtected) break;
  }
  if (!hasEditable) return;
  state = {
    ...state,
    entry: {
      documentId: binding.documentId,
      revision: binding.revision,
      width: binding.width,
      height: binding.height,
      featheredMask,
    },
    ignoredSelection: null,
  };
  emit();
}

/** Detaches the active area in Ask without mutating the document or adding a History command. */
export function clearAskMarkedArea(
  currentDocument: Pick<Document, 'selection'> | null = null,
): void {
  const nextIgnored = currentDocument?.selection ?? state.ignoredSelection;
  if (
    state.entry === null
    && state.ignoredSelection === nextIgnored
    && state.toolMode === 'idle'
    && !state.finding
    && state.pendingRequest === null
  ) {
    return;
  }
  state = {
    entry: null,
    ignoredSelection: nextIgnored,
    toolMode: 'idle',
    finding: false,
    pendingRequest: null,
  };
  emit();
}

export function setAskAreaToolMode(toolMode: AskAreaToolMode): void {
  const nextPending = toolMode === 'idle' ? null : state.pendingRequest;
  if (state.toolMode === toolMode && state.pendingRequest === nextPending) return;
  state = { ...state, toolMode, pendingRequest: nextPending };
  emit();
}

export function toggleAskAreaToolMode(toolMode: Exclude<AskAreaToolMode, 'idle'>): void {
  setAskAreaToolMode(state.toolMode === toolMode ? 'idle' : toolMode);
}

/** Arms a one-gesture live click or drag on the canvas for a targeted request without switching editor tools. */
export function beginAskAreaPendingRequest(request: AskPendingAreaRequest): void {
  const mode = request.mode ?? 'brush';
  if (
    state.toolMode === mode
    && state.pendingRequest?.key === request.key
    && state.pendingRequest.text === request.text
    && state.pendingRequest.prompt === request.prompt
    && state.pendingRequest.pointTarget === request.pointTarget
  ) {
    return;
  }
  state = {
    ...state,
    toolMode: mode,
    finding: false,
    pendingRequest: request,
  };
  emit();
}

export const isEngineAskAreaRequest = (key: string): boolean => key.startsWith('engine-area:');

export function cancelAskAreaPendingRequest(key?: string): void {
  if (key !== undefined && state.pendingRequest?.key !== key) return;
  if (state.toolMode === 'idle' && state.pendingRequest === null && !state.finding) return;
  state = {
    ...state,
    toolMode: 'idle',
    finding: false,
    pendingRequest: null,
  };
  emit();
}

/** Completes a gesture; when a part-targeted request was waiting, ends brush mode and notifies Ask to draft immediately. */
export function completeAskAreaMarkedGesture(
  binding: AskMarkedAreaBinding,
  featheredMask: Float32Array,
): void {
  const pending = state.pendingRequest;
  setAskMarkedArea(binding, featheredMask);
  if (!pending) return;
  const resolved = state.entry;
  if (
    !resolved
    || resolved.documentId !== binding.documentId
    || resolved.revision !== binding.revision
  ) {
    return;
  }
  state = {
    ...state,
    toolMode: 'idle',
    finding: false,
    pendingRequest: null,
  };
  emit();
  for (const listener of [...pendingCompleteListeners]) listener(pending);
}

export function subscribeAskAreaPendingRequestComplete(
  listener: (completed: AskPendingAreaRequest) => void,
): () => void {
  pendingCompleteListeners.add(listener);
  return () => {
    pendingCompleteListeners.delete(listener);
  };
}

/**
 * A one-click subject confirmation found no clean edge: keep the request waiting, switch it to Brush
 * and say so, rather than completing it with a rough disc.
 */
export function refuseAskAreaPointConfirm(prompt: string): void {
  const pending = state.pendingRequest;
  if (!pending || pending.mode !== 'point') return;
  state = { ...state, toolMode: 'brush', finding: false, pendingRequest: { ...pending, prompt, mode: 'brush' } };
  emit();
}

export function setAskAreaFinding(finding: boolean): void {
  if (state.finding === finding) return;
  state = { ...state, finding };
  emit();
}

export function resetAskAreaState(): void {
  engineOverlayHolders = 0;
  state = {
    entry: null,
    ignoredSelection: null,
    toolMode: 'idle',
    finding: false,
    pendingRequest: null,
  };
  emit();
}

function featheredFromEditorSelection(
  selection: Selection,
  width: number,
  height: number,
): Float32Array | null {
  if (
    selection.width !== width
    || selection.height !== height
    || selection.data.length !== width * height
  ) {
    return null;
  }
  if (featheredSelectionCache.has(selection)) {
    return featheredSelectionCache.get(selection) ?? null;
  }
  let hasEditable = false;
  let hasProtected = false;
  for (let i = 0; i < selection.data.length; i += 1) {
    const v = selection.data[i]!;
    if (v > 0.001) hasEditable = true;
    if (v < 0.999) hasProtected = true;
    if (hasEditable && hasProtected) break;
  }
  if (!hasEditable || !hasProtected) {
    featheredSelectionCache.set(selection, null);
    return null;
  }
  const feathered = ensureFeatheredAreaMask(selection.data, width, height, {
    alreadyFeathered: (selection.feather ?? 0) > 0,
  });
  featheredSelectionCache.set(selection, feathered);
  return feathered;
}

/**
 * Resolves the live area for Ask and the image engine: an explicit Ask-marked area for the open
 * document revision wins first, followed by a partial editor selection that was not detached.
 */
export function resolveActiveAskArea(
  document: Pick<Document, 'id' | 'revision' | 'width' | 'height' | 'selection'> | null,
  rawState: InternalAskAreaState = state,
): ActiveAskArea {
  if (!document || document.width <= 0 || document.height <= 0) {
    return {
      hasArea: false,
      source: null,
      featheredMask: null,
      ignoredDocumentSelection: false,
    };
  }
  const entry = rawState.entry;
  if (
    entry !== null
    && entry.documentId === document.id
    && entry.revision === document.revision
    && entry.width === document.width
    && entry.height === document.height
  ) {
    return {
      hasArea: true,
      source: 'ask',
      featheredMask: entry.featheredMask,
      ignoredDocumentSelection: false,
    };
  }
  const selection = document.selection;
  if (selection) {
    if (selection === rawState.ignoredSelection) {
      return {
        hasArea: false,
        source: null,
        featheredMask: null,
        ignoredDocumentSelection: true,
      };
    }
    const feathered = featheredFromEditorSelection(selection, document.width, document.height);
    if (feathered) {
      return {
        hasArea: true,
        source: 'selection',
        featheredMask: feathered,
        ignoredDocumentSelection: false,
      };
    }
  }
  return {
    hasArea: false,
    source: null,
    featheredMask: null,
    ignoredDocumentSelection: false,
  };
}

export function useActiveAskArea(
  document: Pick<Document, 'id' | 'revision' | 'width' | 'height' | 'selection'> | null,
): AskAreaSnapshot {
  const raw = useSyncExternalStore(subscribeAskAreaState, getAskAreaRawState, getAskAreaRawState);
  const resolved = resolveActiveAskArea(document, raw);
  return {
    ...resolved,
    toolMode: raw.toolMode,
    finding: raw.finding,
    pendingRequest: raw.pendingRequest,
  };
}
