import { embeddedSourceBytes } from '@/model/EmbeddedSource';
import { LAYER_EFFECT_CACHE_BUDGET_BYTES, layerEffectCacheEntryBytes } from '@/engine/ops/layerEffectCacheBudget';
import { embeddedColorProfileRetainedBytes } from '@/lib/image/documentColorSettings';
import type { Document } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import type { EditorDocumentSession } from '@/state/editorStore';
import { documentLutAssetBytes } from '@/model/LutAsset';
import { countNoun } from '@/lib/shell/copyFormat';
import { historyRetainedBufferBytes } from '@/lib/history/historyRetainedBuffers';
import type { Selection } from '@/model/Selection';
import { decodeSelectionMask8, selectionMask8ExpectedLength, type SelectionMask8Snapshot } from '@/model/selectionMask8';

// Parked inactive-tab selections (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md, phase 2).
//
// An inactive tab keeps its exact Document object, so every identity check (savepoints, save receipts, session
// equality, rollback) keeps holding. Only that document's own `selection` property is swapped for an enumerable
// accessor backed by an 8-bit snapshot shared with the selection history endpoint: it returns the original Float32
// Selection while anything else still holds it, otherwise one decoded copy (cached weakly per snapshot, decoded once
// while held). History documents that share the tab's Selection object are parked on the same snapshot.
// Activation turns the accessor back into the plain data property it was.
interface ParkedDocumentSelection {
  readonly snapshot: SelectionMask8Snapshot;
  readonly original: WeakRef<Selection>;
  decodes: number;
  readonly writable: boolean;
}

const parkedSelections = new WeakMap<Document, ParkedDocumentSelection>();
// One decoded copy per snapshot buffer, shared by every document parked on it (the tab and the history documents a
// paint step left on the same Selection), so Undo across such a step keeps one Selection object and decodes once.
const decodedBySnapshotBuffer = new WeakMap<ArrayBufferLike, WeakRef<Selection>>();

function resolveParkedSelection(parked: ParkedDocumentSelection): Selection {
  const key = parked.snapshot.bytes.buffer;
  const held = parked.original.deref() ?? decodedBySnapshotBuffer.get(key)?.deref();
  if (held) return held;
  const decoded = decodeSelectionMask8(parked.snapshot);
  parked.decodes += 1;
  decodedBySnapshotBuffer.set(key, new WeakRef(decoded));
  return decoded;
}

/**
 * Parks `document.selection` behind the snapshot. Refuses (false) a document without a selection, an already parked
 * one, a snapshot that does not match the mask, or a frozen/accessor `selection` property.
 */
export function parkDocumentSelection(document: Document, snapshot: SelectionMask8Snapshot): boolean {
  if (parkedSelections.has(document)) return false;
  const descriptor = Object.getOwnPropertyDescriptor(document, 'selection');
  const selection = descriptor && 'value' in descriptor ? descriptor.value as Selection | null : null;
  if (!descriptor || !selection || !descriptor.configurable || !descriptor.enumerable) return false;
  if (snapshot.width !== selection.width || snapshot.height !== selection.height
    || snapshot.bytes.length !== selectionMask8ExpectedLength(snapshot)
    || selection.data.length !== snapshot.width * snapshot.height) return false;
  const parked: ParkedDocumentSelection = {
    snapshot,
    original: new WeakRef(selection),
    decodes: 0,
    writable: descriptor.writable === true,
  };
  parkedSelections.set(document, parked);
  Object.defineProperty(document, 'selection', {
    configurable: true,
    enumerable: true,
    get: () => resolveParkedSelection(parked),
    set: (value: Selection | null) => {
      parkedSelections.delete(document);
      Object.defineProperty(document, 'selection', { configurable: true, enumerable: true, writable: parked.writable, value });
    },
  });
  return true;
}

/** Turns a parked `selection` back into a plain data property (original if alive, else decoded). Idempotent. */
export function unparkDocumentSelection(document: Document): boolean {
  const parked = parkedSelections.get(document);
  if (!parked) return false;
  const selection = resolveParkedSelection(parked);
  parkedSelections.delete(document);
  Object.defineProperty(document, 'selection', {
    configurable: true, enumerable: true, writable: parked.writable, value: selection,
  });
  return true;
}

export function documentSelectionIsParked(document: Document): boolean {
  return parkedSelections.has(document);
}

