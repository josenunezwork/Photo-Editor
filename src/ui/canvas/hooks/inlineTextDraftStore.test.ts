// @vitest-environment jsdom
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearDiagnostics, getDiagnostics } from '@/lib/platform/errorLog';
import { applyTextDraftMutation, createTextDraftSession } from '@/lib/text/textDraft';
import { remapImportedDocumentIds } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import {
  TYPED_WORDS_MAX_WAIT_MS,
  TYPED_WORDS_PAUSE_MS,
  buildStoredInlineTextDraft,
  clearActiveInlineTextDraft,
  clearInlineTextDraft,
  loadCrashDraftForRecoveredDocument,
  readStoredInlineTextDrafts,
  rememberRestoredInlineTextDraftSource,
  resetInlineTextDraftScheduler,
  scheduleInlineTextDraftSave,
  typedWordsDraftKey,
  whenInlineTextDraftStoreSettled,
} from './inlineTextDraftStore';
import type { InlineTextEditState } from './interactionTypes';
import { commitInlineTextPlacement, draftCommitRequest } from './useInlineTextBox';

beforeEach(() => {
  // Keep setImmediate real so fake-indexeddb completes transactions immediately while debounce timers stay fake.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-12-28T20:00:00.000Z'));
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  resetInlineTextDraftScheduler();
  clearDiagnostics();
  useEditorStore.setState({ hubOpen: false, resourceBridge: null });
  useEditorStore.getState().newDocument(640, 480, 'transparent');
  useEditorStore.getState().addTextLayer({ content: 'Morning', position: { x: 40, y: 50 } });
});

