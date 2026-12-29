import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';
import { readableTextOf, sameReadableText, type ReadableText } from '@/lib/text/readableText';
import type { TextDraftFrame, TextDraftSession } from '@/lib/text/textDraft';
import type { TextInputSelection } from '@/lib/text/textInputSplice';
import { applyTextSplices, deriveCanonicalTextSplice, type TextSplice } from '@/lib/text/textSplice';
import { TEXT_EDGE_SHARE } from '@/lib/text/textStyleOnPhoto';
import type { Document } from '@/model/Document';
import { createRasterLayer, findLayerById, type Layer, type TextContent } from '@/model/Layer';
import type { SelectionBounds } from '@/model/Selection';

import type { InlineTextEditState } from './interactionTypes';

/** Listed in `src/lib/platform/localStores.ts`, so erasing local workspace data deletes it too. */
export const TYPED_WORDS_DB_NAME = 'gimpshop-typed-words';
const DB_VERSION = 1;
const STORE_NAME = 'drafts';

/** Typed words wait briefly for a pause so a sentence is one write instead of fifty. */
export const TYPED_WORDS_PAUSE_MS = 600;
/** Someone typing without a pause loses at most this much to a crash. */
export const TYPED_WORDS_MAX_WAIT_MS = 3_000;
/** Old records from abandoned tabs are trimmed so storage stays small. */
const MAX_STORED_DRAFTS = 32;
const MAX_DRAFT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface StoredInlineTextDocumentMatch {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Index of the edited layer in `document.layers`, or -1 for text not placed yet. */
  readonly layerIndex: number;
  readonly layerName: string;
  readonly layerCount: number;
  /** Deterministic fingerprint of name, dimensions and layer stack; survives Restore id remapping. */
  readonly photoFingerprint: string;
}

export interface StoredInlineTextDraft {
  readonly key: string;
  readonly kind: 'photo-text';
  readonly documentId: string;
  readonly layerId: string;
  readonly isNewLayer: boolean;
  /** The layer's committed text when editing opened; null for text not placed yet. */
  readonly openedText: TextContent | null;
  readonly openedReadable: ReadableText | null;
  readonly currentText: TextContent;
  readonly readable: ReadableText | null;
  readonly selection: TextInputSelection;
  readonly bounds: SelectionBounds;
  readonly splices: readonly TextSplice[];
  readonly documentMatch: StoredInlineTextDocumentMatch;
  readonly savedAt: number;
}

export interface ReopenedCrashDraft {
  readonly edit: InlineTextEditState;
  readonly session: TextDraftSession;
  readonly sourceKey: string;
  readonly targetLayerId: string | null;
}

/** Keyed by photo and layer; scoped by kind so other draft kinds could share this store without migration. */
export function typedWordsDraftKey(documentId: string, layerId: string): string {
  return `photo:${documentId}:layer:${layerId}`;
}

/** How long the next write waits when the oldest unwritten keystroke arrived at `waitingSince`. */
export function inlineTextSaveDelayMs(waitingSince: number, now = Date.now()): number {
  return Math.max(0, Math.min(TYPED_WORDS_PAUSE_MS, waitingSince + TYPED_WORDS_MAX_WAIT_MS - now));
}

function fnv1a64Hex(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

function canonicalValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalValue);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const field = (value as Record<string, unknown>)[key];
    if (field !== undefined) out[key] = canonicalValue(field);
  }
  return out;
}

/** Deep structural comparison of two `TextContent` snapshots across structured-clone boundaries. */
export function sameTextContentSnapshot(a: TextContent | null | undefined, b: TextContent | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(canonicalValue(a)) === JSON.stringify(canonicalValue(b));
}

