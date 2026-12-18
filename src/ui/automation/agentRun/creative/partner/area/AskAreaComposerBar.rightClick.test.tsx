// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { AskAreaComposerBar, preloadAskMarkMenu } from './AskAreaComposerBar';
import { ASK_AREA_CONTEXT_EVENT, provideAskAreaContextMarker, resetAskAreaMenuForTests } from './askAreaMenu';
import { resetAskAreaState } from './askAreaState';

beforeAll(() => preloadAskMarkMenu());
afterEach(() => {
  cleanup();
  resetAskAreaMenuForTests();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('AskAreaComposerBar with nothing marked yet', () => {
  it('takes a right-click on the photo for Ask\'s mark, not the editor\'s layer picker', async () => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    const mark = vi.fn();
    provideAskAreaContextMarker(mark);
    render(<TooltipProvider><AskAreaComposerBar /></TooltipProvider>);
    await act(async () => { await Promise.resolve(); });
    const event = new CustomEvent(ASK_AREA_CONTEXT_EVENT, { cancelable: true, detail: { documentId: doc.id, x: 10, y: 5, layerIds: ['a', 'b'], pickLayer: vi.fn() } });
    act(() => { window.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(mark).toHaveBeenCalledWith({ x: 10, y: 5 });
  });
});
