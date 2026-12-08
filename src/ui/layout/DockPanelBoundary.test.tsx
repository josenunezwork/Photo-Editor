// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DockPanelBoundary } from './DockPanelBoundary';
import { DOCK_PANEL_BOUNDARY_COPY as COPY } from './dockPanelBoundaryCopy';

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('keeps a panel that throws inside its own seat and renders it again on Try Again', () => {
  let broken = true;
  function Layers() { if (broken) throw new Error('layer row failed'); return <p>Layer list</p>; }
  render(<main><textarea defaultValue="Canvas" /><DockPanelBoundary name="Layers"><Layers /></DockPanelBoundary><p>History list</p></main>);

  expect(screen.getByRole('alert').textContent).toBe(COPY.message('Layers'));
  expect(screen.getByRole('textbox')).toBeTruthy();
  expect(screen.getByText('History list')).toBeTruthy();

  broken = false;
  fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
  expect(screen.getByText('Layer list')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the failure again when the retried panel still throws', () => {
  function Broken(): never { throw new Error('still broken'); }
  render(<DockPanelBoundary name="Inspector"><Broken /></DockPanelBoundary>);
  fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
  expect(screen.getByRole('alert').textContent).toBe(COPY.message('Inspector'));
});
