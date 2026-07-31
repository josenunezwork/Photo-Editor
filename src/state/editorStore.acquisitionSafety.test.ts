import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

describe('document isolation acquisition safety', () => {
  it('fails closed and quarantines when a subscriber drops the public guard during acquisition', () => {
    const source = createBlankDocument(20, 20, 'Acquisition guard source');
    useEditorStore.getState().setDocument(source);
    let dropped = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!dropped && state.automationDocumentIsolationActive) {
        dropped = true;
        useEditorStore.setState({ automationDocumentIsolationActive: false });
      }
    });

    expect(() => useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' }))
      .toThrow('was not published');
    unsubscribe();

    const state = useEditorStore.getState();
    expect(dropped).toBe(true);
    expect(state.automationDocumentIsolationActive).toBe(true);
    expect(state.automationIsolationQuarantine).toEqual({ documentId: source.id, reason: 'restore-integrity-failed' });
    expect(() => state.previewDocument({ ...source, name: 'Must stay blocked' })).toThrow('recovery is required');
  });
});
