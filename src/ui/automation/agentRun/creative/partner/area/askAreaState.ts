import { storeText } from '@/lib/platform/storedList';
import { useSyncExternalStore } from 'react';
import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import type { CanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { setMarkOfAsk } from '@/lib/shell/markedShare';
import type { Document } from '@/model/Document';
import { isKnownFullSelection, type Selection } from '@/model/Selection';

export type AskAreaToolMode = 'idle' | 'point' | 'brush';

/**
 * The photo's marking mode: explicit `point` or `brush` when armed, `live` while Ask is open on Move
 * (hover outlines and click-to-mark without arming a mode), or `idle` otherwise.
 */
export type AskAreaLiveMode = AskAreaToolMode | 'live';

export interface AskAreaLiveContext {
  readonly askOpen: boolean;
  readonly activeTool: string;
  readonly suppressed?: boolean;
}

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
  readonly pointTarget?: 'area' | 'grounding';
}

interface AskAreaGroundingPoint {
  readonly binding: AskMarkedAreaBinding;
  readonly point: Readonly<{ x: number; y: number }>;
}

export interface AskAreaSnapshot extends ActiveAskArea {
  readonly toolMode: AskAreaToolMode;
  readonly finding: boolean;
  readonly pendingRequest: AskPendingAreaRequest | null;
  readonly liveHoverOutlines: boolean;
}

interface InternalAskAreaState {
  /**
   * `sizeCleared` marks a record kept only so Ask can say the photo changed size: a Keep changed the photo's size, so
   * the mask is dead on the new pixels and must not draw, send, or come back on a later same-size photo.
   */
  readonly entry: (AskMarkedAreaBinding & { readonly featheredMask: Float32Array; readonly sizeCleared?: true }) | null;
  readonly ignoredSelection: Selection | null;
  readonly toolMode: AskAreaToolMode;
  readonly finding: boolean;
  readonly pendingRequest: AskPendingAreaRequest | null;
  readonly liveHoverOutlines: boolean;
  /** See `setAskAreaSetAside`. */
  readonly setAside: string | false;
}

let state: InternalAskAreaState = {
  entry: null,
  ignoredSelection: null,
  toolMode: 'idle',
  finding: false,
  pendingRequest: null,
  liveHoverOutlines: true,
  setAside: false,
};

const listeners = new Set<() => void>();
const pendingCompleteListeners = new Set<(completed: AskPendingAreaRequest, grounding?: AskAreaGroundingPoint) => void>();
const featheredSelectionCache = new WeakMap<Selection, Float32Array>();
const partialSelectionCache = new WeakMap<Selection, boolean>();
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
    setAside: false,
  };
  rememberMarkedAskArea();
  emit();
}

/** The mark each refined mask came from, so code that remembers a mark still knows it after its outline improved. */
const refinedFrom = new WeakMap<Float32Array, Float32Array>();

/** The mask a mark first landed with: itself, or for a refined outline the one it replaced. */
export function askAreaMarkRoot(mask: Float32Array | null | undefined): Float32Array | null {
  return mask ? refinedFrom.get(mask) ?? mask : null;
}

/**
 * Swaps the live mark's mask for the same mark with a better outline. Refused (false) when the mark was cleared,
 * replaced or kept since: only the very mask it was refined from, on the very revision, may change under a person.
 */
export function refineAskMarkedArea(binding: AskMarkedAreaBinding, from: Float32Array, refined: Float32Array): boolean {
  const entry = state.entry;
  if (!entry || entry.sizeCleared || entry.featheredMask !== from || entry.documentId !== binding.documentId
    || entry.revision !== binding.revision || refined.length !== from.length) return false;
  refinedFrom.set(refined, askAreaMarkRoot(from)!);
  state = { ...state, entry: { ...entry, featheredMask: refined } };
  emit();
  return true;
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
    && !state.setAside
  ) {
    return;
  }
  state = {
    ...state,
    entry: null,
    ignoredSelection: nextIgnored,
    setAside: false,
    toolMode: 'idle',
    finding: false,
    pendingRequest: null,
  };
  emit();
}

/**
 * After a Keep, moves an Ask-marked area from the photo it was marked on to the kept photo, so the next request
 * still means this area. The area is dropped (as `clearAskMarkedArea` would) when it was not on `before`. When the
 * Keep changed only the photo's size the mask no longer lines up with the pixels: it stops resolving, and the record
 * stays (flagged) so `askAreaClearedBySize` can explain it, until a new mark, another clear or an Undo of the Keep.
 */
