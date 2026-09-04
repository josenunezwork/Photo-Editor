// @vitest-environment jsdom
/*
 * AX21 — the restore-point trigger: once per run id, never for continuations,
 * refusals rendered as a persistent visible notice, and the held point
 * repaired onto the run-history row after the terminal append settles.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_RESTORE_POINT_REFUSAL_COPY,
  AGENT_RUN_RESTORE_POINT_VERSION,
  type AgentRunRestorePointRefusalV1,
  type AgentRunRestorePointV1,
} from '@/lib/automation/agent/run/agentRunRestorePoint';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  clearProjectDocumentLinks,
  rememberProjectDocumentLink,
} from '@/ui/projects/projectDocumentLinkage';

import { AgentRunRestorePoint, type AgentRunRestorePointProps } from './AgentRunRestorePoint';
import { AGENT_RUN_RESTORE_POINT_SAVED_COPY } from '@/ui/automation/agentRun/workspace/copy';

const POINT: AgentRunRestorePointV1 = {
  version: AGENT_RUN_RESTORE_POINT_VERSION,
  projectId: 'library-project-1',
  refId: 'library-doc-ref-1',
  tileDocumentId: 'library-doc-tile-1',
  capturedAt: 1_000,
  revisionAtCapture: 3,
  fidelity: 'editable',
};

type SetRestorePointResult = { status: 'updated' | 'missing' | 'invalid' | 'unavailable' };

function makeStore() {
  return {
    append: vi.fn(),
    list: vi.fn(),
    deleteEntry: vi.fn(),
    clearAll: vi.fn(),
    setRestorePoint: vi.fn(
      async (): Promise<SetRestorePointResult> => ({ status: 'updated' }),
    ),
  };
}

function renderTrigger(overrides: Partial<AgentRunRestorePointProps> = {}) {
  const mint = vi.fn(async () => ({ status: 'minted' as const, point: POINT }));
  const store = makeStore();
  const runIdRef = { current: 'run-a' as string | null };
  const props: AgentRunRestorePointProps = {
    stage: 'idle',
    runIdRef,
    capture: vi.fn() as never,
    historyStore: store as never,
    now: () => 1_000,
    mint: mint as never,
    ...overrides,
  };
  const view = render(<AgentRunRestorePoint {...props} />);
  const rerenderStage = (stage: NonNullable<AgentRunRestorePointProps['stage']>) =>
    view.rerender(<AgentRunRestorePoint {...props} stage={stage} />);
  return { mint, store, runIdRef, view, rerenderStage, props };
}

beforeEach(() => {
  useEditorStore.setState({ document: createBlankDocument(64, 48, 'Doc') });
});

afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
});

/** Tracks the live document under the ref `POINT` names, as the Library does. */
function trackLiveDocumentAt(refId: string = POINT.refId): void {
  const live = useEditorStore.getState().document;
  if (!live) throw new Error('No live document to track.');
  rememberProjectDocumentLink(live.id, { projectId: POINT.projectId, refId });
}

