// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { askAreaHintText } from '@/lib/shell/toolHintText';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { getAskAreaRawState, resetAskAreaState, setAskAreaToolMode } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { TooltipProvider } from '@/ui/primitives';
import { ToolOptionsBar } from './ToolOptionsBar';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ isCanvasEditActive: () => false, showToast: () => undefined }),
}));

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});

const baseline = useEditorStore.getState();

function renderBar() {
  return render(<TooltipProvider><ToolOptionsBar /></TooltipProvider>);
}

describe('ToolOptionsBar while Ask marks the photo', () => {
  beforeEach(() => {
    useEditorStore.setState({ activeTool: 'move', document: createBlankDocument(20, 10, 'Ask marking', 300) });
    useAgentWorkspaceStore.setState({ open: true });
  });

  afterEach(() => {
    cleanup();
    act(() => resetAskAreaState());
    useAgentWorkspaceStore.setState({ open: false, retained: false });
    useEditorStore.setState({ activeTool: baseline.activeTool, document: baseline.document });
  });

  it('shows Ask\'s mode in place of the tool\'s controls, and the tool again once idle', async () => {
    renderBar();
    expect(screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Move') })).toBeTruthy();

    act(() => setAskAreaToolMode('point'));
    const region = await screen.findByRole('region', { name: toolOptionsBarCopy.askModeRegion('point') });
    expect(region.textContent).toContain(toolOptionsBarCopy.askModeLabel('point'));
    expect(region.textContent).toContain(askAreaHintText('point'));
    // The bar and Ask's composer say the armed Point hint in the same words, and draw the same glyph.
    expect(askAreaHintText('point')).toBe(ASK_AREA_COPY.pointHint);
    expect(region.querySelector('[data-ask-area-glyph="point"]')).toBeTruthy();
    expect(region.querySelector('svg.lucide')).toBeNull();
    expect(screen.queryByRole('region', { name: toolOptionsBarCopy.controlsLabel('Move') })).toBeNull();
    expect(screen.getByRole('button', { name: toolOptionsBarCopy.askModeEnd('point') })).toBeTruthy();

    act(() => setAskAreaToolMode('brush'));
    expect(screen.getByRole('region', { name: toolOptionsBarCopy.askModeRegion('brush') }).textContent).toContain(askAreaHintText('brush'));
    expect(document.querySelector('[data-ask-area-mode="brush"] [data-ask-area-glyph="brush"]')).toBeTruthy();

    act(() => setAskAreaToolMode('idle'));
    expect(screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Move') })).toBeTruthy();
  });

  it('ends Brush from its Done button the way Esc does', async () => {
    renderBar();
    act(() => setAskAreaToolMode('brush'));
    fireEvent.click(await screen.findByRole('button', { name: toolOptionsBarCopy.askModeEnd('brush') }));
    expect(getAskAreaRawState().toolMode).toBe('idle');
    expect(screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Move') })).toBeTruthy();
  });
});
