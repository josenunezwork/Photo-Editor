// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept')));
const undo = vi.hoisted(() => vi.fn());
const reconcileUndo = vi.hoisted(() => vi.fn());
const candidate = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => ({ publish: vi.fn(), undo: vi.fn(), readSource: vi.fn() }));
const pointSource = vi.hoisted(() => vi.fn());
const stagePoint = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: candidate,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: keep, undoProjectMethodResult: undo, reconcileProjectMethodUndo: reconcileUndo }));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports }));
vi.mock('./projectMethodPoint', () => ({ readProjectMethodPointSource: pointSource, stageProjectMethodPoint: stagePoint }));
const engine = vi.hoisted(() => ({ setup: null as null | { maxModelCostMicros: number; allowImageServices: boolean; maxImageCostMicros: number } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageSessionSetup', () => ({ generalImageSessionSetup: { get: () => engine.setup, subscribe: () => () => undefined } }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ['a', 'b', 'c'].map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const item = (ordinal: number, status: string, extra: object = {}) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: ['a', 'b', 'c'][ordinal],
  status, startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, ...extra });

const completedJob = (id: string) => ({ id, status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: { targets: [] } } }) as unknown as AutomationJobRecord;
const multiProductItem = (jobId = 'job') => item(1, 'skipped', { jobId, needsCheck: true,
  methodFailureJson: JSON.stringify({ failures: ['more-than-one-product'], pixelDigest: 'a'.repeat(64) }) });

beforeEach(() => {
  candidate.mockResolvedValue(null);
  items.value = [item(0, 'succeeded'), item(1, 'skipped', { needsCheck: true, skipReason: 'x', methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }), item(2, 'succeeded')];
  useAutomationJobsStore.setState({ jobs: [completedJob('job')] });
});
afterEach(() => { engine.setup = null; cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); keep.mockClear(); undo.mockReset(); reconcileUndo.mockReset(); candidate.mockReset(); pointSource.mockReset(); stagePoint.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

it('opening a photo that needs a check sends nothing and keeps nothing; Keep All Passing names only passing results', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const onOpenInAsk = vi.fn();
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onOpenInAsk={onOpenInAsk} project={project} />);
  const exception = await waitFor(() => { const row = document.querySelector('[data-project-method-result="b"]'); if (!row) throw new Error('missing'); return row as HTMLElement; });
  expect(exception.getAttribute('data-project-method-result-state')).toBe('needs-check');
  expect(within(exception).getByText(`${COPY.needsCheck}: The product touches the edge of the photo.`)).toBeTruthy();
  expect(within(exception).queryByRole('checkbox')).toBeNull();
  fireEvent.click(within(exception).getByRole('button', { name: COPY.openInAsk }));
  expect(onOpenInAsk).toHaveBeenCalledWith(['b']);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(keep).not.toHaveBeenCalled();
  expect(ports.publish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.keepPassing(2) }));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]![1]).toEqual([0, 2]);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('keeps only the photos the person selected', async () => {
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={project} />);
  const box = await screen.findByRole('checkbox', { name: COPY.select('Photo c') });
  expect(screen.queryByRole('button', { name: COPY.keepSelected(0) })).toBeNull();
  fireEvent.click(box);
  fireEvent.click(screen.getByRole('button', { name: COPY.keepSelected(1) }));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]![1]).toEqual([2]);
});

