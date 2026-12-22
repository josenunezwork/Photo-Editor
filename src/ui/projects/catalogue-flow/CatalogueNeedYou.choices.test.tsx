// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { noteObjectModelRefusal } from '@/lib/segmentation/objectModelChoice';
import { endObjectModelVisit, noteRunWithoutObjectModel, setObjectModelNotNow } from '@/ui/projects/away/objectModelNotNow';
import type { PageResolveOutcome } from '@/ui/projects/remember/catalogueResolveGroup';

// The need-you row's "Too small" choices, its second line, and the person's choices reaching the project record.

const items = vi.hoisted(() => ({ list: [] as unknown[] }));
const appendEvent = vi.hoisted(() => vi.fn(async (_event: unknown) => ({ ok: true })));
const resolve = vi.hoisted(() => ({ next: null as null | ((outcome: PageResolveOutcome) => void), calls: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.list, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
vi.mock('@/lib/automation/project/record', () => ({ projectRecord: () => ({ appendEvent }) }));
vi.mock('@/ui/projects/remember/catalogueResolveGroup', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/remember/catalogueResolveGroup')>(),
  resolveGroupOnPage: (input: unknown) => {
    resolve.calls.push(input);
    return new Promise<PageResolveOutcome>(done => { resolve.next = done; });
  },
}));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueNeedYou } = await import('./CatalogueCheckStrip');
const { resetPendingProjectMethodFixes } = await import('@/ui/projects/project-methods-lazy/ProjectMethodFixMenu');

