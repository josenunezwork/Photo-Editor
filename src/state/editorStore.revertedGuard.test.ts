import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

describe('reverted document isolation public guard coherence', () => {
  it('quarantines when a subscriber drops the public guard during a reverted variant', async () => {
    const source = createBlankDocument(20, 20, 'Reverted guard source');
    useEditorStore.getState().setDocument(source);
    let flipped = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!flipped && state.automationDocumentIsolationActive) {
        flipped = true;
        useEditorStore.setState({ automationDocumentIsolationActive: false });
      }
    });

    await expect(useEditorStore.getState().withRevertedDocumentState(async () => undefined)).rejects.toThrow();
    unsubscribe();
    expect(flipped).toBe(true);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: source.id, reason: 'restore-integrity-failed' });
  });
});
