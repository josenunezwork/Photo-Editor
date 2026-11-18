// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectWaitingNotice } from './ProjectWaitingNotice';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { useProjectWaiting, type ProjectWaitingInputs } from './useProjectWaiting';
import { projectWaitingMethodsFlow } from './projectWaitingModel';

const listItems = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: { listItems } }));

const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['old', 'fresh', 'fresh-2'].map((id) => ({ id, title: id, width: 10, height: 10, thumbnail: null, addedAt: 1,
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
  const { waiting, dismissNewPhotos } = useProjectWaiting(project, inputs, !importing);
  return waiting ? <ProjectWaitingNotice waiting={waiting} onOpen={destination => onOpen(projectWaitingMethodsFlow(destination))}
    onDismissNewPhotos={dismissNewPhotos} /> : null;
}

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); localStorage.clear(); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it('uses the same review destination and follows Keep and Undo without using the saved summary', async () => {
  record('changed');
  const onOpen = vi.fn();
  const show = (updatedAt: number) => <Notice inputs={{ jobs: [{ ...lookApplication, updatedAt }], looks }} onOpen={onOpen} />;
  const { rerender, container } = render(show(2));
  fireEvent.click(await screen.findByRole('button', { name: COPY.ready(1) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: 'first', reviewSection: 'ready' });
  expect(container.querySelectorAll('[data-project-waiting]')).toHaveLength(1);
  expect(container.querySelector('[data-project-new-photos]')).toBeNull();

  record('kept');
  rerender(show(3));
  await screen.findByRole('button', { name: COPY.newPhotos(2, looks[0].name) });
  record('undone');
  rerender(show(4));
  await screen.findByRole('button', { name: COPY.newPhotos(2, looks[0].name) });
  expect(screen.queryByRole('button', { name: COPY.ready(1) })).toBeNull();

  record('skipped');
  rerender(show(5));
  fireEvent.click(await screen.findByRole('button', { name: COPY.checks(1) }));
  expect(onOpen).toHaveBeenLastCalledWith({ reviewJobId: 'first', reviewSection: 'checks' });
  expect(container.querySelectorAll('[data-project-waiting]')).toHaveLength(1);
});

it('opens a confirmation for exactly the uncovered photos and remembers when their reminder was dismissed', async () => {
  record('kept');
  const onOpen = vi.fn();
  const inputs = { jobs: [lookApplication], looks };
  const show = (importing?: boolean) => <Notice inputs={inputs} importing={importing} onOpen={onOpen} />;
  const { rerender, unmount } = render(show(true));
  expect(screen.queryByRole('button')).toBeNull();
  rerender(show());
  fireEvent.click(await screen.findByRole('button', { name: COPY.newPhotos(2, looks[0].name) }));
  expect(onOpen).toHaveBeenCalledWith({ reviewJobId: null, newPhotos: { methodId: 'white', photoIds: ['fresh', 'fresh-2'] } });
  fireEvent.click(screen.getByRole('button', { name: COPY.dismissNewPhotos }));
  expect(screen.queryByRole('button')).toBeNull();
  unmount();
  const after = render(show());
  expect(after.container.querySelector('[data-project-waiting]')).toBeNull();
});

it('replaces the new-photos reminder with the stale look action without reading any job items', async () => {
  const onOpen = vi.fn();
  const stale = { ...looks[0]!, stale: true };
  const { container } = render(<Notice inputs={{ looks: [stale] }} onOpen={onOpen} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.staleLook(stale.name) }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ reviewJobId: null, staleLookId: stale.methodId });
  expect(container.querySelector('[data-project-new-photos]')).toBeNull();
  expect(listItems).not.toHaveBeenCalled();
});