afterEach(() => {
  resetInlineTextDraftScheduler();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeExistingLayerDraft(extra: string) {
  const doc = useEditorStore.getState().document!;
  const layer = doc.layers.find((candidate) => candidate.text)!;
  const base = createTextDraftSession(layer.text!, { start: layer.text!.content.length, end: layer.text!.content.length, direction: 'forward' });
  const mutated = applyTextDraftMutation(base, {
    afterValue: layer.text!.content + extra,
    inputType: 'insertText',
    isComposing: false,
    selectionBefore: { start: layer.text!.content.length, end: layer.text!.content.length, direction: 'forward' },
    selectionAfter: { start: layer.text!.content.length + extra.length, end: layer.text!.content.length + extra.length, direction: 'forward' },
    splice: { start: layer.text!.content.length, end: layer.text!.content.length, insert: extra },
  });
  if (!mutated.ok) throw new Error('mutation failed');
  const session = mutated.session;
  const edit: InlineTextEditState = {
    bounds: { x: 40, y: 50, w: 120, h: 36 },
    baseContent: layer.text!.content,
    baseRevision: doc.revision,
    baseText: layer.text!,
    currentText: session.current.currentText,
    readable: null,
    documentId: doc.id,
    expectedDocument: doc,
    draft: session.current.currentText.content,
    layerId: layer.id,
    original: layer.text!.content,
    splices: session.splices,
  };
  return { doc, layer, edit, session };
}

describe('inlineTextDraftStore', () => {
  it('stores typed words after a pause and at most every 3 s during continuous typing, keyed by photo and layer', async () => {
    const { doc, layer, edit, session } = makeExistingLayerDraft(' a');
    const first = buildStoredInlineTextDraft(edit, session, doc, session.current.selection, Date.now())!;
    expect(first.key).toBe(typedWordsDraftKey(doc.id, layer.id));

    // Continuous typing every 200 ms must still flush at 3 s without starving.
    for (let step = 0; step < 15; step += 1) {
      const next = makeExistingLayerDraft(` ${step}`);
      const snap = buildStoredInlineTextDraft(next.edit, next.session, next.doc, next.session.current.selection, Date.now())!;
      scheduleInlineTextDraftSave(snap, Date.now());
      await vi.advanceTimersByTimeAsync(200);
    }
    await whenInlineTextDraftStoreSettled();
    const afterContinuous = await readStoredInlineTextDrafts(Date.now());
    expect(afterContinuous).toHaveLength(1);
    expect(afterContinuous[0]!.currentText.content).toBe('Morning 14');

    // A single edit after a pause lands in 600 ms.
    const paused = makeExistingLayerDraft(' quiet');
    scheduleInlineTextDraftSave(buildStoredInlineTextDraft(paused.edit, paused.session, paused.doc, paused.session.current.selection, Date.now())!, Date.now());
    await vi.advanceTimersByTimeAsync(TYPED_WORDS_PAUSE_MS);
    await whenInlineTextDraftStoreSettled();
    const stored = await readStoredInlineTextDrafts(Date.now());
    expect(stored[0]!.currentText.content).toBe('Morning quiet');
    expect(TYPED_WORDS_MAX_WAIT_MS).toBe(3_000);
  });

  it('reopens both existing-layer and new-layer crash drafts after Restore id remapping as uncommitted drafts, and clears on Apply/Cancel/erase', async () => {
    const { doc, edit, session } = makeExistingLayerDraft(' Light');
    scheduleInlineTextDraftSave(buildStoredInlineTextDraft(edit, session, doc, session.current.selection, Date.now())!, Date.now());
    await vi.advanceTimersByTimeAsync(TYPED_WORDS_PAUSE_MS);
    await whenInlineTextDraftStoreSettled();

    // Simulate Restore: `remapImportedDocumentIds` gives every document and layer a brand new id.
    const restored = remapImportedDocumentIds(doc).document;
    expect(restored.id).not.toBe(doc.id);
    const reopened = await loadCrashDraftForRecoveredDocument(restored);
    expect(reopened).not.toBeNull();
    expect(reopened!.edit.draft).toBe('Morning Light');
    expect(reopened!.session.past).toHaveLength(1);
    expect(reopened!.targetLayerId).toBe(restored.layers.find((candidate) => candidate.text)!.id);

    // Committing the reopened draft publishes in one History step, and one Undo removes it.
    useEditorStore.getState().setDocument(restored, { dirty: true });
    const historyBefore = useEditorStore.getState().history.undoStack.length;
    const restoredLayer = useEditorStore.getState().document!.layers.find((candidate) => candidate.id === reopened!.targetLayerId)!;
    const status = useEditorStore.getState().commitTextSplices(restoredLayer.id, draftCommitRequest(reopened!.edit, restoredLayer, reopened!.session));
    expect(status).toBe('committed');
    expect(useEditorStore.getState().document!.layers.find((candidate) => candidate.id === restoredLayer.id)!.text!.content).toBe('Morning Light');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore + 1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.find((candidate) => candidate.id === restoredLayer.id)!.text!.content).toBe('Morning');

    // Clearing the restored live draft removes both the live key and the pre-crash source key.
    rememberRestoredInlineTextDraftSource(restored.id, reopened!.edit.layerId, reopened!.sourceKey);
    await clearActiveInlineTextDraft();
    await whenInlineTextDraftStoreSettled();
    expect(await readStoredInlineTextDrafts(Date.now())).toEqual([]);

    // New-layer draft also survives id remapping and commits as one History step.
    const freshDoc = useEditorStore.getState().document!;
    const newLayer = createRasterLayer({ name: 'Text', width: freshDoc.width, height: freshDoc.height });
    const newText = { ...createTextContent(freshDoc.width, freshDoc.height), content: 'Unsaved caption', x: 20, y: 30 };
    newLayer.text = newText;
    const newSession = createTextDraftSession(newText, { start: 15, end: 15, direction: 'forward' });
    const newEdit: InlineTextEditState = {
      bounds: { x: 20, y: 30, w: 160, h: 40 },
      baseContent: '',
      baseRevision: freshDoc.revision,
      currentText: newText,
      readable: null,
      documentId: freshDoc.id,
      expectedDocument: freshDoc,
      draft: newText.content,
      layerId: newLayer.id,
      original: '',
      splices: [],
      newLayer,
    };
    scheduleInlineTextDraftSave(buildStoredInlineTextDraft(newEdit, newSession, freshDoc, newSession.current.selection, Date.now())!, Date.now());
    await vi.advanceTimersByTimeAsync(TYPED_WORDS_PAUSE_MS);
    await whenInlineTextDraftStoreSettled();

    const restoredNew = remapImportedDocumentIds(freshDoc).document;
    const reopenedNew = await loadCrashDraftForRecoveredDocument(restoredNew);
    expect(reopenedNew?.edit.newLayer).toBeDefined();
    expect(reopenedNew?.edit.draft).toBe('Unsaved caption');
    useEditorStore.getState().setDocument(restoredNew, { dirty: true });
    expect(commitInlineTextPlacement(reopenedNew!.edit, reopenedNew!.session.current.currentText)).toBe('committed');

    // Workspace erase cancels pending writes so nothing is written afterwards.
    await clearInlineTextDraft(freshDoc.id, newLayer.id);
    scheduleInlineTextDraftSave(buildStoredInlineTextDraft(newEdit, newSession, freshDoc, newSession.current.selection, Date.now())!, Date.now());
    window.dispatchEvent(new Event('gimpshop:workspace-erase'));
    await vi.advanceTimersByTimeAsync(TYPED_WORDS_MAX_WAIT_MS);
    await whenInlineTextDraftStoreSettled();
    expect(await readStoredInlineTextDrafts(Date.now())).toEqual([]);
  });

  it('never leaks typed words into error reports when IndexedDB fails', async () => {
    const secret = 'PRIVATE-DRAFT-WORDS-9941';
    const { doc, edit, session } = makeExistingLayerDraft(' ' + secret);
    const snapshot = buildStoredInlineTextDraft(edit, session, doc, session.current.selection, Date.now())!;
    vi.stubGlobal('indexedDB', {
      open: () => { throw new DOMException('Storage disabled', 'SecurityError'); },
    });
    scheduleInlineTextDraftSave(snapshot, Date.now());
    await vi.advanceTimersByTimeAsync(TYPED_WORDS_PAUSE_MS);
    await whenInlineTextDraftStoreSettled();
    expect(JSON.stringify(getDiagnostics())).not.toContain(secret);
    expect(await loadCrashDraftForRecoveredDocument(doc)).toBeNull();
  });
});
