// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { ProjectMethodReviewRasters, type ProjectMethodInspection } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { ProjectMethodBatchPool } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { createMethodCandidateRecord, materializeProjectMethodCandidate, validateMethodCandidate } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { prepareProjectMethodItem } from '@/lib/automation/project/jobs/projectMethodPrepareItem';
import { projectMethodTargetHead } from '@/lib/automation/project/jobs/projectMethodPlan';
import { projectMethodSource } from '@/lib/automation/project/jobs/projectMethodTypes';
import { keepProjectMethodResults, undoProjectMethodResult } from '@/lib/automation/project/jobs/projectMethodKeep';
import { ProjectMethodInspector } from './ProjectMethodInspector';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';

async function staged() {
  const setup = await methodJobTestSetup(() => 1000, false, [], { targetEdge: 720, sourceScale: 13 });
  const claim = await setup.database.claim('method-job', 'tab', 10000);
  if (claim.status !== 'claimed') throw new Error('Expected claim');
  const plan = claim.job.plan, target = plan.projectMethod!.targets[0]!;
  const input = { source: setup.sources[0]!, expected: projectMethodSource(target), definition: setup.version.definition,
    parameters: setup.proof.parameters, markSet: null, assertActive: () => undefined };
  const prepared = await prepareProjectMethodItem({ ...input, reviewDraft: true });
  if (prepared.kind !== 'passed' || prepared.result.status !== 'review-draft') throw new Error('Expected draft');
  const draft = await createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target));
  if (!await validateMethodCandidate(plan, draft)) throw new Error('Expected valid draft');
  await setup.database.stageNextMethodItem(claim.job.id, claim.fence, draft, plan);
  await setup.database.requestControl(claim.job.id, 'pause', 'tab');
  await setup.database.transition(claim.job.id, claim.fence, { status: 'paused' });
  return { setup, plan, draft, input, target };
}
const caches: ProjectMethodReviewRasters[] = [];
function cache(s: Awaited<ReturnType<typeof staged>>) {
  const value = new ProjectMethodReviewRasters(s.plan, s.draft.jobId, s.setup.database, 720 ** 2);
  caches.push(value);
  return value;
}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
afterEach(() => { cleanup(); for (const c of caches.splice(0)) c.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// Node's structuredClone backs fake IndexedDB; use its typed-array realm in this DOM fixture.
function useCloneRealm() {
  vi.stubGlobal('Uint8Array', structuredClone(new Uint8Array()).constructor);
  vi.stubGlobal('Float32Array', structuredClone(new Float32Array()).constructor);
}
beforeEach(useCloneRealm);
let fixture: Awaited<ReturnType<typeof staged>>;
let full: ProjectMethodInspection;
beforeAll(async () => {
  useCloneRealm();
  fixture = await staged();
  const result = await materializeProjectMethodCandidate(fixture.plan, fixture.draft);
  if (result.kind !== 'full') throw new Error('Expected native');
  full = { jobId: fixture.draft.jobId, ordinal: 0, payloadDigest: fixture.draft.payloadDigest, result };
}, 20000);

function display(inspect = vi.fn(async () => full)) {
  const rasters = cache(fixture);
  vi.spyOn(rasters, 'inspect').mockImplementation(inspect);
  const put = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: put } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const props = { jobId: full.jobId, ordinal: 0, plan: fixture.plan, title: 'A', rasters, refresh: 0, ready: true,
    onClose: vi.fn(), returnFocus: () => null };
  return { props, put, rasters };
}

it('displays exact native bytes, pans and toggles without changing borrowed arrays', async () => {
  const { props, put } = display();
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  render(<ProjectMethodInspector {...props} />);
  const after = await screen.findByRole('img', { name: COPY.after });
  if (full.result.kind !== 'full') throw new Error('Expected full');
  const pixels = full.result.record.candidate.preview;
  expect(put.mock.calls[0]![0]).toMatchObject({ width: 720, height: 720 });
  expect(hash(put.mock.calls[0]![0].data)).toBe(hash(pixels.rgba));
  expect(after.style.width).toBe('720px');
  const before = hash(full.result.record.candidate.source.rgba);
  fireEvent.keyDown(screen.getByRole('region', { name: COPY.viewport }), { key: 'ArrowRight' });
  fireEvent.click(screen.getByRole('radio', { name: COPY.before }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.fit }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.actual }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.after }));
  expect(hash(full.result.record.candidate.source.rgba)).toBe(before);
  expect(hash(put.mock.calls.at(-1)![0].data)).toBe(hash(pixels.rgba));
  expect(fetch).not.toHaveBeenCalled();
  expect(fixture.setup.publication.publish).not.toHaveBeenCalled();
  expect(fixture.setup.commands()).toBe(0);
});