const JOB = 'job-1';
// Two photos too small for the look (only the first may keep its own size), one held for text over the product.
const FAILURES = [
  { failures: ['source-enlargement-required'], keepSizeEligible: true, source: { width: 400, height: 400 } },
  { failures: ['source-enlargement-required'], keepSizeEligible: false, source: { width: 400, height: 400 } },
  { failures: ['overlay-text'] },
];
const refId = (ordinal: number) => `p${String(ordinal)}`;
const head = (key: string) => ({ headTileDocumentId: `t-${key}`, revisionAtAdd: null, versionCount: 0 });
const photo = (id: string) => ({ id, title: `Photo ${id}`, width: 400, height: 400, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` } }) as LibraryDocumentRef;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: FAILURES.map((_, i) => photo(refId(i))) } as LibraryProject;

beforeEach(async () => {
  localStorage.clear();
  resetPendingProjectMethodFixes();
  appendEvent.mockClear();
  resolve.next = null;
  resolve.calls = [];
  items.list = FAILURES.map((failure, ordinal) => ({ jobId: JOB, ordinal, attachmentId: `m:${String(ordinal)}`,
    documentRefId: refId(ordinal), startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
    methodFailureSourceHead: head(refId(ordinal)), methodFailureJson: JSON.stringify(failure) }));
  const versionJson = JSON.stringify(await sampleTestVersion(1000));
  useAutomationJobsStore.setState({ jobs: [{ id: JOB, status: 'succeeded', lease: null, updatedAt: 1,
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: project.id },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: FAILURES.map((_, i) => ({ documentRefId: refId(i), ...head(refId(i)) })) } } }] as unknown as AutomationJobRecord[] });
});
afterEach(() => {
  cleanup();
  endObjectModelVisit(project.id);
  useAutomationJobsStore.setState({ jobs: [] });
});

type Extra = Partial<Parameters<typeof CatalogueNeedYou>[0]>;
function mount(extra: Extra = {}) {
  render(<CatalogueNeedYou project={project} jobId={JOB} held={project.documents} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span data-testid={`tile-${ref.id}`}>{ref.title}</span>} onOpenInAsk={() => true} {...extra} />);
}
async function group(reason: string) {
  await waitFor(() => expect(document.querySelector(`[data-need-you-group="${reason}"]`)).not.toBeNull());
  return document.querySelector<HTMLElement>(`[data-need-you-group="${reason}"]`)!;
}
const buttons = (line: HTMLElement) => [...line.querySelectorAll('[data-need-you-action]')].map(button => button.textContent);
const events = () => appendEvent.mock.calls.map(([event]) => event as Record<string, unknown>);
const stored = () => {
  const read = createProjectMethodGroupDecisions(project).load(JOB);
  return read.ok ? [...read.records.values()].map(record => [record.documentRefId, record.kind]).sort() : null;
};

it('gives "Too small" Keep Own Size and Smaller Result before Fix with Ask, each with its own count, and no other reason', async () => {
  mount();
  await waitFor(async () => expect(buttons(await group('would-enlarge'))).toEqual(
    ['Keep Own Size (1)', 'Smaller Result (2)', 'Fix First with Ask', 'Use the Originals (2)', 'Leave Out (2)']));
  expect(buttons(await group('overlay-text'))).toEqual(['Fix with Ask', 'Use the Original', 'Leave It Out']);
});

it('Smaller Result runs on the page, refuses the row while it works, and records only the photos that got a draft', async () => {
  const onChoicesRecorded = vi.fn();
  mount({ onChoicesRecorded });
  const small = await group('would-enlarge');
  await waitFor(() => expect(within(small).getByRole('button', { name: 'Smaller Result (2)' })).toBeTruthy());
  await userEvent.click(within(small).getByRole('button', { name: 'Smaller Result (2)' }));
  expect(resolve.calls).toEqual([expect.objectContaining({ jobId: JOB, choice: 'smaller-result', ordinals: [0, 1] })]);
  expect(within(small).getByText('Working…')).toBeTruthy();
  const originals = within(await group('overlay-text')).getByRole('button', { name: /Use the Original/ });
  expect(originals.getAttribute('aria-disabled')).toBe('true');
  await userEvent.click(originals);
  expect(stored()).toEqual([]);

  await act(async () => { resolve.next!({ requested: 2, promoted: [1], stillNeedYou: 1 }); });
  expect(screen.getByRole('status').textContent).toBe('1 smaller draft made. 1 still needs you.');
  await waitFor(() => expect(onChoicesRecorded).toHaveBeenCalledOnce());
  expect(events()).toEqual([expect.objectContaining({ type: 'choice-made', actor: 'person', jobId: JOB, refId: 'p1', ordinal: 1,
    reason: 'source-enlargement-required', outcome: 'smaller-result' })]);
  expect(originals.getAttribute('aria-disabled')).toBeNull();
});

it('a choice that made nothing says so as an alert and records nothing', async () => {
  const onChoicesRecorded = vi.fn();
  mount({ onChoicesRecorded });
  const small = await group('would-enlarge');
  await waitFor(() => expect(within(small).getByRole('button', { name: 'Keep Own Size (1)' })).toBeTruthy());
  await userEvent.click(within(small).getByRole('button', { name: 'Keep Own Size (1)' }));
  expect(resolve.calls).toEqual([expect.objectContaining({ choice: 'keep-size', ordinals: [0] })]);
  await act(async () => { resolve.next!({ requested: 1, promoted: [], stillNeedYou: 1, why: [['source-enlargement-required']] }); });
  expect(screen.getByRole('alert').textContent).toBe('No draft could be made. Product too small at its own size. This photo still needs you.');
  expect(appendEvent).not.toHaveBeenCalled();
  expect(onChoicesRecorded).not.toHaveBeenCalled();
});

it('Use Originals and Leave Out reach the record as the person\'s choices, with each photo\'s own reason', async () => {
  const onChoicesRecorded = vi.fn();
  mount({ onChoicesRecorded });
  await userEvent.click(within(await group('would-enlarge')).getByRole('button', { name: 'Use the Originals (2)' }));
  await userEvent.click(within(await group('overlay-text')).getByRole('button', { name: 'Leave It Out' }));
  await waitFor(() => expect(onChoicesRecorded).toHaveBeenCalledTimes(2));
  expect(events().map(({ refId: id, reason, outcome, actor }) => [id, reason, outcome, actor])).toEqual([
    ['p0', 'source-enlargement-required', 'original', 'person'],
    ['p1', 'source-enlargement-required', 'original', 'person'],
    ['p2', 'overlay-text', 'omit', 'person'],
  ]);
});

it('a refused decision records nothing', async () => {
  mount();
  const text = await group('overlay-text');
  localStorage.setItem = () => { throw new Error('full'); };
  try {
    await userEvent.click(within(text).getByRole('button', { name: 'Leave It Out' }));
  } finally {
    // @ts-expect-error -- jsdom's own method comes back from the prototype once the instance property is gone.
    delete localStorage.setItem;
  }
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(appendEvent).not.toHaveBeenCalled();
});

it('draws the page\'s second line under its reason, and its "again" is the row\'s own decision for that reason\'s photos', async () => {
  const seen: unknown[] = [];
  mount({ secondLine: (reason, row) => {
    seen.push([reason, row.photos, row.applying]);
    return reason === 'would-enlarge'
      ? <button type="button" data-testid="again" onClick={() => row.again('original')}>Use Originals again</button> : null;
  } });
  const small = await group('would-enlarge');
  const again = within(small).getByTestId('again');
  // Its own block under the line, not among the line's buttons.
  expect(small.querySelector('[data-need-you-line]')!.contains(again)).toBe(false);
  expect(within(await group('overlay-text')).queryByTestId('again')).toBeNull();
  expect(seen).toContainEqual(['would-enlarge', 2, false]);
  await userEvent.click(again);
  expect(stored()).toEqual([['p0', 'original'], ['p1', 'original']]);
});

it('a Smaller Result that needed the look model asks for it under the row, and Not Now leaves the row usable', async () => {
  vi.stubGlobal('caches', { match: async () => undefined });
  mount();
  const small = await group('would-enlarge');
  const press = await within(small).findByRole('button', { name: 'Smaller Result (2)' });
  await userEvent.click(press);
  const { watchSubject } = resolve.calls[0] as { watchSubject: (evidence: unknown) => (...args: unknown[]) => Promise<unknown> };
  await watchSubject(async () => { noteObjectModelRefusal(); return { refusalReason: 'local-object-model-unavailable' }; })();
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
  await act(async () => { resolve.next!({ requested: 2, promoted: [], stillNeedYou: 2 }); });
  await userEvent.click(await screen.findByRole('button', { name: 'Not Now' }));
  expect(screen.getByText('1 photo can’t get this look without the download.')).toBeTruthy();
  expect(within(small).getByRole('button', { name: 'Smaller Result (2)' }).getAttribute('aria-disabled')).toBeNull();
  expect(resolve.calls).toHaveLength(1);
  expect(localStorage.getItem('gimpshop.objectModelAllowed.v1')).toBeNull();
});

it('after a run started on Not Now, counts the photos that wait for the look model and offers the download', async () => {
  vi.stubGlobal('caches', { match: async () => undefined });
  const receipts = [
    { failures: ['not-separated; local-object-model-unavailable'] },
    // This route also answers photos that never ask for the model, so its reason alone does not say the download helps.
    { failures: ['low-contrast'], subject: { route: 'smooth-backdrop' } },
    // An outline was found; the photo is held for its size.
    { failures: ['source-enlargement-required'], subject: { route: 'smooth-backdrop' } },
  ];
  items.list = (items.list as object[]).map((item, i) => ({ ...item, methodFailureJson: JSON.stringify(receipts[i]) }));
  mount();
  await group('would-enlarge');
  // Any other run says nothing about the download.
  expect(document.querySelector('[data-object-model-need]')).toBeNull();
  act(() => { setObjectModelNotNow(project.id, true); noteRunWithoutObjectModel(project.id, JOB); });
  expect(screen.getByText('1 photo can’t get this look without the download.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Download…' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Not Now' }));
  expect(screen.getByText('1 photo can’t get this look without the download.')).toBeTruthy();
  expect(localStorage.getItem('gimpshop.objectModelAllowed.v1')).toBeNull();
});
