// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CatalogueKeepAllOutcome } from '@/ui/projects/catalogue-flow/catalogueKeepAllReady';
import { CATALOGUE_BAND_COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';
import { RESULT_WALK_COPY } from './resultWalkCopy';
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

  it('keeps focus on Keep while it keeps a clicked result, shows it working, and refuses a second press', async () => {
    const settle = pendingKeep();
    const { onNotThisOne } = open();
    await screen.findByTestId('viewport');
    const keep = screen.getByRole<HTMLButtonElement>('button', { name: 'Keep' });
    // A mouse click focuses the button it lands on.
    keep.focus();
    fireEvent.click(keep);
    await waitFor(() => expect(keepPort).toHaveBeenCalledTimes(1));
    expect(keep.isConnected).toBe(true);
    expect(keep.getAttribute('aria-disabled')).toBe('true');
    expect(keep.hasAttribute('disabled')).toBe(false);
    expect(keep.getAttribute('aria-busy')).toBe('true');
    expect(keep.querySelector('[data-busy-mark]')).not.toBeNull();
    expect(keep.textContent).toBe('Keep');
    // Focus never left the dialog, so its keys still arrive (and are refused until Keep settles).
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    for (const name of ['Set Aside', 'Previous', 'Next']) {
      const control = screen.getByRole<HTMLButtonElement>('button', { name });
      expect(control.getAttribute('aria-disabled'), name).toBe('true');
      expect(control.hasAttribute('disabled'), name).toBe(false);
      fireEvent.click(control);
    }
    await act(async () => { await Promise.resolve(); });
    expect(keepPort).toHaveBeenCalledTimes(1);
    expect(onNotThisOne).not.toHaveBeenCalled();
    expect(position()).toBe('Spot check 1 of 13');

    await settle({ requested: 1, kept: 1, earlierLook: 0, editorUpdated: 0 });
    await waitFor(() => expect(position()).toBe('Spot check 2 of 13'));
    // The same button, still focused. A second press of the same double click keeps nothing; then it is ready again.
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    expect(keepPort).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(keep.getAttribute('aria-disabled')).toBeNull(), { timeout: 5_000 });
    expect(document.activeElement).toBe(keep);
    expect(keep.getAttribute('aria-busy')).toBeNull();
    expect(keep.querySelector('[data-busy-mark]')).toBeNull();
    // The last result: nothing comes after it, but Next still closes the walk, so it stays live.
    expect(screen.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('draws the six keys of the help sentence as caps along the bottom', async () => {
    open();
    await screen.findByTestId('viewport');
    const caps = [...document.querySelectorAll('[data-inspector-key-help] kbd')].map(cap => cap.textContent);
    expect(caps).toEqual(RESULT_WALK_COPY.keys.map(key => key.cap));
    expect(caps).toHaveLength(6);
    expect(document.getElementById('method-inspector-help')?.textContent).toBe(RESULT_WALK_COPY.help);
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