export function rebindAskMarkedAreaAfterKeep(
  before: Pick<Document, 'id' | 'revision'> | null,
  kept: Pick<Document, 'id' | 'revision' | 'width' | 'height'> | null,
): void {
  const entry = state.entry;
  if (
    entry === null
    || before === null
    || kept === null
    || entry.documentId !== before.id
    || entry.revision !== before.revision
    || kept.id !== entry.documentId
  ) {
    clearAskMarkedArea();
    return;
  }
  const sameSize = kept.width === entry.width && kept.height === entry.height;
  state = {
    ...state,
    // A size-only mismatch keeps the record so the composer can say why the mark went; it never resolves as an area.
    entry: sameSize ? { ...entry, revision: kept.revision } : { ...entry, sizeCleared: true },
    toolMode: 'idle',
    finding: false,
    pendingRequest: null,
  };
  emit();
}

/**
 * After an Undo of a Keep, moves the Ask-marked area back onto the restored photo, but only when it is still the
 * very mask that Keep used (`mask` by identity): a mark cleared or redrawn since says the person moved on. True when
 * the area now resolves on `restored`.
 */
export function rebindAskMarkedAreaAfterUndo(
  mask: Float32Array,
  restored: Pick<Document, 'id' | 'revision' | 'width' | 'height'>,
): boolean {
  const entry = state.entry;
  if (
    entry === null
    || entry.featheredMask !== mask
    || entry.documentId !== restored.id
    || entry.width !== restored.width
    || entry.height !== restored.height
  ) {
    return false;
  }
  if (entry.revision !== restored.revision || entry.sizeCleared) {
    const { sizeCleared: _cleared, ...live } = entry;
    state = { ...state, entry: { ...live, revision: restored.revision } };
    emit();
  }
  return true;
}

/** Marks an Undo brought back, which the person did not make on the photo as it is now. */
const broughtBack = new WeakSet<Float32Array>();

/** A mark that one edit used up. */
export interface TakenAskMarkedArea {
  /** After the Undo of that edit: the mark is back, unless something was marked since. */
  readonly bringBack: (restored: Pick<Document, 'id' | 'revision'>) => void;
  /** After its Redo: gone again, if it is still this mark. */
  readonly takeAgain: (redone: Document) => void;
}

