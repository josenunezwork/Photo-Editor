// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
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

  it('ends Brush from its Done button the way Esc does', async () => {
    renderBar();
    act(() => setAskAreaToolMode('brush'));
    fireEvent.click(await screen.findByRole('button', { name: toolOptionsBarCopy.askModeEnd('brush') }));
    expect(getAskAreaRawState().toolMode).toBe('idle');
    expect(screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Move') })).toBeTruthy();
  });
});
