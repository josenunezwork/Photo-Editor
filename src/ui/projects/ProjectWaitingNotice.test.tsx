// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectWaitingNotice } from './ProjectWaitingNotice';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { useProjectWaiting, type ProjectWaitingInputs } from './useProjectWaiting';
import { projectWaitingMethodsFlow, type ProjectWaiting } from './projectWaitingModel';

const listItems = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: { listItems } }));

const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['old', 'fresh', 'fresh-2'].map((id) => ({ id, title: id, width: 10, height: 10, thumbnail: null, addedAt: id === 'old' ? 1 : 3,
    layerCount: 1, source: { kind: 'snapshot', tileDocumentId: id } })) };
const looks = [{ methodId: 'white', name: 'White Catalogue', stale: false }];
const lookApplication = { id: 'first', status: 'succeeded', createdAt: 2, updatedAt: 2, plan: { kind: 'project-method-v1',
  recipeId: 'white', target: { kind: 'project', projectId: project.id },
  projectMethod: { projectCreatedAt: project.createdAt, targets: [{ documentRefId: 'old' }] } },
  batchSummary: { processed: 1, needsCheck: 50, nextOrdinal: 50 },
} as unknown as AutomationJobRecord;

function record(kind: 'kept' | 'undone' | 'changed' | 'skipped') {
  const item = { ordinal: 0, documentRefId: 'old', startedAt: 2, status: kind === 'skipped' ? 'skipped' : 'succeeded',
    methodResult: kind === 'skipped' ? undefined : {}, methodKeep: kind === 'kept' || kind === 'undone' ? { state: kind } : undefined,
  } as unknown as AutomationJobItem;
  listItems.mockResolvedValue({ items: [item], corruptCount: 0 });
}

function Notice({ inputs, importing = false, onOpen = vi.fn() }: { inputs: ProjectWaitingInputs; importing?: boolean; onOpen?: ReturnType<typeof vi.fn> }) {
  const { waiting, secondaryWaiting, dismissNewPhotos } = useProjectWaiting(project, inputs, !importing);
  return waiting ? <ProjectWaitingNotice waiting={waiting} secondaryWaiting={secondaryWaiting}
    onOpen={destination => onOpen(projectWaitingMethodsFlow(destination))}
    onDismissNewPhotos={dismissNewPhotos} /> : null;
}

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); localStorage.clear(); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it('uses the same review destination and follows Keep and Undo without using the saved summary', async () => {
  record('changed');
  const onOpen = vi.fn();
  const show = (updatedAt: number) => <Notice inputs={{ jobs: [{ ...lookApplication, updatedAt }], looks }} onOpen={onOpen} />;
  const { rerender, container } = render(show(2));
  fireEvent.click(within(await screen.findByRole('group', { name: COPY.ready(1) })).getByRole('button', { name: COPY.reviewWaiting }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: 'first', reviewSection: 'ready' });
  expect(container.querySelectorAll('[data-project-waiting]')).toHaveLength(1);
  expect(container.querySelector('[data-project-new-photos]')).toBeNull();

  record('kept');
  rerender(show(3));
  await screen.findByRole('group', { name: COPY.newPhotos(2, looks[0].name) });
  record('undone');
  rerender(show(4));
  await screen.findByRole('group', { name: COPY.newPhotos(2, looks[0].name) });
  expect(screen.queryByRole('group', { name: COPY.ready(1) })).toBeNull();

  record('skipped');
  rerender(show(5));
  const newAndChecks = await screen.findByRole('group', { name: COPY.newPhotos(2, looks[0].name) });
  expect(within(newAndChecks).getByText(COPY.checks(1))).toBeTruthy();
  fireEvent.click(within(newAndChecks).getByRole('button', { name: COPY.reviewWaiting, description: COPY.checks(1) }));
  expect(onOpen).toHaveBeenLastCalledWith({ reviewJobId: 'first', reviewSection: 'checks' });
  expect(container.querySelectorAll('[data-project-waiting]')).toHaveLength(1);

  fireEvent.click(within(newAndChecks).getByRole('button', { name: COPY.dismissNewPhotos }));
  const checksOnly = await screen.findByRole('group', { name: COPY.checks(1) });
  fireEvent.click(within(checksOnly).getByRole('button', { name: COPY.reviewWaiting }));
  expect(onOpen).toHaveBeenLastCalledWith({ reviewJobId: 'first', reviewSection: 'checks' });
  expect(container.querySelectorAll('[data-project-waiting]')).toHaveLength(1);
});

