// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';

const mocks = vi.hoisted(() => ({
  hookCalls: [] as string[],
  result: new Map<string, unknown>(),
}));

vi.mock('@/ui/projects/useProjectWaiting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/projects/useProjectWaiting')>()),
  useProjectWaiting: (project: { id: string }) => {
    mocks.hookCalls.push(project.id);
    return mocks.result.get(project.id) ?? { waiting: null, secondaryWaiting: null, dismissNewPhotos: () => undefined };
  },
}));

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import { photoDeliveryHeadWitness, type ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { ProjectCard } from '@/ui/projects/ProjectCard';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import {
  HUB_PROJECT_STATUS_KINDS,
  ProjectStatusProbes,
  hubProjectStatusKind,
  projectIsExported,
  summarizeProjectStatuses,
  useHubProjectStatusStore,
  type HubProjectStatus,
} from './hubProjectStatus';

afterEach(() => {
  cleanup();
  mocks.hookCalls.length = 0;
  mocks.result.clear();
  useHubProjectStatusStore.setState({ statuses: {} });
});

const waiting = (destination: ProjectWaiting['destination'], label = 'status'): ProjectWaiting => ({ label, destination });
const review = (section: 'progress' | 'ready' | 'stopped' | 'checks', label?: string) =>
  waiting({ kind: 'review', jobId: 'job-1', section }, label);

const project = (id: string, documents: LibraryDocumentRef[] = []): LibraryProject => ({
  id, name: id, createdAt: 1, updatedAt: 1, documents,
});
const look = { methodId: 'look-1', name: 'Clean white' } as ProjectLookLabel;
const job = { id: 'job-1' } as AutomationJobRecord;

describe('hubProjectStatusKind', () => {
  it.each([
    [null, 'idle'],
    [review('progress'), 'running'],
    [review('stopped'), 'stopped'],
    [review('ready'), 'review'],
    [review('checks'), 'review'],
    [waiting({ kind: 'new-photos', photoIds: ['a'], signature: 's', arrivals: true }), 'new-photos'],
    [waiting({ kind: 'stale-look', methodId: 'look-1' }), 'stale-look'],
    [waiting({ kind: 'cull', flag: 'reject' }), 'cull'],
    [waiting({ kind: 'cull', flag: 'unflagged' }), 'cull'],
  ] as const)('maps %o to %s', (status, kind) => {
    expect(hubProjectStatusKind(status)).toBe(kind);
  });
});

const doc = (id: string, version = 'v1') => ({ id, name: id, addedAt: 1, width: version === 'v1' ? 10 : 11, height: 10, source: { kind: 'snapshot', tileDocumentId: id } }) as unknown as LibraryDocumentRef;
const receipt = (over: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id: 'r1', projectId: 'p1', projectCreatedAt: 1, at: 10, delivery: 'zip', total: 2, requested: 2, failed: 0, unrequested: 0, outcome: 'completed', ...over,
});

describe('projectIsExported', () => {
  const docs = [doc('a'), doc('b')];
  const heads = (receiptId = 'r1'): ProjectDeliveryHeads => ({
    projectId: 'p1', projectCreatedAt: 1, receiptId, at: 10,
    heads: Object.fromEntries(docs.map(d => [d.id, photoDeliveryHeadWitness(d)])),
  }) as ProjectDeliveryHeads;
  const input = (over: Partial<Parameters<typeof projectIsExported>[0]> = {}) =>
    ({ project: { id: 'p1', createdAt: 1 }, documents: docs, receipts: [receipt()], heads: heads(), ...over });

  it('is exported when the newest receipt is complete and nothing changed', () => {
    expect(projectIsExported(input())).toBe(true);
  });
  it('ignores held and need-a-check photos, which an export does not deliver', () => {
    const more = [...docs, doc('held'), doc('check')];
    const lookStates = new Map<string, ProjectPhotoLookState>([['held', 'ready'], ['check', 'needs-check']]);
    expect(projectIsExported(input({ documents: more }))).toBe(false);
    expect(projectIsExported(input({ documents: more, lookStates }))).toBe(true);
    expect(projectIsExported(input({ documents: [...more, doc('new')], lookStates }))).toBe(false);
  });
  it.each([
    ['partial', { requested: 1, failed: 1 }],
    ['stopped', { outcome: 'stopped' as const }],
    ['unconfirmed', { outcome: 'unconfirmed' as const }],
    ['failed', { requested: 0, failed: 2 }],
  ])('is never exported from a %s receipt', (_name, over) => {
    expect(projectIsExported(input({ receipts: [receipt(over)] }))).toBe(false);
  });
  it('uses only the newest receipt of this exact project', () => {
    expect(projectIsExported(input({ receipts: [receipt({ id: 'r2', at: 20, outcome: 'stopped' }), receipt()] }))).toBe(false);
    expect(projectIsExported(input({ receipts: [receipt({ projectCreatedAt: 2 })] }))).toBe(false);
    expect(projectIsExported(input({ receipts: [receipt({ projectId: 'other' })] }))).toBe(false);
  });
  it('is not exported once a photo changed, was added, or the ledger is missing or from another receipt', () => {
    expect(projectIsExported(input({ documents: [doc('a'), doc('b', 'v2')] }))).toBe(false);
    expect(projectIsExported(input({ documents: [...docs, doc('c')] }))).toBe(false);
    expect(projectIsExported(input({ heads: null }))).toBe(false);
    expect(projectIsExported(input({ heads: heads('older') }))).toBe(false);
    expect(projectIsExported(input({ documents: [] }))).toBe(false);
  });
});

