// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import type { AgentSelectionInspectionPairV1 } from '@/ui/canvas/agent/agentSelectionInspectionPair';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
  type LocalSelectionCandidatePreviewRequestV1,
  type LocalSelectionCandidatePreviewResultV1,
} from '@/ui/canvas/CanvasActionsContext';

import {
  CIRCLE_IT_FACE_CURRENT_SELECTION_COPY,
  CIRCLE_IT_FACE_REFUSAL_COPY,
  CIRCLE_IT_NOUN_DRAW_PROMPT_COPY,
  CIRCLE_IT_NOUN_SELECTION_PROMPT_COPY,
  CIRCLE_IT_NOUN_SKY_EXPERIMENTAL_COPY,
  CIRCLE_IT_NOUN_UNAVAILABLE_COPY,
} from './circleItNounCopy';
import { useCircleItNounCandidate, type CircleItNounCandidateInputV1 } from './useCircleItNounCandidate';

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null });
});

const SETTLED_READING: AgentSelectionInspectionPairV1 = Object.freeze({
  grid: Object.freeze({ width: 64, height: 64 }),
  selected: Object.freeze({ sampleCount: 0, meanLuma: 0, meanAlpha: 0 }),
  complement: Object.freeze({ sampleCount: 4_000, meanLuma: 128, meanAlpha: 255 }),
});

interface Recorded {
  readonly region: LocalSelectionCandidatePreviewRequestV1['region'];
  readonly candidate: LocalSelectionCandidatePreviewRequestV1['candidate'];
  readonly correlationId: string;
  readonly signal: AbortSignal;
}

function harness(options: {
  readonly inspection?: AgentSelectionInspectionPairV1 | null;
  readonly showStatus?: LocalSelectionCandidatePreviewResultV1['status'];
  readonly hold?: Promise<void>;
} = {}) {
  const calls: Recorded[] = [];
  const requestLocalSelectionCandidatePreview = vi.fn(
    async (request: LocalSelectionCandidatePreviewRequestV1): Promise<LocalSelectionCandidatePreviewResultV1> => {
      calls.push({ region: request.region, candidate: request.candidate, correlationId: request.correlationId, signal: request.signal });
      if (options.hold) await options.hold;
      const bound = { correlationId: request.correlationId, documentId: 'document-1', revision: 1, generation: 1 };
      if (request.region === 'inspect') {
        return { ...bound, status: 'inspected', inspection: options.inspection === undefined ? SETTLED_READING : options.inspection };
      }
      return { ...bound, status: options.showStatus ?? (request.region === 'ring' ? 'awaiting-region' : 'shown'), inspection: null };
    },
  );
  const actions = { requestLocalSelectionCandidatePreview } as unknown as CanvasActions;

  function Register({ children, currentActions }: {
    readonly children: ReactNode;
    readonly currentActions: CanvasActions | null;
  }) {
    const registry = useCanvasActionsRegistry();
    if (registry.actions !== currentActions) registry.setActions(currentActions);
    return <>{children}</>;
  }

  function Probe(props: CircleItNounCandidateInputV1) {
    const state = useCircleItNounCandidate(props);
    return (
      <div>
        <span data-testid="status">{state.status}</span>
        <span data-testid="sentence">{state.sentence ?? ''}</span>
        <span data-testid="label">{state.candidateLabel ?? ''}</span>
        <span data-testid="experimental">{state.experimentalNote ?? ''}</span>
        <span data-testid="awaiting-ring">{state.awaitingRing ? 'yes' : 'no'}</span>
        <button data-testid="dismiss" onClick={state.dismiss} type="button">dismiss</button>
      </div>
    );
  }

  function tree(props: CircleItNounCandidateInputV1, currentActions: CanvasActions | null = actions) {
    return (
      <CanvasActionsProvider>
        <Register currentActions={currentActions}><Probe {...props} /></Register>
      </CanvasActionsProvider>
    );
  }

  function view(props: CircleItNounCandidateInputV1) {
    return render(tree(props));
  }

  return { actions, calls, requestLocalSelectionCandidatePreview, tree, view };
}

const local: CircleItNounCandidateInputV1 = {
  settledGoal: 'brighten the subject', runSource: 'local-planner', settled: true, hasLiveSelection: false,
};

describe('useCircleItNounCandidate — nothing happens without a settled noun', () => {
  it('asks the canvas nothing while the person is still typing', async () => {
    const { calls, view } = harness();
    view({ ...local, settled: false });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('idle'));
    expect(calls).toHaveLength(0);
  });

  it('asks the canvas nothing on a provider seat', async () => {
    const { calls, view } = harness();
    view({ ...local, runSource: 'gemini' });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('idle'));
    expect(calls).toHaveLength(0);
  });

  it('asks the canvas nothing for a goal with no region noun', async () => {
    const { calls, view } = harness();
    view({ ...local, settledGoal: 'add 10 warmth' });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('idle'));
    expect(calls).toHaveLength(0);
  });
});