describe('AgentRunRestorePoint trigger', () => {
  it('renders nothing and mints nothing while unwired (no stage prop)', () => {
    const mint = vi.fn();
    const { container } = render(<AgentRunRestorePoint mint={mint as never} />);
    expect(container.innerHTML).toBe('');
    expect(mint).not.toHaveBeenCalled();
  });

  it('renders nothing before a run starts', () => {
    const { mint, view } = renderTrigger();
    expect(view.container.innerHTML).toBe('');
    expect(mint).not.toHaveBeenCalled();
  });

  it('fires ONCE per run id across requesting/executing cycles, and again for a new id', async () => {
    const { mint, runIdRef, rerenderStage } = renderTrigger();
    rerenderStage('awaiting-consent');
    expect(mint).not.toHaveBeenCalled();
    rerenderStage('requesting');
    await waitFor(() => expect(mint).toHaveBeenCalledTimes(1));
    rerenderStage('executing');
    rerenderStage('requesting');
    rerenderStage('executing');
    // Still one: the continuation of run-a reuses its id and must not burn a
    // second Library version slot.
    expect(mint).toHaveBeenCalledTimes(1);
    runIdRef.current = 'run-b';
    rerenderStage('requesting');
    await waitFor(() => expect(mint).toHaveBeenCalledTimes(2));
  });

  it('shows the minted notice as a persistent status line', async () => {
    const { rerenderStage } = renderTrigger();
    rerenderStage('requesting');
    const notice = await screen.findByTestId('agent-run-restore-point-notice');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toBe(
      AGENT_RUN_RESTORE_POINT_SAVED_COPY,
    );
  });

  it.each(
    Object.keys(AGENT_RUN_RESTORE_POINT_REFUSAL_COPY) as AgentRunRestorePointRefusalV1[],
  )('renders the %s refusal with its coded reason, and the run is untouched', async (reason) => {
    const { rerenderStage } = renderTrigger({
      mint: vi.fn(async () => ({ status: 'refused' as const, reason })) as never,
    });
    rerenderStage('requesting');
    const notice = await screen.findByTestId('agent-run-restore-point-notice');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain('This run is not snapshot-protected — ');
    expect(notice.textContent).toContain(AGENT_RUN_RESTORE_POINT_REFUSAL_COPY[reason]);
  });

  it('refuses document-not-in-library without calling the mint when no document is open', async () => {
    useEditorStore.setState({ document: null });
    const { mint, rerenderStage } = renderTrigger();
    rerenderStage('requesting');
    const notice = await screen.findByTestId('agent-run-restore-point-notice');
    expect(notice.textContent).toContain(
      AGENT_RUN_RESTORE_POINT_REFUSAL_COPY['document-not-in-library'],
    );
    expect(mint).not.toHaveBeenCalled();
  });

  it('refuses capture-failed without calling the mint when no capture port is wired', async () => {
    const { mint, rerenderStage } = renderTrigger({ capture: undefined });
    rerenderStage('requesting');
    const notice = await screen.findByTestId('agent-run-restore-point-notice');
    expect(notice.textContent).toContain(AGENT_RUN_RESTORE_POINT_REFUSAL_COPY['capture-failed']);
    expect(mint).not.toHaveBeenCalled();
  });

  it('clears the notice when the workspace returns to idle', async () => {
    const { rerenderStage } = renderTrigger();
    rerenderStage('requesting');
    await screen.findByTestId('agent-run-restore-point-notice');
    rerenderStage('idle');
    await waitFor(() =>
      expect(screen.queryByTestId('agent-run-restore-point-notice')).toBeNull(),
    );
  });
});

describe('AgentRunRestorePoint durable repair', () => {
  it('writes the held point onto the appended row at the terminal stage', async () => {
    const { store, rerenderStage } = renderTrigger();
    rerenderStage('requesting');
    await screen.findByTestId('agent-run-restore-point-notice');
    rerenderStage('executing');
    rerenderStage('finished');
    await waitFor(() =>
      expect(store.setRestorePoint).toHaveBeenCalledExactlyOnceWith('run-a', POINT),
    );
  });

  it('retries while the append has not settled, then persists once', async () => {
    const { store, rerenderStage } = renderTrigger();
    store.setRestorePoint
      .mockResolvedValueOnce({ status: 'missing' as const })
      .mockResolvedValueOnce({ status: 'updated' as const });
    rerenderStage('requesting');
    await screen.findByTestId('agent-run-restore-point-notice');
    rerenderStage('stopped');
    await waitFor(() => expect(store.setRestorePoint).toHaveBeenCalledTimes(2), {
      timeout: 4_000,
    });
    expect(store.setRestorePoint).toHaveBeenLastCalledWith('run-a', POINT);
    // Settled: no further writes arrive after the update.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(store.setRestorePoint).toHaveBeenCalledTimes(2);
  });

  it('repairs the row even when the mint resolves after the run already ended', async () => {
    let resolveMint: (value: { status: 'minted'; point: AgentRunRestorePointV1 }) => void;
    const slowMint = vi.fn(
      () =>
        new Promise<{ status: 'minted'; point: AgentRunRestorePointV1 }>((resolve) => {
          resolveMint = resolve;
        }),
    );
    const { store, rerenderStage } = renderTrigger({ mint: slowMint as never });
    rerenderStage('requesting');
    await waitFor(() => expect(slowMint).toHaveBeenCalledTimes(1));
    rerenderStage('stopped');
    expect(store.setRestorePoint).not.toHaveBeenCalled();
    resolveMint!({ status: 'minted', point: POINT });
    await waitFor(() =>
      expect(store.setRestorePoint).toHaveBeenCalledExactlyOnceWith('run-a', POINT),
    );
  });

  it('tolerates a store without setRestorePoint — the notice still stands', async () => {
    const store = makeStore();
    const legacyStore = {
      append: store.append,
      list: store.list,
      deleteEntry: store.deleteEntry,
      clearAll: store.clearAll,
    };
    const { rerenderStage } = renderTrigger({ historyStore: legacyStore as never });
    rerenderStage('requesting');
    await screen.findByTestId('agent-run-restore-point-notice');
    rerenderStage('finished');
    // Nothing to assert beyond "no crash": the durable offer is simply absent.
    expect(screen.getByTestId('agent-run-restore-point-notice').textContent).toContain(
      'Restore point saved',
    );
  });

  it('never repairs a row after a refusal', async () => {
    const { store, rerenderStage } = renderTrigger({
      mint: vi.fn(async () => ({
        status: 'refused' as const,
        reason: 'version-slots-full' as const,
      })) as never,
    });
    rerenderStage('requesting');
    await screen.findByTestId('agent-run-restore-point-notice');
    rerenderStage('finished');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.setRestorePoint).not.toHaveBeenCalled();
  });
});