it('shows a one-pixel native defect that is absent from the draft', async () => {
  if (full.result.kind !== 'full') throw new Error('Expected full');
  const record = structuredClone(full.result.record);
  record.candidate.preview.rgba.set([19, 231, 77, 255], (700 * 720 + 700) * 4);
  const native = { ...full, result: { kind: 'full' as const, record } };
  const { props, put } = display(vi.fn(async () => native));
  render(<ProjectMethodInspector {...props} />);
  await screen.findByRole('img', { name: COPY.after });
  expect(Array.from(put.mock.calls[0]![0].data.slice((700 * 720 + 700) * 4, (700 * 720 + 700) * 4 + 4))).toEqual([19, 231, 77, 255]);
  expect(fixture.draft.candidate.preview.width).toBe(640);
});

it.each([false, true])('never paints A or its title under B when loads race (late A: %s)', async lateA => {
  let resolveA = null as ((value: ProjectMethodInspection) => void) | null;
  let resolveB = null as ((value: ProjectMethodInspection) => void) | null;
  const { props, put } = display(vi.fn((ordinal: number) => new Promise(resolve => {
    if (ordinal === 0) resolveA = resolve; else resolveB = resolve;
  })));
  const view = render(<ProjectMethodInspector {...props} />);
  if (!lateA) await act(async () => resolveA!(full));
  view.rerender(<ProjectMethodInspector {...props} ordinal={1} title="B" />);
  put.mockClear();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByText(COPY.title('A'))).toBeNull();
  if (lateA) await act(async () => resolveA!(full));
  expect(put).not.toHaveBeenCalled();
  await act(async () => resolveB!({ ...full, ordinal: 1 }));
  expect(screen.getByRole('img', { name: COPY.after })).toBeTruthy();
  expect(screen.getByText(COPY.title('B'))).toBeTruthy();
});

it('invalidates same-row loads on refresh and disposes without throwing or native labels', async () => {
  const { props, rasters } = display();
  const view = render(<ProjectMethodInspector {...props} />);
  await screen.findByRole('img');
  vi.mocked(rasters.inspect).mockImplementation(() => new Promise(() => undefined));
  view.rerender(<ProjectMethodInspector {...props} refresh={1} />);
  expect(screen.queryByRole('img')).toBeNull();
  act(() => rasters.dispose());
  expect(screen.getByText(COPY.noPreview)).toBeTruthy();
  expect(screen.queryByRole('radio', { name: COPY.actual })).toBeNull();
});