describe('useCircleItNounCandidate — two phases, one guard', () => {
  it('reads before it offers, and the read mounts nothing', async () => {
    const { calls, view } = harness();
    view(local);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('offered'));
    expect(calls.map((call) => call.region)).toEqual(['inspect', 'ring']);
    expect(calls[0]!.correlationId).toBe(calls[1]!.correlationId);
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_NOUN_DRAW_PROMPT_COPY);
    expect(screen.getByTestId('label').textContent).toBe('Subject');
  });

  it('offers nothing at all when the document could not be read', async () => {
    const { calls, view } = harness({ inspection: null });
    view(local);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('unavailable'));
    // The second request is the one that would mount a surface. It never happens.
    expect(calls.map((call) => call.region)).toEqual(['inspect']);
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_NOUN_UNAVAILABLE_COPY);
  });

  it('offers the region the person already made instead of asking for a ring', async () => {
    const { calls, view } = harness();
    view({ ...local, hasLiveSelection: true });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('offered'));
    expect(calls.map((call) => call.region)).toEqual(['inspect', 'current-selection']);
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_NOUN_SELECTION_PROMPT_COPY);
  });

  it('reports the canvas refusing to show a region', async () => {
    const { view } = harness({ showStatus: 'unavailable' });
    view(local);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('unavailable'));
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_NOUN_UNAVAILABLE_COPY);
  });
});

describe('useCircleItNounCandidate — the honest nouns', () => {
  it('carries sky as an experimental estimate', async () => {
    const { calls, view } = harness();
    view({ ...local, settledGoal: 'warm the sky' });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('offered'));
    expect(calls[1]!.candidate).toBe('sky-estimate');
    expect(screen.getByTestId('label').textContent).toBe('Sky Estimate (Experimental)');
    expect(screen.getByTestId('experimental').textContent).toBe(CIRCLE_IT_NOUN_SKY_EXPERIMENTAL_COPY);
  });

  it('refuses face, and asks the canvas for no region at all', async () => {
    const { calls, view } = harness();
    view({ ...local, settledGoal: 'soften the face' });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('face-refused'));
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_FACE_REFUSAL_COPY);
    expect(screen.getByTestId('label').textContent).toBe('');
    expect(calls.map((call) => call.region)).toEqual(['inspect']);
  });

  it('lets face use the person’s own region, and says exactly that', async () => {
    const { calls, view } = harness();
    view({ ...local, settledGoal: 'soften the face', hasLiveSelection: true });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('offered'));
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_FACE_CURRENT_SELECTION_COPY);
    // No candidate label: nothing here claims a face was found.
    expect(screen.getByTestId('label').textContent).toBe('');
    expect(calls[1]!.region).toBe('current-selection');
  });
});

describe('useCircleItNounCandidate — abort and staleness', () => {
  it('retains the ring request when only the canvas status wrapper changes', async () => {
    const { actions, calls, tree, view } = harness();
    const { rerender } = view(local);
    await waitFor(() => expect(screen.getByTestId('awaiting-ring').textContent).toBe('yes'));
    const ring = calls[1]!;

    rerender(tree(local, { ...actions }));

    expect(ring.signal.aborted).toBe(false);
    expect(calls).toHaveLength(2);
    expect(screen.getByTestId('awaiting-ring').textContent).toBe('yes');
  });

  it('withdraws the ring request when the canvas provider disappears', async () => {
    const { calls, tree, view } = harness();
    const { rerender } = view(local);
    await waitFor(() => expect(screen.getByTestId('awaiting-ring').textContent).toBe('yes'));
    const ring = calls[1]!;

    rerender(tree(local, null));

    expect(ring.signal.aborted).toBe(true);
    expect(calls).toHaveLength(2);
    expect(screen.getByTestId('awaiting-ring').textContent).toBe('no');
  });

  it('withdraws the ring request when its command is replaced', async () => {
    const { actions, calls, requestLocalSelectionCandidatePreview, tree, view } = harness();
    const { rerender } = view(local);
    await waitFor(() => expect(screen.getByTestId('awaiting-ring').textContent).toBe('yes'));
    const ring = calls[1]!;

    rerender(tree(local, {
      ...actions,
      requestLocalSelectionCandidatePreview: (request) => requestLocalSelectionCandidatePreview(request),
    }));

    expect(ring.signal.aborted).toBe(true);
    await waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[3]!.signal.aborted).toBe(false);
  });

  it('withdraws the old request when the same-size document is replaced in place', async () => {
    const document = createDocument({ width: 4, height: 3, name: 'Original' });
    useEditorStore.setState({ document });
    const { calls, view } = harness();
    view(local);
    await waitFor(() => expect(screen.getByTestId('awaiting-ring').textContent).toBe('yes'));
    const ring = calls[1]!;

    act(() => useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } }));

    expect(ring.signal.aborted).toBe(true);
    await waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[3]!.signal.aborted).toBe(false);
  });

  it('aborts the in-flight request when the goal changes under it', async () => {
    const { calls, view } = harness();
    const { rerender } = view(local);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const first = calls[0]!;

    rerender(
      <CanvasActionsProvider>
        <div />
      </CanvasActionsProvider>,
    );
    await waitFor(() => expect(first.signal.aborted).toBe(true));
  });

  it('lets a remount request again while the first flight is still pending', async () => {
    let release = () => {};
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const first = harness({ hold });
    const view = first.view(local);
    await waitFor(() => expect(first.calls).toHaveLength(1));
    view.unmount();

    const second = harness();
    second.view(local);
    release();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('offered'));
    expect(second.calls.map((call) => call.region)).toEqual(['inspect', 'ring']);
  });
});

