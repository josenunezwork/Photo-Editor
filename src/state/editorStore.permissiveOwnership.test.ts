import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

describe('permissive document isolation ownership', () => {
  it('treats a raw same-id clone as foreign and retains recovery instead of releasing over it', () => {
    const source = createBlankDocument(20, 20, 'Raw clone source');
    useEditorStore.getState().setDocument(source);
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' });
    const rawSameIdClone = { ...source, layers: [...source.layers] };

    useEditorStore.setState({ document: rawSameIdClone });
    expect(useEditorStore.getState().isolationOwnsDocument(token, rawSameIdClone)).toBe(false);
    expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => {
      return useEditorStore.getState().isolationOwnsDocument(token, useEditorStore.getState().document!);
    })).toThrow('postcondition failed');
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: source.id,
      reason: 'restore-integrity-failed',
    });
  });
});
