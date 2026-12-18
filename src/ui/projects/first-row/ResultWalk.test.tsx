// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { NewRecordEvent } from '@/lib/automation/project/record/recordEvents';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LookRecorderPorts } from './lookRecorder';
import type { WalkStop } from './walkOrder';

const h = vi.hoisted(() => ({
  rasters: null as unknown,
  rows: [] as unknown[],
  draft: null as unknown,
}));

vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodInspectorViewport', () => ({
  ProjectMethodInspectorViewport: () => <div data-testid="viewport" />,
  ProjectMethodInspectorViewControls: () => null,
  ProjectMethodInspectorReferencePair: () => null,
}));
vi.mock('./walkRasters', () => ({ loadWalkRasters: async () => h.rasters }));
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: { readMethodCandidate: async () => h.draft ? { candidate: h.draft } : null },
}));
vi.mock('./lookRecorder', async importOriginal => ({
  ...await importOriginal<typeof import('./lookRecorder')>(),
  projectLookRecorderPorts: (): LookRecorderPorts => ({
    append: async (event: NewRecordEvent) => { h.rows.push(event); return true; },
    counterOf: async () => ({ lookContentDigest: '3'.repeat(64), codeDigest: '9'.repeat(64), fixSetDigest: '5'.repeat(64) }),
    outputDigestOf: () => 'd'.repeat(64),
  }),
}));
vi.mock('@/ui/projects/catalogue-flow/catalogueKeepAllReady', () => ({ keepAllReadyOnPage: vi.fn() }));

const { ResultWalk } = await import('./ResultWalk');

let now = 1_000_000;
const pass = (ms: number) => { now += ms; };
const full = { kind: 'full', record: { candidate: { width: 4, height: 4 } } } as unknown as ProjectMethodInspection['result'];
const fullRasters = () => ({
  subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, prefetch: vi.fn(), release: () => undefined, dispose: vi.fn(),
  inspect: async (ordinal: number) => ({ jobId: 'job-1', ordinal, payloadDigest: 'p', result: full }),
}) as unknown as ProjectMethodReviewRasters;
const draftCandidate = {
  width: 8, height: 8, deferredRaster: {}, preview: { width: 4, height: 4, rgba: new Uint8ClampedArray(64) },
  source: { width: 4, height: 4, rgba: new Uint8ClampedArray(64) }, transform: { scale: 1, translateX: 0, translateY: 0 },
} as unknown as LocalMethodCandidate;

const stops: WalkStop[] = [
  { ordinal: 4, documentRefId: 'ref-4', position: 'Logo removed', sampled: false, shownReasons: ['logo-removed'] },
  { ordinal: 1, documentRefId: 'ref-1', position: 'Spot check 1 of 13', sampled: true, shownReasons: ['spot-check'] },
  { ordinal: 8, documentRefId: 'ref-8', position: 'Spot check 2 of 13', sampled: true, shownReasons: ['spot-check'] },
];

function Host(props: { readonly onNotThisOne?: (id: string) => boolean; readonly opener: HTMLElement; readonly onClose: () => void; readonly onLooked: () => void }) {
  const [open, setOpen] = useState(true);
  return open ? <ResultWalk project={{ id: 'project-1', createdAt: 7 } as LibraryProject} job={{ id: 'job-1', plan: {} } as AutomationJobRecord}
    actions={{ showToast: vi.fn() } as unknown as CanvasActions} stops={stops} startAt={null} policyDigest={'e'.repeat(64)} evidence={[]}
    titleOf={id => `Photo ${id}`} onNotThisOne={props.onNotThisOne ?? (() => true)} onLooked={props.onLooked}
    onClose={() => { props.onClose(); setOpen(false); }} returnFocus={props.opener} /> : null;
}

function open(onNotThisOne?: (id: string) => boolean) {
  const opener = document.createElement('button');
  document.body.append(opener);
  const onClose = vi.fn(), onLooked = vi.fn();
  render(<Host onNotThisOne={onNotThisOne} opener={opener} onClose={onClose} onLooked={onLooked} />);
  return { opener, onClose, onLooked };
}
const position = () => document.querySelector('[data-inspector-position]')?.textContent;
const dialog = () => screen.getByRole('dialog');
const looked = () => h.rows as NewRecordEvent[];

