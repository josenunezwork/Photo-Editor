// @vitest-environment jsdom
/*
 * CR9 § 3B / CR9b — the reachable branch, tested where the decision is made.
 *
 * The branch lives inside `ApplyRunToProject` because § 3B says the rollout
 * REUSES that control rather than mounting a second one beside it, so this
 * file renders that control with exactly the props the Decision region hands
 * it. `ApplyRunToProject.test.tsx` keeps its own job: pinning the six ADR 0028
 * bridge strings, byte for byte, for every seat that never opens this branch.
 *
 * Four propositions are load-bearing here, and each has a mutation that reds
 * it (see `.codex/cr9-do-this-to-the-rest.md` § 11 and this lane's report):
 *
 *   1. an explicit Keep verdict is required — an Instant admission is not one;
 *   2. a provider seat never reaches the branch at all;
 *   3. the 24th photo is refused, because the canary counts inside ADR 0060's
 *      24 and the button therefore tops out at 23 others;
 *   4. a photo already holding five saved versions is named and skipped, never
 *      quietly rotated.
 */
import { useLayoutEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { agentProjectLookGrantRegistry } from '@/automationRuntime/agentProjectLookRolloutController';
import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import { createBlankDocument } from '@/model/Document';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { ApplyRunToProject } from '@/ui/automation/agentRun/workspace/ApplyRunToProject';
import { PROJECT_LOOK_ROLLOUT_COPY_V1, projectLookRolloutCloudRefusalSentenceV1 } from '@/ui/automation/agentRun/workspace/projectLookRolloutCopy';

const listAssignments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/agent/delegation/agentAssignmentStore', () => ({
  listAgentAssignmentsV1: listAssignments,
}));

const findLink = vi.hoisted(() => vi.fn());
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  getProjectDocumentLink: findLink,
}));

const assessCapacity = vi.hoisted(() => vi.fn());
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/library/projectDocuments')>();
  return { ...actual, assessProjectSnapshotCapacity: assessCapacity };
});

// This file verifies the mounted count and press boundary, not GPU rendering.
// Keep the real host and digest lifecycle while making its unavailable-GL
// fallback deterministic; actual before/after rendering has Chromium coverage.
vi.mock('@/ui/automation/agentRun/project/projectSeriesRehearsalAdapter', async () => {
  const { createProjectLookRehearsalHostV1 } = await import('@/ui/automation/agentRun/project/agentProjectRehearsalHost');
  return {
    createProjectSeriesRehearsalHostV1: () => createProjectLookRehearsalHostV1({
      createCompositor: () => null,
      loadComposite: async () => null,
      createTileDocument: () => { throw new Error('Unavailable GL must not build a rehearsal document.'); },
      encodeTileUrl: async () => { throw new Error('Unavailable GL must not encode a rehearsal preview.'); },
      revokeUrl: () => {},
      scheduleIdle: (task) => {
        let cancelled = false;
        queueMicrotask(() => { if (!cancelled) task(); });
        return () => { cancelled = true; };
      },
    }),
  };
});

/** One committed `add_adjustment` — the smallest look that survives the compiler. */
function keptLedger(): AgentAcceptedMutationLedgerV1 {
  return recordAcceptedAgentMutationV1(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1, {
    tool: 'gimpshop.add_adjustment',
    args: {
      action: 'add',
      target: 'document',
      op: 'exposure',
      params: { exposure: 0.35 },
    },
    document: { id: 'doc-canary-live', revision: 3, layers: [] },
    revisionBefore: 3,
    revisionAfter: 4,
  });
}

function snapshotRef(
  id: string,
  overrides: Partial<LibraryDocumentRef> = {},
): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 100,
    height: 100,
    layerCount: 2,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `library/${id}` },
    addedAt: 1,
    storageBytes: 1_000,
    ...overrides,
  };
}

function project(documents: LibraryDocumentRef[]): LibraryProject {
  return {
    id: 'project-1',
    name: 'Portfolio',
    createdAt: 1,
    updatedAt: 1_000,
    documents,
  };
}

const ASSIGNMENT = {
  id: 'assignment-1',
  lifecycle: 'active' as const,
  scope: { kind: 'project' as const, projectId: 'project-1' },
  recordDigest: 'digest-assignment-1',
};

function readIdentity() {
  return { assignmentId: 'assignment-1', segmentId: 'segment-1' };
}