it('stages a clicked single product locally and leaves a multi-product click unkeepable', async () => {
  items.value[1] = multiProductItem();
  pointSource.mockResolvedValue({ width: 200, height: 100, rgba: new Uint8Array(80000) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  stagePoint.mockResolvedValueOnce(false).mockImplementationOnce(async () => {
    items.value[1] = item(1, 'succeeded');
    return true;
  });
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const onOpenInAsk = vi.fn();
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onOpenInAsk={onOpenInAsk} project={project} />);
  await screen.findByText(COPY.needEngine(1));
  fireEvent.click(await screen.findByRole('button', { name: COPY.clickProduct }));
  const picker = await screen.findByRole('button', { name: COPY.productPicker('Photo b') });
  vi.spyOn(picker, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 200, 100));
  fireEvent.click(picker, { clientX: 200, clientY: 250, detail: 1 });
  await screen.findByText(COPY.pointRefused);
  expect(screen.queryByRole('checkbox', { name: COPY.select('Photo b') })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.sendToEngine(1) }));
  expect(onOpenInAsk).toHaveBeenCalledWith(['b']);
  fireEvent.click(picker, { clientX: 150, clientY: 250, detail: 1 });
  await screen.findByRole('checkbox', { name: COPY.select('Photo b') });
  expect(screen.queryByText(COPY.needEngine(1))).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.sendToEngine(1) })).toBeNull();
  expect(stagePoint.mock.calls.map(call => call[1])).toEqual([{ x: 0.5, y: 0.5 }, { x: 0.25, y: 0.5 }]);
  expect(keep).not.toHaveBeenCalled();
  expect(ports.publish).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('closes the picker and aborts its request when a different job reuses the row ordinal', async () => {
  items.value[1] = multiProductItem();
  useAutomationJobsStore.setState({ jobs: [completedJob('job'), completedJob('next-job')] });
  pointSource.mockResolvedValue({ width: 1, height: 1, rgba: new Uint8Array(4) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  stagePoint.mockReturnValue(new Promise(() => {}));
  const { rerender } = render(<ProjectMethodReview actions={null} jobId="job" project={project} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.clickProduct }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.productPicker('Photo b') }));
  expect(stagePoint).toHaveBeenCalledTimes(1);
  const signal = stagePoint.mock.calls[0]![2] as AbortSignal;
  expect(signal.aborted).toBe(false);

  items.value[1] = multiProductItem('next-job');
  rerender(<ProjectMethodReview actions={null} jobId="next-job" project={project} />);
  const nextButton = await screen.findByRole('button', { name: COPY.clickProduct });
  expect(screen.queryByRole('button', { name: COPY.productPicker('Photo b') })).toBeNull();
  expect(nextButton).toHaveProperty('disabled', false);
  expect(signal.aborted).toBe(true);
  fireEvent.click(nextButton);
  await screen.findByRole('button', { name: COPY.productPicker('Photo b') });
  expect(pointSource).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: 'next-job' }), expect.any(AbortSignal));
});

it('never renders a stored thumbnail that is not a bounded local image', async () => {
  items.value[0] = item(0, 'skipped', { needsCheck: true });
  const remote = { ...project, documents: project.documents.map((ref, i) => ({ ...ref, thumbnail: i === 1 ? 'https://example.test/thumb.png' : 'data:image/png;base64,iVBORw0KGgo=' })) } as LibraryProject;
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={remote} />);
  await screen.findByRole('img', { name: 'Photo a' });
  const sources = [...document.querySelectorAll('img')].map(img => img.getAttribute('src'));
  expect(sources).not.toContain('https://example.test/thumb.png');
  expect(sources).toContain('data:image/png;base64,iVBORw0KGgo=');
});

it('explains the check in words and shows what opening the two photos in Ask could cost', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  engine.setup = { maxModelCostMicros: 300_000, allowImageServices: true, maxImageCostMicros: 110_000 };
  const failed = (value: number) => JSON.stringify({ failures: ['background-residual:outside-method-threshold'],
    checks: [{ metric: 'subject-fill', required: true, status: 'pass', value: 0, reason: null }, { metric: 'background-residual', required: true, status: 'fail', value, reason: 'outside-method-threshold' }] });
  items.value = [item(0, 'skipped', { needsCheck: true, skipReason: 'x', methodFailureJson: failed(7.25) }), item(1, 'succeeded'), item(2, 'skipped', { needsCheck: true, skipReason: 'x', methodFailureJson: failed(5) })];
  const onOpenInAsk = vi.fn();
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onOpenInAsk={onOpenInAsk} project={project} />);
  const block = await waitFor(() => { const el = document.querySelector('[data-project-method-escalation]'); if (!el) throw new Error('missing'); return el as HTMLElement; });
  expect(block.getAttribute('data-project-method-escalation')).toBe('2');
  expect(within(block).getByText(COPY.needEngine(2))).toBeTruthy();
  expect(within(block).getByText(COPY.escalationCost(2, 410_000, 820_000))).toBeTruthy();
  const a = document.querySelector('[data-project-method-result="a"]') as HTMLElement;
  expect(a.textContent).toContain(COPY.needsCheck);
  expect(a.textContent).not.toContain('7.25');
  expect(onOpenInAsk).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fireEvent.click(within(block).getByRole('button', { name: COPY.sendToEngine(2) }));
  expect(onOpenInAsk).toHaveBeenCalledTimes(1);
  expect(onOpenInAsk).toHaveBeenCalledWith(['a', 'c']);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(keep).not.toHaveBeenCalled();
});

