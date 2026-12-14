// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { geometryControlMeta } from '@/lib/shell/toolStatus';

import { ToolGeometryControls } from './ToolGeometryControls';

const canvasActions = vi.hoisted(() => ({ isCanvasEditActive: () => false, showToast: () => undefined }));
vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => canvasActions,
}));

const baseline = useEditorStore.getState();
beforeEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  useEditorStore.setState(baseline, true);
  useEditorStore.getState().setDocument(createBlankDocument(100, 80, 'Geometry'));
  useEditorStore.getState().setActiveTool('transform');
  useEditorStore.setState({ hubOpen: false });
});
afterEach(cleanup);

function Live() {
  const layer = useEditorStore((state) => activeLayerOf(state.document));
  return <ToolGeometryControls layer={layer} tool="transform" />;
}

it('the options bar angle accepts 400 as 40 and shows 40, and follows undo', () => {
  render(<CanvasActionsProvider><TooltipProvider><Live /></TooltipProvider></CanvasActionsProvider>);
  const name = geometryControlMeta('angle', activeLayerOf(useEditorStore.getState().document)).ariaLabel;
  const angle = () => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
  angle().focus();
  fireEvent.change(angle(), { target: { value: '400' } });
  fireEvent.keyDown(angle(), { key: 'Enter' });
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  expect(Math.cos(layer.rotation)).toBeCloseTo(Math.cos(40 * Math.PI / 180));
  expect(angle().value).toBe('40');
  act(() => useEditorStore.getState().undo());
  expect(angle().value).toBe('0');
});