it('shows the stopped queue beside the Ready and check links', async () => {
  const job: AutomationJobRecord = { ...lookApplication, status: 'cancelled', lease: null,
    outcome: { kind: 'cancelled', completedAt: 4, reason: null },
    plan: { ...lookApplication.plan, projectMethod: { ...lookApplication.plan.projectMethod!,
      targets: project.documents.map(ref => ({
        documentRefId: ref.id, headTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
        revisionAtAdd: ref.revisionAtAdd ?? null, versionCount: ref.versions?.length ?? 0, sourceJson: '{}',
      })),
    } },
  };
  listItems.mockResolvedValue({ items: [
    { ordinal: 0, documentRefId: 'old', status: 'succeeded', startedAt: 2, methodResult: {} },
    { ordinal: 1, documentRefId: 'fresh', status: 'skipped', startedAt: 2, needsCheck: true },
    { ordinal: 2, documentRefId: 'fresh-2', status: 'pending', startedAt: null },
  ], corruptCount: 0 });
  const open = vi.fn();
  render(<Notice inputs={{ jobs: [job], looks }} onOpen={open} />);
  const notice = within(await screen.findByRole('group', { name: COPY.ready(1) }));
  expect(notice.getByText(COPY.leftToProcess(1))).toBeTruthy();
  fireEvent.click(notice.getByRole('button', { name: COPY.reviewWaitingFor(COPY.checks(1)) }));
  expect(open).toHaveBeenCalledWith({ reviewJobId: job.id, reviewSection: 'checks' });
});

it('surfaces only the five arrivals beside earlier checks and leaves review reachable after Dismiss', async () => {
  const checkedIds = Array.from({ length: 16 }, (_, index) => `check-${index}`);
  const freshIds = Array.from({ length: 5 }, (_, index) => `fresh-${index}`);
  const catalogue: LibraryProject = {
    id: 'catalogue-live', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [...checkedIds, 'outside-1', 'outside-2', ...freshIds].map(id => ({
      id, title: `${id}.jpg`, width: 1000, height: 1000, thumbnail: null, addedAt: freshIds.includes(id) ? 3 : 1,
      layerCount: 1, source: { kind: 'snapshot', tileDocumentId: id },
    })),
  };
  const job = {
    id: 'run-catalogue', status: 'succeeded', createdAt: 2, updatedAt: 2,
    plan: {
      kind: 'project-method-v1', recipeId: 'white', target: { kind: 'project', projectId: catalogue.id },
      projectMethod: { projectCreatedAt: catalogue.createdAt, targets: checkedIds.map(documentRefId => ({ documentRefId })) },
    },
    batchSummary: { processed: 0, needsCheck: 16, nextOrdinal: 16 },
  } as unknown as AutomationJobRecord;
  listItems.mockResolvedValue({
    items: checkedIds.map((documentRefId, ordinal) => ({
      ordinal, documentRefId, startedAt: 2, status: 'skipped', needsCheck: true,
    } as unknown as AutomationJobItem)),
    corruptCount: 0,
  });

  function LiveNotice({ onOpen }: { onOpen: ReturnType<typeof vi.fn> }) {
    const { waiting, secondaryWaiting, dismissNewPhotos } = useProjectWaiting(catalogue, { jobs: [job], looks }, true);
    return waiting ? <ProjectWaitingNotice waiting={waiting} secondaryWaiting={secondaryWaiting}
      onOpen={destination => onOpen(projectWaitingMethodsFlow(destination))}
      onDismissNewPhotos={dismissNewPhotos} /> : null;
  }

  const onOpen = vi.fn();
  const { unmount } = render(<LiveNotice onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.newPhotos(5, looks[0].name) });
  expect(within(notice).getByText(COPY.checks(16))).toBeTruthy();

  fireEvent.click(within(notice).getByRole('button', { name: COPY.applyToNewPhotos(5) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: null, newPhotos: { methodId: 'white', photoIds: freshIds } });

  fireEvent.click(within(notice).getByRole('button', { name: COPY.reviewWaiting, description: COPY.checks(16) }));
  expect(onOpen).toHaveBeenLastCalledWith({ reviewJobId: 'run-catalogue', reviewSection: 'checks' });

  fireEvent.click(within(notice).getByRole('button', { name: COPY.dismissNewPhotos }));
  expect(await screen.findByRole('group', { name: COPY.checks(16) })).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.applyToNewPhotos(5) })).toBeNull();

  unmount();
  render(<LiveNotice onOpen={onOpen} />);
  expect(await screen.findByRole('group', { name: COPY.checks(16) })).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.applyToNewPhotos(5) })).toBeNull();
});