/** Deterministic fingerprint of a photo's identity fields that `remapImportedDocumentIds` preserves verbatim. */
export function documentPhotoFingerprint(document: Pick<Document, 'name' | 'width' | 'height' | 'layers'>): string {
  const summary = {
    name: document.name,
    width: document.width,
    height: document.height,
    layers: document.layers.map((layer) => [
      layer.type,
      layer.name,
      layer.offset.x,
      layer.offset.y,
      layer.size.w,
      layer.size.h,
      layer.rotation,
      layer.opacity,
      layer.blendMode,
      layer.visible,
      layer.text
        ? [
          layer.text.content,
          layer.text.x,
          layer.text.y,
          layer.text.fontSize,
          layer.text.fontFamily,
          layer.text.color,
          layer.text.boxWidth ?? null,
          layer.text.boxHeight ?? null,
        ]
        : null,
    ]),
  };
  return fnv1a64Hex(JSON.stringify(summary));
}

function clampSelection(selection: TextInputSelection, length: number): TextInputSelection {
  const start = Math.max(0, Math.min(length, Math.trunc(selection.start)));
  const end = Math.max(0, Math.min(length, Math.trunc(selection.end)));
  const direction = selection.direction === 'backward' || selection.direction === 'forward' ? selection.direction : 'none';
  return { start: Math.min(start, end), end: Math.max(start, end), direction };
}

/** True when the open edit has typed words or style changes that would be lost in a crash. */
export function inlineTextDraftHasUnsavedChanges(edit: InlineTextEditState, session: TextDraftSession): boolean {
  const currentText = session.current.currentText;
  if (edit.newLayer) return currentText.content.length > 0;
  const openedText = edit.baseText ?? null;
  if (session.past.length > 0) return true;
  if (openedText && !sameTextContentSnapshot(currentText, openedText)) return true;
  const layer = findLayerById(edit.expectedDocument.layers, edit.layerId);
  if (layer && !sameReadableText(session.current.readable ?? null, readableTextOf(layer.styles))) return true;
  return false;
}

/** Builds a local-only, structured-clonable draft snapshot ready for IndexedDB. */
export function buildStoredInlineTextDraft(
  edit: InlineTextEditState,
  session: TextDraftSession,
  document: Document,
  selection: TextInputSelection,
  now = Date.now(),
): StoredInlineTextDraft | null {
  if (!inlineTextDraftHasUnsavedChanges(edit, session)) return null;
  const isNewLayer = Boolean(edit.newLayer);
  const layerIndex = isNewLayer ? -1 : document.layers.findIndex((candidate) => candidate.id === edit.layerId);
  const layer = layerIndex >= 0 ? document.layers[layerIndex] : null;
  if (!isNewLayer && !layer?.text) return null;
  const openedText = isNewLayer ? null : (edit.baseText ?? layer?.text ?? null);
  const openedReadable = isNewLayer ? null : (layer ? readableTextOf(layer.styles) : null);
  const currentText = session.current.currentText;
  const splices = session.splices.slice(0, session.current.spliceCount);
  return {
    key: typedWordsDraftKey(edit.documentId, edit.layerId),
    kind: 'photo-text',
    documentId: edit.documentId,
    layerId: edit.layerId,
    isNewLayer,
    openedText,
    openedReadable,
    currentText,
    readable: session.current.readable ?? null,
    selection: clampSelection(selection, currentText.content.length),
    bounds: { ...edit.bounds },
    splices: splices.map((splice) => ({ start: splice.start, end: splice.end, insert: splice.insert })),
    documentMatch: {
      name: document.name,
      width: document.width,
      height: document.height,
      layerIndex,
      layerName: isNewLayer ? 'Text' : (layer?.name ?? 'Text'),
      layerCount: document.layers.length,
      photoFingerprint: documentPhotoFingerprint(document),
    },
    savedAt: now,
  };
}

const draftDb = createIndexedDbEnvelope({
  databaseName: TYPED_WORDS_DB_NAME,
  version: DB_VERSION,
  upgrade: (db) => {
    if (!db.objectStoreNames.contains(STORE_NAME)) {
      db.createObjectStore(STORE_NAME, { keyPath: 'key' });
    }
  },
  messages: {
    unavailable: 'Typed words storage is unavailable.',
    openFailed: 'Could not open typed words storage.',
    blocked: 'Typed words storage is blocked.',
    timeout: 'Typed words storage timed out.',
    transactionAborted: 'Typed words storage transaction aborted.',
    transactionFailed: 'Typed words storage transaction failed.',
  },
});

