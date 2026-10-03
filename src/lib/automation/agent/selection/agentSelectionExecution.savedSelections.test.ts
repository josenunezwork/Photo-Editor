import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentManageSelectionV1 } from './agentSelectionExecution';

/**
 * IMP18-E: `load-saved-selection` is a real document mutation — revision bump,
 * History entry, working undo — so it rides the same exact-execution path as the
 * rest of the algebra. What it must never do is widen the receipt.
 */

function fixture(revision = 8) {
  const document = createDocument({ height: 3, id: 'private-document', name: 'Private', width: 4 });
  document.revision = revision;
  return document;
}

function binding(document: ReturnType<typeof fixture>) {
  return { documentId: document.id, revision: document.revision };
}

function gate() {
  return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'saved-selection-test' });
}

function mask(...values: number[]) {
  return createSelectionFromMask(4, 3, new Float32Array(values));
}

/** Parks one entry in the current document's slot 1 and clears the live selection. */
function parkOneSelection(document: ReturnType<typeof fixture>) {
  document.selection = mask(0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0);
  useEditorStore.getState().setDocument(document);
  expect(useEditorStore.getState().saveActiveSelection()).toBe('saved');
  // Slot 1 occupied, slots 2…8 empty — the precondition every case below reads.
  expect(useEditorStore.getState().savedSelectionsForDocument(document.id)).toHaveLength(1);
  const parked = { ...useEditorStore.getState().document!, revision: 8, selection: null };
  const records = useEditorStore.getState().savedSelectionsForDocument(document.id);
  const transitionToken = useEditorStore.getState().acquireDocumentTransition();
  try { useEditorStore.getState().setDocument(parked, { initialSavedSelections: records, transitionToken }); }
  finally { useEditorStore.getState().releaseDocumentTransition(transitionToken); }
  return parked;
}

beforeEach(() => {
  // The parking lot is keyed by document id and survives `setDocument(null)`,
  // and every case here reuses one id — so without this reset the entries pile
  // up and slots the case believes are empty are genuinely occupied by the
  // previous case's save.
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
});

describe('agent load-saved-selection execution', () => {
  it('commits slot 1 with an undoable revision bump', async () => {
    const document = parkOneSelection(fixture());
    const outcome = await executeAgentManageSelectionV1(
      binding(document),
      { operation: 'load-saved-selection', slot: 1 },
      { expectedDocument: document, gate: gate() },
    );

    expect(outcome.code).toBe('committed');
    expect(useEditorStore.getState().document?.selection?.bounds).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Manage Agent Selection');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.selection).toBeNull();
  });

  it('keeps the receipt to its five redacted fields', async () => {
    const document = parkOneSelection(fixture());
    const outcome = await executeAgentManageSelectionV1(
      binding(document),
      { operation: 'load-saved-selection', slot: 1 },
      { expectedDocument: document, gate: gate() },
    );

    expect(outcome.receipt && Object.keys(outcome.receipt).sort()).toEqual([
      'hasBounds', 'hasSelection', 'operation', 'revisionAfter', 'revisionBefore',
    ]);
    // No slot, no name, no id, no bounds, no mask bytes.
    expect(JSON.stringify(outcome)).not.toMatch(/private|documentId|slot|"name"|"data"|"mask"|"x"|"y"/i);
  });

  it('refuses an empty slot from a closed code rather than guessing', async () => {
    const document = parkOneSelection(fixture());

    for (const slot of [2, 8]) {
      const outcome = await executeAgentManageSelectionV1(
        binding(document),
        { operation: 'load-saved-selection', slot },
        { expectedDocument: document, gate: gate() },
      );

      expect(outcome.code).toBe('saved-selection-empty-slot');
      expect(outcome.receipt).toBeUndefined();
    }

    expect(useEditorStore.getState().document?.selection).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a malformed call, a stale binding, and an over-budget document', async () => {
    const document = parkOneSelection(fixture());

    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'load-saved-selection' }, { gate: gate() })).code)
      .toBe('invalid-selection');
    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'load-saved-selection', slot: 0 }, { gate: gate() })).code)
      .toBe('invalid-selection');
    expect((await executeAgentManageSelectionV1({ ...binding(document), revision: 7 }, { operation: 'load-saved-selection', slot: 1 }, { gate: gate() })).code)
      .toBe('revision-changed');

    const huge = { ...document, width: 32 * 1024 * 1024 + 1 };
    useEditorStore.getState().setDocument(huge);
    expect((await executeAgentManageSelectionV1(binding(huge), { operation: 'load-saved-selection', slot: 1 }, { gate: gate() })).code)
      .toBe('over-budget');
  });

  it('combines with the live selection only in the requested mode', async () => {
    const document = parkOneSelection(fixture());
    const withLive = { ...document, selection: mask(1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0) };
    const records = useEditorStore.getState().savedSelectionsForDocument(document.id);
    const transitionToken = useEditorStore.getState().acquireDocumentTransition();
    try { useEditorStore.getState().setDocument(withLive, { initialSavedSelections: records, transitionToken }); }
    finally { useEditorStore.getState().releaseDocumentTransition(transitionToken); }

    const outcome = await executeAgentManageSelectionV1(
      binding(withLive),
      { mode: 'add', operation: 'load-saved-selection', slot: 1 },
      { expectedDocument: withLive, gate: gate() },
    );

    expect(outcome.code).toBe('committed');
    const combined = useEditorStore.getState().document?.selection;
    expect(combined?.data[0]).toBe(1);
    expect(combined?.data[1]).toBe(1);
  });
});
