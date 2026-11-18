// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept')));
const ports = vi.hoisted(() => ({ publish: vi.fn(), undo: vi.fn(), readSource: vi.fn() }));
const pointSource = vi.hoisted(() => vi.fn());
const stagePoint = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: keep, undoProjectMethodResult: vi.fn() }));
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
  items.value = [item(0, 'succeeded'), item(1, 'skipped', { needsCheck: true, skipReason: 'x', methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }), item(2, 'succeeded')];
  useAutomationJobsStore.setState({ jobs: [completedJob('job')] });
});
afterEach(() => { engine.setup = null; cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); keep.mockClear(); pointSource.mockReset(); stagePoint.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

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
  expect(screen.getByRole('button', { name: COPY.keepSelected(0) })).toHaveProperty('disabled', true);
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
  const remote = { ...project, documents: project.documents.map((ref, i) => ({ ...ref, thumbnail: i === 1 ? 'https://example.test/thumb.png' : 'data:image/png;base64,iVBORw0KGgo=' })) } as LibraryProject;
  render(<ProjectMethodReview actions={{} as CanvasActions} jobId="job" project={remote} />);
  await screen.findByRole('checkbox', { name: COPY.select('Photo c') });
  const sources = [...document.querySelectorAll('img')].map(img => img.getAttribute('src'));
  expect(sources).not.toContain('https://example.test/thumb.png');
  expect(sources.length).toBeGreaterThan(0);
});

it('lists the photos that failed a check with the measured value, plans N engine requests at the per-photo cap, and sends nothing until pressed', async () => {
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
  expect(within(a).getByText(COPY.measured('background-residual', 7.25))).toBeTruthy();
  expect(onOpenInAsk).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fireEvent.click(within(block).getByRole('button', { name: COPY.sendToEngine(2) }));
  expect(onOpenInAsk).toHaveBeenCalledTimes(1);
  expect(onOpenInAsk).toHaveBeenCalledWith(['a', 'c']);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(keep).not.toHaveBeenCalled();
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