describe('useCircleItNounCandidate — no canvas under it at all', () => {
  it('offers nothing with no canvas actions provider', async () => {
    /*
     * The composer is mounted by surfaces that have no canvas beneath them —
     * the Agent Run intake's own suites are exactly that shape. Absent must
     * read as absent: the hook stays idle and offers nothing, rather than
     * taking the registry's "CanvasActionsProvider is missing." throw out
     * through the composer's render and killing the whole intake.
     *
     * The goal here is the one that DOES reach the canvas under a provider
     * ('brighten the subject', settled, local planner), so idle can only be
     * the missing provider.
     */
    function Bare(props: CircleItNounCandidateInputV1) {
      const state = useCircleItNounCandidate(props);
      return (
        <div>
          <span data-testid="status">{state.status}</span>
          <span data-testid="sentence">{state.sentence ?? ''}</span>
          <span data-testid="label">{state.candidateLabel ?? ''}</span>
        </div>
      );
    }

    expect(() => render(<Bare {...local} />)).not.toThrow();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('idle'));
    expect(screen.getByTestId('sentence').textContent).toBe('');
    expect(screen.getByTestId('label').textContent).toBe('');
  });
});


/*
 * CR6c (north-star § 11.39) — the two facts the phone seat is built on.
 *
 * `awaitingRing` is the state cr7c measured as unreachable at 375 px: a ring
 * armed on a canvas the workspace sheet is covering. `dismiss` is how a person
 * says "not now" without editing their goal, and it has to reach the canvas —
 * the request's AbortSignal is what disarms the ring there.
 */
describe('useCircleItNounCandidate — the armed ring is a state a seat can be built on', () => {
  it('reports awaitingRing only for a ring the canvas says it is waiting for', async () => {
    const { view } = harness();
    view(local);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('offered'));
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_NOUN_DRAW_PROMPT_COPY);
    expect(screen.getByTestId('awaiting-ring').textContent).toBe('yes');
  });

  it('reports no ring for an offer over the selection the person already has', async () => {
    const { view } = harness();
    // A live selection compiles the same noun to `current-selection`, which
    // needs no canvas gesture — so it needs no seat.
    view({ ...local, settledGoal: 'brighten her face', hasLiveSelection: true });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('offered'));
    expect(screen.getByTestId('sentence').textContent).toBe(CIRCLE_IT_FACE_CURRENT_SELECTION_COPY);
    expect(screen.getByTestId('awaiting-ring').textContent).toBe('no');
  });

  it('withdraws the canvas request when the offer is dismissed, and stays withdrawn', async () => {
    const { calls, view } = harness();
    view(local);
    await waitFor(() => expect(screen.getByTestId('awaiting-ring').textContent).toBe('yes'));
    const ring = calls.find((call) => call.region === 'ring');
    expect(ring, 'the ring request was made').toBeDefined();
    expect(ring?.signal.aborted).toBe(false);

    screen.getByTestId('dismiss').click();
    // The abort is what the canvas listens to; without it the ring would stay
    // armed under a sheet the person just asked to have back.
    await waitFor(() => expect(ring?.signal.aborted).toBe(true));
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('idle'));
    expect(screen.getByTestId('awaiting-ring').textContent).toBe('no');

    // "Not now" means not now: nothing re-asks until an input changes.
    const asked = calls.length;
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('idle'));
    expect(calls).toHaveLength(asked);
  });
});
