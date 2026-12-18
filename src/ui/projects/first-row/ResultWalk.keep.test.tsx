// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CatalogueKeepAllOutcome } from '@/ui/projects/catalogue-flow/catalogueKeepAllReady';
import { CATALOGUE_BAND_COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';
import type { WalkStop } from './walkOrder';

vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodInspectorViewport', () => ({
  ProjectMethodInspectorViewport: () => <div data-testid="viewport" />,
  ProjectMethodInspectorViewControls: () => null,
  ProjectMethodInspectorReferencePair: () => null,
}));
const full = { kind: 'full', record: { candidate: { width: 4, height: 4 } } } as unknown as ProjectMethodInspection['result'];
vi.mock('./walkRasters', () => ({
  loadWalkRasters: async () => ({
    subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, prefetch: () => undefined, release: () => undefined, dispose: () => undefined,
    inspect: async (ordinal: number) => ({ jobId: 'job-1', ordinal, payloadDigest: 'p', result: full }),
  }) as unknown as ProjectMethodReviewRasters,
}));
vi.mock('./lookRecorder', async importOriginal => ({
  ...await importOriginal<typeof import('./lookRecorder')>(),
  projectLookRecorderPorts: () => ({ append: async () => true, counterOf: async () => null, outputDigestOf: () => null }),
}));
vi.mock('@/ui/projects/catalogue-flow/catalogueKeepAllReady', () => ({ keepAllReadyOnPage: vi.fn() }));

const { ResultWalk } = await import('./ResultWalk');
const { keepAllReadyOnPage } = await import('@/ui/projects/catalogue-flow/catalogueKeepAllReady');
const keepPort = vi.mocked(keepAllReadyOnPage);

const stops: WalkStop[] = [
  { ordinal: 6, documentRefId: 'ref-6', position: 'Spot check 1 of 13', sampled: true, shownReasons: ['spot-check'] },
  { ordinal: 2, documentRefId: 'ref-2', position: 'Spot check 2 of 13', sampled: true, shownReasons: ['spot-check'] },
];
const project = { id: 'project-1', createdAt: 7 } as LibraryProject;

function open() {
  const actions = { showToast: vi.fn() } as unknown as CanvasActions;
  const onNotThisOne = vi.fn(() => true);
  render(<ResultWalk project={project} job={{ id: 'job-1', plan: {} } as AutomationJobRecord} actions={actions} stops={stops} startAt="ref-6"
    policyDigest={null} evidence={[]} titleOf={id => id} onNotThisOne={onNotThisOne} onLooked={() => undefined} onClose={() => undefined}
    returnFocus={null} />);
  return { actions, onNotThisOne };
}
const position = () => document.querySelector('[data-inspector-position]')?.textContent;
const dialog = () => screen.getByRole('dialog');

function pendingKeep() {
  let settle = null as ((outcome: CatalogueKeepAllOutcome | null) => void) | null;
  keepPort.mockImplementation(() => new Promise(resolve => { settle = resolve; }));
  return (outcome: CatalogueKeepAllOutcome | null) => act(async () => { settle!(outcome); await Promise.resolve(); });
}

beforeEach(() => { keepPort.mockReset(); vi.spyOn(document, 'hasFocus').mockReturnValue(true); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ResultWalk Keep', () => {
  it('keeps exactly this result through the page Keep, ignores keys until it settles, then moves on', async () => {
    const settle = pendingKeep();
    const { actions, onNotThisOne } = open();
    await screen.findByTestId('viewport');
    fireEvent.keyDown(dialog(), { key: 'Enter' });
    await waitFor(() => expect(keepPort).toHaveBeenCalledTimes(1));
    const [passedActions, passedProject, jobId, options] = keepPort.mock.calls[0]!;
    expect(passedActions).toBe(actions);
    expect(passedProject).toBe(project);
    expect(jobId).toBe('job-1');
    expect(options?.onlyOrdinals).toBeInstanceOf(Set);
    expect([...options!.onlyOrdinals!]).toEqual([6]);

    for (const key of ['ArrowRight', 'ArrowLeft', 'j', 'h', 'Enter', 'Escape']) fireEvent.keyDown(dialog(), { key });
    expect(onNotThisOne).not.toHaveBeenCalled();
    expect(keepPort).toHaveBeenCalledTimes(1);
    expect(position()).toBe('Spot check 1 of 13');

    await settle({ requested: 1, kept: 1, earlierLook: 0, editorUpdated: 0 });
    await waitFor(() => expect(position()).toBe('Spot check 2 of 13'));
    expect(actions.showToast).not.toHaveBeenCalled();
  });

  it('stays on the result and says why when Keep is refused', async () => {
    const settle = pendingKeep();
    const { actions } = open();
    await screen.findByTestId('viewport');
    fireEvent.keyDown(dialog(), { key: 'Enter' });
    await waitFor(() => expect(keepPort).toHaveBeenCalledTimes(1));
    await settle({ requested: 1, kept: 0, earlierLook: 1, editorUpdated: 0 });
    await waitFor(() => expect(actions.showToast).toHaveBeenCalledWith(CATALOGUE_BAND_COPY.keptWithEarlierLook(0, 1), 'info'));
    expect(position()).toBe('Spot check 1 of 13');
    // Keys work again once it settled.
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    expect(position()).toBe('Spot check 2 of 13');
  });

  it('stays when Keep could not run at all', async () => {
    const settle = pendingKeep();
    const { actions } = open();
    await screen.findByTestId('viewport');
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(keepPort).toHaveBeenCalledTimes(1));
    await settle(null);
    await waitFor(() => expect(actions.showToast).toHaveBeenCalledWith(CATALOGUE_BAND_COPY.keepUnavailable, 'error'));
    expect(position()).toBe('Spot check 1 of 13');
  });
});
