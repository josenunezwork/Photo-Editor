import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  consumeAgentWorkspaceGoalDraft,
  setAgentWorkspaceComposerOccupied,
} from '@/lib/agentWorkspaceGoalDraft';
import {
  createAgentAssignmentRecordV1,
  setAgentAssignmentLifecycleV1,
  type AgentAssignmentRecordV1,
} from '@/lib/automation/agent/agentAssignmentRecord';
import {
  acceptAgentProjectFanOutCanaryV1,
  markAgentProjectFanOutTargetOpenV1,
  markAgentProjectFanOutTargetRunningV1,
  markAgentProjectFanOutTargetUncertainV1,
  recordAgentProjectFanOutTargetOutcomeV1,
  type AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/agentProjectFanOutLedger';
import {
  AgentProjectFanOutStore,
  type AgentProjectFanOutStorePortV1,
} from '@/lib/automation/agent/agentProjectFanOutStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  advanceProjectFanOut,
  clearProjectFanOutConductorForTests,
  consumeBoundProjectFanOutTarget,
  recordProjectFanOutTargetOutcome,
  startProjectFanOut,
  type ProjectFanOutOpenDepsV1,
} from './agentProjectFanOutConductor';

const NOW = 1_775_300_000_000;
const ASSIGNMENT_ID = 'assignment-00000000-0000-4000-8000-000000000317';
const FANOUT_ID = 'fanout-00000000-0000-4000-8000-000000000317';
const BRIEF = 'Review each portrait with the same restrained tonal treatment';

function snapshotRef(id: string): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 120,
    height: 90,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    addedAt: NOW - 20,
  };
}

function project(ids: readonly string[] = ['doc-a', 'doc-b']): LibraryProject {
  return {
    id: 'project-conductor',
    name: 'Conductor project',
    createdAt: NOW - 200,
    updatedAt: NOW - 100,
    documents: ids.map(snapshotRef),
  };
}

async function assignment(
  overrides: Readonly<{ brief?: string; projectId?: string }> = {},
): Promise<AgentAssignmentRecordV1> {
  const built = await createAgentAssignmentRecordV1({
    title: 'Project review',
    brief: overrides.brief ?? BRIEF,
    constraints: [],
    successChecks: [],
    scope: { kind: 'project', projectId: overrides.projectId ?? 'project-conductor' },
  }, { now: NOW, id: ASSIGNMENT_ID });
  if (!built.ok) throw new Error(built.code);
  return built.record;
}

function store(): AgentProjectFanOutStore {
  return new AgentProjectFanOutStore({ indexedDb: new IDBFactory() });
}

interface StartedFixture {
  readonly assignment: AgentAssignmentRecordV1;
  readonly project: LibraryProject;
  readonly record: AgentProjectFanOutRecordV1;
  readonly store: AgentProjectFanOutStore;
}

async function startedFixture(ids: readonly string[] = ['doc-a', 'doc-b']): Promise<StartedFixture> {
  const sourceAssignment = await assignment();
  const sourceProject = project(ids);
  const targetStore = store();
  const result = await startProjectFanOut({
    assignmentId: sourceAssignment.id,
    projectId: sourceProject.id,
    documentRefIds: ids,
  }, {
    store: targetStore,
    listAssignments: async () => ({ status: 'ready', assignments: [sourceAssignment] }),
    getProject: async () => sourceProject,
    now: () => NOW + 1,
    fanOutId: FANOUT_ID,
  });
  if (result.code !== 'fanout-started') throw new Error(result.code);
  return { assignment: sourceAssignment, project: sourceProject, record: result.record, store: targetStore };
}

function openDeps(
  fixture: StartedFixture,
  overrides: Partial<ProjectFanOutOpenDepsV1> = {},
): ProjectFanOutOpenDepsV1 {
  return {
    store: fixture.store,
    listAssignments: async () => ({ status: 'ready', assignments: [fixture.assignment] }),
    getProject: async () => fixture.project,
    now: () => NOW + 10,
    canAddDocumentTab: true,
    openFileByMode: vi.fn(async () => undefined),
    openLibrarySnapshotInTab: vi.fn(async () => ({ opened: true as const })),
    resolveDocumentFile: vi.fn(async () => null),
    publishDraft: vi.fn(),
    openWorkspace: vi.fn(),
    hasLiveRun: () => false,
    hasPendingDraft: () => false,
    isComposerOccupied: () => false,
    ...overrides,
  };
}