it('opens a confirmation for exactly the uncovered photos and remembers when their reminder was dismissed', async () => {
  record('kept');
  const onOpen = vi.fn();
  const inputs = { jobs: [lookApplication], looks };
  const show = (importing?: boolean) => <Notice inputs={inputs} importing={importing} onOpen={onOpen} />;
  const { rerender, unmount } = render(show(true));
  expect(screen.queryByRole('button')).toBeNull();
  rerender(show());
  const notice = await screen.findByRole('group', { name: COPY.newPhotos(2, looks[0].name) });
  fireEvent.click(within(notice).getByRole('button', { name: COPY.applyToNewPhotos(2) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: null, newPhotos: { methodId: 'white', photoIds: ['fresh', 'fresh-2'] } });
  fireEvent.click(screen.getByRole('button', { name: COPY.dismissNewPhotos }));
  expect(screen.queryByRole('button')).toBeNull();
  unmount();
  const after = render(show());
  expect(after.container.querySelector('[data-project-waiting]')).toBeNull();
});

it('offers to try a saved look on first-run photos without calling them new', async () => {
  const onOpen = vi.fn();
  render(<Notice inputs={{ looks }} onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.photosToTry(3, looks[0].name) });
  expect(screen.queryByRole('group', { name: COPY.newPhotos(3, looks[0].name) })).toBeNull();
  // Not arrivals, so the strip button does not say New; arrivals read "Apply to N New Photos" like the Looks dialog.
  expect(within(notice).queryByRole('button', { name: COPY.applyToNewPhotos(3) })).toBeNull();
  expect(COPY.applyToNewPhotos(5)).toBe('Apply to 5 New Photos');
  await userEvent.setup().click(within(notice).getByRole('button', { name: COPY.applyToPhotos(3) }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ reviewJobId: null, newPhotos: {
    methodId: 'white', photoIds: ['old', 'fresh', 'fresh-2'], waitingToTry: true,
  } });
  expect(within(notice).getByRole('button', { name: COPY.dismissPhotosToTry })).toBeTruthy();
  expect(listItems).not.toHaveBeenCalled();
});

it('opens the original and follow-up check sections from one Review menu', async () => {
  const later: AutomationJobRecord = {
    ...lookApplication, id: 'later', createdAt: 4, updatedAt: 4,
    plan: { ...lookApplication.plan, projectMethod: { ...lookApplication.plan.projectMethod!, targets: [
      { documentRefId: 'fresh', headTileDocumentId: 'fresh', revisionAtAdd: null, versionCount: 0, sourceJson: '{}' },
      { documentRefId: 'fresh-2', headTileDocumentId: 'fresh-2', revisionAtAdd: null, versionCount: 0, sourceJson: '{}' },
    ] } },
  };
  listItems.mockImplementation(async (id: string) => ({
    items: (id === later.id ? ['fresh', 'fresh-2'] : ['old']).map((documentRefId, ordinal) => ({
      documentRefId, ordinal, startedAt: 2, status: 'skipped',
    })),
    corruptCount: 0,
  }));
  const onOpen = vi.fn();
  const user = userEvent.setup();
  render(<Notice inputs={{ jobs: [later, lookApplication], looks }} onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.checks(3) });
  const review = within(notice).getByRole('button', { name: COPY.reviewWaiting, description: COPY.checks(3) });
  await user.click(review);
  await user.click(screen.getByRole('menuitem', { name: COPY.reviewBatch(looks[0].name, 1, 1) }));
  expect(onOpen).toHaveBeenLastCalledWith({ reviewJobId: lookApplication.id, reviewSection: 'checks' });
  review.focus();
  await user.keyboard('{Enter}');
  await user.keyboard('{Enter}');
  expect(onOpen).toHaveBeenLastCalledWith({ reviewJobId: later.id, reviewSection: 'checks' });
});

