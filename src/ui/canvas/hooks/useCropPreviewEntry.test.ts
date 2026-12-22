// @vitest-environment jsdom
import { act, renderHook, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCropPreviewEntry } from './useCropPreviewEntry';

const tabs = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('@/state/documentTabsStore', () => ({ useDocumentTabsStore: { getState: () => tabs.current } }));
vi.mock('@/lib/automation/studio/creativeStudioLayout', () => ({ useCreativeStudioLayoutStore: { getState: () => ({ open: false }) } }));
const baseline = useEditorStore.getState();
afterEach(() => { cleanup(); useEditorStore.setState(baseline, true); });

it('seeds the largest centered preset frame, replaces it on an explicit preset change, and writes no history', () => {
  const document = createBlankDocument(1200, 800, 'Landscape');
  useEditorStore.setState({ document, activeTool: 'crop', hubOpen: false, resourceBridge: {} as NonNullable<typeof baseline.resourceBridge>,
    toolOptions: { ...baseline.toolOptions, cropAspectRatio: '1:1' } });
  tabs.current = { activeTabId: 'photo', tabs: [{ id: 'photo', session: { document, history: baseline.history } }] };
  const workspace = globalThis.document.createElement('section');
  const canvas = globalThis.document.createElement('canvas');
  workspace.append(canvas); globalThis.document.body.append(workspace);
  for (const node of [workspace, canvas]) vi.spyOn(node, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
  const interactionRef = { current: null as unknown };
  const setInteraction = vi.fn((interaction: unknown) => { interactionRef.current = interaction; });
  const ports = {
    document, containerRef: { current: workspace }, canvasRef: { current: canvas },
    compositorRef: { current: { isContextLost: () => false } }, completionRef: { current: null },
    otherWorkIsActive: () => false, showToast: vi.fn(),
    state: { interactionRef, setInteraction, panRef: { current: null }, pinchRef: { current: null },
      spacePressedRef: { current: false }, touchPointersRef: { current: new Set() }, touchGesturePointerIdsRef: { current: new Set() },
      strokeRef: { current: null }, quickMaskStrokeRef: { current: null }, cloneRef: { current: null },
      convolveRef: { current: null }, smudgeRef: { current: null }, liquifyRef: { current: null },
      moveRef: { current: null }, guideDragRef: { current: null }, layerPicker: null },
  } as unknown as Parameters<typeof useCropPreviewEntry>[0];
  const { result } = renderHook(() => useCropPreviewEntry(ports));
  registerPendingFullResolutionUpgrade(document.id, new Promise(() => {}));
  try {
    act(() => { expect(result.current.start('canvas')).toBe(false); });
    expect(ports.showToast).toHaveBeenLastCalledWith(FULL_RESOLUTION_COPY.pending, 'info');
    expect(setInteraction).not.toHaveBeenCalled();
  } finally {
    forgetFullResolutionUpgrade(document.id);
  }
  act(() => { expect(result.current.start('canvas', undefined, true)).toBe(true); });
  expect(interactionRef.current).toMatchObject({ type: 'crop', rect: { x: 200, y: 0, w: 800, h: 800 } });
  (interactionRef.current as { angle?: number }).angle = .1;
  act(() => {
    useEditorStore.getState().updateToolOptions({ cropAspectRatio: '4:5' });
    expect(result.current.start('canvas', undefined, true)).toBe(true);
  });
  expect(interactionRef.current).toMatchObject({ angle: .1, rect: { x: 280, y: 0, w: 640, h: 800 } });
  // Another ratio reshapes a box that was moved and made smaller where it is; Free leaves it alone.
  Object.assign(interactionRef.current as object, { rect: { x: 40, y: 0, w: 320, h: 400 } });
  act(() => {
    useEditorStore.getState().updateToolOptions({ cropAspectRatio: '1:1' });
    result.current.start('canvas', undefined, true);
  });
  expect(interactionRef.current).toMatchObject({ angle: .1, rect: { x: 0, y: 0, w: 400, h: 400 } });
  act(() => {
    useEditorStore.getState().updateToolOptions({ cropAspectRatio: 'free' });
    result.current.start('canvas', undefined, true);
  });
  expect(interactionRef.current).toMatchObject({ rect: { x: 0, y: 0, w: 400, h: 400 } });
  // Start from Whole photo does what it says over an open box, and keeps the angle.
  act(() => { result.current.start('canvas'); });
  expect(interactionRef.current).toMatchObject({ angle: .1, rect: { x: 0, y: 0, w: 1200, h: 800 } });
  ports.otherWorkIsActive = () => true;
  act(() => { expect(result.current.start('canvas', undefined, true)).toBe(false); });
  expect(interactionRef.current).toBeNull();
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history).toBe(baseline.history);
  workspace.remove();
});