async function putTransition(
  targetStore: AgentProjectFanOutStore,
  prior: AgentProjectFanOutRecordV1,
  next: AgentProjectFanOutRecordV1,
): Promise<void> {
  const result = await targetStore.update({
    id: prior.id,
    expectedRecordDigest: prior.recordDigest,
    next,
  });
  if (result.status !== 'updated') throw new Error(result.status);
}

beforeEach(() => {
  consumeAgentWorkspaceGoalDraft();
  setAgentWorkspaceComposerOccupied(false);
  clearProjectFanOutConductorForTests();
});

describe('project fan-out conductor', () => {
  it('creates only a dormant record and starts or drafts nothing', async () => {
    const fixture = await startedFixture();
    expect(fixture.record.items.map((item) => item.status)).toEqual(['pending', 'pending']);
    expect(consumeAgentWorkspaceGoalDraft()).toBeNull();
    expect(consumeBoundProjectFanOutTarget()).toBeNull();
  });

  it('refuses missing, closed, mismatched, or mailbox-unstable Assignments', async () => {
    const sourceProject = project();
    const targetStore = store();
    const sourceAssignment = await assignment();
    const closed = await setAgentAssignmentLifecycleV1(sourceAssignment, { lifecycle: 'closed', now: NOW + 1 });
    if (!closed.ok) throw new Error(closed.code);
    const base = {
      assignmentId: ASSIGNMENT_ID,
      projectId: sourceProject.id,
      documentRefIds: ['doc-a'],
    } as const;
    const deps = { store: targetStore, getProject: async () => sourceProject, fanOutId: FANOUT_ID };

    await expect(startProjectFanOut(base, {
      ...deps, listAssignments: async () => ({ status: 'ready', assignments: [] }),
    })).resolves.toMatchObject({ code: 'assignment-not-found' });
    await expect(startProjectFanOut(base, {
      ...deps, listAssignments: async () => ({ status: 'ready', assignments: [closed.record] }),
    })).resolves.toMatchObject({ code: 'assignment-closed' });
    const mismatched = await assignment({ projectId: 'project-other' });
    await expect(startProjectFanOut(base, {
      ...deps, listAssignments: async () => ({ status: 'ready', assignments: [mismatched] }),
    })).resolves.toMatchObject({ code: 'assignment-scope-mismatch' });
    const unstable = await assignment({ brief: ` ${sourceAssignment.brief}` });
    await expect(startProjectFanOut(base, {
      ...deps,
      listAssignments: async () => ({ status: 'ready', assignments: [unstable] }),
    })).resolves.toMatchObject({ code: 'assignment-brief-unstable' });
  });

  it('persists the open reservation before opening and publishes the Assignment brief byte-identically', async () => {
    const fixture = await startedFixture();
    const events: string[] = [];
    const targetStore: AgentProjectFanOutStorePortV1 = {
      load: (id) => fixture.store.load(id),
      list: () => fixture.store.list(),
      create: (record) => fixture.store.create(record),
      update: async (input) => {
        events.push(`persist:${input.next.items[0]?.status}`);
        return fixture.store.update(input);
      },
    };
    const publishDraft = vi.fn((brief: string) => events.push(`draft:${brief}`));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      store: targetStore,
      openLibrarySnapshotInTab: vi.fn(async () => {
        events.push('open:snapshot');
        return { opened: true as const };
      }),
      publishDraft,
    }));

    expect(result).toEqual({ code: 'target-open', ordinal: 0, documentRefId: 'doc-a' });
    expect(events).toEqual([`persist:open`, 'open:snapshot', `draft:${fixture.assignment.brief}`]);
    expect(publishDraft).toHaveBeenCalledWith(fixture.assignment.brief);
    expect(consumeBoundProjectFanOutTarget()).toEqual({ fanOutId: FANOUT_ID, ordinal: 0 });
    expect(consumeBoundProjectFanOutTarget()).toBeNull();
  });

  it('uses the real one-shot mailbox without trimming or decorating the stable brief', async () => {
    const fixture = await startedFixture();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      publishDraft: undefined,
    }));
    expect(result.code).toBe('target-open');
    expect(consumeAgentWorkspaceGoalDraft()).toBe(fixture.assignment.brief);
    expect(consumeAgentWorkspaceGoalDraft()).toBeNull();
  });

  it('does not draft after a snapshot explicitly reports that it did not open', async () => {
    const fixture = await startedFixture();
    const publishDraft = vi.fn();
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      openLibrarySnapshotInTab: async () => ({ opened: false, reason: 'snapshot missing' }),
      publishDraft,
    }));
    expect(result).toEqual({ code: 'target-unavailable', reason: 'snapshot missing' });
    expect(publishDraft).not.toHaveBeenCalled();
    expect(consumeBoundProjectFanOutTarget()).toBeNull();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.record.items[0]).toMatchObject({ status: 'skipped', skipReason: 'snapshot-open-refused' });
      expect(loaded.record.lifecycle).toBe('closed');
    }
  });

  it('quarantines a thrown open as uncertain and a fresh conductor repeats no side effect', async () => {
    const fixture = await startedFixture();
    const publishDraft = vi.fn();
    await expect(advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      openLibrarySnapshotInTab: async () => { throw new Error('lost acknowledgement'); },
      publishDraft,
    }))).resolves.toMatchObject({ code: 'target-open-uncertain' });
    clearProjectFanOutConductorForTests();
    const openAgain = vi.fn(async () => ({ opened: true as const }));
    await expect(advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      openLibrarySnapshotInTab: openAgain,
      publishDraft,
    }))).resolves.toMatchObject({ code: 'uncertain-target-blocks-advance' });
    expect(openAgain).not.toHaveBeenCalled();
    expect(publishDraft).not.toHaveBeenCalled();
  });

  it('refuses ordinal one when a completed canary lacks the explicit acceptance decision', async () => {
    const fixture = await startedFixture();
    const opened = await markAgentProjectFanOutTargetOpenV1(fixture.record, { ordinal: 0, openedAt: NOW + 2 });
    if (!opened.ok) throw new Error(opened.code);
    const witnessed = await recordAgentProjectFanOutTargetOutcomeV1(opened.record, {
      ordinal: 0,
      runKey: 'run-canary',
      terminalStatus: 'finished',
      endedAt: NOW + 3,
    });
    if (!witnessed.ok) throw new Error(witnessed.code);
    const accepted = await acceptAgentProjectFanOutCanaryV1(witnessed.record, NOW + 4);
    if (!accepted.ok) throw new Error(accepted.code);
    // A storage port must return parsed records. This deliberately emulates
    // the crash-point shape relevant to the conductor guard: terminal canary,
    // pending decision. The pure parser/ledger tests own digest rejection.
    const pendingDecision = { ...accepted.record, canaryDecision: 'pending' as const };
    const guardedStore: AgentProjectFanOutStorePortV1 = {
      load: async () => ({ status: 'loaded', record: pendingDecision }),
      list: () => fixture.store.list(),
      create: (record) => fixture.store.create(record),
      update: async () => ({ status: 'conflict' }),
    };
    const openDocument = vi.fn(async () => ({ opened: true as const }));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      store: guardedStore,
      openLibrarySnapshotInTab: openDocument,
    }));
    expect(result.code).toBe('canary-not-accepted');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it.each(['open', 'running', 'uncertain'] as const)(
    'reload-quarantines a persisted %s row before document or draft effects',
    async (status) => {
      const fixture = await startedFixture();
      const opened = await markAgentProjectFanOutTargetOpenV1(fixture.record, { ordinal: 0, openedAt: NOW + 2 });
      if (!opened.ok) throw new Error(opened.code);
      await putTransition(fixture.store, fixture.record, opened.record);
      let seeded = opened.record;
      if (status === 'running') {
        const running = await markAgentProjectFanOutTargetRunningV1(seeded, { ordinal: 0, updatedAt: NOW + 3 });
        if (!running.ok) throw new Error(running.code);
        seeded = running.record;
      }
      if (status === 'uncertain') {
        const uncertain = await markAgentProjectFanOutTargetUncertainV1(seeded, { ordinal: 0, updatedAt: NOW + 3 });
        if (!uncertain.ok) throw new Error(uncertain.code);
        seeded = uncertain.record;
      }
      if (seeded !== opened.record) await putTransition(fixture.store, opened.record, seeded);
      clearProjectFanOutConductorForTests();
      const openDocument = vi.fn(async () => ({ opened: true as const }));
      const publishDraft = vi.fn();
      const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
        openLibrarySnapshotInTab: openDocument,
        publishDraft,
      }));
      const expected = status === 'open'
        ? 'open-target-blocks-advance'
        : status === 'running'
          ? 'running-target-blocks-advance'
          : 'uncertain-target-blocks-advance';
      expect(result.code).toBe(expected);
      expect(openDocument).not.toHaveBeenCalled();
      expect(publishDraft).not.toHaveBeenCalled();
    },
  );

  it('refuses a deep-cloned project whose later target disappeared before opening the still-present canary', async () => {
    const fixture = await startedFixture();
    const changedProject: LibraryProject = {
      ...fixture.project,
      documents: [snapshotRef('doc-a')],
    };
    const openDocument = vi.fn(async () => ({ opened: true as const }));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      getProject: async () => changedProject,
      openLibrarySnapshotInTab: openDocument,
    }));
    expect(result.code).toBe('project-changed');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it('refuses tab capacity before reserving or opening a target', async () => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => ({ opened: true as const }));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      canAddDocumentTab: false,
      openLibrarySnapshotInTab: openDocument,
    }));
    expect(result.code).toBe('tab-capacity');
    expect(openDocument).not.toHaveBeenCalled();
    const loaded = await fixture.store.load(FANOUT_ID);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(loaded.record.items.map((item) => item.status)).toEqual(['pending', 'pending']);
  });

  it('refuses a live run before changing the active document', async () => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => ({ opened: true as const }));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      hasLiveRun: () => true,
      openLibrarySnapshotInTab: openDocument,
    }));
    expect(result.code).toBe('resume-required');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it.each([
    ['pending draft', { hasPendingDraft: () => true }],
    ['occupied composer', { isComposerOccupied: () => true }],
  ] as const)('refuses an existing %s before changing the active document', async (_label, guard) => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => ({ opened: true as const }));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      ...guard,
      openLibrarySnapshotInTab: openDocument,
    }));
    expect(result.code).toBe('resume-required');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it('refuses a changed Assignment digest before opening', async () => {
    const fixture = await startedFixture();
    const changed = await assignment({ brief: 'A different operator-authored goal' });
    const openDocument = vi.fn(async () => ({ opened: true as const }));
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      listAssignments: async () => ({ status: 'ready', assignments: [changed] }),
      openLibrarySnapshotInTab: openDocument,
    }));
    expect(result.code).toBe('assignment-changed');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it('surfaces a reservation CAS conflict before opening', async () => {
    const fixture = await startedFixture();
    const openDocument = vi.fn(async () => ({ opened: true as const }));
    const conflictStore: AgentProjectFanOutStorePortV1 = {
      load: (id) => fixture.store.load(id),
      list: () => fixture.store.list(),
      create: (record) => fixture.store.create(record),
      update: async () => ({ status: 'conflict' }),
    };
    const result = await advanceProjectFanOut(FANOUT_ID, openDeps(fixture, {
      store: conflictStore,
      openLibrarySnapshotInTab: openDocument,
    }));
    expect(result.code).toBe('fanout-conflict');
    expect(openDocument).not.toHaveBeenCalled();
  });

  it('records a terminal witness best-effort without treating it as human review', async () => {
    const fixture = await startedFixture(['doc-a']);
    await expect(advanceProjectFanOut(FANOUT_ID, openDeps(fixture))).resolves.toMatchObject({ code: 'target-open' });
    recordProjectFanOutTargetOutcome({
      fanOutId: FANOUT_ID,
      ordinal: 0,
      runKey: 'run-conductor',
      terminalStatus: 'finished',
      endedAt: NOW + 20,
    }, { store: fixture.store });
    await vi.waitFor(async () => {
      const loaded = await fixture.store.load(FANOUT_ID);
      expect(loaded).toMatchObject({
        status: 'loaded',
        record: { items: [{ status: 'awaiting-review', runKey: 'run-conductor', terminalStatus: 'finished' }] },
      });
    });
  });
});
