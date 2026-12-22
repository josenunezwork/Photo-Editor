// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { createProjectMethodGroupDecisions, decideOnePhoto } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix, clearFix } from '@/ui/projects/projectMethodFixRecords';
import { CATALOGUE_CHECK_STRIP_COPY as COPY } from './catalogueCheckStripCopy';

const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const choices = vi.hoisted(() => ({ none: false }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
// Every reason offers both choices today; the seam proves the line follows Review when one offers none.
vi.mock('@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel', async original => {
  const model = await original<typeof import('@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel')>();
  return { ...model, needCheckDeliveryChoices: (kind: Parameters<typeof model.needCheckDeliveryChoices>[0]) => choices.none ? [] : model.needCheckDeliveryChoices(kind) };
});
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueCheckStrip } = await import('./CatalogueCheckStrip');
const { resetPendingProjectMethodFixes } = await import('@/ui/projects/project-methods-lazy/ProjectMethodFixMenu');

type Reason = 'cropped' | 'overlay';
const FAILURE: Record<Reason, string> = { cropped: 'cropped-at-source-frame', overlay: 'overlay-text' };
const id = (ordinal: number) => `p${ordinal}`;
const head = (ordinal: number) => ({ headTileDocumentId: `t-${ordinal}`, revisionAtAdd: null, versionCount: 0 });
const check = (ordinal: number, reason: Reason) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: id(ordinal),
  startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
  methodFailureSourceHead: head(ordinal), methodFailureJson: JSON.stringify({ failures: [FAILURE[reason]] }) });