function renderBranch(
  overrides: Partial<Parameters<typeof ApplyRunToProject>[0]> = {},
) {
  return render(
    <ApplyRunToProject
      busy={false}
      keptCanaryWitness="agent-run-keep:v1:run-1:result-kept"
      ledger={keptLedger()}
      mutationsUsed={1}
      onOpenAutomateProject={vi.fn(async () => ({ projectId: null, photo: 'not-issued' as const, navigation: 'unavailable' as const }))}
      onNavigateAutomateProject={vi.fn(async () => ({ projectId: null, photo: 'not-issued' as const, navigation: 'unavailable' as const }))}
      isRecipeHandoffCurrent={() => false}
      projects={[{ id: 'project-1', name: 'Portfolio' }]}
      readAssignmentIdentity={readIdentity}
      runId="run-1"
      runSource="local-planner"
      visible
      {...overrides}
    />,
  );
}

/** Resolves the target authority after the rollout state commits, before passive effects run. */
function ResolveAuthorityDuringFirstTargetRender() {
  useLayoutEffect(() => {
    const observer = new MutationObserver(() => {
      if (!document.body.textContent?.includes(PROJECT_LOOK_ROLLOUT_COPY_V1.authorityPending)) return;
      observer.disconnect();
      useLibraryStore.getState().setSyncAuthorityProjection('account-1', []);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return null;
}

afterEach(() => {
  cleanup();
  agentProjectLookGrantRegistry.revokeAll('unmounted');
});

beforeEach(() => {
  listAssignments.mockReset();
  listAssignments.mockResolvedValue({ status: 'ready', assignments: [ASSIGNMENT] });
  findLink.mockReset();
  findLink.mockImplementation((documentId: string) =>
    documentId === 'canary-doc' ? { projectId: 'project-1', refId: 'doc-canary' } : undefined,
  );
  assessCapacity.mockReset();
  assessCapacity.mockResolvedValue({
    decision: 'save-requested',
    aggregateBytes: 0,
    requested: { canSave: true },
    flattenedAlternative: null,
  });
  const document = { ...createBlankDocument(8, 8, 'Canary'), id: 'canary-doc' };
  useEditorStore.setState({ document });
  useDocumentTabsStore.setState({ tabs: [] });
  useLibraryStore.setState({
    projects: [
      project([snapshotRef('doc-canary'), snapshotRef('doc-a'), snapshotRef('doc-b')]),
    ],
    syncAuthorityAccountId: null,
    syncAuthorityReady: true,
    syncAuthorityByProjectId: {},
  });
  localStorage.clear();
});

describe('the kept-canary gate', () => {
  it('offers the exact count once a Keep verdict stands', async () => {
    renderBranch();

    expect(
      await screen.findByRole('button', { name: 'Do this to the other 2' }),
    ).toBeTruthy();
    expect(screen.queryByTestId('agent-run-jobs-bridge')).toBeNull();
  });

  /*
   * The mutation this case exists for: replace the branch's kept-canary
   * requirement with CR4's Instant ADMISSION and this goes green while the
   * product grants cross-document authority from a value nobody released.
   */
  it('renders the ADR 0028 bridge, and fetches nothing, without a Keep verdict', async () => {
    renderBranch({ keptCanaryWitness: null });

    expect(await screen.findByTestId('agent-run-jobs-bridge')).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout')).toBeNull();
    expect(listAssignments).not.toHaveBeenCalled();
  });

  it('keeps every provider seat on the ADR 0028 bridge', async () => {
    renderBranch({ runSource: 'gemini' });

    expect(await screen.findByTestId('agent-run-jobs-bridge')).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout')).toBeNull();
    expect(listAssignments).not.toHaveBeenCalled();
  });

  it('withholds the branch when the run is bound to no Assignment', async () => {
    renderBranch({ readAssignmentIdentity: () => null });

    expect(await screen.findByTestId('agent-run-jobs-bridge')).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout')).toBeNull();
  });

  it('withholds the branch when the Assignment is closed or is not a project', async () => {
    listAssignments.mockResolvedValue({
      status: 'ready',
      assignments: [{ ...ASSIGNMENT, lifecycle: 'closed' }],
    });
    renderBranch();

    expect(await screen.findByTestId('agent-run-jobs-bridge')).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout')).toBeNull();
  });

  it('names an unserved goal clause before the fallback, and offers no count', async () => {
    renderBranch({
      planUnservedClausesRef: {
        current: [{ text: 'make the sky bluer', reason: 'not-attempted' }],
      },
    });

    expect(
      (await screen.findByTestId('agent-run-project-look-rollout-unserved'))
        .textContent,
    ).toContain(
      'Not included: “make the sky bluer” was not completed on the canary.',
    );
    expect(screen.getByTestId('agent-run-jobs-bridge')).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout')).toBeNull();
  });
});

describe('the count the button shows', () => {
  /*
   * The mutation this case exists for: raise the rollout cap by one and the
   * canary stops counting inside ADR 0060's 24.
   */
  it('tops out at 23 others, because the canary is one of the 24', async () => {
    useLibraryStore.setState({
      projects: [
        project([
          snapshotRef('doc-canary'),
          ...Array.from({ length: 24 }, (_, index) => snapshotRef(`doc-${index.toString()}`)),
        ]),
      ],
    });
    renderBranch();

    expect(
      await screen.findByRole('button', { name: 'Do this to the other 23' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Do this to the other 24' }),
    ).toBeNull();
  });

  /*
   * The mutation this case exists for: admit a ref that already holds five
   * saved versions, and the rollout starts evicting the versions a person
   * saved by hand — the exact hazard ADR 0075 Decision 4 refuses.
   */
  it('skips a photo at five saved versions and says why', async () => {
    useLibraryStore.setState({
      projects: [
        project([
          snapshotRef('doc-canary'),
          snapshotRef('doc-a'),
          snapshotRef('doc-full', {
            versions: Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, index) => ({
              id: `version-${index.toString()}`,
              tileDocumentId: `library/doc-full-v${index.toString()}`,
              savedAt: index,
              estimatedBytes: 10,
              revisionAtSave: index,
              fidelity: 'editable' as const,
              title: 'doc-full.png',
              width: 100,
              height: 100,
              layerCount: 2,
            })),
          }),
        ]),
      ],
    });
    renderBranch();

    expect(
      await screen.findByRole('button', { name: 'Do this to the other 1' }),
    ).toBeTruthy();
    expect(
      screen.getByTestId('agent-run-project-look-rollout-skipped').textContent,
    ).toContain(
      'Version slots full — delete a saved version before running “doc-full.png”.',
    );
  });

  it('keeps the bridge, and says so, when no photo can run', async () => {
    useLibraryStore.setState({
      projects: [
        project([
          snapshotRef('doc-canary'),
          snapshotRef('doc-handle', {
            source: {
              kind: 'handle',
              handle: {} as FileSystemFileHandle,
            },
          }),
        ]),
      ],
    });
    renderBranch();

    expect(
      (await screen.findByTestId('agent-run-project-look-rollout-empty'))
        .textContent,
    ).toContain(
      'No other photo can run with a saved version. Use Automate Project to review a different path.',
    );
    expect(screen.getByTestId('agent-run-jobs-bridge')).toBeTruthy();
  });
});

describe('Cloud-backup authority', () => {
  it('withholds the offer while unknown, then recovers when the same account resolves local-only', async () => {
    useLibraryStore.getState().beginSyncAuthorityProjection('account-1');
    renderBranch();

    expect(await screen.findByText(PROJECT_LOOK_ROLLOUT_COPY_V1.authorityPending)).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout-offer')).toBeNull();

    useLibraryStore.getState().setSyncAuthorityProjection('account-1', []);

    expect(await screen.findByRole('button', { name: 'Do this to the other 2' })).toBeTruthy();

    useLibraryStore.getState().beginSyncAuthorityProjection('account-1');

    expect(await screen.findByText(PROJECT_LOOK_ROLLOUT_COPY_V1.authorityPending)).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout-offer')).toBeNull();

    useLibraryStore.getState().setSyncAuthorityProjection('account-1', ['project-1']);

    expect(await screen.findByText(projectLookRolloutCloudRefusalSentenceV1('Portfolio'))).toBeTruthy();
  });

  it('refuses a confirmed Cloud-backup project without exposing an offer', async () => {
    useLibraryStore.getState().setSyncAuthorityProjection('account-1', ['project-1']);
    renderBranch();

    expect(await screen.findByText(projectLookRolloutCloudRefusalSentenceV1('Portfolio'))).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout-offer')).toBeNull();
  });

  it('re-resolves when authority changes between resolution and the first target-bound effect', async () => {
    useLibraryStore.getState().beginSyncAuthorityProjection('account-1');
    render(
      <>
        <ApplyRunToProject
          busy={false}
          keptCanaryWitness="agent-run-keep:v1:run-1:result-kept"
          ledger={keptLedger()}
          mutationsUsed={1}
          onOpenAutomateProject={vi.fn(async () => ({ projectId: null, photo: 'not-issued' as const, navigation: 'unavailable' as const }))}
      onNavigateAutomateProject={vi.fn(async () => ({ projectId: null, photo: 'not-issued' as const, navigation: 'unavailable' as const }))}
      isRecipeHandoffCurrent={() => false}
          projects={[{ id: 'project-1', name: 'Portfolio' }]}
          readAssignmentIdentity={readIdentity}
          runId="run-1"
          runSource="local-planner"
          visible
        />
        <ResolveAuthorityDuringFirstTargetRender />
      </>,
    );

    expect(await screen.findByRole('button', { name: 'Do this to the other 2' })).toBeTruthy();
  });

  it('keeps a local-only offer and rehearsal stable when another project publishes authority', async () => {
    useLibraryStore.getState().setSyncAuthorityProjection('account-1', []);
    renderBranch();
    const offer = await screen.findByRole('button', { name: 'Do this to the other 2' });
    listAssignments.mockClear();

    await act(async () => {
      useLibraryStore.getState().setProjectSyncAuthority('account-1', 'project-2', true);
    });

    expect(listAssignments).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Do this to the other 2' })).toBe(offer);
  });
});

describe('the press', () => {
  it('writes one authority-none job and one grant of exactly the shown count', async () => {
    const submissions: AutomationJobSubmission[] = [];
    useAutomationJobsStore.setState({
      submit: async (submission: AutomationJobSubmission) => {
        submissions.push(submission);
        return {
          status: 'created' as const,
          job: { id: 'job-rollout-1' } as never,
        };
      },
    } as never);
    renderBranch();

    const button = await screen.findByRole('button', { name: 'Do this to the other 2' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(button);

    await waitFor(() => {
      expect(
        screen.getByTestId('agent-run-project-look-rollout-queued').textContent,
      ).toContain(
        '2 photos queued locally. Keep this tab open; reload or sleep pauses the rollout.',
      );
    });
    expect(submissions).toHaveLength(1);
    expect(submissions[0]?.plan.executionAuthority).toBe('none');
    expect(submissions[0]?.plan.projectLookRollout?.executionAuthority).toBe('none');
    expect(
      submissions[0]?.plan.projectLookRollout?.targetWitnesses.map(
        (target) => target.documentRefId,
      ),
    ).toEqual(['doc-a', 'doc-b']);
    // The grant is the only thing that can run that job, and it is bound to it.
    expect(agentProjectLookGrantRegistry.hasLiveGrant('job-rollout-1', Date.now())).toBe(
      true,
    );
    expect(
      agentProjectLookGrantRegistry.peek('job-rollout-1')?.grantedCount,
    ).toBe(2);

    await act(async () => {
      useLibraryStore.getState().setProjectSyncAuthority('account-1', 'project-2', true);
    });

    expect(screen.getByTestId('agent-run-project-look-rollout-queued')).toBeTruthy();
    expect(screen.queryByTestId('agent-run-project-look-rollout-offer')).toBeNull();
    expect(submissions).toHaveLength(1);
  });

  it('withdraws rather than reconciles when the set moved under the press', async () => {
    const submit = vi.fn();
    useAutomationJobsStore.setState({ submit } as never);
    renderBranch();
    const button = await screen.findByRole('button', {
      name: 'Do this to the other 2',
    });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    // A third photo arrives between the ready offer and the press: the number on
    // screen is no longer the number the person would be agreeing to.
    useLibraryStore.setState({
      projects: [
        project([
          snapshotRef('doc-canary'),
          snapshotRef('doc-a'),
          snapshotRef('doc-b'),
          snapshotRef('doc-c'),
        ]),
      ],
    });

    await userEvent.click(button);

    await waitFor(() => {
      expect(
        screen.getByTestId('agent-run-project-look-rollout').textContent,
      ).toContain(
        'This rollout permission expired. Keep a fresh canary result before trying again.',
      );
    });
    expect(submit).not.toHaveBeenCalled();
  });
});