beforeEach(() => {
  now = 1_000_000;
  h.rows = [];
  h.rasters = fullRasters();
  h.draft = null;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.replaceChildren(); });

describe('ResultWalk', () => {
  it('moves on with → and writes the look it left after two seconds at full size', async () => {
    const { onLooked } = open();
    await screen.findByTestId('viewport');
    expect(position()).toBe('Logo removed');
    pass(2_100);
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    expect(position()).toBe('Spot check 1 of 13');
    await waitFor(() => expect(looked()).toHaveLength(1));
    expect(looked()[0]).toMatchObject({ type: 'result-looked', resultId: 'method:job-1:4', refId: 'ref-4', shownMs: 2_100, verdict: 'ok',
      sampled: false, shownReasons: ['logo-removed'], view: 'full-size', projectId: 'project-1', projectCreatedAt: 7 });
    await waitFor(() => expect(onLooked).toHaveBeenCalledTimes(1));
  });

  it('writes nothing for a look under two seconds, or one while the window was hidden', async () => {
    open();
    await screen.findByTestId('viewport');
    pass(1_500);
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    await screen.findByTestId('viewport');
    await waitFor(() => expect(position()).toBe('Spot check 1 of 13'));
    vi.mocked(document.hasFocus).mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('blur')); });
    pass(60_000);
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(looked()).toEqual([]);
  });

  it('never counts a draft on screen', async () => {
    h.rasters = null;
    h.draft = draftCandidate;
    open();
    await screen.findByTestId('viewport');
    pass(5_000);
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    expect(position()).toBe('Spot check 1 of 13');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(looked()).toEqual([]);
  });

  it('← goes back and K and J page like the arrows', async () => {
    open();
    await screen.findByTestId('viewport');
    fireEvent.keyDown(dialog(), { key: 'j' });
    expect(position()).toBe('Spot check 1 of 13');
    fireEvent.keyDown(dialog(), { key: 'ArrowLeft' });
    expect(position()).toBe('Logo removed');
    fireEvent.keyDown(dialog(), { key: 'ArrowLeft' });
    expect(position()).toBe('Logo removed');
  });

  it('Esc closes, writes the look on screen and returns focus to the opener', async () => {
    const { opener, onClose } = open();
    await screen.findByTestId('viewport');
    pass(3_000);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.activeElement).toBe(opener));
    await waitFor(() => expect(looked()).toHaveLength(1));
    expect(looked()[0]).toMatchObject({ resultId: 'method:job-1:4', shownMs: 3_000, verdict: 'ok' });
  });

  it('closes after the last one', async () => {
    const { onClose } = open();
    await screen.findByTestId('viewport');
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('H sets the result aside, writes it as changed and moves on', async () => {
    const onNotThisOne = vi.fn(() => true);
    open(onNotThisOne);
    await screen.findByTestId('viewport');
    pass(2_500);
    fireEvent.keyDown(dialog(), { key: 'h' });
    expect(onNotThisOne).toHaveBeenCalledWith('ref-4');
    expect(position()).toBe('Spot check 1 of 13');
    await waitFor(() => expect(looked()).toHaveLength(1));
    expect(looked()[0]).toMatchObject({ resultId: 'method:job-1:4', verdict: 'changed', changedWhy: null });
    // Back passes over the one set aside.
    fireEvent.keyDown(dialog(), { key: 'ArrowLeft' });
    expect(position()).toBe('Spot check 1 of 13');
  });

  it('stays and writes no change when the result could not be set aside', async () => {
    const onNotThisOne = vi.fn(() => false);
    open(onNotThisOne);
    await screen.findByTestId('viewport');
    pass(2_500);
    fireEvent.click(screen.getByRole('button', { name: 'Not This One' }));
    expect(onNotThisOne).toHaveBeenCalledWith('ref-4');
    expect(position()).toBe('Logo removed');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(looked()).toEqual([]);
    // The look goes on: leaving now writes it as looked at, not changed.
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    await waitFor(() => expect(looked()).toHaveLength(1));
    expect(looked()[0]).toMatchObject({ verdict: 'ok' });
  });
});
