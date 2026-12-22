// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { readRecordedAutomationInventory } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { useLibraryStore } from '@/state/libraryStore';
import { ProjectRunAutomationPicker } from '@/ui/projects/recorded-lazy/ProjectRunAutomationPicker';
import { takeProjectRunAutomation } from '@/ui/projects/projectMethodsRequest';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';

const link = vi.hoisted(() => ({ projectId: null as string | null }));
const hub = vi.hoisted(() => ({ calls: [] as { projectId?: string | null }[] }));
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  getProjectDocumentLink: () => (link.projectId ? { projectId: link.projectId, refId: 'r1' } : undefined),
}));
vi.mock('@/lib/shell/projectHub', () => ({
  openProjectHub: (options: { projectId?: string | null; onApplied?: () => void }) => { hub.calls.push(options); options.onApplied?.(); },
}));

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the corner', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'relative-box', of: 'canvas', x0: 0.5, y0: 0.5, x1: 1, y1: 1 }, status: 'decided',
} as unknown as RecordedStepV1;

const runButton = () => screen.queryByRole('button', { name: 'Run on this project' });
const mountSheet = (onClose = () => undefined) => render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[brighten]} onClose={onClose} raster={null} />);

beforeEach(() => {
  window.localStorage.clear();
  link.projectId = null;
  hub.calls.length = 0;
  useLibraryStore.setState({ projects: [{ id: 'p1', name: 'Shop', createdAt: 1 } as never] });
});
afterEach(cleanup);

it('no project photo behind the recording: saving offers no Run on this project', async () => {
  mountSheet();
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
  expect(runButton()).toBeNull();
});

it('project photo: the button appears only after the app save, and hands the project the saved automation id', async () => {
  link.projectId = 'p1';
  const onClose = vi.fn();
  mountSheet(onClose);
  expect(runButton()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(runButton()).not.toBeNull());
  // Saved: running it is now the one primary action.
  expect(screen.queryByRole('button', { name: 'Save as Automation' })).toBeNull();
  const inventory = readRecordedAutomationInventory();
  if (inventory.status !== 'readable') throw new Error('inventory');
  const savedId = inventory.automations[0]!.id;
  fireEvent.click(runButton()!);
  expect(onClose).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(hub.calls).toHaveLength(1));
  expect(hub.calls).toEqual([expect.objectContaining({ projectId: 'p1' })]);
  expect(takeProjectRunAutomation('other')).toBeNull();
  expect(takeProjectRunAutomation('p1')).toBe(savedId);
  expect(takeProjectRunAutomation('p1')).toBeNull();
});

it('a deleted project gets no button', async () => {
  link.projectId = 'p1';
  useLibraryStore.setState({ projects: [{ id: 'p1', name: 'Shop', createdAt: 1, deletedAt: 5 } as never] });
  mountSheet();
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
  expect(runButton()).toBeNull();
});

it('the saved automation is already chosen: its route is handed over once, with no list to click through', async () => {
  mountSheet();
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
  const inventory = readRecordedAutomationInventory();
  if (inventory.status !== 'readable') throw new Error('inventory');
  const { id, name } = inventory.automations[0]!;
  cleanup();
  const onRoute = vi.fn();
  const view = render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={(route) => onRoute(route)} preselectedId={id} />);
  await waitFor(() => expect(onRoute).toHaveBeenCalledTimes(1));
  expect(onRoute).toHaveBeenCalledWith(expect.objectContaining({ automationId: id, repeatGoal: name }));
  view.rerender(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={(route) => onRoute(route)} preselectedId={id} />);
  expect(onRoute).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a preselected id that is not in the list just opens the picker unchosen', async () => {
  mountSheet();
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
  cleanup();
  render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} preselectedId="gone" />);
  await waitFor(() => expect(document.querySelectorAll('li button').length).toBe(1));
  expect(document.querySelector('[data-preselected]')).toBeNull();
});
