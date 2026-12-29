// @vitest-environment jsdom
import { usePhotosBeingRedone } from '@/ui/projects/photosBeingRedone';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { clearProjectAskFixNote, projectAskFixNoteFor } from '@/lib/library/projectAskFixNote';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange, newestTakenBackChange } from '@/state/projectUndoStack';
import { redoProjectGridChange, undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { NEED_YOU_COPY } from './needYouCopy';

// The project grid's grouped "need you" row with the real queue, Fix ledger and decision store behind it.

const items = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.list, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const review = vi.hoisted(() => ({ openHeldPhoto: vi.fn(), keepShownOutline: vi.fn(async () => undefined), runWithShownOutline: vi.fn() }));
vi.mock('@/ui/projects/project-methods-lazy/showProductReview', () => review);
vi.mock('@/ui/projects/project-methods-lazy/RgbaView', () => ({ RgbaView: () => null }));
// jsdom has neither the theme's colors nor a canvas to draw the outline on.
vi.mock('@/lib/selection/subjectBackgroundFill', () => ({ parseHexBackgroundColor: () => [0, 0, 0] }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueNeedYou } = await import('./CatalogueCheckStrip');
const { resetPendingProjectMethodFixes } = await import('@/ui/projects/project-methods-lazy/ProjectMethodFixMenu');

const JOB = 'job-1';
// Two photos held at the frame's edge, one for text over the product.
const FAILURES = ['cropped-at-source-frame', 'overlay-text', 'cropped-at-source-frame'];
const refId = (ordinal: number) => `p${String(ordinal)}`;
const head = (key: string) => ({ headTileDocumentId: `t-${key}`, revisionAtAdd: null, versionCount: 0 });
const photo = (id: string) => ({ id, title: `Photo ${id}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` } }) as LibraryDocumentRef;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: FAILURES.map((_, i) => photo(refId(i))) } as LibraryProject;

beforeEach(async () => {
  localStorage.clear();
  resetPendingProjectMethodFixes();
  useLibraryStore.setState({ projects: [project] });
  items.list = FAILURES.map((failure, ordinal) => ({ jobId: JOB, ordinal, attachmentId: `m:${String(ordinal)}`,
    documentRefId: refId(ordinal), startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
    methodFailureSourceHead: head(refId(ordinal)), methodFailureJson: JSON.stringify({ failures: [failure] }) }));
  const versionJson = JSON.stringify(await sampleTestVersion());
  useAutomationJobsStore.setState({ jobs: [{ id: JOB, status: 'succeeded', lease: null, updatedAt: 1,
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: project.id },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: FAILURES.map((_, i) => ({ documentRefId: refId(i), ...head(refId(i)) })) } } }] as unknown as AutomationJobRecord[] });
});
afterEach(() => {
  cleanup();
  clearProjectAskFixNote(project.id);
  useAutomationJobsStore.setState({ jobs: [] });
});

type Extra = Partial<Parameters<typeof CatalogueNeedYou>[0]>;
function mount(onOpenInAsk: ((id: string) => boolean) | undefined = vi.fn(() => true), extra: Extra = {}) {
  render(<CatalogueNeedYou project={project} jobId={JOB} held={project.documents} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span data-testid={`tile-${ref.id}`}>{ref.title}</span>} onOpenInAsk={onOpenInAsk} {...extra} />);
  return onOpenInAsk;
}
/** A ready result of the run that the person set aside: it has no open check. */
const ASIDE = photo('p7');
/** The group headed by this reason, once the run's rows are read and the photos have their reasons. */
async function group(reason: string) {
  await waitFor(() => expect(document.querySelector(`[data-need-you-group="${reason}"]`)).not.toBeNull());
  return document.querySelector<HTMLElement>(`[data-need-you-group="${reason}"]`)!;
}
const stored = () => {
  const read = createProjectMethodGroupDecisions(project).load(JOB);
  return read.ok ? [...read.records.values()].map(record => [record.documentRefId, record.kind]).sort() : null;
};

