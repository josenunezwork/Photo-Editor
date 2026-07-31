import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

describe('document transition mutation barrier', () => {
  it('blocks unowned document mutations until the exact transition capability is released', () => {
    const source = createBlankDocument(20, 20, 'Transition source');
    const opened = createBlankDocument(24, 24, 'Transition opened');
    useEditorStore.getState().setDocument(source);
    const token = useEditorStore.getState().acquireDocumentTransition();

    try {
      expect(() => useEditorStore.getState().assertDocumentTransitionIdle()).toThrow('document tab is still loading');
      expect(() => useEditorStore.getState().acquireDocumentTransition()).toThrow('Another document tab is still loading');
      expect(() => useEditorStore.getState().previewDocument({
        ...source,
        name: 'Programmatic mutation',
      })).toThrow('document tab is still loading');
      expect(() => useEditorStore.getState().setDocument(opened)).toThrow('document tab is still loading');

      useEditorStore.getState().setDocument(opened, { transitionToken: token });
      expect(useEditorStore.getState().document).toBe(opened);
    } finally {
      useEditorStore.getState().releaseDocumentTransition(token);
    }

    expect(() => useEditorStore.getState().assertDocumentTransitionIdle()).not.toThrow();
    expect(() => useEditorStore.getState().releaseDocumentTransition(token)).toThrow('capability is not active');
    const after = { ...opened, name: 'Normal mutation after release' };
    useEditorStore.getState().previewDocument(after);
    expect(useEditorStore.getState().document).toBe(after);
  });
});