/** Clears the mark for an edit that used it up, such as the picture without the marked thing. Null: nothing was marked. */
export function takeAskMarkedArea(document: Document): TakenAskMarkedArea | null {
  const mask = resolveActiveAskArea(document).featheredMask;
  const { entry, ignoredSelection } = state;
  clearAskMarkedArea(document);
  if (mask === null) return null;
  return {
    bringBack: restored => {
      if (restored.id !== document.id || state.entry !== null && !broughtBack.has(state.entry.featheredMask)) return;
      broughtBack.add(mask);
      state = { ...state, entry: entry && { ...entry, revision: restored.revision }, ignoredSelection };
      emit();
    },
    takeAgain: redone => { if (resolveActiveAskArea(redone).featheredMask === mask) clearAskMarkedArea(redone); },
  };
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

/** Resolves the photo's active marking mode: explicit `point`/`brush`, `live` while Ask is open on Move, or `idle`. */
export function resolveAskAreaMode(toolMode: AskAreaToolMode, context: AskAreaLiveContext): AskAreaLiveMode {
  if (toolMode !== 'idle') return toolMode;
  if (context.askOpen && context.suppressed !== true && context.activeTool === 'move') return 'live';
  return 'idle';
}

export function setAskAreaLiveHoverOutlines(enabled: boolean): void {
  if (state.liveHoverOutlines === enabled) return;
  state = { ...state, liveHoverOutlines: enabled };
  emit();
}

/** Turns live hover outlines off or on without affecting clicks on the photo. */
export function toggleAskAreaLiveHoverOutlines(): void {
  setAskAreaLiveHoverOutlines(!state.liveHoverOutlines);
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
  listener: (completed: AskPendingAreaRequest, grounding?: AskAreaGroundingPoint) => void,
): () => void {
  pendingCompleteListeners.add(listener);
  return () => {
    pendingCompleteListeners.delete(listener);
  };
}

/** A grounding point seeds the existing query and does not create an editable area. */
export function completeAskAreaGroundingPoint(binding: AskMarkedAreaBinding, point: AskAreaGroundingPoint['point']): void {
  const pending = state.pendingRequest;
  if (pending?.pointTarget !== 'grounding') return;
  state = { ...state, toolMode: 'idle', finding: false, pendingRequest: null };
  emit();
  for (const listener of [...pendingCompleteListeners]) listener(pending, { binding, point });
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

/**
 * While a Send is held for a click still being found, the area that click started from resolves as no area on that photo
 * (given by its document id): the next press sends without any mark, so the route line and the photo must already show
 * that request. It is only hidden; a pick that finds nothing brings it back. Another photo keeps its own area.
 */
export function setAskAreaSetAside(setAside: string | false): void {
  if (state.setAside === setAside) return;
  state = { ...state, setAside };
  emit();
}

/** Whether an area of this photo is hidden by `setAskAreaSetAside` right now. */
export function askAreaSetAsideHides(document: Parameters<typeof resolveActiveAskArea>[0]): boolean {
  return document !== null && state.setAside === document.id && resolveActiveAskArea(document, { ...state, setAside: false }).hasArea;
}

export function resetAskAreaState(): void {
  engineOverlayHolders = 0;
  setAskAreaSurfaceFocused(false);
  state = {
    entry: null,
    ignoredSelection: null,
    toolMode: 'idle',
    finding: false,
    pendingRequest: null,
    liveHoverOutlines: true,
    setAside: false,
  };
  emit();
}

/**
 * Whether an editor selection marks part of the photo (some pixel editable, some protected). Releasing a marquee
 * or lasso re-renders every Ask surface, so this answers with two short scans instead of feathering the mask: the
 * editable search starts at the selection's bounds and wraps, and the protected search usually stops at pixel 0.
 */
function selectionMarksPartOfPhoto(selection: Selection, width: number, height: number): boolean {
  if (
    selection.width !== width
    || selection.height !== height
    || selection.data.length !== width * height
  ) {
    return false;
  }
  if (isKnownFullSelection(selection)) return false;
  const cached = partialSelectionCache.get(selection);
  if (cached !== undefined) return cached;
  const data = selection.data;
  const length = data.length;
  let hasProtected = false;
  for (let i = 0; i < length; i += 1) {
    if (data[i]! < 0.999) { hasProtected = true; break; }
  }
  let hasEditable = false;
  if (hasProtected) {
    const bounds = selection.bounds;
    const start = bounds ? Math.min(length, Math.max(0, bounds.y * width + bounds.x)) : 0;
    for (let i = start; i < length; i += 1) {
      if (data[i]! > 0.001) { hasEditable = true; break; }
    }
    for (let i = 0; i < start && !hasEditable; i += 1) {
      if (data[i]! > 0.001) hasEditable = true;
    }
  }
  const partial = hasEditable && hasProtected;
  partialSelectionCache.set(selection, partial);
  return partial;
}

/** The full-size feathered weights for a partial selection: computed on first read, then cached per selection. */
function featheredFromEditorSelection(selection: Selection, width: number, height: number): Float32Array | null {
  if (!selectionMarksPartOfPhoto(selection, width, height)) return null;
  const cached = featheredSelectionCache.get(selection);
  if (cached) return cached;
  const feathered = ensureFeatheredAreaMask(selection.data, width, height, {
    alreadyFeathered: (selection.feather ?? 0) > 0,
  });
  featheredSelectionCache.set(selection, feathered);
  return feathered;
}

/**
 * An area taken from the editor selection whose `featheredMask` is feathered only when something reads it: a
 * request's capture, the engine card or a brush stroke. Ask's panels read `hasArea` on every selection change and
 * never pay the full-size blur for it.
 */
function selectionArea(selection: Selection, width: number, height: number): ActiveAskArea {
  return Object.defineProperty(
    { hasArea: true, source: 'selection' as const, ignoredDocumentSelection: false },
    'featheredMask',
    { enumerable: true, get: () => featheredFromEditorSelection(selection, width, height) },
  ) as ActiveAskArea;
}

/** A mask at its own size, for display: a wash never needs every photo pixel. */
export interface AskAreaWashMask {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
}

const MARKED_ONCE_KEY = 'gimpshop.askArea.markedOnce';
let markedOnceThisSession = false;

/** True once the person has marked an area (remembered on this device, or for the session when storage is unavailable). */
export function hasMarkedAskAreaBefore(): boolean {
  if (markedOnceThisSession) return true;
  try {
    return globalThis.localStorage?.getItem(MARKED_ONCE_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberMarkedAskArea(): void {
  markedOnceThisSession = true;
  storeText(MARKED_ONCE_KEY, '1');
}

/** Test seam: forgets that an area was ever marked. */
export function resetMarkedAskAreaMemory(): void {
  markedOnceThisSession = false;
  storeText(MARKED_ONCE_KEY, null);
}

/** True when a mark exists for this photo but no longer lines up because the photo's size changed. */
export function askAreaClearedBySize(
  document: Pick<Document, 'id' | 'width' | 'height'> | null,
  rawState: InternalAskAreaState = state,
): boolean {
  const entry = rawState.entry;
  return document !== null
    && entry !== null
    && entry.documentId === document.id
    && (entry.width !== document.width || entry.height !== document.height);
}

export function isAskMarkedArea(area: ActiveAskArea): boolean {
  return area.source === 'ask';
}

/**
 * Resolves the live area for Ask and the image engine: an explicit Ask-marked area for the open
 * document (any revision of the same size) wins first, followed by a partial editor selection that was not detached.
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
  if (rawState.setAside === document.id) {
    return { hasArea: false, source: null, featheredMask: null, ignoredDocumentSelection: Boolean(document.selection) };
  }
  const entry = rawState.entry;
  if (
    entry !== null
    && entry.sizeCleared !== true
    && entry.documentId === document.id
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
    if (selectionMarksPartOfPhoto(selection, document.width, document.height)) {
      return selectionArea(selection, document.width, document.height);
    }
  }
  return {
    hasArea: false,
    source: null,
    featheredMask: null,
    ignoredDocumentSelection: false,
  };
}

// The selection as the person drew it: a program's change ends just there, and is feathered only where they feathered it.
setMarkOfAsk((document) => { const area = resolveActiveAskArea(document); return area.source === 'selection' ? document.selection!.data : area.featheredMask; });

/** Whether `region`, an area some request was given, is what is marked on this photo now. */
export function isActiveAskArea(
  document: Parameters<typeof resolveActiveAskArea>[0],
  { width, height, alpha8 }: Pick<CanonicalApprovedRegion, 'width' | 'height' | 'alpha8'>,
): boolean {
  if (document?.width !== width || document.height !== height) return false;
  const area = resolveActiveAskArea(document);
  const isRegion = (mask: Float32Array | null | undefined): boolean => {
    if (mask?.length !== alpha8.length) return false;
    for (let i = 0; i < alpha8.length; i += 1) if (mask[i]! > 0 !== alpha8[i]! > 0) return false;
    return true;
  };
  // Ask captures a selection with a softened edge, which makes it wider; a capture without Ask's mask takes it as it is.
  return area.source === 'selection' && isRegion(document.selection?.data) || isRegion(area.featheredMask);
}

export function useActiveAskArea(
  document: Pick<Document, 'id' | 'revision' | 'width' | 'height' | 'selection'> | null,
): AskAreaSnapshot {
  const raw = useSyncExternalStore(subscribeAskAreaState, getAskAreaRawState, getAskAreaRawState);
  const resolved = resolveActiveAskArea(document, raw);
  // Copies descriptors rather than spreading, so a selection's lazy `featheredMask` stays unread.
  return Object.defineProperties(
    {
      toolMode: raw.toolMode,
      finding: raw.finding,
      pendingRequest: raw.pendingRequest,
      liveHoverOutlines: raw.liveHoverOutlines,
    },
    Object.getOwnPropertyDescriptors(resolved),
  ) as AskAreaSnapshot;
}

let surfaceFocused = false;
const surfaceFocusListeners = new Set<() => void>();

/** The marking surface on the photo took or lost keyboard focus; the composer then says the keyboard sentence. */
export function setAskAreaSurfaceFocused(focused: boolean): void {
  if (surfaceFocused === focused) return;
  surfaceFocused = focused;
  for (const listener of [...surfaceFocusListeners]) listener();
}

function subscribeSurfaceFocus(listener: () => void): () => void {
  surfaceFocusListeners.add(listener);
  return () => surfaceFocusListeners.delete(listener);
}

export function useAskAreaSurfaceFocused(): boolean {
  return useSyncExternalStore(subscribeSurfaceFocus, () => surfaceFocused, () => false);
}