it('groups held photos by reason, each with Fix with Ask, Use Originals (n) and Leave Out (n), and no check strip', async () => {
  mount();
  const edge = await group('cropped-at-edge');
  const text = await group('overlay-text');
  const decisions = (line: HTMLElement) => [...line.querySelectorAll('[data-need-you-action]')].map(button => button.textContent);
  expect(decisions(edge)).toEqual(['Fix First with Ask', 'Use the Originals (2)', 'Leave Out (2)']);
  expect(decisions(text)).toEqual(['Fix with Ask', 'Use the Original', 'Leave It Out']);
  // One line per reason; the full tiles open under it.
  expect(within(edge).queryAllByTestId(/^tile-/)).toEqual([]);
  await userEvent.click(within(edge).getByRole('button', { name: 'Show photos: Touches the edge' }));
  expect(within(edge).getAllByTestId(/^tile-/).map(tile => tile.dataset.testid)).toEqual(['tile-p0', 'tile-p2']);
  expect(document.querySelector('[data-catalogue-check-strip]')).toBeNull();
  expect(document.querySelector('kbd')).toBeNull();
});

it('Use Originals records Review\'s own decision for every photo of the group, and Undo takes them back', async () => {
  mount();
  await userEvent.click(within(await group('cropped-at-edge')).getByRole('button', { name: 'Use the Originals (2)' }));
  expect(stored()).toEqual([['p0', 'original'], ['p2', 'original']]);
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(stored()).toEqual([]);
});

it('takes no decision while Ask keeps photos behind the page', async () => {
  mount(undefined, { waitReason: 'Ask is keeping photos.' });
  const line = await group('cropped-at-edge');
  for (const name of [/Use the Originals/, /Leave Out/]) fireEvent.click(within(line).getByRole('button', { name }));
  expect(stored()).toEqual([]);
});

it('the row’s Undo and Cmd+Z never take one press back twice, in any order, and the row says only what is true', async () => {
  const user = userEvent.setup();
  clearProjectChanges(project.id);
  useLibraryStore.setState({ projects: [project] });
  try {
    mount();
    const own = () => screen.queryByRole('button', { name: 'Undo' });
    const line = () => document.querySelector('[data-catalogue-need-you-message] p')?.textContent ?? null;
    const step = () => newestProjectChange(project.id, 1);
    const cmdZ = () => act(async () => { await undoProjectGridChange(step()!); });
    const redo = () => act(async () => { await redoProjectGridChange(newestTakenBackChange(project.id, 1)!); });
    const both = [['p0', 'omit'], ['p2', 'omit']];
    await user.click(within(await group('cropped-at-edge')).getByRole('button', { name: 'Leave Out (2)' }));
    await waitFor(() => expect(step()).not.toBeNull());
    const made = line();
    // Cmd+Z: the row's Undo and its sentence go. Redo: both come back, and that Undo acts on the remade choice.
    await cmdZ();
    expect([stored(), own(), line(), step()]).toEqual([[], null, null, null]);
    await redo();
    expect([stored(), line()]).toEqual([both, made]);
    await user.click(own()!);
    expect([stored(), own(), step()]).toEqual([[], null, null]);
    expect(line()).toBeTruthy();
    // Redo after the row's own Undo: "needs you again" would now be false.
    await redo();
    expect([stored(), own(), line()]).toEqual([both, null, null]);
    await cmdZ();
    expect([stored(), step()]).toEqual([[], null]);
  } finally {
    clearProjectChanges(project.id);
    act(() => useLibraryStore.setState({ projects: [] }));
  }
});

it('Leave Out records the left-out decision for that group only', async () => {
  mount();
  await userEvent.click(within(await group('overlay-text')).getByRole('button', { name: 'Leave It Out' }));
  expect(stored()).toEqual([['p1', 'omit']]);
});

it('Fix with Ask opens the group\'s first photo in Ask with the group\'s reason as its opening note', async () => {
  const onOpenInAsk = mount();
  await userEvent.click(within(await group('cropped-at-edge')).getByRole('button', { name: 'Fix First with Ask' }));
  expect(onOpenInAsk).toHaveBeenCalledExactlyOnceWith('p0');
  expect(projectAskFixNoteFor(project.id, project.documents[0]!)).toMatchObject({ documentRefId: 'p0', kind: 'cropped-at-edge', jobId: JOB });
  expect(stored()).toEqual([]);
});

