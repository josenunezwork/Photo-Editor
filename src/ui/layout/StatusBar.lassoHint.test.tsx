// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | { renderPrecision: 'float16' | 'uint8' | null; readProjectSaveDestination: () => null },
}));

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children, content }: { children: ReactNode; content?: ReactNode }) => (
    isValidElement(children) && typeof content === 'string'
      ? cloneElement(children as ReactElement<Record<string, unknown>>, { 'data-tooltip': content })
      : <>{children}</>
  ),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => canvasActionsMock.current,
  useCanvasActionsView: () => canvasActionsMock.current,
}));
vi.mock('@/ui/layout/AutosaveProtectionIndicator', () => ({
  AutosaveProtectionIndicator: () => null,
}));

import { altKeyLabel } from '@/lib/shell/cloneSourceRoutes';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { createBlankDocument } from '@/model/Document';
import { rasterizeRectangle } from '@/model/Selection';
import { publishCanvasPointer } from '@/state/canvasPointerStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { StatusBar } from './StatusBar';

const POLYGON_HINT = 'Click points; Shift snaps to 45°, Backspace undoes one, Enter or double-click closes, Esc cancels.';
const FREEHAND_HINT = 'Drag around an area, Esc cancels; Space moves the outline.';
const CIRCLE_HINT = 'Circle an object to find its edge; Esc cancels.';
const MARQUEE_HINT = 'Drag to select, Esc cancels; Shift keeps sides equal, ' + altKeyLabel() + ' centers, Space moves it.';

function resetStore() {
  canvasActionsMock.current = null;
  publishCanvasPointer(null);
  useEditorStore.setState({
    activeTool: 'move',
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    compareEffectsSplit: 0.5,
    document: null,
    dirty: false,
    experienceMode: 'pro',
    history: createHistoryState(),
    lastPickedColor: null,
    quickMaskActive: false,
    savedProjectDestination: null,
    savedProjectName: null,
    viewport: { panX: 0, panY: 0, zoom: 1 },
  });
  useEditorStore.getState().updateToolOptions({ lassoMode: 'freehand' });
}

function expectToolHint(expected: string) {
  const spoken = screen.getByText('Tool hint: ' + expected);
  expect(spoken.className).toContain('sr-only');
  expect(spoken.previousElementSibling?.textContent).toBe(expected);
}

beforeEach(resetStore);

afterEach(() => {
  cleanup();
  resetStore();
  vi.clearAllMocks();
});

describe('StatusBar lasso mode hints', () => {
  it('renders the polygon lasso hint when toolOptions.lassoMode is polygon', () => {
    const document = createBlankDocument(40, 40, 'Polygon study', 72);
    useEditorStore.setState({ activeTool: 'lasso', document, experienceMode: 'pro' });
    useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon' });

    render(<StatusBar />);

    expectToolHint(POLYGON_HINT);
  });

  it('updates between polygon, freehand, and ring-assist modes and gives marquee its own hint', () => {
    const document = createBlankDocument(40, 40, 'Lasso modes', 72);
    useEditorStore.setState({ activeTool: 'lasso', document, experienceMode: 'pro' });
    useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon' });

    render(<StatusBar />);
    expectToolHint(POLYGON_HINT);

    act(() => {
      useEditorStore.getState().updateToolOptions({ lassoMode: 'freehand' });
    });
    expectToolHint(FREEHAND_HINT);

    act(() => {
      useEditorStore.getState().updateToolOptions({ lassoMode: 'ring-assist' });
    });
    expectToolHint(CIRCLE_HINT);

    act(() => {
      useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon' });
      useEditorStore.setState({ activeTool: 'marquee' });
    });
    expectToolHint(MARQUEE_HINT);
  });

  it('appends the clear-selection hint to polygon lasso when a selection exists', () => {
    const base = createBlankDocument(40, 40, 'Polygon selection', 72);
    const document = {
      ...base,
      selection: rasterizeRectangle(
        { x: 4, y: 4, w: 16, h: 16 },
        { antialias: false, height: base.height, width: base.width },
      ),
    };
    useEditorStore.setState({ activeTool: 'lasso', document, experienceMode: 'pro' });
    useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon' });

    render(<StatusBar />);

    expectToolHint('Click points, Enter closes; start with Shift to add, ' + altKeyLabel() + ' to subtract. ' + shortcutGlyphLabel(SHORTCUTS.selectNone) + ' deselects.');
  });
});