/** Decodes this parked document has made so far (tests and the bench); 0 when not parked. */
export function parkedDocumentSelectionDecodes(document: Document): number {
  return parkedSelections.get(document)?.decodes ?? 0;
}

/** The selection allocation a document keeps alive, read without decoding a parked mask. */
function documentSelectionRetainedBuffer(document: Document): { buffer: ArrayBufferLike; byteLength: number } | null {
  const parked = parkedSelections.get(document);
  if (parked) return { buffer: parked.snapshot.bytes.buffer, byteLength: parked.snapshot.bytes.byteLength };
  const selection = document.selection;
  return selection ? { buffer: selection.data.buffer, byteLength: selection.data.byteLength } : null;
}

/**
 * Count cap on open document tabs.
 *
 * This is a usability fail-safe. Local paging bounds texture residency independently
 * of tab count; recovery and saved-selection inventories must still cover every tab.
 *
 * THREE CONSTANTS MOVE TOGETHER. Raising this one alone is a silent data-loss bug:
 *   - `MAX_RECOVERY_SESSION_RECORDS` (`@/lib/platform/sessionRecovery`) — tabs past it get no crash
 *     checkpoint and report "Not protected".
 *   - `MAX_SAVED_SELECTION_DOCUMENTS` (`@/model/SavedSelection`) — the eviction in
 *     `savedSelectionHistory` reserves live and replay-owned keys before admitting another.
 * `documentTabs.capCoupling.test.ts` pins the relationship. Note that
 * `MAX_SAVED_SELECTIONS_PER_DOCUMENT` is a different cap and must NOT be moved by pattern-match.
 */
export const MAX_DOCUMENT_TABS = 24;
/** Legacy edit-admission calibration; ordinary tab residency is governed by local page writes. */
export const MAX_DOCUMENT_TAB_SESSION_BYTES = 512 * 1024 * 1024;
export const MAX_DOCUMENT_TABS_SESSION_BYTES = 1024 * 1024 * 1024;

export type DocumentTabKind = 'document' | 'empty';
export type DocumentSaveDestination = 'downloaded' | 'on-disk';

export interface DocumentTabSummary {
  id: string;
  title: string;
  kind: DocumentTabKind;
  dirty: boolean;
  memoryBytes: number;
  /** Session-only label; the document and saved filename retain their original names. */
  displayTitle?: string;
  preview?: string;
  previewRevision?: number;
  width?: number;
  height?: number;
  origin?: Readonly<{ kind: 'opened-file' | 'recovered' | 'project'; name?: string }>;
}

/**
 * Present while a tab is editing the contents of a Smart Object that lives in ANOTHER tab.
 *
 * The link is stored on the child rather than the parent because the child is the thing that has to
 * know where to commit back to, and because a parent may be closed while the child is open — at
 * which point the commit has to refuse rather than write into whatever tab took its place. Every
 * field here is therefore an identity to re-verify at commit time, not a live reference.
 */
export interface SmartObjectContentsEdit {
  readonly parentTabId: string;
  /** Re-checked at commit: a tab id alone would not catch the parent being replaced. */
  readonly parentDocumentId: string;
  readonly layerId: string;
  readonly layerName: string;
  /** Session-only proof of the source opened in the child. It retains no pixel data. */
  readonly parentSourceMatches: (allowPaged?: boolean) => boolean;
}

export interface DocumentTabSession extends DocumentTabSummary {
  session: EditorDocumentSession | null;
  /** The proven destination for the exact saved object; absent means no savepoint. */
  saveDestination?: DocumentSaveDestination;
  smartObjectEdit?: SmartObjectContentsEdit;
}

export function createEmptyDocumentTab(id: string, title = 'No document'): DocumentTabSession {
  return { id, title, kind: 'empty', dirty: false, memoryBytes: 0, session: null };
}

export function documentTabTitle(documentName: string | null | undefined, savedProjectName: string | null): string {
  const normalizedDocumentName = documentName?.trim();

  if (normalizedDocumentName) {
    return normalizedDocumentName;
  }

  return savedProjectName?.trim().replace(/(?:\.gimpshop)+$/i, '') || 'Untitled';
}

/**
 * Effected-layer framebuffers the compositor's op cache retains for this
 * document. Every layer with at least one enabled effect gets one persistent
 * full-size framebuffer (raster layers at their source size, groups at document
 * size), and those entries survive a tab switch — so a session estimate that
 * omitted them under-counted exactly the documents most likely to be near the
 * gate. Clamped to the cache's own budget, which the executor now enforces.
 */