const photo = (ordinal: number, placeholder: boolean) => ({ id: id(ordinal), title: `Photo ${ordinal}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: placeholder ? { kind: 'placeholder' } : { kind: 'snapshot', tileDocumentId: `t-${ordinal}` } });

let project: LibraryProject;
const handlers = { onPosition: vi.fn(), onClose: vi.fn(), onOpenFullReview: vi.fn(), onOpenInAsk: vi.fn(() => true) };
/** One photo per reason in order; `placeholders` are photos that cannot be decided on the page. */
async function setup(reasons: readonly Reason[], placeholders: readonly number[] = [], initialRefId?: string) {
  project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: reasons.map((_, ordinal) => photo(ordinal, placeholders.includes(ordinal))) } as unknown as LibraryProject;
  items.value = reasons.map((reason, ordinal) => check(ordinal, reason));
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson: JSON.stringify(await sampleTestVersion()), projectCreatedAt: 1,
      targets: reasons.map((_, ordinal) => ({ documentRefId: id(ordinal), ...head(ordinal) })) } } } as unknown as AutomationJobRecord] });
  render(<CatalogueCheckStrip project={project} jobId="job" initialRefId={initialRefId ?? null} {...handlers} />);
  await screen.findByText(/^Check \d+ of \d+$/);
}
const strip = () => document.querySelector<HTMLElement>('[data-catalogue-check-strip]')!;
const press = (key: string, init: KeyboardEventInit = {}) => act(() => { fireEvent.keyDown(document.activeElement ?? strip(), { key, ...init }); });
const shown = () => document.querySelector('[data-catalogue-check-photo]')?.getAttribute('data-catalogue-check-photo');
const line = () => document.querySelector('[data-catalogue-check-group]');
const message = () => document.querySelector('[data-catalogue-check-message]')?.textContent;
const fixes = () => { const read = loadFixes(project); return read.ok ? read.fixes : null; };
const decisions = () => { const read = createProjectMethodGroupDecisions(project).load('job'); return read.ok ? [...read.records.values()] : null; };
const ordinals = (rows: readonly { readonly ordinal: number }[] | null) => rows?.map(row => row.ordinal).sort((a, b) => a - b);

beforeEach(() => { localStorage.clear(); resetPendingProjectMethodFixes(); choices.none = false; for (const fn of Object.values(handlers)) fn.mockClear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

const MIXED: readonly Reason[] = ['cropped', 'cropped', 'cropped', 'overlay', 'overlay'];

describe('CatalogueCheckStrip: one press for every photo held for the same reason', () => {
  it('Shift+O writes the ledger record and the delivery decision for each photo of the reason, moves on, and one U takes them all back', async () => {
    await setup(MIXED, [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    expect(line()).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.groupOriginal(3) })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.groupLeftOut(3) })).toBeTruthy();
    press('O', { shiftKey: true });
    expect(ordinals(fixes())).toEqual([0, 1, 2]);
    expect(fixes()!.every(fix => fix.kind === 'original')).toBe(true);
    expect(ordinals(decisions())).toEqual([0, 1, 2]);
    expect(decisions()!.every(record => record.kind === 'original')).toBe(true);
    expect(message()).toBe(COPY.groupDecided(3, 'original', 0));
    // On to the next reason's first photo.
    await waitFor(() => expect(shown()).toBe('p3'));
    press('u');
    expect(fixes()).toEqual([]);
    expect(decisions()).toEqual([]);
    expect(message()).toBe(COPY.groupUndone(3));
    await waitFor(() => expect(document.querySelector('[data-catalogue-check-progress]')?.textContent).toMatch(/of 5$/));
  });

  it('Shift+L leaves the group out; a photo edited since the run is another reason and is left alone', async () => {
    await setup(MIXED, [1], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    expect(screen.getByRole('button', { name: COPY.groupLeftOut(2) })).toBeTruthy();
    press('L', { shiftKey: true });
    expect(ordinals(fixes())).toEqual([0, 2]);
    expect(ordinals(decisions())).toEqual([0, 2]);
    expect(decisions()!.every(record => record.kind === 'omit')).toBe(true);
    expect(message()).toBe(COPY.groupDecided(2, 'left-out', 0));
  });

  it('all or nothing: a delivery-decision write that fails leaves no ledger record behind', async () => {
    await setup(MIXED, [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key.startsWith('gimpshop.projectMethodGroupDecisions:')) throw new Error('full');
      setItem(key, value);
    });
    press('O', { shiftKey: true });
    expect(fixes()).toEqual([]);
    expect(decisions()).toEqual([]);
    expect(screen.getByRole('alert').textContent).toBe(COPY.notSaved);
    expect(shown()).toBe('p0');
  });

  it('all or nothing: the one ledger write for the group fails, so no record and no decision is written', async () => {
    await setup(MIXED, [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    let ledgerWrites = 0;
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key.startsWith('gimpshop.projectMethodFixes.v1:') && ++ledgerWrites === 1) throw new Error('full');
      setItem(key, value);
    });
    press('O', { shiftKey: true });
    expect(ledgerWrites).toBe(1);
    expect(fixes()).toEqual([]);
    expect(decisions()).toEqual([]);
    expect(screen.getByRole('alert').textContent).toBe(COPY.notSaved);
  });

  it('offers no group line for a reason with one photo left, and Shift+O there does nothing', async () => {
    await setup(['cropped', 'overlay', 'overlay'], [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    expect(line()).toBeNull();
    press('O', { shiftKey: true });
    expect(fixes()).toEqual([]);
    expect(decisions()).toEqual([]);
    // The other reason has two.
    press('ArrowRight');
    await waitFor(() => expect(shown()).not.toBe('p0'));
    expect(line()).toBeTruthy();
  });

  it('offers no group line where only one photo of the reason can be decided here', async () => {
    await setup(['cropped', 'cropped', 'overlay'], [1], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    expect(line()).toBeNull();
  });

  it('offers no group line where Review offers no delivery choice for the reason', async () => {
    choices.none = true;
    await setup(MIXED, [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    expect(line()).toBeNull();
    press('O', { shiftKey: true });
    expect(decisions()).toEqual([]);
  });

  it('still ignores Shift with Ctrl, Meta or Alt', async () => {
    await setup(MIXED, [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    press('O', { shiftKey: true, ctrlKey: true });
    press('O', { shiftKey: true, metaKey: true });
    press('L', { shiftKey: true, altKey: true });
    expect(fixes()).toEqual([]);
    expect(decisions()).toEqual([]);
  });

  it('a click on the line does what the key does', async () => {
    await setup(MIXED, [], 'p3');
    await waitFor(() => expect(shown()).toBe('p3'));
    fireEvent.click(screen.getByRole('button', { name: COPY.groupLeftOut(2) }));
    expect(ordinals(decisions())).toEqual([3, 4]);
  });
});

describe('CatalogueCheckStrip: U after a group press leaves alone a photo decided again since', () => {
  it('takes back only the photos whose press records are still there, keeps both records of the one decided again, and says so', async () => {
    await setup(MIXED, [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    press('O', { shiftKey: true });
    expect(ordinals(decisions())).toEqual([0, 1, 2]);
    // Review (or another tab) takes photo 1 back and decides it again: Leave It Out.
    act(() => {
      const store = createProjectMethodGroupDecisions(project);
      const read = store.load('job');
      if (!read.ok) throw new Error('unreadable');
      const old = [...read.records.values()].find(record => record.ordinal === 1)!;
      expect(store.undo({ jobId: 'job', entries: [old] }).ok).toBe(true);
      const oldFix = fixes()!.find(fix => fix.ordinal === 1)!;
      expect(clearFix(project, 'job', 1)).toBe(true);
      expect(recordFix(project, { jobId: 'job', ordinal: 1, kind: 'left-out', recordedHead: oldFix.recordedHead }, project.documents[1]!)).toBe(true);
      expect(decideOnePhoto(store, 'job', { ordinal: 1, documentRefId: 'p1', recordedHead: head(1) } as never, 'left-out').ok).toBe(true);
    });
    press('u');
    expect(decisions()!.map(record => [record.ordinal, record.kind])).toEqual([[1, 'omit']]);
    expect(fixes()!.map(fix => [fix.ordinal, fix.kind])).toEqual([[1, 'left-out']]);
    expect(message()).toBe(COPY.groupUndone(2, 1));
  });

  it('takes nothing back when every photo of the press was decided again since', async () => {
    await setup(MIXED, [], 'p0');
    await waitFor(() => expect(shown()).toBe('p0'));
    press('O', { shiftKey: true });
    act(() => {
      const store = createProjectMethodGroupDecisions(project);
      const read = store.load('job');
      if (!read.ok) throw new Error('unreadable');
      expect(store.undo({ jobId: 'job', entries: [...read.records.values()] }).ok).toBe(true);
      for (const ordinal of [0, 1, 2]) {
        expect(decideOnePhoto(store, 'job', { ordinal, documentRefId: id(ordinal), recordedHead: head(ordinal) } as never, 'original').ok).toBe(true);
      }
    });
    press('u');
    expect(ordinals(decisions())).toEqual([0, 1, 2]);
    expect(ordinals(fixes())).toEqual([0, 1, 2]);
    expect(message()).toBe(COPY.undoChanged);
  });
});