describe('without a full-size raster', () => {
  const none = () => vi.fn(async () => undefined as unknown as ProjectMethodInspection);
  it('shows a result that was never a draft at its own size, with a true Meta line and 100% available', async () => {
    const { props } = display(none());
    const { deferredRaster: _drop, ...whole } = fixture.draft.candidate;
    const readDraft = vi.fn(async () => whole);
    render(<ProjectMethodInspector {...props} readDraft={readDraft} />);
    const after = await screen.findByRole('img', { name: COPY.after });
    expect(after.style.width).toBe('640px');
    expect(screen.getByText(COPY.shownAtFullSize(640, 640))).toBeTruthy();
    expect(screen.getByRole('radio', { name: COPY.actual }).getAttribute('aria-disabled')).toBeNull();
    fireEvent.keyDown(screen.getByRole('region', { name: COPY.viewport }), { key: 'b' });
    expect(await screen.findByRole('img', { name: COPY.before })).toBeTruthy();
  });
  it('shows a true draft as a draft, and gives the disabled 100% its reason', async () => {
    const { props } = display(none());
    render(<ProjectMethodInspector {...props} readDraft={async () => fixture.draft.candidate} />);
    await screen.findByRole('img', { name: COPY.after });
    expect(screen.getByText(COPY.draftOnly, { selector: '[data-inspector-meta]' })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${COPY.actual}. Unavailable: ${COPY.draftOnly}` }).getAttribute('aria-disabled')).toBe('true');
  });
  it('says so, rather than opening an empty sheet, when the draft is gone too', async () => {
    const { props } = display(none());
    render(<ProjectMethodInspector {...props} readDraft={async () => null} />);
    expect(await screen.findByText(COPY.noPreview)).toBeTruthy();
  });
});

it('never calls a failed full-size check 100 percent and exposes no After pixels', async () => {
  const value: ProjectMethodInspection = { ...full, result: { kind: 'needs-check', receipt: { ...fixture.draft.receipt, failures: ['execution-time-limit'] } } };
  const { props } = display(vi.fn(async () => value));
  render(<ProjectMethodInspector {...props} />);
  await screen.findByText(COPY.failed(['execution-time-limit']));
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByRole('radio', { name: COPY.actual })).toBeNull();
});

it('preserves busy-scene subject route and capability context in full-size refusal copy', async () => {
  const busy: ProjectMethodInspection = {
    ...full,
    result: {
      kind: 'needs-check',
      receipt: {
        ...fixture.draft.receipt,
        failures: ['not-separated'],
        subject: { route: 'busy-scene', confidence: 0, borderContact: 0, reason: 'not-separated' },
      },
    },
  };
  const { props: busyProps } = display(vi.fn(async () => busy));
  const { unmount } = render(<ProjectMethodInspector {...busyProps} />);
  await screen.findByText(COPY.failed(['not-separated'], { subjectRoute: 'busy-scene' }));
  expect(screen.getByText(/The background is too busy\./)).toBeTruthy();
  unmount();

  const stepHeld: ProjectMethodInspection = {
    ...full,
    result: {
      kind: 'needs-check',
      receipt: {
        ...fixture.draft.receipt,
        failures: ['capability-verdict:Check glare'],
        failedCapability: {
          capabilityId: 'check-glare',
          name: 'Check glare',
          outputKind: 'verdict',
          code: 'capability-verdict',
          reasonText: 'Strong glare across the label.',
        },
      },
    },
  };
  const { props: stepProps } = display(vi.fn(async () => stepHeld));
  render(<ProjectMethodInspector {...stepProps} />);
  await screen.findByText('Full-size check failed: Strong glare across the label.');
});

describe('ReviewRasters inspection', () => {
  it.each([false, true])('reuses prepared work and a following real serial Keep (prepared: %s)', async prepared => {
    const s = await staged(), rasters = cache(s);
    const calls = vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize').mockImplementation(materializeProjectMethodCandidate);
    const original = structuredClone(s.setup.project.documents);
    const sourceHash = hash(s.draft.candidate.source.rgba);
    if (prepared) {
      rasters.beginKeep([0]);
      await rasters.take(s.plan, s.draft);
    }
    const beforeCalls = calls.mock.calls.length;
    const [a, b] = await Promise.all([rasters.inspect(0), rasters.inspect(0)]);
    expect(a?.result.kind).toBe('full');
    expect(b).toEqual(a);
    expect(calls.mock.calls.length - beforeCalls).toBe(prepared ? 0 : 1);
    expect(s.setup.commands()).toBe(0);
    expect(s.setup.project.documents).toEqual(original);
    expect(s.setup.publication.publish).not.toHaveBeenCalled();
    const ports = { database: s.setup.database, ...s.setup.publication, reviewRasters: rasters, materializeCandidate: vi.fn(materializeProjectMethodCandidate) };
    expect(await keepProjectMethodResults(s.draft.jobId, [0], ports)).toEqual(['kept']);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(ports.materializeCandidate).not.toHaveBeenCalled();
    if (a?.result.kind !== 'full') throw new Error('Expected full');
    const serial = await prepareProjectMethodItem(s.input);
    if (serial.kind !== 'passed' || serial.result.status !== 'checks-passed') throw new Error('Expected serial');
    const published = s.setup.publication.publish.mock.calls[0]![0].candidate.candidate.preview.rgba;
    expect(hash(a.result.record.candidate.preview.rgba)).toBe(hash(published));
    expect(hash(published)).toBe(hash(serial.result.candidate.preview.rgba));
    expect(hash(s.draft.candidate.source.rgba)).toBe(sourceHash);
    expect(s.setup.commands()).toBe(1);
    expect(await undoProjectMethodResult(s.draft.jobId, 0, ports)).toBe('undone');
    expect(s.setup.project.documents).toEqual(original);
  }, 20000);

  it('reads nondeferred records without materialization and refuses replacement and disposal', async () => {
    if (full.result.kind !== 'full') throw new Error('Expected full');
    const record = full.result.record;
    const read = vi.fn(async () => record);
    const rasters = new ProjectMethodReviewRasters(fixture.plan, full.jobId, { readMethodCandidate: read }, 720 ** 2);
    caches.push(rasters);
    const calls = vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize');
    expect((await rasters.inspect(0))?.result).toMatchObject({ kind: 'full' });
    expect(calls).not.toHaveBeenCalled();
    read.mockResolvedValue({ ...record, payloadDigest: 'replacement' });
    expect(await rasters.inspect(0)).toBeUndefined();
    rasters.dispose();
    expect(await rasters.inspect(0)).toBeUndefined();
  }, 20000);

  it('settles a queued inspector on disposal and preserves timeout retry for Keep', async () => {
    const rasters = cache(fixture);
    vi.stubGlobal('requestIdleCallback', vi.fn(() => 1));
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    const waiting = rasters.inspect(0);
    await act(async () => { await Promise.resolve(); });
    rasters.dispose();
    expect(await waiting).toBeUndefined();
    const other = cache(fixture);
    vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize').mockResolvedValue({ kind: 'needs-check', receipt: { ...fixture.draft.receipt, failures: ['execution-time-limit'] } });
    other.beginKeep([0]);
    expect((await other.inspect(0))?.result.kind).toBe('needs-check');
    expect(await other.take(fixture.plan, fixture.draft)).toBeUndefined();
  });
});

it('settles inspection when completed entries fill the unchanged byte budget', async () => {
  if (full.result.kind !== 'full') throw new Error('Expected full');
  const rasters = cache(fixture);
  const calls = vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize').mockResolvedValue(full.result);
  rasters.beginKeep([0]);
  await rasters.take(fixture.plan, fixture.draft);
  // Budget saturation itself is a scheduling concern, independent of pixel validation.
  Reflect.set(rasters, 'bytes', 2 ** 32);
  const read = vi.spyOn(fixture.setup.database, 'readMethodCandidate').mockImplementation(async (_job, ordinal) => ({ ...fixture.draft, ordinal }));
  expect(await rasters.inspect(1)).toBeUndefined();
  expect(calls).toHaveBeenCalledTimes(1);
  read.mockRestore();
});

it('refuses a replaced digest after the queued preparation finishes', async () => {
  const rasters = cache(fixture);
  let finish = null as ((value: typeof full.result) => void) | null;
  const prepare = vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  let current = fixture.draft;
  vi.spyOn(fixture.setup.database, 'readMethodCandidate').mockImplementation(async () => current);
  rasters.beginKeep([0]);
  const inspection = rasters.inspect(0);
  await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  current = { ...current, payloadDigest: 'replacement-during-prepare' };
  finish!(full.result);
  expect(await inspection).toBeUndefined();
});

it('promotes the requested pending row without dropping other work or making a second pool', async () => {
  const idle = vi.fn<(callback: IdleRequestCallback) => number>(() => 1);
  vi.stubGlobal('requestIdleCallback', idle);
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  vi.spyOn(fixture.setup.database, 'readMethodCandidate').mockImplementation(async (_job, ordinal) => ({ ...fixture.draft, ordinal }));
  const prepare = vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize').mockResolvedValue({ kind: 'needs-check', receipt: fixture.draft.receipt });
  const rasters = cache(fixture);
  rasters.updateReview([0, 1, 2], false);
  const inspection = rasters.inspect(2);
  await act(async () => { await Promise.resolve(); });
  idle.mock.calls[0]![0]({ didTimeout: false, timeRemaining: () => 10 });
  expect((await inspection)?.ordinal).toBe(2);
  expect(prepare.mock.calls[0]![1].ordinal).toBe(2);
  expect(prepare).toHaveBeenCalledOnce();
  expect(idle).toHaveBeenCalledTimes(2);
});

it('drops a late completion after the inspector closes', async () => {
  let finish = null as ((value: ProjectMethodInspection) => void) | null;
  const { props, put } = display(vi.fn(() => new Promise(resolve => { finish = resolve; })));
  const view = render(<ProjectMethodInspector {...props} />);
  view.unmount();
  await act(async () => finish!(full));
  expect(put).not.toHaveBeenCalled();
});

describe('inspector keys', () => {
  const pressed = (name: string) => {
    const radio = screen.queryByRole('radio', { name });
    return radio ? radio.getAttribute('aria-checked') : screen.getByRole('button', { name }).getAttribute('aria-pressed');
  };
  const anyOrdinal = () => vi.fn(async (ordinal: number) => ({ ...full, ordinal }));

  it('pages with J and K once each, and leaves modifiers, text fields and arrows alone', async () => {
    const { props } = display();
    const next = vi.fn(), previous = vi.fn(), outer = vi.fn();
    render(<div onKeyDown={outer}><ProjectMethodInspector {...props} next={next} previous={previous} /></div>);
    const viewport = await screen.findByRole('region', { name: COPY.viewport });
    expect(fireEvent.keyDown(viewport, { key: 'j' })).toBe(false);
    expect(next).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('button', { name: COPY.close }), { key: 'K' });
    expect(previous).toHaveBeenCalledTimes(1);
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) fireEvent.keyDown(viewport, { key: 'j', ...modifier });
    const input = document.createElement('input');
    viewport.append(input);
    fireEvent.keyDown(input, { key: 'j' });
    const plane = () => viewport.querySelector<HTMLElement>('[data-inspector-plane]')!.style.transform;
    const start = plane();
    fireEvent.keyDown(viewport, { key: 'ArrowRight' });
    fireEvent.keyDown(viewport, { key: 'ArrowDown' });
    expect([next.mock.calls.length, previous.mock.calls.length]).toEqual([1, 1]);
    expect(start).toContain('translate(');
    expect(props.onClose).not.toHaveBeenCalled();
    // Review's own J/K never also moves the grid behind the inspector.
    expect(outer.mock.calls.filter(([event]) => ['j', 'k'].includes(event.key.toLowerCase()))).toHaveLength(0);
  });

  it('does nothing on J at the last photo', async () => {
    const { props } = display();
    const previous = vi.fn();
    render(<ProjectMethodInspector {...props} previous={previous} />);
    fireEvent.keyDown(await screen.findByRole('region', { name: COPY.viewport }), { key: 'j' });
    expect(previous).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('keeps Fit and Before pressed when the photo changes', async () => {
    const { props } = display(anyOrdinal() as never);
    const view = render(<ProjectMethodInspector {...props} />);
    fireEvent.click(await screen.findByRole('radio', { name: COPY.fit }));
    fireEvent.click(screen.getByRole('radio', { name: COPY.before }));
    expect([pressed(COPY.fit), pressed(COPY.before)]).toEqual(['true', 'true']);
    view.rerender(<ProjectMethodInspector {...props} ordinal={1} title="B" />);
    await screen.findByRole('img', { name: COPY.before });
    expect(screen.getByRole('dialog', { name: COPY.title('B') })).toBeTruthy();
    expect([pressed(COPY.fit), pressed(COPY.actual), pressed(COPY.before), pressed(COPY.after)]).toEqual(['true', 'false', 'true', 'false']);
  });

  it('toggles Fit with F and Before/After with B', async () => {
    const { props } = display();
    render(<ProjectMethodInspector {...props} />);
    const viewport = await screen.findByRole('region', { name: COPY.viewport });
    expect([pressed(COPY.fit), pressed(COPY.after)]).toEqual(['false', 'true']);
    expect(fireEvent.keyDown(viewport, { key: 'f' })).toBe(false);
    expect([pressed(COPY.fit), pressed(COPY.actual)]).toEqual(['true', 'false']);
    fireEvent.keyDown(viewport, { key: 'F' });
    expect([pressed(COPY.fit), pressed(COPY.actual)]).toEqual(['false', 'true']);
    fireEvent.keyDown(viewport, { key: 'b' });
    expect([pressed(COPY.before), pressed(COPY.after)]).toEqual(['true', 'false']);
    expect(screen.getByRole('img', { name: COPY.before })).toBeTruthy();
    fireEvent.keyDown(viewport, { key: 'b' });
    expect(pressed(COPY.after)).toBe('true');
    // Cmd+F stays the browser's.
    expect(fireEvent.keyDown(viewport, { key: 'f', metaKey: true })).toBe(true);
    expect(pressed(COPY.fit)).toBe('false');
  });

  it('labels the photo while Before shows, and a held B goes back to the view it came from', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { props } = display();
    render(<ProjectMethodInspector {...props} />);
    const viewport = await screen.findByRole('region', { name: COPY.viewport });
    const pills = () => [...document.querySelectorAll('[data-before-pill]')].map(pill => pill.textContent);
    expect(pills()).toEqual([]);
    fireEvent.keyDown(viewport, { key: 's' });
    expect(pills()).toEqual(['Before', 'After']);
    fireEvent.keyDown(viewport, { key: 'b' });
    // Auto-repeat of a held key never flips the view.
    fireEvent.keyDown(viewport, { key: 'b', repeat: true });
    expect(pills()).toEqual(['Before']);
    now.mockReturnValue(1500);
    fireEvent.keyUp(viewport, { key: 'b' });
    expect(pressed(COPY.split)).toBe('true');
    // A tap stays.
    fireEvent.keyDown(viewport, { key: 'b' });
    now.mockReturnValue(1580);
    fireEvent.keyUp(viewport, { key: 'b' });
    expect(pressed(COPY.before)).toBe('true');
    now.mockRestore();
  });

  it('names the keys in its help and still closes on Escape, handing focus back to the opener', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    const { props } = display();
    const view = render(<ProjectMethodInspector {...props} returnFocus={() => opener} />);
    const dialog = await screen.findByRole('dialog');
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent).toMatch(/J and K.*F.*B/);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });
});

it('loads a ready row exactly once through the extracted viewport, however it is panned, fitted or toggled', async () => {
  const inspect = vi.fn(async () => full);
  const { props } = display(inspect);
  render(<ProjectMethodInspector {...props} />);
  await screen.findByRole('img', { name: COPY.after });
  const viewport = screen.getByRole('region', { name: COPY.viewport });
  for (const key of ['ArrowRight', 'ArrowDown', 'f', 'b', 'f', 'b']) fireEvent.keyDown(viewport, { key });
  for (const name of [COPY.fit, COPY.before, COPY.actual, COPY.after]) fireEvent.click(screen.getByRole('radio', { name }));
  expect(inspect).toHaveBeenCalledTimes(1);
  expect(inspect).toHaveBeenCalledWith(0);
  expect(screen.getByRole('img', { name: COPY.after })).toBeTruthy();
});

describe('triage loupe', () => {
  const pressed = (name: string) => {
    const radio = screen.queryByRole('radio', { name });
    return radio ? radio.getAttribute('aria-checked') : screen.getByRole('button', { name }).getAttribute('aria-pressed');
  };

  it('toggles the Look guides with G over the output plane, at the Look margin', async () => {
    const { props } = display();
    render(<ProjectMethodInspector {...props} guides={{ margin: 0.1 }} />);
    const viewport = await screen.findByRole('region', { name: COPY.viewport });
    await screen.findByRole('img', { name: COPY.after });
    expect(pressed(COPY.guides)).toBe('false');
    expect(viewport.querySelector('[data-method-guides]')).toBeNull();
    expect(fireEvent.keyDown(viewport, { key: 'g' })).toBe(false);
    expect(pressed(COPY.guides)).toBe('true');
    const box = viewport.querySelector<HTMLElement>('[data-method-guides] [data-method-guide="margin"]')!;
    expect([box.style.left, box.style.top, box.style.right, box.style.bottom]).toEqual(['10%', '10%', '10%', '10%']);
    expect(viewport.querySelector<HTMLElement>('[data-method-guide="baseline"]')!.style.top).toBe('90%');
    fireEvent.click(screen.getByRole('button', { name: COPY.guides }));
    expect(viewport.querySelector('[data-method-guides]')).toBeNull();
  });

  it('has no Guides control when the Look has no margin to show', async () => {
    const { props } = display();
    render(<ProjectMethodInspector {...props} />);
    const viewport = await screen.findByRole('region', { name: COPY.viewport });
    fireEvent.keyDown(viewport, { key: 'g' });
    expect(screen.queryByRole('button', { name: COPY.guides })).toBeNull();
    expect(viewport.querySelector('[data-method-guides]')).toBeNull();
  });

  it('auto-advances after Hold only when switched on with A, and never after Unhold', async () => {
    const { props } = display();
    const next = vi.fn(), onHold = vi.fn(), onAutoAdvance = vi.fn();
    const view = render(<ProjectMethodInspector {...props} next={next} onHold={onHold} autoAdvance={false} onAutoAdvance={onAutoAdvance} />);
    const viewport = await screen.findByRole('region', { name: COPY.viewport });
    fireEvent.keyDown(viewport, { key: 'h' });
    expect([onHold.mock.calls.length, next.mock.calls.length]).toEqual([1, 0]);
    expect(fireEvent.keyDown(viewport, { key: 'a' })).toBe(false);
    expect(onAutoAdvance).toHaveBeenLastCalledWith(true);
    view.rerender(<ProjectMethodInspector {...props} next={next} onHold={onHold} autoAdvance onAutoAdvance={onAutoAdvance} />);
    expect(pressed(COPY.autoAdvance)).toBe('true');
    fireEvent.keyDown(viewport, { key: 'h' });
    expect([onHold.mock.calls.length, next.mock.calls.length]).toEqual([2, 1]);
    // Unhold is a correction: stay on the photo.
    view.rerender(<ProjectMethodInspector {...props} next={next} onHold={onHold} held autoAdvance onAutoAdvance={onAutoAdvance} />);
    fireEvent.keyDown(viewport, { key: 'h' });
    expect([onHold.mock.calls.length, next.mock.calls.length]).toEqual([3, 1]);
    // A disabled Hold neither holds nor moves.
    view.rerender(<ProjectMethodInspector {...props} next={next} onHold={onHold} holdDisabled autoAdvance onAutoAdvance={onAutoAdvance} />);
    fireEvent.keyDown(viewport, { key: 'h' });
    expect([onHold.mock.calls.length, next.mock.calls.length]).toEqual([3, 1]);
  });

  it('asks for both neighbours once, next first, only after the current one has loaded', async () => {
    let finish = null as ((value: ProjectMethodInspection) => void) | null;
    const { props } = display(vi.fn(() => new Promise<ProjectMethodInspection>(resolve => { finish = resolve; })));
    const prefetch = vi.fn();
    render(<ProjectMethodInspector {...props} nextOrdinal={4} previousOrdinal={2} prefetch={prefetch} />);
    await act(async () => { await Promise.resolve(); });
    expect(prefetch).not.toHaveBeenCalled();
    await act(async () => finish!(full));
    await screen.findByRole('img', { name: COPY.after });
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith([4, 2]);
    // Panning, Fit, Before/After and Split never ask again.
    for (const key of ['f', 'b', 's', 'ArrowRight']) fireEvent.keyDown(screen.getByRole('region', { name: COPY.viewport }), { key });
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it('passes the rasters an ordinal list they accept: the first photo warms only the next one', async () => {
    const { props, rasters } = display();
    const prefetch = vi.spyOn(rasters, 'prefetch');
    render(<ProjectMethodInspector {...props} nextOrdinal={1} prefetch={ordinals => rasters.prefetch(ordinals)} />);
    await screen.findByRole('img', { name: COPY.after });
    expect(prefetch).toHaveBeenCalledExactlyOnceWith([1]);
  });

  it('splits Before and After with S around the view centre and leaves Split with S or B', async () => {
    const { props } = display();
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? 400 : 0; });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? 300 : 0; });
    render(<ProjectMethodInspector {...props} />);
    await screen.findByRole('img', { name: COPY.after });
    const viewport = screen.getByRole('region', { name: COPY.viewport });
    const split = screen.getByRole('radio', { name: COPY.split });
    expect(split.getAttribute('aria-checked')).toBe('false');
    fireEvent.keyDown(viewport, { key: 's' });
    expect(split.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('img', { name: COPY.before })).toBeTruthy();
    expect(screen.getByRole('img', { name: COPY.after })).toBeTruthy();
    // Before covers the plane left of the viewport's centre line, in plane pixels.
    const plane = document.querySelector<HTMLElement>('[data-inspector-plane]')!;
    const [x] = /translate\((-?[\d.]+)px/.exec(plane.style.transform)!.slice(1).map(Number);
    const clip = document.querySelector<HTMLElement>('[data-inspector-split]')!.style.clipPath;
    expect(clip).toBe(`inset(0 ${Math.round(720 - Math.min(720, Math.max(0, 200 - x!)))}px 0 0)`);
    // The divider moves with its own arrow keys, without panning the photo under it.
    const divider = screen.getByRole('slider', { name: COPY.splitDivider });
    const resting = plane.style.transform;
    fireEvent.keyDown(divider, { key: 'ArrowRight', shiftKey: true });
    expect(divider.getAttribute('aria-valuenow')).toBe('60');
    expect(document.querySelector<HTMLElement>('[data-inspector-split]')!.style.clipPath).not.toBe(clip);
    expect(plane.style.transform).toBe(resting);
    fireEvent.keyDown(viewport, { key: 's' });
    expect(split.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('img', { name: COPY.before })).toBeNull();
    fireEvent.click(split);
    fireEvent.keyDown(viewport, { key: 'b' });
    expect(screen.getByRole('radio', { name: COPY.before }).getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('[data-inspector-split]')).toBeNull();
  });

  it('opens the photo in the editor with E or the button, and offers neither without a handler', async () => {
    const { props } = display();
    const open = vi.fn();
    const view = render(<ProjectMethodInspector {...props} />);
    await screen.findByRole('img', { name: COPY.after });
    const viewport = screen.getByRole('region', { name: COPY.viewport });
    expect(screen.queryByRole('button', { name: COPY.openInEditor })).toBeNull();
    fireEvent.keyDown(viewport, { key: 'e' });
    view.rerender(<ProjectMethodInspector {...props} onOpenInEditor={open} />);
    const button = screen.getByRole('button', { name: COPY.openInEditor });
    fireEvent.keyDown(viewport, { key: 'e' });
    expect(open).toHaveBeenCalledExactlyOnceWith(button);
    // Modified keys and typing are left alone.
    fireEvent.keyDown(viewport, { key: 'e', metaKey: true });
    fireEvent.click(button);
    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[1]![0]).toBe(button);
  });
});
