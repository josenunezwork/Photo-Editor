// @vitest-environment jsdom
// While the object finder looks, the composer says so to assistive technology only, so nothing above it moves.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { AskAreaComposerBar, preloadAskMarkMenu } from './AskAreaComposerBar';
import { ASK_AREA_COPY } from './askAreaCopy';
import { resetAskAreaState, resetMarkedAskAreaMemory, setAskAreaFinding, setAskAreaToolMode } from './askAreaState';

beforeAll(() => preloadAskMarkMenu());
beforeEach(() => { resetAskAreaState(); resetMarkedAskAreaMemory(); });
afterEach(() => {
  cleanup();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('AskAreaComposerBar while an object is being found', () => {
  it('announces "Finding object…" without drawing a line that grows the composer', () => {
    act(() => useEditorStore.getState().setDocument(createBlankDocument(16, 8, 'Product')));
    act(() => { setAskAreaToolMode('point'); setAskAreaFinding(true); });
    render(<TooltipProvider><AskAreaComposerBar /></TooltipProvider>);
    const hint = screen.getByRole('status');
    expect(hint.textContent).toBe(ASK_AREA_COPY.findingObject);
    expect(hint.parentElement!.className).toBe('sr-only');
    act(() => setAskAreaFinding(false));
    expect(screen.getByText(ASK_AREA_COPY.pointHint).parentElement!.className).not.toContain('sr-only');
  });
});