/*
 * CR4-restore (north-star § 11.25) — ADR 0070 decision 3's "exactly one
 * editable Library version" per run.
 *
 * The measured defect was +2 versions per Instant run: § 3.3's awaited
 * admission saved one, and this trigger saved another for the same run id. The
 * branch below is the whole fix, and it is deliberately narrow — a proof for
 * this run id AND for the ref the live document is tracked by. Everything that
 * fails either half still mints, which is what keeps every non-Instant run on
 * the path it has always taken.
 */
describe('AgentRunRestorePoint — the Instant admission’s version', () => {
  it('adopts the admitted point for its own run id, and mints nothing', async () => {
    trackLiveDocumentAt();
    const readAdmittedRestorePoint = vi.fn(() => POINT);
    const { mint, store, rerenderStage } = renderTrigger({ readAdmittedRestorePoint });
    rerenderStage('requesting');

    const notice = await screen.findByTestId('agent-run-restore-point-notice');
    expect(notice.textContent).toBe(AGENT_RUN_RESTORE_POINT_SAVED_COPY);
    // The point of the lane: no second Library write for the same run.
    expect(mint).not.toHaveBeenCalled();
    expect(readAdmittedRestorePoint).toHaveBeenCalledWith('run-a');

    // Adoption is not a weaker mint: the adopted point is what lands on the
    // run-history row, through the same durable repair.
    rerenderStage('finished');
    await waitFor(() =>
      expect(store.setRestorePoint).toHaveBeenCalledExactlyOnceWith('run-a', POINT),
    );
  });

  it('mints for a run the proof was not claimed by', async () => {
    trackLiveDocumentAt();
    // The workspace hands a proof to ONE run id; every other id gets null.
    const readAdmittedRestorePoint = vi.fn((runId: string) =>
      runId === 'run-a' ? POINT : null,
    );
    const { mint, runIdRef, rerenderStage } = renderTrigger({ readAdmittedRestorePoint });
    runIdRef.current = 'run-b';
    rerenderStage('requesting');

    await screen.findByTestId('agent-run-restore-point-notice');
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('mints when the live document is tracked by a different Library ref', async () => {
    trackLiveDocumentAt('library-doc-ref-2');
    const { mint, rerenderStage } = renderTrigger({
      readAdmittedRestorePoint: vi.fn(() => POINT),
    });
    rerenderStage('requesting');

    await screen.findByTestId('agent-run-restore-point-notice');
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('mints when the live document is tracked nowhere at all', async () => {
    const { mint, rerenderStage } = renderTrigger({
      readAdmittedRestorePoint: vi.fn(() => POINT),
    });
    rerenderStage('requesting');

    await screen.findByTestId('agent-run-restore-point-notice');
    expect(mint).toHaveBeenCalledTimes(1);
  });

  /*
    The pin the lane owes every ordinary run: with no proof — which is what an
    Ask run, a provider run and an unwired mount all look like — the trigger
    behaves exactly as it did before § 11.25. One mint per run id, the same
    notice, and the same durable repair.
  */
  it('is unchanged for a run with no admission proof', async () => {
    trackLiveDocumentAt();
    const readAdmittedRestorePoint = vi.fn(() => null);
    const { mint, store, rerenderStage } = renderTrigger({ readAdmittedRestorePoint });
    rerenderStage('requesting');

    const notice = await screen.findByTestId('agent-run-restore-point-notice');
    expect(notice.textContent).toBe(AGENT_RUN_RESTORE_POINT_SAVED_COPY);
    expect(mint).toHaveBeenCalledTimes(1);
    rerenderStage('finished');
    await waitFor(() =>
      expect(store.setRestorePoint).toHaveBeenCalledExactlyOnceWith('run-a', POINT),
    );
  });
});