it('Fix with Ask records the group count and reason label for multi-photo groups, and omits them for a group of one', async () => {
  mount();
  await userEvent.click(within(await group('cropped-at-edge')).getByRole('button', { name: 'Fix First with Ask' }));
  expect(projectAskFixNoteFor(project.id, project.documents[0]!)).toMatchObject({
    documentRefId: 'p0',
    kind: 'cropped-at-edge',
    jobId: JOB,
    groupCount: 2,
    groupReasonLabel: 'Touches the edge',
  });

  await userEvent.click(within(await group('overlay-text')).getByRole('button', { name: 'Fix with Ask' }));
  const single = projectAskFixNoteFor(project.id, project.documents[1]!);
  expect(single?.groupCount).toBeUndefined();
  expect(single?.groupReasonLabel).toBeUndefined();
});

it('takes a set-aside result out of the reasons and draws it on its own line; Put Back hands it to the page and says nothing', async () => {
  const onPutBack = vi.fn();
  mount(undefined, { held: [...project.documents, ASIDE], setAside: [ASIDE], onPutBack, readyCount: 5 });
  await group('cropped-at-edge');
  // Without the split it would sit under "Needs a look" and count as needing the person.
  expect(document.querySelector('[data-need-you-group="other-check"]')).toBeNull();
  expect(screen.getByRole('heading', { level: 2, name: '3 need you' })).toBeTruthy();
  const line = document.querySelector<HTMLElement>('[data-need-you-set-aside]')!;
  expect(within(line).getByRole('heading', { level: 3 }).textContent).toBe('You set aside · 1');
  expect(document.querySelector('[data-need-you-waits]')).toBeNull();
  expect(within(line).queryByRole('button', { name: /Leave Out/ })).toBeNull();

  await userEvent.click(within(line).getByRole('button', { name: 'Put Back' }));
  expect(onPutBack).toHaveBeenCalledExactlyOnceWith([ASIDE]);
  expect(document.querySelector('[data-catalogue-need-you-message]')).toBeNull();
  expect(stored()).toEqual([]);
});

it('Fix with Ask on the set-aside line opens that photo in Ask with no fix note, and says so where Ask is absent', async () => {
  const onOpenInAsk = mount(vi.fn(() => true), { held: [...project.documents, ASIDE], setAside: [ASIDE] })!;
  await group('cropped-at-edge');
  await userEvent.click(within(document.querySelector<HTMLElement>('[data-need-you-set-aside]')!).getByRole('button', { name: 'Fix with Ask' }));
  expect(onOpenInAsk).toHaveBeenCalledExactlyOnceWith('p7');
  expect(projectAskFixNoteFor(project.id, ASIDE)).toBeNull();
  cleanup();

  render(<CatalogueNeedYou project={project} jobId={JOB} held={[...project.documents, ASIDE]} setAside={[ASIDE]} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span data-testid={`tile-${ref.id}`}>{ref.title}</span>} />);
  await group('cropped-at-edge');
  await userEvent.click(within(document.querySelector<HTMLElement>('[data-need-you-set-aside]')!).getByRole('button', { name: 'Fix with Ask' }));
  expect(screen.getByRole('alert').textContent).toBe('Ask is not available here. Open Full Review in Details to fix this photo.');
});

it('after Use Originals takes the last photos off the row, still says what it did and its Undo takes them back', async () => {
  const view = render(<CatalogueNeedYou project={project} jobId={JOB} held={[project.documents[1]!]} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span>{ref.title}</span>} onOpenInAsk={vi.fn(() => true)} />);
  await userEvent.click(within(await group('overlay-text')).getByRole('button', { name: 'Use the Original' }));
  // The page then draws the row with no photo: the decision took its only one.
  view.rerender(<CatalogueNeedYou project={project} jobId={JOB} held={[]} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span>{ref.title}</span>} onOpenInAsk={vi.fn(() => true)} />);
  expect(document.querySelector('[data-need-you-row]')).toBeNull();
  expect(document.querySelector('[data-catalogue-need-you-message]')?.textContent).toMatch(/^1 set to .*\.Undo$/);
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(stored()).toEqual([]);
});