function isStoredInlineTextDraft(value: unknown): value is StoredInlineTextDraft {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<StoredInlineTextDraft>;
  return typeof candidate.key === 'string'
    && candidate.kind === 'photo-text'
    && typeof candidate.documentId === 'string'
    && typeof candidate.layerId === 'string'
    && typeof candidate.isNewLayer === 'boolean'
    && typeof candidate.savedAt === 'number'
    && Boolean(candidate.currentText && typeof candidate.currentText.content === 'string')
    && Boolean(candidate.documentMatch && typeof candidate.documentMatch.photoFingerprint === 'string')
    && Boolean(candidate.selection && typeof candidate.selection.start === 'number' && typeof candidate.selection.end === 'number')
    && Boolean(candidate.bounds && typeof candidate.bounds.x === 'number')
    && Array.isArray(candidate.splices);
}

/** Writes one draft and trims expired/overflow records. Never leaks user words in thrown errors. */
export async function putStoredInlineTextDraft(draft: StoredInlineTextDraft, replaceKey?: string): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false;
  try {
    await draftDb.transact(STORE_NAME, 'readwrite', async (tx) => {
      const store = tx.objectStore(STORE_NAME);
      if (replaceKey && replaceKey !== draft.key) {
        await idbRequestResult(store.delete(replaceKey), 'Delete superseded typed words draft failed.');
      }
      await idbRequestResult(store.put(draft), 'Save typed words draft failed.');
      const all = await idbRequestResult(store.getAll(), 'Read typed words drafts failed.');
      const valid = all.filter(isStoredInlineTextDraft).sort((a, b) => b.savedAt - a.savedAt);
      const cutoff = draft.savedAt - MAX_DRAFT_AGE_MS;
      for (let index = 0; index < valid.length; index += 1) {
        const entry = valid[index]!;
        if (entry.key !== draft.key && (index >= MAX_STORED_DRAFTS || entry.savedAt < cutoff)) {
          await idbRequestResult(store.delete(entry.key), 'Prune typed words draft failed.');
        }
      }
    });
    return true;
  } catch {
    // Storage failures never block typing and never surface draft words in diagnostics.
    return false;
  }
}

/** Deletes one draft key if present. Silent when IndexedDB is unavailable or already erased. */
export async function deleteStoredInlineTextDraft(key: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    await draftDb.transact(STORE_NAME, 'readwrite', async (tx) => {
      await idbRequestResult(tx.objectStore(STORE_NAME).delete(key), 'Delete typed words draft failed.');
    });
  } catch {
    // Best-effort cleanup; never throws user words or blocks Apply/Cancel.
  }
}

