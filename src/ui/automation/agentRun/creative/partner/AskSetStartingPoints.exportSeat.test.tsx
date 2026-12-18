// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { publishAskProjectStandingPage, resetAskProjectStanding } from '@/ui/projects/askProjectStanding';
import type { CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { EXPORT_HELD_SETTLE_MS } from '@/ui/projects/catalogue-flow/exportHeldUnderPointer';
import { AskSetStartingPoints } from './AskSetStartingPoints';

// The browser re-look's medium 1: after Ask's Keep 6, Ask's Export 6 arrived live in the same seat under the pointer.
// The page publishes its band as a Keep passes; Ask draws from it, as it does beside a project.
const band: CatalogueStageInputs = { photoCount: 6, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true, canKeepReady: true };
const ready: CatalogueStageInputs = { ...band, waiting: { label: '6 ready to keep', readyCount: 6, destination: { kind: 'review', jobId: 'run', section: 'ready' } } };
const keeping: CatalogueStageInputs = { ...ready, keeping: { done: 3, total: 6, stopping: false } };
const kept: CatalogueStageInputs = { ...band, withLook: 6 };
const project = { id: 'seat', name: 'Sample', createdAt: 1, updatedAt: 1, documents: Array.from({ length: 6 }, (_, index) => ({
  id: `p${index.toString()}`, title: `Photo ${index.toString()}`, width: 40, height: 30, layerCount: 1, addedAt: 1,
  source: { kind: 'snapshot' as const, tileDocumentId: `t${index.toString()}` } })) } as unknown as LibraryProject;
const actions = { onKeepReady: vi.fn(), onExport: vi.fn(), onStopKeep: vi.fn() };
const publish = (key: string, next: CatalogueStageInputs) => act(() => publishAskProjectStandingPage('seat', { key, band: next, actions }));
const group = () => document.querySelector<HTMLElement>('[data-ask-project-rest-steps]')!;
const first = () => group().querySelector<HTMLButtonElement>('button')!;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useEditorStore.setState({ document: null, hubOpen: false });
  useAgentWorkspaceStore.setState({ hubAskProjectId: null, projectScopeId: 'seat' });
  useLibraryStore.setState({ projects: [project] });
  for (const spy of Object.values(actions)) spy.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); resetAskProjectStanding(); });

/** Ask's Keep 6 pressed (with or without the pointer over the steps), then the page passes through the Keep to Export 6. */
function keepThrough(pinned: boolean, pointer: boolean) {
  publish('ready', ready);
  render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={() => null} pinned={pinned} />);
  if (pointer) fireEvent.pointerEnter(group());
  expect(first().textContent).toBe('Keep 6');
  fireEvent.click(first());
  expect(actions.onKeepReady).toHaveBeenCalledWith('run', 6);
  publish('keeping', keeping);
  publish('kept', kept);
  expect(first().textContent).toBe('Export 6');
}

describe('Project Ask: Export that arrives in Keep\'s seat', () => {
  for (const pinned of [false, true]) {
    it(`${pinned ? 'pinned: ' : ''}refuses a press while the pointer that pressed Keep stays, and exports once it has left`, () => {
      keepThrough(pinned, true);
      expect(first().getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(first());
      expect(actions.onExport).not.toHaveBeenCalled();
      fireEvent.pointerLeave(group());
      expect(first().getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(first());
      expect(actions.onExport).toHaveBeenCalledTimes(1);
    });
  }
  it('goes live after a short settle under a still pointer', () => {
    vi.useFakeTimers();
    keepThrough(false, true);
    expect(first().getAttribute('aria-disabled')).toBe('true');
    act(() => { vi.advanceTimersByTime(EXPORT_HELD_SETTLE_MS); });
    expect(first().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(first());
    expect(actions.onExport).toHaveBeenCalledTimes(1);
  });
  it('holds nothing when Keep was pressed without the pointer on the steps', () => {
    keepThrough(false, false);
    expect(first().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(first());
    expect(actions.onExport).toHaveBeenCalledTimes(1);
  });
});