it('opens the Ready and checks sections separately when both are in the same run', async () => {
  const job: AutomationJobRecord = {
    ...lookApplication,
    plan: { ...lookApplication.plan, projectMethod: { ...lookApplication.plan.projectMethod!, targets: project.documents.map(ref => ({
      documentRefId: ref.id, headTileDocumentId: ref.id, revisionAtAdd: null, versionCount: 0, sourceJson: '{}',
    })) } },
  };
  listItems.mockResolvedValue({
    items: project.documents.map((ref, ordinal) => ({
      ordinal, documentRefId: ref.id, startedAt: 2, status: ordinal === 0 ? 'succeeded' : 'skipped',
      methodResult: ordinal === 0 ? {} : undefined,
    })),
    corruptCount: 0,
  });
  const onOpen = vi.fn();
  const user = userEvent.setup();
  render(<Notice inputs={{ jobs: [job], looks }} onOpen={onOpen} />);
  const notice = within(await screen.findByRole('group', { name: COPY.ready(1) }));
  const readyButton = notice.getByRole('button', { name: COPY.reviewWaitingFor(COPY.ready(1)) });
  const checksButton = notice.getByRole('button', { name: COPY.reviewWaitingFor(COPY.checks(2)) });
  await user.tab();
  expect(document.activeElement).toBe(readyButton);
  await user.keyboard('{Enter}');
  await user.tab();
  expect(document.activeElement).toBe(checksButton);
  await user.keyboard('{Enter}');
  expect(onOpen.mock.calls).toEqual([
    [{ reviewJobId: job.id, reviewSection: 'ready' }],
    [{ reviewJobId: job.id, reviewSection: 'checks' }],
  ]);
});

it('labels an in-flight run with View and opens its progress region', async () => {
  record('changed');
  const onOpen = vi.fn();
  render(<Notice inputs={{ jobs: [{ ...lookApplication, status: 'running', lease: { ownerId: 'runner', fencingEpoch: 1, expiresAt: 100 }, outcome: null }], looks }} onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.preparing(1, 1) });
  expect(notice.classList.contains('border')).toBe(false);
  fireEvent.click(within(notice).getByRole('button', { name: COPY.viewWaiting, description: COPY.preparing(1, 1) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: 'first', reviewSection: 'progress' });
});

it('replaces the new-photos reminder with the stale look action without reading any job items', async () => {
  const onOpen = vi.fn();
  const stale = { ...looks[0]!, stale: true };
  const { container } = render(<Notice inputs={{ looks: [stale] }} onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.staleLook(stale.name) });
  fireEvent.click(within(notice).getByRole('button', { name: COPY.retryStaleLook, description: COPY.staleLook(stale.name) }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ reviewJobId: null, staleLookId: stale.methodId });
  expect(container.querySelector('[data-project-new-photos]')).toBeNull();
  expect(listItems).not.toHaveBeenCalled();
});