it('shows local next actions for a photo that needs a check and no engine action', async () => {
  const open = vi.fn();
  const settings = vi.fn();
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onChangeSettings={settings} onOpenInEditor={open} project={project} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.openInEditor }));
  expect(open).toHaveBeenCalledWith('b', expect.any(HTMLButtonElement));
  fireEvent.click(screen.getByRole('button', { name: COPY.changeSettings }));
  expect(settings).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: COPY.openInAsk })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.sendToEngine(1) })).toBeNull();
  expect(keep).not.toHaveBeenCalled();
});

it('compares before and after in the same card without keeping a result', async () => {
  const pixels = (value: number) => ({ width: 1, height: 1, rgba: new Uint8Array([value, value, value, 255]) });
  candidate.mockResolvedValue({ candidate: { preview: pixels(255), source: pixels(8) } });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={project} />);
  const after = await screen.findByRole('img', { name: `Photo a ${COPY.after}` });
  expect(after.parentElement?.classList.contains('grid-rows-[minmax(0,1fr)]')).toBe(true);
  const card = within(after.closest('li')!);
  fireEvent.click(card.getByRole('button', { name: COPY.compareBefore }));
  expect(card.getByRole('img', { name: `Photo a ${COPY.before}` })).toBe(after);
  fireEvent.click(card.getByRole('button', { name: COPY.compareAfter }));
  expect(card.getByRole('img', { name: `Photo a ${COPY.after}` })).toBe(after);
  expect(keep).not.toHaveBeenCalled();
});

it('never presents the original thumbnail as a prepared result while its preview loads', async () => {
  let finish!: (record: null) => void;
  candidate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const withThumbnail = { ...project, documents: project.documents.map(ref => ({ ...ref, thumbnail: 'data:image/png;base64,iVBORw0KGgo=' })) };
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={withThumbnail} />);
  const checkbox = await screen.findByRole('checkbox', { name: COPY.select('Photo a') });
  const card = within(checkbox.closest('li')!);
  expect(card.getByText(COPY.loadingPreview)).toBeTruthy();
  expect(card.queryByRole('img')).toBeNull();
  finish(null);
  expect(await card.findByText(COPY.previewUnavailable)).toBeTruthy();
});

it('shows the saved progress immediately after reopening a run', () => {
  const job = completedJob('job');
  useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'running', batchSummary: { nextOrdinal: 2 },
    plan: { projectMethod: { targets: Array(3).fill(null) } } } as unknown as AutomationJobRecord] });
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={project} />);
  expect(screen.getByText(COPY.preparing(2, 3))).toBeTruthy();
});

it('reports a later edit and opens that exact kept photo in the editor', async () => {
  items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'kept' } });
  undo.mockResolvedValue('edited');
  const open = vi.fn();
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onOpenInEditor={open} project={project} />);
  const button = await screen.findByRole('button', { name: COPY.undo });
  const card = within(button.closest('li')!);
  fireEvent.click(button);
  await card.findByText(COPY.undoOutcome.edited);
  expect(card.getByRole('button', { name: COPY.undo })).toHaveProperty('disabled', false);
  fireEvent.click(card.getByRole('button', { name: COPY.openInEditor }));
  expect(open).toHaveBeenCalledWith('a', expect.any(HTMLButtonElement));
});

it.each(['editor-busy', 'editor-check'] as const)('shows the %s recovery instruction with a retry on the same card', async outcome => {
  items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'kept' } });
  undo.mockResolvedValueOnce(outcome).mockImplementationOnce(async () => {
    items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'undone' } });
    return 'undone';
  });
  const open = vi.fn();
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onOpenInEditor={open} project={project} />);
  const button = await screen.findByRole('button', { name: COPY.undo });
  const card = within(button.closest('li')!);
  fireEvent.click(button);
  await card.findByText(COPY.undoOutcome[outcome]);
  if (outcome === 'editor-check') expect(card.getByRole('button', { name: COPY.openInEditor })).toBeTruthy();
  fireEvent.click(card.getByRole('button', { name: COPY.undo }));
  await card.findByText(COPY.undone);
  expect(undo).toHaveBeenCalledTimes(2);
});

