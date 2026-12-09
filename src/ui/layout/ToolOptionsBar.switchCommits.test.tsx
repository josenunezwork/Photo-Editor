// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const resizeCallbacks = vi.hoisted(() => new Set<ResizeObserverCallback>());
vi.stubGlobal('ResizeObserver', class {
  constructor(private readonly callback: ResizeObserverCallback) { resizeCallbacks.add(callback); }
  disconnect() { resizeCallbacks.delete(this.callback); }
  observe() {}
  unobserve() {}
});
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
Object.defineProperty(Element.prototype, 'hasPointerCapture', { configurable: true, value: () => false });
Object.defineProperty(Element.prototype, 'releasePointerCapture', { configurable: true, value: () => {} });

import type { ToolId } from '@/model/toolRegistry';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { ToolOptionsBar } from './ToolOptionsBar';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';

let commits = 0;

beforeEach(() => {
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Switch test'));
  useEditorStore.getState().setActiveTool('move');
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  render(<CanvasActionsProvider><TooltipProvider><Profiler id="options" onRender={() => { commits += 1; }}><ToolOptionsBar /></Profiler></TooltipProvider></CanvasActionsProvider>);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useEditorStore.setState({ document: null, activeTool: 'move' });
});

/**
 * jsdom lays nothing out, so the row is modelled as ToolOptionsBar.test.tsx
 * does: each movable group 100 px, the rest of the row 400 px, More 60 px.
 */
function layOutRow(viewportWidth: number) {
  const region = screen.getByRole('region', { name: /tool options$/u });
  const viewport = region.querySelector<HTMLElement>('[class*="overflow-x-auto"]')!;
  const content = viewport.firstElementChild as HTMLElement;
  Object.defineProperty(viewport, 'clientWidth', { configurable: true, get: () => viewportWidth });
  const rect = (width: number) => ({ bottom: 28, height: 28, left: 0, right: width, top: 0, width, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this === content) return rect(400 + content.querySelectorAll('[data-options-group]').length * 100);
    if (this.hasAttribute('data-options-more')) return rect(60);
    return rect(this.hasAttribute('data-options-group') && content.contains(this) ? 100 : 0);
  });
}

const switchTo = (tool: ToolId) => {
  commits = 0;
  act(() => { useEditorStore.getState().setActiveTool(tool); });
  return commits;
};

/**
 * The switch itself, then what Radix settles on mount (trigger and anchor
 * refs, slider thumb sizes, presence). Before, every closed list also mounted
 * its content and items hidden and settled them, two or three more commits.
 */
const SWITCH_COMMITS = 4;

it.each<ToolId>(['brush', 'marquee', 'crop', 'text'])('switching to %s mounts no closed list, and commits only the switch and Radix\'s own settle', (tool) => {
  expect(switchTo(tool)).toBeLessThanOrEqual(SWITCH_COMMITS);
});

it('a narrow bar moves every group that does not fit in one commit, not one commit per group', () => {
  layOutRow(600);
  // Brush has nine movable groups; at 600 px only two fit beside the fixed controls.
  expect(switchTo('brush')).toBeLessThanOrEqual(SWITCH_COMMITS);
  const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Brush') });
  const inBar = [...region.querySelectorAll('[class*="overflow-x-auto"] [data-options-group]')].map((element) => element.getAttribute('data-options-group'));
  expect(inBar).toEqual(['paint-hardness', 'paint-opacity']);
  expect(within(region).getByRole('button', { name: toolOptionsBarCopy.more })).toBeTruthy();
});

it('a list whose items have not mounted still names its value, and lists every item when it opens', async () => {
  switchTo('marquee');
  const user = userEvent.setup();
  const ratio = screen.getAllByRole('combobox').find((element) => /ratio/i.test(element.getAttribute('aria-label') ?? ''))!;
  expect(ratio.textContent).toContain('Free');

  await user.click(ratio);
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toContain('16:9');
});
