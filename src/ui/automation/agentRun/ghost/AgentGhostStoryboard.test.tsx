// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1 } from '@/lib/automation/agent/local/agentLocalPlannerRefusalCopy';
import type { AgentGhostPlanV1 } from '@/lib/automation/agent/ghost/agentGhostPlan';
import {
  AGENT_GHOST_RENDER_BUDGET_MS_V1,
  inspectAgentGhostStageOfferV1,
  recordAgentGhostRenderDurationV1,
  resetAgentGhostStageSessionV1,
  type AgentGhostStageOutcomeV1,
} from '@/lib/automation/agent/ghost/agentGhostStage';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import {
  AgentGhostStoryboard,
  type AgentGhostStoryboardControllerV1,
} from './AgentGhostStoryboard';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function storyboard(label: string): Extract<AgentGhostPlanV1, { kind: 'storyboard' }> {
  return {
    actionDigest: label.padEnd(64, 'a').slice(0, 64),
    goalDigest: label.padEnd(64, 'b').slice(0, 64),
    kind: 'storyboard',
    plannerVersion: 'agent-local-planner-v1',
    predictions: [[], [{ metric: 'luminance-p50', sign: -1 }]],
    stagingDigest: label.padEnd(64, 'c').slice(0, 64),
    stagingProposals: [
      {
        planIndex: 1,
        proposal: {
          args: {
            action: 'add',
            op: 'vignette',
            params: { amount: -0.3, feather: 0.6 },
            target: 'document',
          },
          kind: 'tool-call',
          tool: 'gimpshop.manage_effect',
        },
      },
    ],
    steps: [
      { targetKind: 'none', tool: 'gimpshop.inspect_image' },
      {
        operation: label,
        targetKind: 'document',
        tool: 'gimpshop.manage_effect',
      },
    ],
    syntheticRunId: `ghost-${label}-0000000000000000`,
    unservedClauses: [],
  };
}

function previewedOutcome(
  plan: Extract<AgentGhostPlanV1, { kind: 'storyboard' }>,
  documentId: string,
): Extract<AgentGhostStageOutcomeV1, { code: 'previewed' }> {
  return {
    code: 'previewed',
    committed: false,
    documentId,
    handoff: {
      actionDigest: plan.actionDigest,
      documentId,
      generation: 1,
      goalDigest: plan.goalDigest,
      plannerVersion: plan.plannerVersion,
      revision: 0,
      stagingDigest: plan.stagingDigest,
      syntheticRunId: plan.syntheticRunId,
    },
    isolationDurationMs: 1,
    preview: {
      byteLength: 1,
      bytes: new Uint8Array([1]),
      height: 1,
      mimeType: 'image/png',
      width: 1,
    },
    renderDurationMs: 1,
    sourceGeneration: 1,
    sourceRevision: 0,
  };
}

function controller(
  plan: (goal: string) => Promise<AgentGhostPlanV1>,
  overrides: Partial<AgentGhostStoryboardControllerV1> = {},
): AgentGhostStoryboardControllerV1 {
  return {
    inspect: (planned) => {
      const offer = inspectAgentGhostStageOfferV1(
        useEditorStore.getState().document,
        planned.stagingProposals,
      );
      if (offer.code === 'available') return { code: 'available' };
      return {
        code: 'unavailable',
        copy:
          offer.code === 'slow-device'
            ? offer.copy
            : 'Ghost preview is unavailable for this plan.',
      };
    },
    plan,
    stage: async () => ({ code: 'capture-unavailable' }),
    ...overrides,
  };
}

function canvasActions(): CanvasActions {
  return {
    renderPrecision: 'uint8',
    snapshotComposite: vi.fn(async () => null),
    withRevertedDocumentState: vi.fn(async (work) => work({} as never)),
  } as unknown as CanvasActions;
}

function CanvasHarness({
  actions,
  children,
}: {
  readonly actions: CanvasActions;
  readonly children: ReactNode;
}) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

function renderStoryboard(
  props: Partial<React.ComponentProps<typeof AgentGhostStoryboard>> = {},
) {
  const actions = canvasActions();
  const activeController =
    props.controller ?? controller(async () => storyboard('warm-vintage'));
  const result = render(
    <CanvasActionsProvider>
      <CanvasHarness actions={actions}>
        <AgentGhostStoryboard
          canContinue
          controller={activeController}
          goal="Give this a warm vintage look."
          onContinue={() => undefined}
          readOnly={false}
          {...props}
        />
      </CanvasHarness>
    </CanvasActionsProvider>,
  );
  return { actions, controller: activeController, ...result };
}

