// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canvasPointer, publishCanvasPointer } from '@/state/canvasPointerStore';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { LayersPanel } from '@/ui/panels/LayersPanel';
import { TooltipProvider } from '@/ui/primitives';
import { PanelDock } from './PanelDock';
import { StatusBar } from './StatusBar';
import { ToolOptionsBar } from './ToolOptionsBar';

const renders = new Map<string, number>();
const count = (id: string) => { renders.set(id, (renders.get(id) ?? 0) + 1); };
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  publishCanvasPointer(null);
  useEditorStore.getState().newDocument(1200, 900, 'white');
  useEditorStore.setState({ experienceMode: 'pro', activeTool: 'brush' });
});

afterEach(() => {
  cleanup();
  publishCanvasPointer(null);
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
});

it('a canvas pointer sweep notifies no editor-store subscriber and renders only the pointer readout', async () => {
  render(<CanvasActionsProvider><TooltipProvider>
    <Profiler id="dock" onRender={() => count('dock')}><PanelDock /></Profiler>
    <Profiler id="layers" onRender={() => count('layers')}><LayersPanel /></Profiler>
    <Profiler id="options" onRender={() => count('options')}><ToolOptionsBar /></Profiler>
    <Profiler id="status" onRender={() => count('status')}><StatusBar /></Profiler>
  </TooltipProvider></CanvasActionsProvider>);
  await act(async () => { await nextFrame(); });
  renders.clear();
  const storeNotifications = vi.fn();
  const unsubscribe = useEditorStore.subscribe(storeNotifications);

  // CanvasView hands the store's setCursor to the pointer-coordinate port; this is that call, once per move.
  const setCursor = useEditorStore.getState().setCursor;
  await act(async () => {
    for (let index = 0; index < 200; index += 1) setCursor({ x: 10 + index, y: 20 + (index % 9) });
    await nextFrame();
  });
  unsubscribe();

  expect(storeNotifications).not.toHaveBeenCalled();
  expect(renders.get('dock') ?? 0).toBe(0);
  expect(renders.get('layers') ?? 0).toBe(0);
  expect(renders.get('options') ?? 0).toBe(0);
  // 200 moves inside one frame publish one readout update.
  expect(renders.get('status') ?? 0).toBeLessThanOrEqual(1);
  expect(canvasPointer()).toEqual({ x: 209, y: 21 });
  expect(screen.getByRole('contentinfo', { name: 'Editor status' }).textContent).toContain('x 209, y 21');

  await act(async () => { setCursor(null); await nextFrame(); });
  expect(screen.getByRole('contentinfo', { name: 'Editor status' }).textContent).toContain('x -, y -');
});

it('replacing the document clears the pointer readout', () => {
  publishCanvasPointer({ x: 3, y: 4 });
  useEditorStore.getState().newDocument(10, 10, 'white');
  expect(canvasPointer()).toBeNull();
});