describe('summarizeProjectStatuses', () => {
  it('has an exported kind that is not a waiting kind', () => {
    expect(HUB_PROJECT_STATUS_KINDS).toContain('exported');
  });
  it('counts every kind, including the ones nothing reports', () => {
    const statuses = (['running', 'review', 'review', 'idle'] as const).map((kind, index): HubProjectStatus => ({
      projectId: `p${index}`, projectCreatedAt: 1, kind, waiting: null, secondaryWaiting: null,
    }));
    const summary = summarizeProjectStatuses(statuses);
    expect(Object.keys(summary).sort()).toEqual([...HUB_PROJECT_STATUS_KINDS].sort());
    expect(summary).toMatchObject({ running: 1, review: 2, idle: 1, stopped: 0, 'new-photos': 0, 'stale-look': 0, cull: 0 });
  });
});

function renderCard(item: LibraryProject, hubStatus: boolean) {
  return render(
    <CanvasActionsProvider>
      <HostedAccessGate>
        <ProjectCard hubStatus={hubStatus} onDuplicate={() => false} onOpen={() => undefined} project={item}
          waitingInputs={{ jobs: [job], looks: [look] }} />
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );
}

describe('ProjectCard reading the hub status', () => {
  it('shows the stored status and never runs the waiting hook itself', () => {
    const item = project('p1');
    useHubProjectStatusStore.setState({ statuses: { p1: {
      projectId: 'p1', projectCreatedAt: 1, kind: 'review',
      waiting: review('ready', '3 ready to keep'), secondaryWaiting: review('checks', '1 to check'),
    } } });
    renderCard(item, true);
    expect(screen.getByText('3 ready to keep')).toBeTruthy();
    expect(screen.getByText('1 to check')).toBeTruthy();
    expect(mocks.hookCalls).toEqual([]);
  });

  it('ignores a stored status that belongs to an older project under the same id', () => {
    useHubProjectStatusStore.setState({ statuses: { p1: {
      projectId: 'p1', projectCreatedAt: 99, kind: 'running', waiting: review('progress', 'Running'), secondaryWaiting: null,
    } } });
    renderCard(project('p1'), true);
    expect(screen.queryByText('Running')).toBeNull();
    expect(mocks.hookCalls).toEqual([]);
  });

  it('still runs the hook when no hub status is offered', () => {
    mocks.result.set('p1', { waiting: review('stopped', 'Stopped'), secondaryWaiting: null, dismissNewPhotos: () => undefined });
    renderCard(project('p1'), false);
    expect(screen.getByText('Stopped')).toBeTruthy();
    expect(mocks.hookCalls.length).toBeGreaterThan(0);
  });
});

describe('ProjectStatusProbes', () => {
  it('reports a status for every project, mounted card or not, and runs the hook once per project with Looks or runs', () => {
    const projects = [project('running'), project('quiet'), project('sorting', [
      { id: 'd1', title: 'd1', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, flag: 'reject',
        source: { kind: 'snapshot', tileDocumentId: 't1' } } as LibraryDocumentRef,
    ])];
    mocks.result.set('running', { waiting: review('progress', 'Running'), secondaryWaiting: null, dismissNewPhotos: () => undefined });
    render(<ProjectStatusProbes jobsByProject={new Map([['running', [job]]])} lookLabels={undefined} projects={projects} />);
    const { statuses } = useHubProjectStatusStore.getState();
    expect(statuses.running?.kind).toBe('running');
    expect(statuses.running?.waiting?.label).toBe('Running');
    expect(statuses.quiet?.kind).toBe('idle');
    expect(statuses.sorting?.kind).toBe('cull');
    expect(new Set(mocks.hookCalls)).toEqual(new Set(['running']));
    expect(summarizeProjectStatuses(Object.values(statuses))).toMatchObject({ running: 1, idle: 1, cull: 1 });
  });

  it('drops a project when it leaves the hub', () => {
    const { rerender } = render(<ProjectStatusProbes jobsByProject={new Map()} lookLabels={undefined} projects={[project('a'), project('b')]} />);
    expect(Object.keys(useHubProjectStatusStore.getState().statuses).sort()).toEqual(['a', 'b']);
    act(() => rerender(<ProjectStatusProbes jobsByProject={new Map()} lookLabels={undefined} projects={[project('a')]} />));
    expect(Object.keys(useHubProjectStatusStore.getState().statuses)).toEqual(['a']);
  });
});