it('renders Open in Full Review… on outline-uncertain, margin-text, and storage-full groups and opens Full Review on the group’s first photo', async () => {
  const reviewFailures = ['matte-confidence-too-low', 'margin-text', 'storage-full'];
  const reviewDocs = reviewFailures.map((_, i) => photo(refId(i)));
  const reviewProject = { ...project, documents: reviewDocs } as LibraryProject;
  items.list = reviewFailures.map((failure, ordinal) => ({
    jobId: JOB, ordinal, attachmentId: `m:${String(ordinal)}`,
    documentRefId: refId(ordinal), startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true,
    skipReason: failure === 'storage-full' ? 'Not enough space on this device' : 'x',
    methodFailureSourceHead: head(refId(ordinal)),
    methodFailureJson: JSON.stringify({ failures: [failure] }),
  }));
  const versionJson = JSON.stringify(await sampleTestVersion());
  useAutomationJobsStore.setState({ jobs: [{ id: JOB, status: 'succeeded', lease: null, updatedAt: 1,
    methodHold: { kind: 'storage-full', ordinal: 2 },
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: reviewProject.id },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: reviewFailures.map((_, i) => ({ documentRefId: refId(i), ...head(refId(i)) })) } } }] as unknown as AutomationJobRecord[] });

  const onOpenFullReview = vi.fn();
  render(<CatalogueNeedYou project={reviewProject} jobId={JOB} held={reviewDocs} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span data-testid={`tile-${ref.id}`}>{ref.title}</span>}
    onOpenInAsk={vi.fn(() => true)} onOpenFullReview={onOpenFullReview} />);

  const outlineGroup = await group('outline-uncertain');
  const marginGroup = await group('margin-text');
  const outlineBtn = within(outlineGroup).getByRole('button', { name: 'Open in Full Review…' });
  // A product that was not found is shown first; text in the margin is another question.
  expect(within(outlineGroup).getByRole('button', { name: 'Show the Product…' })).toBe(outlineGroup.querySelector('[data-need-you-action]'));
  expect(within(marginGroup).queryByRole('button', { name: 'Show the Product…' })).toBeNull();
  const marginBtn = within(marginGroup).getByRole('button', { name: 'Open in Full Review…' });
  await userEvent.click(outlineBtn);
  expect(onOpenFullReview).toHaveBeenCalledWith('p0', outlineBtn);
  await userEvent.click(marginBtn);
  expect(onOpenFullReview).toHaveBeenCalledWith('p1', marginBtn);
});

