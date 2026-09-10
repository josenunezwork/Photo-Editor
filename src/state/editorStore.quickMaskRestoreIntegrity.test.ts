import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';

import { useEditorStore } from './editorStore';

describe('Quick Mask source restoration integrity', () => {
  it('keeps isolation published when a restore listener changes only the Quick Mask route', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick Mask isolated source'));
    useEditorStore.getState().toggleQuickMask();
    const source = useEditorStore.getState().captureDocumentSession();
    let tampered = false;
    const releasedRoutes: boolean[] = [];
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!tampered && state.document === source.document
        && state.history === source.history && previous.history !== source.history) {
        tampered = true;
        // Deliberately bypass supported actions to emulate an untrusted listener.
        useEditorStore.setState({ quickMaskActive: false });
      }
      if (previous.automationDocumentIsolationActive && !state.automationDocumentIsolationActive) {
        releasedRoutes.push(state.quickMaskActive);
      }
    });

    try {
      await expect(useEditorStore.getState().withRevertedDocumentState(() => {
        const selection = createSelectionFromMask(8, 8, new Float32Array(64).fill(0.5));
        useEditorStore.getState().setSelectionDirect(selection, 'Variant selection');
      })).rejects.toThrow('Automation variant cleanup was incomplete.');
    } finally {
      unsubscribe();
    }

    expect(tampered).toBe(true);
    expect(useEditorStore.getState().document).toBe(source.document);
    expect(useEditorStore.getState().history).toBe(source.history);
    expect(useEditorStore.getState().quickMaskActive).toBe(false);
    expect(releasedRoutes).toEqual([]);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: source.document!.id,
      reason: 'restore-integrity-failed',
    });
    // The private quarantine intentionally survives this test; file isolation
    // keeps subsequent test files from inheriting its blocked store instance.
  });
});