export function estimateLayerEffectCacheBytes(document: Document): number {
  let bytes = 0;

  for (const layer of document.layers) {
    if (!layer.effects.some((effect) => effect.enabled)) {
      continue;
    }

    if (layer.type === 'raster') {
      const size = layerSourceSize(layer);
      bytes += layerEffectCacheEntryBytes(size.w, size.h, true);
    } else if (layer.type === 'group') {
      bytes += layerEffectCacheEntryBytes(document.width, document.height, true);
    }
  }

  return Math.min(bytes, LAYER_EFFECT_CACHE_BUDGET_BYTES);
}

/**
 * Document-model-only share of the retained-memory estimate: float16 RGBA
 * source textures, RGBA8 masks, the float32 CPU selection (its 8-bit snapshot while an inactive tab is parked), the embedded ICC
 * profile, and the compositor's effected-layer cache units. This is the single
 * arithmetic the tab-capture gate and the byte-admission seam
 * (`src/lib/document/documentByteAdmission.ts`) both consume — never fork a
 * parallel formula. Clamps to `Number.MAX_SAFE_INTEGER` on overflow so callers
 * can treat that value as not estimable.
 *
 * `embeddedColorProfile` is counted because it is a CPU payload the document
 * owns for its whole life and the format parsers admit up to
 * `MAX_EMBEDDED_ICC_PROFILE_BYTES` (16 MiB) of it per document — 384 MiB across
 * a full tab strip that the 1 GiB session gate could not see before. It is
 * charged at its retained backing allocation rather than its view length; see
 * `embeddedColorProfileRetainedBytes`.
 */
export function estimateDocumentRetainedBytes(document: Document): number {
  let bytes = estimateLayerEffectCacheBytes(document);

  for (const layer of document.layers) {
    // Raster layers always own a source texture. Group/adjustment layers only
    // acquire a backing source texture when a mask is created, because masks
    // live in the same ResourceManager entry as their owner.
    if (layer.type !== 'raster' && !layer.hasMask) {
      continue;
    }

    const size = layerSourceSize(layer);
    const pixels = size.w * size.h;
    bytes += pixels * 8;

    if (layer.hasMask) {
      bytes += pixels * 4;
    }
  }

  // A parked inactive tab is charged its 8-bit snapshot, never decoded here.
  bytes += documentSelectionRetainedBuffer(document)?.byteLength ?? 0;
  bytes += embeddedColorProfileRetainedBytes(document.embeddedColorProfile);
  bytes += documentLutAssetBytes(document.lutAssets) + embeddedSourceBytes(document.originalEmbeddedSources);

  return Number.isSafeInteger(bytes) ? bytes : Number.MAX_SAFE_INTEGER;
}

/** Conservative retained-memory estimate: float16 RGBA source textures, RGBA8
 * masks, float32 CPU selection, the embedded ICC profile, the compositor's
 * effected-layer cache units, plus history's tracked GPU snapshots and retained
 * selection allocations, including compressed saved-selection command records.
 *
 * The live saved-selection map is deliberately NOT added here: it lives in the editor store's
 * `savedSelections` map keyed by document id, outlive the tab that made them,
 * and are bounded by their own `MAX_SAVED_SELECTION_SESSION_BYTES` aggregate in
 * `@/model/SavedSelection`. Billing them per tab would charge a payload the tab
 * does not own and would miss it entirely once the tab closes. History's own
 * compressed retention is also admitted by the separate live+replay session union. */
export function estimateDocumentSessionBytes(session: EditorDocumentSession): number {
  const document = session.document;

  if (!document) {
    return 0;
  }

  const bytes = session.history.estimatedMemoryBytes + estimateDocumentRetainedBytes(document)
    - historyBilledLiveSelectionBytes(session.history, document);

  return Number.isSafeInteger(bytes) ? Math.max(0, bytes) : Number.MAX_SAFE_INTEGER;
}

/**
 * The live selection mask is reachable from the document and, once a command
 * produced it, from that command's Redo endpoint too. History bills it in its
 * retained-buffer union and the document estimate bills it again; this is the
 * overlap to subtract when the two are summed, so one mask is charged once.
 */
