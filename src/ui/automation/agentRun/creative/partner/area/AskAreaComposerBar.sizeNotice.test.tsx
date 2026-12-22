// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskAreaComposerBar } from './AskAreaComposerBar';
import { ASK_AREA_COPY } from './askAreaCopy';
import { resetAskAreaState, resetMarkedAskAreaMemory, setAskMarkedArea } from './askAreaState';
import { preloadAskMarkMenu } from '@/ui/automation/agentRun/creative/partner/area/AskAreaComposerBar';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskMarkMenu()]));

beforeEach(() => {
  resetAskAreaState();
  resetMarkedAskAreaMemory();
  act(() => useEditorStore.getState().setDocument(null));
});
afterEach(() => {
  cleanup();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('AskAreaComposerBar Clear area', () => {
  it('clears the mark and hands focus to the request box, not to nothing', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(16 * 8);
    mask.fill(1, 0, 40);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 16, height: 8 }, mask));
    const box = document.createElement('textarea');
    box.setAttribute('data-ask-composer', 'true');
    document.body.append(box);
    render(<AskAreaComposerBar />);
    const clear = screen.getByRole('button', { name: ASK_AREA_COPY.removeArea });
    clear.focus();
    act(() => clear.click());
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
    expect(document.activeElement).toBe(box);
    box.remove();
  });
});