it('reconciles a stale Undo record when the review opens', async () => {
  items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'undo-intent' } });
  reconcileUndo.mockResolvedValue('kept');
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={project} />);
  expect(await screen.findByRole('button', { name: COPY.undo })).toBeTruthy();
  expect(reconcileUndo).toHaveBeenCalledWith('job', items.value[0], expect.anything());
  expect(undo).not.toHaveBeenCalled();
});

it('shows a finished run with a missing result and the actions for that photo', async () => {
  const targets = project.documents.map(ref => ({ documentRefId: ref.id }));
  useAutomationJobsStore.setState({ jobs: [{ ...completedJob('job'), plan: { projectMethod: { targets } } } as unknown as AutomationJobRecord] });
  items.value = [item(0, 'succeeded', { methodResult: {} }), item(1, 'succeeded', { documentRefId: 'wrong-photo' })];
  const open = vi.fn();
  const settings = vi.fn();
  const ask = vi.fn();
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onOpenInEditor={open} onChangeSettings={settings} onOpenInAsk={ask} project={project} />);
  const missing = await screen.findAllByText(COPY.noResult);
  expect(missing).toHaveLength(2);
  expect(screen.getByText(COPY.reviewSummary(1, 1, 2, 0, 0))).toBeTruthy();
  expect(screen.queryByText(COPY.runStopped(1, 3))).toBeNull();
  const card = within(missing[1]!.closest('li')!);
  expect(card.queryByRole('checkbox')).toBeNull();
  fireEvent.click(card.getByRole('button', { name: COPY.openInEditor }));
  expect(open).toHaveBeenCalledWith('c', expect.any(HTMLButtonElement));
  fireEvent.click(card.getByRole('button', { name: COPY.openInAsk }));
  expect(ask).toHaveBeenCalledWith(['c']);
  fireEvent.click(screen.getByRole('button', { name: COPY.changeSettings }));
  expect(settings).toHaveBeenCalledTimes(1);
});

it('counts completed photos as running results arrive and reports an interrupted run honestly', async () => {
  const running = { ...completedJob('job'), status: 'running' as const, lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 }, outcome: null };
  useAutomationJobsStore.setState({ jobs: [running] });
  items.value = [item(0, 'succeeded'), item(1, 'running'), item(2, 'pending')];
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={project} />);
  await screen.findByText(COPY.preparing(1, 3));
  expect(screen.queryByRole('button', { name: COPY.keepPassing(1) })).toBeNull();
  items.value[1] = item(1, 'skipped', { skipReason: 'No result' });
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...running, updatedAt: 2 }] }));
  await screen.findByText(COPY.preparing(2, 3));
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...running, status: 'interrupted', lease: null, updatedAt: 3 }] }));
  await screen.findByText(COPY.runStopped(2, 3));
  expect(screen.getByText(COPY.notProcessed)).toBeTruthy();
});

it('names no cost when no engine limit has been chosen in this tab', async () => {
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" onOpenInAsk={vi.fn()} project={project} />);
  const block = await waitFor(() => { const el = document.querySelector('[data-project-method-escalation]'); if (!el) throw new Error('missing'); return el as HTMLElement; });
  expect(within(block).getByText(COPY.escalationNoCap)).toBeTruthy();
  expect(within(block).getByRole('button', { name: COPY.sendToEngine(1) })).toBeTruthy();
});

it.each([
  ['null', 'Original skip reason'],
  ['{"failures":"cropped-at-source-frame"}', 'Original skip reason'],
  ['{"failures":[42,"cropped-at-source-frame"]}', 'The product touches the edge of the photo.'],
])('keeps a row reviewable with partial failure data %s', async (methodFailureJson, reason) => {
  items.value[1] = item(1, 'skipped', { needsCheck: true, skipReason: 'Original skip reason', methodFailureJson });
  render(<ProjectMethodReview actions={null} jobId="job" onOpenInAsk={vi.fn()} project={project} />);
  expect(await screen.findByText(`${COPY.needsCheck}: ${reason}`)).toBeTruthy();
  expect(screen.getByText(COPY.needEngine(1))).toBeTruthy();
});
