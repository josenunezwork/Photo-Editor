// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GeneralImageRegionSpotlight } from './GeneralImageRegionSpotlight';

vi.mock('@/state/editorStore', () => ({
  useEditorStore: (select: (state: unknown) => unknown) => select({
    viewport: { zoom: 1, panX: 0, panY: 0 }, document: { id: 'doc', width: 100, height: 100 },
  }),
}));
vi.mock('@/lib/shell/canvasDraftPresence', () => ({ useCanvasDraftPresent: () => false }));

const regions = [{ id: 'a', number: 1, bounds: { x: 10, y: 10, width: 30, height: 30 } }];
let workspace: HTMLElement;

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.appendChild(workspace);
});
afterEach(() => {
  cleanup();
  workspace.remove();
});

const badge = () => workspace.querySelector<HTMLElement>('[data-general-image-region-badge="a"]')!;

it('lets a pointer through an unseen badge while the working layer numbers the objects', () => {
  const below = vi.fn();
  render(<div onPointerDown={below}><GeneralImageRegionSpotlight listOpen numbersOnPhoto regions={regions} sourceSize={{ width: 100, height: 100 }} /></div>);
  expect(badge().className).toContain('pointer-events-none');
  expect(badge().className).not.toContain('pointer-events-auto');
  fireEvent.pointerDown(badge());
  expect(below).toHaveBeenCalledTimes(1);
});

it('keeps a shown badge as its own pointer target', () => {
  const below = vi.fn();
  render(<div onPointerDown={below}><GeneralImageRegionSpotlight listOpen regions={regions} sourceSize={{ width: 100, height: 100 }} /></div>);
  expect(badge().className).toContain('pointer-events-auto');
  fireEvent.pointerDown(badge());
  expect(below).not.toHaveBeenCalled();
});

it('nests the number inside the top-left corner so it never covers that bracket', () => {
  render(<GeneralImageRegionSpotlight listOpen regions={regions} sourceSize={{ width: 100, height: 100 }} />);
  // The object's corner is at (10, 10) and its bracket 2 px outside it; the badge starts 3 px inside.
  expect(badge().style.left).toBe('13px');
  expect(badge().style.top).toBe('13px');
});
