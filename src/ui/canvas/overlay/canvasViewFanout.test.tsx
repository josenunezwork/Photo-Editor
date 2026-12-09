// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { isValidElement, Profiler, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const tooltipRenders: string[] = [];
const dialogRootRenders = vi.hoisted(() => ({ count: 0 }));

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
// Records every tooltip render with its trigger's accessible name.
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: ReactNode }) => {
    const props = isValidElement<{ 'aria-label'?: string; label?: string }>(children) ? children.props : {};
    tooltipRenders.push(props['aria-label'] ?? props.label ?? '?');
    return <>{children}</>;
  },
}));
vi.mock('@radix-ui/react-dialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@radix-ui/react-dialog')>();
  return { ...actual, Root: (props: ComponentProps<typeof actual.Root>) => { dialogRootRenders.count += 1; return <actual.Root {...props} />; } };
});

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, TooltipProvider } from '@/ui/primitives';
import { CanvasViewBar } from './CanvasViewBar';

const noop = () => {};
const never = () => false;

beforeEach(() => {
  const layers = [createRasterLayer({ height: 64, id: 'a', name: 'A', width: 64 }), createRasterLayer({ height: 64, id: 'b', name: 'B', width: 64 })];
  useEditorStore.setState({
    activeLayerId: 'a', compareEffectsEnabled: false, compareEffectsPeek: false,
    document: { ...createDocument({ height: 64, name: 'Doc', width: 64 }), activeLayerId: 'a', layers },
    selectedLayerIds: ['a'], showPixelGrid: false, showRulers: false, viewport: { panX: 0, panY: 0, zoom: 1 },
  });
  tooltipRenders.length = 0;
  dialogRootRenders.count = 0;
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null });
});

it('a zoom step re-renders the view bar\'s zoom field and none of its buttons', () => {
  let barRenders = 0;
  render(<TooltipProvider><Profiler id="bar" onRender={() => { barRenders += 1; }}><CanvasViewBar guideEditIsActive={never} onZoomReadout={noop} /></Profiler></TooltipProvider>);
  tooltipRenders.length = 0;
  barRenders = 0;

  act(() => { useEditorStore.setState((state) => ({ viewport: { ...state.viewport, zoom: 2 } })); });

  expect(barRenders).toBe(1);
  // Only the zoom field's tooltip (its trigger carries no name of its own while a document is open).
  expect(tooltipRenders).toEqual(['?']);
  expect((screen.getByRole('textbox', { name: 'Canvas zoom percentage' }) as HTMLInputElement).value).toBe('200');
});

it('a layer click, a visibility change or a re-render of its owner does not re-render the view bar', () => {
  let barRenders = 0;
  let rerenderOwner = noop;
  function Owner() {
    const [, setTick] = useState(0);
    rerenderOwner = () => setTick((tick) => tick + 1);
    return <Profiler id="bar" onRender={() => { barRenders += 1; }}><CanvasViewBar guideEditIsActive={never} onZoomReadout={noop} /></Profiler>;
  }
  render(<TooltipProvider><Owner /></TooltipProvider>);
  barRenders = 0;

  act(() => { useEditorStore.getState().setActiveLayer('b'); });
  expect(barRenders).toBe(0);
  act(() => { useEditorStore.getState().setLayerVisibility('a', false); });
  expect(barRenders).toBe(0);
  tooltipRenders.length = 0;
  act(() => { rerenderOwner(); });
  // The Profiler sits inside the owner, so it reports the owner's own render; no tooltip in the bar re-renders.
  expect(tooltipRenders).toEqual([]);
  // Nothing went stale: the bar still follows the store (the zoom readout tracks the viewport).
  act(() => { useEditorStore.getState().setViewport({ panX: 0, panY: 0, zoom: 2 }); });
  expect((screen.getByRole('textbox', { name: /zoom percentage/i }) as HTMLInputElement).value).toBe('200');
});

it('a closed dialog skips its owner\'s re-renders; it still opens with the owner\'s latest content', () => {
  let setOwner: (value: { open: boolean; text: string }) => void = noop;
  function Owner() {
    const [state, setState] = useState({ open: false, text: 'first' });
    setOwner = setState;
    return <Dialog onOpenChange={noop} open={state.open} title="Review"><p>{state.text}</p></Dialog>;
  }
  render(<Owner />);
  dialogRootRenders.count = 0;

  act(() => { setOwner({ open: false, text: 'second' }); });
  expect(dialogRootRenders.count).toBe(0);

  act(() => { setOwner({ open: true, text: 'third' }); });
  expect(screen.getByText('third')).toBeTruthy();
});