/** Reads all valid stored drafts, newest first. Returns empty array if storage is unavailable or empty. */
export async function readStoredInlineTextDrafts(now = Date.now()): Promise<StoredInlineTextDraft[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const raw = await draftDb.transact(STORE_NAME, 'readonly', (tx) =>
      idbRequestResult(tx.objectStore(STORE_NAME).getAll(), 'Read typed words drafts failed.'));
    const cutoff = now - MAX_DRAFT_AGE_MS;
    return raw
      .filter(isStoredInlineTextDraft)
      .filter((entry) => entry.savedAt >= cutoff)
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

/** Finds the newest stored draft matching a restored document and returns the layer it attaches to (or null for a new layer). */
export function matchStoredDraftForDocument(
  document: Document,
  drafts: readonly StoredInlineTextDraft[],
): { readonly draft: StoredInlineTextDraft; readonly layer: Layer | null } | null {
  const ordered = [...drafts].sort((a, b) => b.savedAt - a.savedAt);

  // Pass 1: exact document id (when ids did not remap).
  for (const draft of ordered) {
    if (draft.documentId !== document.id) continue;
    if (draft.isNewLayer) {
      if (document.width === draft.documentMatch.width && document.height === draft.documentMatch.height) {
        return { draft, layer: null };
      }
      continue;
    }
    const layer = findLayerById(document.layers, draft.layerId);
    if (layer?.text && !layer.locked && sameTextContentSnapshot(layer.text, draft.openedText)) {
      return { draft, layer };
    }
  }

  // Pass 2: exact photo fingerprint (the normal Restore path after `remapImportedDocumentIds`).
  const fingerprint = documentPhotoFingerprint(document);
  for (const draft of ordered) {
    if (draft.documentMatch.photoFingerprint !== fingerprint) continue;
    if (draft.isNewLayer) {
      if (document.width === draft.documentMatch.width && document.height === draft.documentMatch.height) {
        return { draft, layer: null };
      }
      continue;
    }
    const candidate = draft.documentMatch.layerIndex >= 0 ? document.layers[draft.documentMatch.layerIndex] : undefined;
    if (candidate?.text && !candidate.locked && sameTextContentSnapshot(candidate.text, draft.openedText)) {
      return { draft, layer: candidate };
    }
  }

  // Pass 3: existing text layer when the recovery copy is slightly older than an unrelated edit on the same photo.
  for (const draft of ordered) {
    if (draft.isNewLayer) continue;
    if (
      draft.documentMatch.name !== document.name
      || draft.documentMatch.width !== document.width
      || draft.documentMatch.height !== document.height
    ) continue;
    const matches = document.layers.filter((layer) =>
      layer.text !== undefined
      && !layer.locked
      && layer.name === draft.documentMatch.layerName
      && sameTextContentSnapshot(layer.text, draft.openedText));
    if (matches.length === 1) {
      return { draft, layer: matches[0]! };
    }
  }

  return null;
}

function replayableSplices(openedText: TextContent, currentText: TextContent, stored: readonly TextSplice[]): readonly TextSplice[] {
  const replayed = applyTextSplices(openedText, stored);
  if (replayed.ok && replayed.text.content === currentText.content) return stored;
  if (openedText.content === currentText.content) return [];
  return [deriveCanonicalTextSplice(openedText.content, currentText.content)];
}

/** Rebuilds the open draft edit and session for a restored photo without changing the document or History. */
export function buildReopenedCrashDraft(
  document: Document,
  draft: StoredInlineTextDraft,
  targetLayer: Layer | null,
): ReopenedCrashDraft | null {
  const selection = clampSelection(draft.selection, draft.currentText.content.length);

  if (draft.isNewLayer) {
    if (document.width !== draft.documentMatch.width || document.height !== draft.documentMatch.height) return null;
    const newLayer = createRasterLayer({ name: 'Text', width: document.width, height: document.height });
    newLayer.text = draft.currentText;
    const emptyText: TextContent = { ...draft.currentText, content: '', runs: undefined };
    const baseFrame: TextDraftFrame = {
      currentText: emptyText,
      readable: draft.readable,
      selection: { start: 0, end: 0, direction: 'forward' },
      spliceCount: 0,
    };
    const currentFrame: TextDraftFrame = {
      currentText: draft.currentText,
      readable: draft.readable,
      selection,
      spliceCount: 0,
    };
    const edge = Math.round(Math.min(document.width, document.height) * TEXT_EDGE_SHARE);
    const session: TextDraftSession = {
      composition: null,
      current: currentFrame,
      edges: { left: edge, top: edge, right: document.width - edge, bottom: document.height - edge },
      future: [],
      past: [baseFrame],
      splices: [],
    };
    const edit: InlineTextEditState = {
      bounds: { ...draft.bounds },
      baseContent: '',
      baseRevision: document.revision,
      currentText: draft.currentText,
      readable: draft.readable,
      documentId: document.id,
      expectedDocument: document,
      draft: draft.currentText.content,
      layerId: newLayer.id,
      original: '',
      splices: [],
      initialSelection: selection,
      newLayer,
    };
    return { edit, session, sourceKey: draft.key, targetLayerId: null };
  }

  if (!targetLayer?.text || targetLayer.locked) return null;
  const splices = replayableSplices(targetLayer.text, draft.currentText, draft.splices);
  const baseReadable = readableTextOf(targetLayer.styles);
  const baseFrame: TextDraftFrame = {
    currentText: targetLayer.text,
    readable: baseReadable,
    selection: { start: 0, end: targetLayer.text.content.length, direction: 'forward' },
    spliceCount: 0,
  };
  const currentFrame: TextDraftFrame = {
    currentText: draft.currentText,
    readable: draft.readable,
    selection,
    spliceCount: splices.length,
  };
  const session: TextDraftSession = {
    composition: null,
    current: currentFrame,
    future: [],
    past: [baseFrame],
    splices,
  };
  const edit: InlineTextEditState = {
    bounds: { ...draft.bounds },
    baseContent: targetLayer.text.content,
    baseRevision: document.revision,
    baseText: targetLayer.text,
    currentText: draft.currentText,
    readable: draft.readable,
    documentId: document.id,
    expectedDocument: document,
    draft: draft.currentText.content,
    layerId: targetLayer.id,
    original: targetLayer.text.content,
    splices,
    initialSelection: selection,
  };
  return { edit, session, sourceKey: draft.key, targetLayerId: targetLayer.id };
}

// ── Single-writer debounced scheduler ────────────────────────────────────────

interface PendingEntry {
  draft: StoredInlineTextDraft | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** Timestamp of the oldest keystroke not yet handed to IndexedDB. */
  waitingSince: number | null;
  /** Incremented only on clear/erase so continuous typing never skips a due 3 s checkpoint. */
  clearEpoch: number;
  /** Incremented on every flush so an older queued write can yield to a newer queued flush. */
  flushEpoch: number;
  /** Original key from before Restore, deleted when superseded or closed. */
  restoredSourceKey: string | null;
}

const entries = new Map<string, PendingEntry>();
let activeLiveKey: string | null = null;
let eraseGeneration = 0;
let mutationQueue: Promise<void> = Promise.resolve();
let lifecycleWired = false;

function entryFor(key: string): PendingEntry {
  let entry = entries.get(key);
  if (!entry) {
    entry = { draft: null, timer: null, waitingSince: null, clearEpoch: 0, flushEpoch: 0, restoredSourceKey: null };
    entries.set(key, entry);
  }
  return entry;
}

function clearTimer(entry: PendingEntry): void {
  if (entry.timer !== null) {
    globalThis.clearTimeout(entry.timer);
    entry.timer = null;
  }
}

function enqueueMutation(work: () => Promise<void>): Promise<void> {
  const next = mutationQueue.then(work, work);
  mutationQueue = next.catch(() => undefined);
  return next;
}

function onWorkspaceErase(): void {
  eraseGeneration += 1;
  activeLiveKey = null;
  for (const entry of entries.values()) {
    clearTimer(entry);
    entry.draft = null;
    entry.waitingSince = null;
    entry.restoredSourceKey = null;
    entry.clearEpoch += 1;
  }
  entries.clear();
}

function flushAllPending(): void {
  for (const [key, entry] of [...entries]) {
    if (entry.draft !== null) {
      void flushScheduledInlineTextDraft(key);
    }
  }
}

function onVisibilityChange(): void {
  if (globalThis.document?.visibilityState === 'hidden') {
    flushAllPending();
  }
}

function ensureLifecycleListeners(): void {
  if (lifecycleWired || typeof window === 'undefined') return;
  lifecycleWired = true;
  window.addEventListener('gimpshop:workspace-erase', onWorkspaceErase);
  window.addEventListener('pagehide', flushAllPending);
  globalThis.document?.addEventListener('visibilitychange', onVisibilityChange);
}

/** Links a reopened crash draft's live key to its pre-crash storage key so Apply, Cancel or the next write cleans up both. */
export function rememberRestoredInlineTextDraftSource(documentId: string, layerId: string, sourceKey: string): void {
  ensureLifecycleListeners();
  const key = typedWordsDraftKey(documentId, layerId);
  const entry = entryFor(key);
  entry.restoredSourceKey = sourceKey;
  activeLiveKey = key;
}

/** Schedules persistence of an active draft: 600 ms after a pause, and at most 3 s while typing continuously. */
export function scheduleInlineTextDraftSave(draft: StoredInlineTextDraft, now = Date.now()): void {
  ensureLifecycleListeners();
  const key = draft.key;
  activeLiveKey = key;
  const entry = entryFor(key);
  entry.draft = draft;
  entry.waitingSince ??= now;
  clearTimer(entry);
  const delay = inlineTextSaveDelayMs(entry.waitingSince, now);
  entry.timer = globalThis.setTimeout(() => {
    entry.timer = null;
    void flushScheduledInlineTextDraft(key);
  }, delay);
}

/** Hands the latest queued snapshot for `key` to IndexedDB immediately. */
export function flushScheduledInlineTextDraft(key: string): Promise<void> {
  const entry = entries.get(key);
  if (!entry || entry.draft === null) return Promise.resolve();
  clearTimer(entry);
  const submitted = entry.draft;
  const submittedClearEpoch = entry.clearEpoch;
  entry.flushEpoch += 1;
  const submittedFlushEpoch = entry.flushEpoch;
  const generation = eraseGeneration;
  const replaceKey = entry.restoredSourceKey ?? undefined;
  entry.draft = null;
  entry.waitingSince = null;
  return enqueueMutation(async () => {
    if (generation !== eraseGeneration) return;
    const live = entries.get(key);
    // A clear (Apply/Cancel) or a newer queued flush owns storage now.
    if (!live || live.clearEpoch !== submittedClearEpoch || live.flushEpoch !== submittedFlushEpoch) return;
    const saved = await putStoredInlineTextDraft(submitted, replaceKey);
    if (saved && live.restoredSourceKey === replaceKey) {
      live.restoredSourceKey = null;
    }
  });
}

/** Cancels any pending write and deletes the draft (and any pre-crash source key) from IndexedDB. */
export function clearInlineTextDraft(documentId: string, layerId: string): Promise<void> {
  ensureLifecycleListeners();
  const key = typedWordsDraftKey(documentId, layerId);
  return clearInlineTextDraftByKey(key);
}

/** Clears whichever inline text draft was last active, used synchronously on Apply/Cancel (`leave`). */
export function clearActiveInlineTextDraft(): Promise<void> {
  if (!activeLiveKey) return Promise.resolve();
  const key = activeLiveKey;
  activeLiveKey = null;
  return clearInlineTextDraftByKey(key);
}

function clearInlineTextDraftByKey(key: string): Promise<void> {
  if (activeLiveKey === key) activeLiveKey = null;
  const entry = entryFor(key);
  clearTimer(entry);
  entry.draft = null;
  entry.waitingSince = null;
  entry.clearEpoch += 1;
  const sourceKey = entry.restoredSourceKey;
  entry.restoredSourceKey = null;
  const generation = eraseGeneration;
  return enqueueMutation(async () => {
    if (generation !== eraseGeneration) return;
    await deleteStoredInlineTextDraft(key);
    if (sourceKey && sourceKey !== key) {
      await deleteStoredInlineTextDraft(sourceKey);
    }
    const current = entries.get(key);
    if (current && current.draft === null && current.timer === null && current.restoredSourceKey === null) {
      entries.delete(key);
    }
  });
}

/** Finds and builds the reopened draft for a restored document from IndexedDB, or null when none matches. */
export async function loadCrashDraftForRecoveredDocument(document: Document): Promise<ReopenedCrashDraft | null> {
  ensureLifecycleListeners();
  const drafts = await readStoredInlineTextDrafts();
  if (drafts.length === 0) return null;
  const matched = matchStoredDraftForDocument(document, drafts);
  if (!matched) return null;
  return buildReopenedCrashDraft(document, matched.draft, matched.layer);
}

/** Waits until all queued IndexedDB writes and deletes have settled. */
export function whenInlineTextDraftStoreSettled(): Promise<void> {
  return mutationQueue;
}

/** Resets in-memory scheduler state between tests. */
export function resetInlineTextDraftScheduler(): void {
  for (const entry of entries.values()) clearTimer(entry);
  entries.clear();
  activeLiveKey = null;
  eraseGeneration += 1;
  mutationQueue = Promise.resolve();
}