export function historyBilledLiveSelectionBytes(
  history: Pick<EditorDocumentSession['history'], 'undoStack' | 'redoStack'>,
  document: Document,
): number {
  // A parked tab shares its snapshot with the compacted history endpoint: the overlap is that snapshot buffer.
  const retained = documentSelectionRetainedBuffer(document);
  if (!retained) return 0;
  return Math.min(
    retained.byteLength,
    historyRetainedBufferBytes(history.undoStack, history.redoStack, retained.buffer),
  );
}

export function documentTabsMemoryBytes(tabs: readonly DocumentTabSession[], excludingId?: string): number {
  return tabs.reduce((total, tab) => tab.id === excludingId ? total : total + tab.memoryBytes, 0);
}

export function documentTabSessionCapacityError(
  tabs: readonly DocumentTabSession[],
  sessionBytes: number,
  replacingTabId: string,
  options?: { readonly maxTabBytes?: number },
): string | null {
  if (!Number.isSafeInteger(sessionBytes) || sessionBytes < 0 || sessionBytes === Number.MAX_SAFE_INTEGER) {
    return 'The document tab has an invalid memory estimate.';
  }

  // Tab residency is backed by local pages. A fixed RAM estimate cannot say
  // whether a device can retain another document; the page write proves that.
  // `maxTabBytes` (recovery and saved-project restore) is therefore inert while
  // no byte limit is enforced here.
  void tabs;
  void replacingTabId;
  void options;
  return null;
}

export function canAddDocumentTab(tabs: readonly DocumentTabSession[]): boolean {
  return tabs.length < MAX_DOCUMENT_TABS;
}

export function documentTabLimitMessage(): string {
  return `Up to ${countNoun(MAX_DOCUMENT_TABS, 'document')} can stay open at once. Save and close a tab before opening another.`;
}

export function nextDocumentTabIdAfterClose(tabs: readonly DocumentTabSession[], closingId: string): string | null {
  const index = tabs.findIndex((tab) => tab.id === closingId);

  if (index < 0 || tabs.length <= 1) {
    return null;
  }

  return tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? null;
}

export type DocumentTabKeyboardAction =
  | { type: 'activate'; tabId: string }
  | { type: 'close'; tabId: string };

/**
 * Maps a keydown on the horizontal document tab strip to a navigation intent,
 * following the WAI-ARIA APG tabs pattern with automatic activation:
 * ArrowLeft/ArrowRight move (and activate) focus with wrap-around, Home/End
 * jump to the ends, and Delete/Backspace closes the focused tab (the roving
 * order excludes the close buttons, so this is how the keyboard closes a tab).
 * Returns `null` for keys the strip does not handle so callers can leave the
 * event's default behavior intact.
 */
export function documentTabStripKeyboardAction(
  key: string,
  activeTabId: string,
  tabIds: readonly string[],
): DocumentTabKeyboardAction | null {
  if (tabIds.length === 0) {
    return null;
  }

  const currentIndex = tabIds.indexOf(activeTabId);
  const lastIndex = tabIds.length - 1;
  const anchor = currentIndex < 0 ? 0 : currentIndex;

  switch (key) {
    case 'ArrowRight':
      return { type: 'activate', tabId: tabIds[(anchor + 1) % tabIds.length] };
    case 'ArrowLeft':
      return { type: 'activate', tabId: tabIds[(anchor - 1 + tabIds.length) % tabIds.length] };
    case 'Home':
      return { type: 'activate', tabId: tabIds[0] };
    case 'End':
      return { type: 'activate', tabId: tabIds[lastIndex] };
    case 'Delete':
    case 'Backspace':
      return currentIndex < 0 ? null : { type: 'close', tabId: tabIds[currentIndex] };
    default:
      return null;
  }
}

export function toDocumentTabSummary(tab: DocumentTabSession): DocumentTabSummary {
  const { id, title, kind, dirty, memoryBytes, displayTitle, preview, origin } = tab;
  return { id, title, kind, dirty, memoryBytes, displayTitle, preview, origin,
    width: tab.session?.document?.width, height: tab.session?.document?.height };
}

export function formatDocumentTabsMemory(tabs: readonly DocumentTabSession[]): string {
  return `${formatBytes(documentTabsMemoryBytes(tabs))} retained`;
}

/**
 * Byte formatter shared by the tab memory label and the byte-admission
 * refusal copy (`src/lib/document/documentByteAdmission.ts`), so both render sizes
 * identically. Distinct from `src/lib/dimensions.ts`'s formatter on purpose —
 * do not swap one for the other.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(0, Math.round(bytes / 1024)).toString()} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