it('offers the saved look again when a previously kept photo gets a replaced head, even after an earlier dismissal', async () => {
  const singleProject: LibraryProject = {
    id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'sku-1', title: 'sku-1', width: 320, height: 320, thumbnail: null, addedAt: 1,
      layerCount: 1, revisionAtAdd: 2, source: { kind: 'snapshot', tileDocumentId: 'kept-320' } }],
  };
  const job = {
    id: 'run-1', status: 'succeeded', createdAt: 2, updatedAt: 2,
    plan: {
      kind: 'project-method-v1', recipeId: 'white', target: { kind: 'project', projectId: singleProject.id },
      projectMethod: { projectCreatedAt: singleProject.createdAt, targets: [{ documentRefId: 'sku-1', headTileDocumentId: 'orig-320', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' }] },
    },
    batchSummary: { processed: 1, needsCheck: 0, nextOrdinal: 1 },
  } as unknown as AutomationJobRecord;
  listItems.mockResolvedValue({
    items: [{
      ordinal: 0, documentRefId: 'sku-1', startedAt: 2, status: 'succeeded', methodResult: {},
      methodKeep: {
        state: 'kept', operationId: 'op-1',
        publication: { operationId: 'op-1', commandId: 'op-1', versionId: 'op-1', headTileDocumentId: 'kept-320', priorHeadTileDocumentId: 'orig-320', documentRevision: 2 },
      },
    } as unknown as AutomationJobItem],
    corruptCount: 0,
  });

  function DynamicNotice({ current, onOpen }: { current: LibraryProject; onOpen: ReturnType<typeof vi.fn> }) {
    const { waiting, secondaryWaiting, dismissNewPhotos } = useProjectWaiting(current, { jobs: [job], looks }, true);
    return waiting ? <ProjectWaitingNotice waiting={waiting} secondaryWaiting={secondaryWaiting}
      onOpen={destination => onOpen(projectWaitingMethodsFlow(destination))}
      onDismissNewPhotos={dismissNewPhotos} /> : null;
  }

  const onOpen = vi.fn();
  const { rerender, container } = render(<DynamicNotice current={singleProject} onOpen={onOpen} />);
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(container.querySelector('[data-project-waiting]')).toBeNull();

  // Saving another look or a manual crop on sku-1 keeps the earlier look covered and does not re-offer it.
  const cropped: LibraryProject = {
    ...singleProject,
    updatedAt: 2,
    documents: [{
      ...singleProject.documents[0]!,
      revisionAtAdd: 3,
      source: { kind: 'snapshot', tileDocumentId: 'cropped-320' },
      versions: [{ id: 'crop-archive', tileDocumentId: 'kept-320', savedAt: 2, estimatedBytes: 100, revisionAtSave: 2 }],
    }],
  };
  rerender(<DynamicNotice current={cropped} onOpen={onOpen} />);
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(container.querySelector('[data-project-waiting]')).toBeNull();

  // Upgrade sku-1 to a 1200 px replacement: the pre-replace look is superseded, so sku-1 is new to the look.
  const upgraded: LibraryProject = {
    ...singleProject,
    updatedAt: 3,
    documents: [{
      ...singleProject.documents[0]!,
      width: 1200,
      height: 1200,
      revisionAtAdd: 1,
      source: { kind: 'snapshot', tileDocumentId: 'upgraded-1200' },
      versions: [{ id: 'replace-archive', tileDocumentId: 'kept-320', savedAt: 3, estimatedBytes: 100, revisionAtSave: 2 }],
      replacedSource: {
        tileDocumentId: 'upgraded-1200',
        archivedVersionId: 'replace-archive',
        priorVersionIds: ['replace-archive'],
      },
    }],
  };
  rerender(<DynamicNotice current={upgraded} onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.newPhotos(1, looks[0].name) });
  fireEvent.click(within(notice).getByRole('button', { name: COPY.applyToNewPhotos(1) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: null, newPhotos: { methodId: 'white', photoIds: ['sku-1'] } });
});

it('drops a ready waiting prompt and re-offers the saved look when an unkept photo is edited', async () => {
  const singleProject: LibraryProject = {
    id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'sku-1', title: 'sku-1', width: 320, height: 320, thumbnail: null, addedAt: 1,
      layerCount: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: 'orig-320' } }],
  };
  const job = {
    id: 'run-ready', status: 'succeeded', createdAt: 2, updatedAt: 2,
    plan: {
      kind: 'project-method-v1', recipeId: 'white', target: { kind: 'project', projectId: singleProject.id },
      projectMethod: { projectCreatedAt: singleProject.createdAt, targets: [{ documentRefId: 'sku-1', headTileDocumentId: 'orig-320', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' }] },
    },
    batchSummary: { processed: 1, needsCheck: 0, nextOrdinal: 1 },
  } as unknown as AutomationJobRecord;
  listItems.mockResolvedValue({
    items: [{ ordinal: 0, documentRefId: 'sku-1', startedAt: 2, status: 'succeeded', methodResult: {} } as unknown as AutomationJobItem],
    corruptCount: 0,
  });

  function DynamicNotice({ current, onOpen }: { current: LibraryProject; onOpen: ReturnType<typeof vi.fn> }) {
    const { waiting, secondaryWaiting, dismissNewPhotos } = useProjectWaiting(current, { jobs: [job], looks }, true);
    return waiting ? <ProjectWaitingNotice waiting={waiting} secondaryWaiting={secondaryWaiting}
      onOpen={destination => onOpen(projectWaitingMethodsFlow(destination))}
      onDismissNewPhotos={dismissNewPhotos} /> : null;
  }

  const onOpen = vi.fn();
  const { rerender } = render(<DynamicNotice current={singleProject} onOpen={onOpen} />);
  await screen.findByRole('group', { name: COPY.ready(1) });

  const edited: LibraryProject = {
    ...singleProject,
    updatedAt: 2,
    documents: [{
      ...singleProject.documents[0]!,
      revisionAtAdd: 2,
      source: { kind: 'snapshot', tileDocumentId: 'cropped-320' },
      versions: [{ id: 'crop-archive', tileDocumentId: 'orig-320', savedAt: 2, estimatedBytes: 100, revisionAtSave: 1 }],
    }],
  };
  rerender(<DynamicNotice current={edited} onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.photosToTry(1, looks[0].name) });
  expect(screen.queryByRole('group', { name: COPY.ready(1) })).toBeNull();
  fireEvent.click(within(notice).getByRole('button', { name: COPY.applyToPhotos(1) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: null, newPhotos: { methodId: 'white', photoIds: ['sku-1'], waitingToTry: true } });
});

it('offers Apply to N new photos for replaced originals even while an earlier finished review is still waiting', async () => {
  const initialProject: LibraryProject = {
    id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [
      { id: 'ready-1', title: 'ready-1.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 1,
        layerCount: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-ready-1' } },
      { id: 'check-1', title: 'check-1.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 1,
        layerCount: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-check-1' } },
      { id: 'small-1', title: 'small-1.jpg', width: 320, height: 320, thumbnail: null, addedAt: 1,
        layerCount: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-small-1' } },
      { id: 'unrun-1', title: 'unrun-1.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 1,
        layerCount: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-unrun-1' } },
    ],
  };
  const job = {
    id: 'run-mixed', status: 'succeeded', createdAt: 2, updatedAt: 2,
    plan: {
      kind: 'project-method-v1', recipeId: 'white', target: { kind: 'project', projectId: initialProject.id },
      projectMethod: {
        projectCreatedAt: initialProject.createdAt,
        targets: [
          { documentRefId: 'ready-1', headTileDocumentId: 'tile-ready-1', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
          { documentRefId: 'check-1', headTileDocumentId: 'tile-check-1', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
          { documentRefId: 'small-1', headTileDocumentId: 'tile-small-1', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
        ],
      },
    },
    batchSummary: { processed: 1, needsCheck: 2, nextOrdinal: 3 },
  } as unknown as AutomationJobRecord;
  listItems.mockResolvedValue({
    items: [
      { ordinal: 0, documentRefId: 'ready-1', startedAt: 2, status: 'succeeded', methodResult: {} } as unknown as AutomationJobItem,
      { ordinal: 1, documentRefId: 'check-1', startedAt: 2, status: 'skipped', needsCheck: true } as unknown as AutomationJobItem,
      { ordinal: 2, documentRefId: 'small-1', startedAt: 2, status: 'skipped', needsCheck: true } as unknown as AutomationJobItem,
    ],
    corruptCount: 0,
  });

  function DynamicNotice({ current, onOpen }: { current: LibraryProject; onOpen: ReturnType<typeof vi.fn> }) {
    const { waiting, secondaryWaiting, dismissNewPhotos } = useProjectWaiting(current, { jobs: [job], looks }, true);
    return waiting ? <ProjectWaitingNotice waiting={waiting} secondaryWaiting={secondaryWaiting}
      onOpen={destination => onOpen(projectWaitingMethodsFlow(destination))}
      onDismissNewPhotos={dismissNewPhotos} /> : null;
  }

  const onOpen = vi.fn();
  const { rerender } = render(<DynamicNotice current={initialProject} onOpen={onOpen} />);
  await screen.findByRole('group', { name: COPY.ready(1) });

  // Replace small-1 with a 1000 px original while ready-1 and check-1 still have a finished review waiting.
  const afterReplace: LibraryProject = {
    ...initialProject,
    updatedAt: 3,
    documents: initialProject.documents.map(doc => doc.id !== 'small-1' ? doc : {
      ...doc,
      width: 1000,
      height: 1000,
      revisionAtAdd: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-small-1-1000' },
      versions: [{ id: 'replace-archive-1', tileDocumentId: 'tile-small-1', savedAt: 3, estimatedBytes: 100, revisionAtSave: 1 }],
      replacedSource: {
        tileDocumentId: 'tile-small-1-1000',
        archivedVersionId: 'replace-archive-1',
        priorVersionIds: ['replace-archive-1'],
      },
    }),
  };
  rerender(<DynamicNotice current={afterReplace} onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.newPhotos(1, looks[0].name) });
  fireEvent.click(within(notice).getByRole('button', { name: COPY.applyToNewPhotos(1) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: null, newPhotos: { methodId: 'white', photoIds: ['small-1'] } });

  // Dismissing the replaced-photos reminder falls back to the waiting review.
  fireEvent.click(screen.getByRole('button', { name: COPY.dismissNewPhotos }));
  expect(await screen.findByRole('group', { name: COPY.ready(1) })).toBeTruthy();
});

it('R7 returns to an older run’s unkept Ready photo after a replacement-only run finishes and is kept', async () => {
  const projectAfterKeep: LibraryProject = {
    id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 4,
    documents: [
      { id: 'photo-a', title: 'photo-a.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 1,
        layerCount: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-a-orig' }, versions: [] },
      { id: 'photo-b', title: 'photo-b.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 1,
        layerCount: 1, revisionAtAdd: 2, source: { kind: 'snapshot', tileDocumentId: 'tile-b-kept' },
        versions: [
          { id: 'replace-archive', tileDocumentId: 'tile-b-orig', savedAt: 2, estimatedBytes: 100, revisionAtSave: 1 },
          { id: 'keep-archive', tileDocumentId: 'tile-b-1000', savedAt: 4, estimatedBytes: 100, revisionAtSave: 1 },
        ],
        replacedSource: {
          tileDocumentId: 'tile-b-1000',
          archivedVersionId: 'replace-archive',
          priorVersionIds: ['replace-archive'],
        },
      },
    ],
  };

  const oldRun = {
    id: 'run-old', status: 'succeeded', createdAt: 10, updatedAt: 10,
    plan: {
      kind: 'project-method-v1', recipeId: 'white', target: { kind: 'project', projectId: projectAfterKeep.id },
      projectMethod: {
        projectCreatedAt: projectAfterKeep.createdAt,
        targets: [
          { documentRefId: 'photo-a', headTileDocumentId: 'tile-a-orig', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
          { documentRefId: 'photo-b', headTileDocumentId: 'tile-b-orig', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
        ],
      },
    },
    batchSummary: { processed: 1, needsCheck: 1, nextOrdinal: 2 },
  } as unknown as AutomationJobRecord;

  const replacementRun = {
    id: 'run-replace', status: 'succeeded', createdAt: 20, updatedAt: 20,
    plan: {
      kind: 'project-method-v1', recipeId: 'white', target: { kind: 'project', projectId: projectAfterKeep.id },
      projectMethod: {
        projectCreatedAt: projectAfterKeep.createdAt,
        targets: [
          { documentRefId: 'photo-b', headTileDocumentId: 'tile-b-1000', revisionAtAdd: 1, versionCount: 1, sourceJson: '{}' },
        ],
      },
    },
    batchSummary: { processed: 1, needsCheck: 0, nextOrdinal: 1 },
  } as unknown as AutomationJobRecord;

  listItems.mockImplementation(async (jobId: string) => {
    if (jobId === 'run-old') {
      return {
        items: [
          { ordinal: 0, documentRefId: 'photo-a', startedAt: 10, status: 'succeeded', methodResult: {} } as unknown as AutomationJobItem,
          { ordinal: 1, documentRefId: 'photo-b', startedAt: 10, status: 'skipped', needsCheck: true } as unknown as AutomationJobItem,
        ],
        corruptCount: 0,
      };
    }
    return {
      items: [
        {
          ordinal: 0, documentRefId: 'photo-b', startedAt: 20, status: 'succeeded', methodResult: {},
          methodKeep: {
            operationId: 'keep-b', state: 'kept',
            publication: { operationId: 'keep-b', commandId: 'cmd-b', versionId: 'keep-archive',
              headTileDocumentId: 'tile-b-kept', priorHeadTileDocumentId: 'tile-b-1000', documentRevision: 2 },
          },
        } as unknown as AutomationJobItem,
      ],
      corruptCount: 0,
    };
  });

  function Notice({ onOpen }: { onOpen: ReturnType<typeof vi.fn> }) {
    const { waiting, dismissNewPhotos } = useProjectWaiting(projectAfterKeep, { jobs: [oldRun, replacementRun], looks }, true);
    return waiting ? <ProjectWaitingNotice waiting={waiting} onOpen={destination => onOpen(projectWaitingMethodsFlow(destination))}
      onDismissNewPhotos={dismissNewPhotos} /> : null;
  }

  const onOpen = vi.fn();
  render(<Notice onOpen={onOpen} />);
  const notice = await screen.findByRole('group', { name: COPY.ready(1) });
  fireEvent.click(within(notice).getByRole('button', { name: COPY.reviewWaiting }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: 'run-old', reviewSection: 'ready' });
});

it('offers Resume or Review for a stopped run that has ready photos and opens the stopped section', async () => {
  const job = { ...lookApplication, status: 'interrupted', lease: null, attempts: [{}],
    plan: { ...lookApplication.plan, projectMethod: { ...lookApplication.plan.projectMethod!,
      targets: project.documents.map(ref => ({ documentRefId: ref.id })) } },
    batchSummary: { nextOrdinal: 2, activeOrdinal: null, resumeSafety: 'safe' },
  } as unknown as AutomationJobRecord;
  listItems.mockResolvedValue({ items: [
    { ordinal: 0, documentRefId: 'old', status: 'succeeded', startedAt: 2, methodResult: {} },
    { ordinal: 1, documentRefId: 'fresh', status: 'succeeded', startedAt: 2, methodResult: {} },
    { ordinal: 2, documentRefId: 'fresh-2', status: 'pending', startedAt: null },
  ], corruptCount: 0 });
  const open = vi.fn();
  render(<Notice inputs={{ jobs: [job], looks }} onOpen={open} />);
  const notice = within(await screen.findByRole('group', { name: COPY.stoppedAt(2, 3, 2) }));
  fireEvent.click(notice.getByRole('button', { name: COPY.resumeOrReview }));
  expect(open).toHaveBeenCalledWith({ reviewJobId: 'first', reviewSection: 'stopped' });
});

it('draws the strip as one raised row: accent ready dot, Tinted actions and a hairline before the second state', () => {
  const ready: ProjectWaiting = { label: COPY.ready(17), destination: { kind: 'review', jobId: 'run', section: 'ready' } };
  const checks: ProjectWaiting = { label: COPY.checks(7), destination: { kind: 'review', jobId: 'run', section: 'checks' } };
  const { container } = render(<ProjectWaitingNotice waiting={ready} secondaryWaiting={checks} onOpen={vi.fn()} onDismissNewPhotos={vi.fn()} />);
  const strip = container.querySelector<HTMLElement>('[data-project-waiting]')!;
  expect(strip.className).toMatch(/\bmin-h-9\b/);
  expect(strip.className).toMatch(/\brounded-panel\b/);
  const dots = [...strip.querySelectorAll('[data-project-waiting-dot]')].map(dot => dot.classList);
  expect(dots.map(dot => dot.contains('bg-accent'))).toEqual([true, false]);
  expect(dots.map(dot => dot.contains('bg-warn'))).toEqual([false, true]);
  expect(strip.querySelector('.bg-ask')).toBeNull();
  // Tinted is the quiet fill of the button system: never the ink primary, never an outline.
  for (const action of within(strip).getAllByRole('button')) { expect(action.className).toMatch(/\bbtn-quiet\b/); expect(action.className).not.toMatch(/\bbg-action\b|\bborder-control\b/); }
  expect(strip.querySelector('[data-project-waiting-secondary]')?.previousElementSibling?.className).toMatch(/\bw-px\b/);
});