it('shows real hold reasons while a run is live and disables Use Originals and Leave Out without emitting Nothing was decided', async () => {
  const liveFailures = ['source-enlargement-required', 'busy-background', 'source-enlargement-required'];
  const liveDocs = liveFailures.map((_, i) => ({ ...photo(refId(i)), width: 400, height: 400 }));
  const liveProject = { ...project, documents: liveDocs } as LibraryProject;
  items.list = [
    {
      jobId: JOB, ordinal: 0, attachmentId: 'm:0', documentRefId: 'p0', startedAt: 1, endedAt: 2, exportCount: 0,
      status: 'skipped', needsCheck: true, skipReason: 'too small', methodFailureSourceHead: head('p0'),
      methodFailureJson: JSON.stringify({ failures: ['source-enlargement-required'], keepSizeEligible: true, source: { width: 400, height: 400 } }),
    },
    {
      jobId: JOB, ordinal: 1, attachmentId: 'm:1', documentRefId: 'p1', startedAt: 1, endedAt: 2, exportCount: 0,
      status: 'skipped', needsCheck: true, skipReason: 'busy', methodFailureSourceHead: head('p1'),
      methodFailureJson: JSON.stringify({ failures: ['busy-background'] }),
    },
    {
      jobId: JOB, ordinal: 2, attachmentId: 'm:2', documentRefId: 'p2', startedAt: 1, endedAt: null, exportCount: 0,
      status: 'running', needsCheck: false, skipReason: null,
    },
  ];
  const versionJson = JSON.stringify(await sampleTestVersion(1000));
  useAutomationJobsStore.setState({ jobs: [{
    id: JOB, status: 'running', lease: { ownerId: 'tab-1', expiresAt: Date.now() + 10_000 }, updatedAt: 1,
    batchSummary: { total: 3, completed: 2, succeeded: 0, skipped: 2, failed: 0, remaining: 1 },
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: liveProject.id },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: liveFailures.map((_, i) => ({ documentRefId: refId(i), ...head(refId(i)) })) } },
  }] as unknown as AutomationJobRecord[] });

  const onOpenInAsk = vi.fn(() => true);
  const secondLineApplying: boolean[] = [];
  const view = render(<CatalogueNeedYou project={liveProject} jobId={JOB} held={liveDocs.slice(0, 2)} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span data-testid={`tile-${ref.id}`}>{ref.title}</span>} onOpenInAsk={onOpenInAsk}
    secondLine={(_reason, row) => { secondLineApplying.push(row.applying); return null; }} />);

  const smallGroup = await group('would-enlarge');
  const busyGroup = await group('busy-background');
  expect(secondLineApplying.length).toBeGreaterThan(0);
  expect(secondLineApplying.every(Boolean)).toBe(true);
  expect(document.querySelector('[data-need-you-group="other-check"]')).toBeNull();
  // Live runs do not offer Keep Own Size / Smaller Result draft resolution yet.
  expect(within(smallGroup).queryByRole('button', { name: /Keep Own Size|Smaller Result/ })).toBeNull();

  for (const el of [smallGroup, busyGroup]) {
    const originals = el.querySelector<HTMLButtonElement>('[data-need-you-action="use-originals"]')!;
    const leaveOut = el.querySelector<HTMLButtonElement>('[data-need-you-action="leave-out"]')!;
    expect(originals.getAttribute('aria-disabled')).toBe('true');
    expect(originals.title).toBe(NEED_YOU_COPY.runningDecisionsRefusal);
    expect(leaveOut.getAttribute('aria-disabled')).toBe('true');
    expect(leaveOut.title).toBe(NEED_YOU_COPY.runningDecisionsRefusal);
    await userEvent.click(originals);
    await userEvent.click(leaveOut);
  }
  expect(screen.queryByRole('alert')).toBeNull();
  expect(document.querySelector('[data-catalogue-need-you-message]')).toBeNull();
  expect(stored()).toEqual([]);

  // New settled checks arriving during the live run refresh the grouped rows.
  items.list = [
    ...items.list.slice(0, 2),
    {
      jobId: JOB, ordinal: 2, attachmentId: 'm:2', documentRefId: 'p2', startedAt: 1, endedAt: 3, exportCount: 0,
      status: 'skipped', needsCheck: true, skipReason: 'too small', methodFailureSourceHead: head('p2'),
      methodFailureJson: JSON.stringify({ failures: ['source-enlargement-required'], keepSizeEligible: true, source: { width: 400, height: 400 } }),
    },
  ];
  act(() => {
    const [current] = useAutomationJobsStore.getState().jobs;
    useAutomationJobsStore.setState({
      jobs: [{ ...current!, batchSummary: { ...current!.batchSummary!, completed: 3, skipped: 3 }, updatedAt: 2 }] as AutomationJobRecord[],
    });
  });
  view.rerender(<CatalogueNeedYou project={liveProject} jobId={JOB} held={liveDocs} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span data-testid={`tile-${ref.id}`}>{ref.title}</span>} onOpenInAsk={onOpenInAsk} />);
  await waitFor(() => expect(within(document.querySelector<HTMLElement>('[data-need-you-group="would-enlarge"]')!).getByRole('heading', { level: 3 }).textContent).toBe('Too small · 2'));

  // Fix with Ask stays usable while running.
  const updatedSmallGroup = document.querySelector<HTMLElement>('[data-need-you-group="would-enlarge"]')!;
  const askButton = updatedSmallGroup.querySelector<HTMLButtonElement>('[data-need-you-action="fix-with-ask"]')!;
  expect(askButton.getAttribute('aria-disabled')).toBeNull();
  await userEvent.click(askButton);
  expect(onOpenInAsk).toHaveBeenCalledExactlyOnceWith('p0');
});

it.each([
  ['paused', NEED_YOU_COPY.pausedDecisionsRefusal],
  ['interrupted', NEED_YOU_COPY.stoppedDecisionsRefusal],
] as const)('disables Use Originals and Leave Out on a %s run with its refusal reason and never alerts Nothing was decided', async (status, refusal) => {
  const [current] = useAutomationJobsStore.getState().jobs;
  useAutomationJobsStore.setState({ jobs: [{ ...current!, status, lease: null }] as AutomationJobRecord[] });

  mount();
  const edge = await group('cropped-at-edge');
  const originals = edge.querySelector<HTMLButtonElement>('[data-need-you-action="use-originals"]')!;
  const leaveOut = edge.querySelector<HTMLButtonElement>('[data-need-you-action="leave-out"]')!;

  expect(originals.getAttribute('aria-disabled')).toBe('true');
  expect(originals.title).toBe(refusal);
  expect(leaveOut.getAttribute('aria-disabled')).toBe('true');
  expect(leaveOut.title).toBe(refusal);

  await userEvent.click(originals);
  await userEvent.click(leaveOut);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(document.querySelector('[data-catalogue-need-you-message]')).toBeNull();
  expect(stored()).toEqual([]);
});