beforeEach(() => {
  resetAgentGhostStageSessionV1();
  useEditorStore.getState().setDocument(createBlankDocument(24, 16));
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('Agent ghost storyboard', () => {
  it('discards a first late planner result after a second goal resolves', async () => {
    const first = deferred<AgentGhostPlanV1>();
    const second = deferred<AgentGhostPlanV1>();
    const planner = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const activeController = controller(planner);
    const rendered = renderStoryboard({
      controller: activeController,
      goal: 'first',
    });

    rendered.rerender(
      <CanvasActionsProvider>
        <CanvasHarness actions={rendered.actions}>
          <AgentGhostStoryboard
            canContinue
            controller={activeController}
            goal="second"
            onContinue={() => undefined}
            readOnly={false}
          />
        </CanvasHarness>
      </CanvasActionsProvider>,
    );
    await act(async () => second.resolve(storyboard('second-result')));
    await waitFor(() =>
      expect(screen.getByText(/second result/u)).toBeTruthy(),
    );
    await act(async () => first.resolve(storyboard('first-result')));

    expect(screen.queryByText(/first result/u)).toBeNull();
    expect(screen.getByText(/second result/u)).toBeTruthy();
  });

  it('renders the planner refusal verbatim without treating it as a provider verdict', async () => {
    renderStoryboard({
      controller: controller(async () => ({
        copy: AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1,
        kind: 'refused',
        reasonCode: 'goal-negated-constraint',
      })),
      goal: 'Warm the image, but not the background.',
    });

    expect(
      await screen.findByText(
        AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'The on-device planner has no fixed recipe for this. A provider run may still handle it.',
      ),
    ).toBeTruthy();
  });

  it('withholds a second ghost offer after the measured device fuse trips', async () => {
    recordAgentGhostRenderDurationV1(
      AGENT_GHOST_RENDER_BUDGET_MS_V1 + 1,
    );
    renderStoryboard();

    expect(
      await screen.findByText(
        'Ghost preview is off on this device — the last one took too long.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Ghost preview' }),
    ).toBeNull();
  });

  it('routes Continue through the existing callback without granting approval', async () => {
    const onContinue = vi.fn();
    renderStoryboard({ onContinue });

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Continue with Exact Preview',
      }),
    );

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(
        'Approving still happens on the plan card after you continue.',
      ),
    ).toBeTruthy();
  });

  it('renders one uncommitted thumbnail and restores focus to its gesture', async () => {
    const plan = storyboard('warm-vintage');
    const stage = vi.fn(async (): Promise<AgentGhostStageOutcomeV1> => ({
      code: 'previewed',
      committed: false,
      documentId: 'document',
      handoff: {
        actionDigest: plan.actionDigest,
        documentId: 'document',
        generation: 1,
        goalDigest: plan.goalDigest,
        plannerVersion: plan.plannerVersion,
        revision: 0,
        stagingDigest: plan.stagingDigest,
        syntheticRunId: plan.syntheticRunId,
      },
      isolationDurationMs: 4,
      preview: {
        byteLength: 3,
        bytes: new Uint8Array([1, 2, 3]),
        height: 8,
        mimeType: 'image/png',
        width: 8,
      },
      renderDurationMs: 5,
      sourceGeneration: 1,
      sourceRevision: 0,
    }));
    renderStoryboard({
      controller: controller(async () => plan, { stage }),
    });
    const button = await screen.findByRole('button', { name: 'Ghost preview' });

    await userEvent.click(button);

    const image = await screen.findByRole('img', {
      name: 'Uncommitted ghost preview of the complete local plan',
    });
    expect(image.getAttribute('src')).toBe('data:image/png;base64,AQID');
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(stage).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/document and undo history unchanged/u),
    ).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(
      'document and undo history unchanged',
    );
  });

  it('drops a completed thumbnail when the source document changes', async () => {
    const plan = storyboard('warm-vintage');
    const planner = vi.fn(async () => plan);
    renderStoryboard({
      controller: controller(planner, {
        stage: async () => previewedOutcome(plan, 'first-document'),
      }),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ghost preview' }),
    );
    expect(
      await screen.findByRole('img', {
        name: 'Uncommitted ghost preview of the complete local plan',
      }),
    ).toBeTruthy();

    act(() => {
      useEditorStore
        .getState()
        .setDocument(createBlankDocument(30, 18));
    });

    await waitFor(() =>
      expect(
        screen.queryByRole('img', {
          name: 'Uncommitted ghost preview of the complete local plan',
        }),
      ).toBeNull(),
    );
    expect(planner).toHaveBeenCalledTimes(2);
  });

  it('drops a completed thumbnail for a same-id revision ABA replacement', async () => {
    const source = useEditorStore.getState().document;
    if (!source) throw new Error('expected a source document');
    const replacement = { ...source };
    const plan = storyboard('warm-vintage');
    const planner = vi.fn(async () => plan);
    renderStoryboard({
      controller: controller(planner, {
        stage: async () => previewedOutcome(plan, source.id),
      }),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ghost preview' }),
    );
    expect(
      await screen.findByRole('img', {
        name: 'Uncommitted ghost preview of the complete local plan',
      }),
    ).toBeTruthy();
    expect(replacement).not.toBe(source);
    expect(replacement.id).toBe(source.id);
    expect(replacement.revision).toBe(source.revision);

    act(() => useEditorStore.getState().setDocument(replacement));

    await waitFor(() =>
      expect(
        screen.queryByRole('img', {
          name: 'Uncommitted ghost preview of the complete local plan',
        }),
      ).toBeNull(),
    );
    expect(planner).toHaveBeenCalledTimes(2);
  });

  it('rechecks an unavailable offer when a document is opened', async () => {
    useEditorStore.getState().setDocument(null);
    const planner = vi.fn(async () => storyboard('warm-vintage'));
    renderStoryboard({ controller: controller(planner) });
    expect(
      await screen.findByText('Ghost preview is unavailable for this plan.'),
    ).toBeTruthy();

    act(() => {
      useEditorStore
        .getState()
        .setDocument(createBlankDocument(24, 16));
    });

    expect(
      await screen.findByRole('button', { name: 'Ghost preview' }),
    ).toBeTruthy();
    expect(planner).toHaveBeenCalledTimes(2);
  });
});