it('a photo answered in Show the Product asks nothing more after the window is closed, and comes back only when refused, with its new reason', async () => {
  vi.stubGlobal('ImageData', class { readonly data: Uint8ClampedArray; constructor(width: number, height: number) { this.data = new Uint8ClampedArray(width * height * 4); } });
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const held = (ordinal: number, failures: readonly string[]) => ({ ...items.list[ordinal] as object, methodFailureJson: JSON.stringify({ failures }) });
  items.list = [held(0, ['low-contrast']), held(1, ['low-contrast']), held(2, ['cropped-at-source-frame'])];
  const { jobs, refresh } = useAutomationJobsStore.getState();
  useAutomationJobsStore.setState({ refresh: async () => { useAutomationJobsStore.setState(state => ({ jobs: state.jobs.map(job => ({ ...job, updatedAt: job.updatedAt + 1 })) })); return true; } });
  const mask = new Uint8Array(16).fill(1), answers: ((why: readonly string[] | null) => void)[] = [];
  review.openHeldPhoto.mockImplementation(async () => ({ shown: mask, session: { photo: { width: 4, height: 4, rgba: new Uint8Array(64) }, ask: vi.fn(),
    whole: async () => mask, leftOut: async () => null, look: async () => ({ places: [], stop: null, faults: [] }) } }));
  review.runWithShownOutline.mockImplementation(() => new Promise(settle => { answers.push(settle); }));
  const page = (ids: readonly number[]) => <CatalogueNeedYou project={{ ...project }} jobId={JOB} held={ids.map(i => project.documents[i]!)} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span>{ref.title}</span>} />;
  const view = render(page([0, 1, 2])), listed = () => [...document.querySelectorAll<HTMLElement>('[data-need-you-group]')].map(line => line.dataset.needYouGroup);
  try {
    await userEvent.click(within(await group('low-contrast')).getByRole('button', { name: /Show the Product/ }));
    for (const title of ['Photo p0', 'Photo p1']) {
      await waitFor(() => expect(document.querySelector('[role=dialog] canvas')).not.toBeNull());
      expect(document.querySelector('[role=dialog]')!.textContent).toContain(title);
      await waitFor(() => expect(document.querySelector('[data-show-product-use]')?.getAttribute('aria-disabled')).not.toBe('true'));
      fireEvent.click(document.querySelector('[data-show-product-use]')!);
    }
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.querySelector('[role=dialog]')).toBeNull());
    expect(listed()).toEqual(['cropped-at-edge']);
    expect(document.querySelector('[data-shown-outlines]')!.textContent).toBe('Applying the look to 2 photos…');
    // The band leaves these out of the photos that need the person.
    expect(usePhotosBeingRedone.getState().ids.size).toBe(2);

    // Ready: it stays out while the page's rows are still the old ones, and the next in line runs.
    const seen: unknown[] = [], watch = new MutationObserver(() => seen.push(...listed()));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await waitFor(() => expect(answers).toHaveLength(1));
    items.list = [{ ...items.list[0] as object, status: 'succeeded', needsCheck: false, skipReason: null, methodFailureJson: undefined,
      methodResult: { sourceHead: head('p0'), payloadDigest: 'd', candidateId: 'c', executionJson: '{}' } }, ...items.list.slice(1)];
    await act(async () => answers[0]!(null));
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => view.rerender(page([1, 2])));
    watch.disconnect();
    expect([...new Set(seen)].filter(line => line !== 'cropped-at-edge')).toEqual([]);

    // Refused for its outline again: storage keeps the old reason, the page says the new one.
    await act(async () => answers[1]!(['outline-ragged']));
    await waitFor(() => expect(listed()).toEqual(['ragged-edge', 'cropped-at-edge']));
    expect(document.querySelector('[data-shown-outlines]')!.textContent).toContain('Photo p1 still needs a check.');
  } finally {
    canvas.mockRestore();
    useAutomationJobsStore.setState({ jobs, refresh });
  }
});
