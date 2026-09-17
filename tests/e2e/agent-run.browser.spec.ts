import { openCompactAgentDocument, type CompactAgentFixture } from './compact-agent-fixtures';
import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';

import {
  AGENT_RUN_DEFAULT_BUDGET_V1,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  fingerprintAgentProposalV1,
  parseAgentRunBudgetV1,
  parseAgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { fingerprintAgentResponseCorrelationV2 } from '@/lib/automation/provider/agentCompanion';
import { AGENT_CAPABILITY_CATALOG_SUMMARY_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { AGENT_CAPABILITY_STARTERS_V1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import type { AgentSelectRectProposalV2 } from '@/lib/automation/agent/agentObservationContractV2';
import {
  AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY,
  AGENT_CANVAS_REPLY_PLAN_FRAME_GROUP_LABEL_COPY,
  AGENT_CANVAS_REPLY_PLAN_FRAME_STAGED_COPY,
  AGENT_CANVAS_REPLY_TRIGGER_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_COMPLETED_STATUS_COPY,
  AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  AGENT_CRITIC_NO_ALTERNATIVE_COPY,
  CRITIC_VOICE_COPY_V1,
  AGENT_LAYER_PROPERTIES_MUTATION_DETAIL_COPY,
  AGENT_LOCAL_REGION_STARTER_GOAL_COPY,
  AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY,
  AGENT_OUTCOME_ADVISORY_COPY,
  AGENT_OUTCOME_FAIL_LABEL_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY,
  AGENT_PLAN_PREDICTION_NOTE_COPY,
  AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_COPY,
  AGENT_PROJECT_L_EXECUTION_ROUTE_COPY,
  AGENT_PROPOSAL_PREVIEW_ALT_COPY,
  AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY,
  AGENT_RUN_LOCAL_FINAL_REVIEW_COPY,
  AGENT_RUN_HEADER_SUMMARY_COPY,
  CAPABILITY_GAP_COPY,
  CHECKPOINT_STATUS_COPY,
  PROPOSAL_PREVIEW_COPY,
  STATUS_COPY,
  agentCanvasReplyShownSentenceV1,
  agentRunDirectProviderConsentSentenceV1,
  statusMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { AGENT_INTAKE_MARK_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import {
  askEntryButton,
  canvasArtifact,
  collectBrowserErrors,
  endAskAndOpenLegacyAgentRun,
  expectAskReady,
  expectCanvasArtifactsEqual,
  expectStableAcrossFrames,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
  settleRender,
  sha256,
  selectAgentIntakePace,
} from './helpers';
import { EDITOR_GUARD_COPY_V1 } from '@/ui/canvas/editor-coach-lazy/EditorGuardLine.copy';
import { scoreLiveAgentReceipt } from './agent-run-live-score';

const STATUS_PATH = '/__gimpshop/local-ai/agent/status';
const PLANNING_STATUS_PATH = '/__gimpshop/local-ai/status';
const TURN_PATH = '/__gimpshop/local-ai/agent/turn';
const companionProposalActionIdByPage = new WeakMap<Page, string>();
interface AgentRequest {
  budget: {
    maxMutations: number;
    maxTurns: number;
    maxVisualObservations: number;
  };
  observation: {
    documentGraph?: {
      activeHandle: string | null;
      layers?: readonly Record<string, unknown>[];
    };
    observationDigest: string;
  };
  readResults?: readonly {
    actionId: string;
    documentRevision: number;
    observationDigest: string;
    result: { metrics: Record<string, unknown>; scope: string };
  }[];
  checkpointDiffResults?: readonly {
    actionId: string;
    observationDigest: string;
    result: {
      algorithm: string;
      baselinePreviewDigest: string;
      metrics: Record<string, number>;
      previewDigest: string;
      revision: number;
      scope: string;
    };
  }[];
  journal: readonly {
    revisionAfter: number;
    revisionBefore: number;
    sideEffect: string;
    tool: string;
  }[];
  operatorFeedback?: { consentAcknowledged: boolean; text: string };
  runId: string;
  turn: number;
}

interface AgentAutomationWindow {
  gimpshopAutomation?: {
    createBlankDocument: (payload: {
      height: number;
      name: string;
      width: number;
    }) => Promise<unknown>;
  };
}

async function installReadyCompanion(
  page: Page,
  proposalForTurn: (
    turn: number,
    request: AgentRequest,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>,
  options: {
    readonly failOnTurn?: number;
    readonly onResponse?: (response: {
      actionId: string;
      proposal: Readonly<Record<string, unknown>>;
      request: AgentRequest;
    }) => void;
    readonly uniqueActionIdsByRequestOrdinal?: boolean;
  } = {},
): Promise<() => number> {
  let turnRequests = 0;
  await page.route('**' + STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        model: 'gemini-3.6-flash',
        profile: 'agentic-reasoning-v1',
        ready: true,
      }),
      status: 200,
    });
  });
  await page.route('**' + PLANNING_STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        model: 'gemini-3.6-flash',
        planningProfiles: ['fast', 'reasoning'],
        provider: 'Gemini',
        ready: true,
        regionSuggestionsReady: true,
      }),
      status: 200,
    });
  });
  await page.route('**' + TURN_PATH, async (route: Route) => {
    turnRequests += 1;
    const request = route.request().postDataJSON() as AgentRequest;
    if (request.turn === options.failOnTurn) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ proposal: null }),
        status: 200,
      });
      return;
    }
    const fixtureResponse = await proposalForTurn(request.turn, request);
    // ADR 0009 narration: a fixture may attach optional top-level `intent`
    // and/or `expectation` strings. They are display/advisory envelope fields,
    // never proposal keys, so strip them before the proposal grammar runs and
    // correlate them through the narration-domain response digest instead.
    const {
      expectation: fixtureExpectation,
      intent: fixtureIntent,
      ...proposal
    } = fixtureResponse as Record<string, unknown> & {
      expectation?: unknown;
      intent?: unknown;
    };
    const narration =
      typeof fixtureIntent === 'string' ||
      typeof fixtureExpectation === 'string'
        ? {
            expectation:
              typeof fixtureExpectation === 'string'
                ? fixtureExpectation
                : null,
            intent: typeof fixtureIntent === 'string' ? fixtureIntent : null,
          }
        : null;
    // `select_rect` is a V2-only provider declaration. The browser response
    // carries its validated payload alongside the generic V1 review proposal;
    // do not admit it into the V1 tool-name union just to make this fixture
    // parse.
    const isSelectRectProposal = proposal.tool === 'gimpshop.select_rect';
    const parsedProposal = parseAgentProposalV1(
      isSelectRectProposal
        ? { kind: 'local-region-review', reasonCode: 'human-choice-required' }
        : proposal,
    );
    if (!parsedProposal)
      throw new Error(
        'Agent Run browser fixture returned an invalid proposal.',
      );
    const { actionDigest } = isSelectRectProposal
      ? await fingerprintAgentResponseCorrelationV2(
          parsedProposal,
          proposal.args as AgentSelectRectProposalV2,
        )
      : narration
        ? await fingerprintAgentResponseCorrelationV2(
            parsedProposal,
            undefined,
            narration,
          )
        : await fingerprintAgentProposalV1(parsedProposal);
    const actionId = 'browser-action-' + (
      options.uniqueActionIdsByRequestOrdinal ? turnRequests : request.turn
    ).toString();
    companionProposalActionIdByPage.set(page, actionId);
    options.onResponse?.({ actionId, proposal, request });
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        proposal: {
          actionDigest,
          actionId,
          basedOnObservationDigest: request.observation.observationDigest,
          model: 'gemini-3.6-flash',
          profile: 'agentic-reasoning-v1',
          proposal: parsedProposal,
          runId: request.runId,
          turn: request.turn,
          version: 'agent-run-v1',
          ...(isSelectRectProposal ? { reviewProposalV2: proposal.args } : {}),
          ...(narration && narration.intent !== null
            ? { intent: narration.intent }
            : {}),
          ...(narration && narration.expectation !== null
            ? { expectation: narration.expectation }
            : {}),
        },
      }),
      status: 200,
    });
  });
  return () => turnRequests;
}

function expectedCompanionProposalActionId(page: Page): string {
  const actionId = companionProposalActionIdByPage.get(page);
  if (!actionId) throw new Error('No companion proposal action id was published for this page.');
  return actionId;
}

async function prepareAgentRunEditor(
  page: Page,
  name: string,
  layered: boolean | CompactAgentFixture = false,
): Promise<void> {
  await openFreshEditor(page);
  if (typeof layered === 'string') {
    await openCompactAgentDocument(page, name, layered);
  } else if (layered) {
    await openLayeredSample(page);
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().setExperienceMode('pro');
    });
  } else
    await page.evaluate(async (documentName) => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().setExperienceMode('pro');
      const api = (window as AgentAutomationWindow).gimpshopAutomation;
      if (!api) throw new Error('Automation bridge unavailable.');
      await api.createBlankDocument({
        height: 96,
        name: documentName,
        width: 128,
      });
    }, name);
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible())
    await restore.getByRole('button', { name: 'Discard' }).click();
  if (!layered) await page.getByText(name, { exact: true }).click();
}

async function openAgentRun(
  page: Page,
  name: string,
  layered: boolean | CompactAgentFixture = false,
): Promise<void> {
  await prepareAgentRunEditor(page, name, layered);
  // IMP30 moved Agent Run out of the Pro dock into its own workspace, opened
  // from a top-bar entry. CP17 then made *Ask* that entry: the button's
  // accessible name is `Open Ask` and no control named `Open Agent Run`
  // exists any more. The specialized legacy workspace this file exercises is
  // reached from Ask's own `Advanced Details` disclosure, through the explicit
  // `End Ask & Open Agent Run` exit. Both presentations are unchanged — a
  // resizable column beside the canvas at ≥900 px, a modal sheet below that.
  await openLegacyAgentRunWorkspace(page);
}

/**
 * The Agent workspace's LEDGER drawer, opened through its real header control.
 *
 * IMP30 renders this run's receipt handoff, its full bounded step journal, and
 * Run History from inside `AgentRunWorkspace`, but `AgentRunLedgerRegion`
 * *portals* them out of the `Interactive Agent Run` region and into the shell's
 * full-width `Run ledger` drawer — the drawer is app chrome that spans the
 * canvas as well as the column, so the shell owns it. A workspace-scoped
 * locator cannot cross a portal's DOM boundary, so every assertion about
 * receipt / journal / history content addresses this locator instead. Same
 * content, same order, same assertions; only the mount point moved.
 *
 * The drawer starts closed by design ("it is history, not the run",
 * `loadAgentWorkspaceLedgerOpen`), so this opens it the way a person does: by
 * clicking the labelled `Ledger` header button. Driving it through the real
 * control is also what proves that control works.
 *
 * Call it on quiet ground — right after `openAgentRun`, before the run starts —
 * rather than mid-run: the drawer is a grid participant, so opening it resizes
 * the canvas, and a spec that captures canvas artifacts on both sides of the
 * click would compare two different viewports.
 *
 * The open state persists to `localStorage`, so the toggle's published
 * `aria-expanded` is read before it is touched and clicked only when it must
 * change; an unconditional second click would close the drawer again.
 */
async function openAgentRunLedger(
  page: Page,
  root: Locator | Page = page,
): Promise<Locator> {
  const toggle = root.getByRole('button', { exact: true, name: 'Ledger' });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true')
    await toggle.click();
  const ledger = root.getByRole('region', { exact: true, name: 'Run ledger' });
  await expect(ledger).toHaveAttribute('data-agent-workspace-ledger', 'open');
  return ledger;
}

/**
 * Put the ledger drawer away again, through the same real control.
 *
 * Needed by the specs that compare canvas pixels across a run. The drawer is a
 * grid participant whose height tracks its own contents (empty before the run,
 * receipts + journal after it, empty again once the run is cleared), so holding
 * it open resizes the canvas *between* captures and `canvasArtifact` comparisons
 * fail on differing dimensions rather than on pixels. Those specs open the
 * drawer only around the ledger assertions and close it before the next
 * capture — which is also how a person uses it.
 */
async function closeAgentRunLedger(
  page: Page,
  root: Locator | Page = page,
): Promise<void> {
  const toggle = root.getByRole('button', { exact: true, name: 'Ledger' });
  if ((await toggle.getAttribute('aria-expanded')) === 'true')
    await toggle.click();
  await expect(
    root.getByRole('region', { exact: true, name: 'Run ledger' }),
  ).toHaveAttribute('data-agent-workspace-ledger', 'closed');
}

function primaryAgentAction(workspace: ReturnType<Page['getByRole']>) {
  // The primary action has a stable contract because its accessible name
  // changes with the run stage and it shares labels with other controls.
  return workspace.locator('[data-agent-run-primary-action]');
}

/*
  OAS M4c (ADR 0088, ruling 5c) — the Procedure tab is gone; a step list is
  opened from the prompt. The intake's Steps affordance mounts the same
  admission shell the tab mounted, in place, so every assertion about the
  shell (`Reviewed Procedure` region, its JSON field, its controls) is
  unchanged; only the door moved. Opening Steps changes no profile and no
  consent — `procedure-m` is declared by an admitted step list on Make It.
*/
async function openSteps(
  workspace: ReturnType<Page['getByRole']>,
): Promise<ReturnType<Page['getByRole']>> {
  await workspace.locator('[data-agent-intake-affordance="steps"]').click();
  const host = workspace.getByTestId('agent-run-steps-pause');
  await expect(host).toBeVisible();
  return host;
}

async function expectFreshPreviewRecapture(
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  await expect(primaryAgentAction(workspace)).toHaveAccessibleName(
    'Prepare Exact Preview',
  );
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  await expect(
    workspace.getByRole('button', { name: 'Ask Gemini For A Proposal' }),
  ).toHaveCount(0);
}

// The consent checkbox names the live operational budget (ADR 0025 raised the
// segment to 20 turns). Derived from the same protocol constant the workspace
// renders so a future budget change fails here loudly, not silently.
const AGENT_CONSENT = agentRunDirectProviderConsentSentenceV1(
  'Google Gemini',
  AGENT_RUN_DEFAULT_BUDGET_V1,
);
const ACTIVE_DOCUMENT_SWITCHED_PREFIX =
  CHECKPOINT_STATUS_COPY['active-document-switched'].split('.', 1)[0] ??
  CHECKPOINT_STATUS_COPY['active-document-switched'];

/**
 * A provider response is only a proposed local action.  This helper keeps the
 * browser suite honest about the separate, human-owned approval boundary: no
 * document revision or history entry may appear between receiving the proposal
 * and clicking its one-use Approve control.
 */
async function approvePendingAgentProposal(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  const beforeApproval = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
    };
  });
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(conversation).toHaveCount(1);
  await expect(conversation).toBeVisible();
  const approve = conversation.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeVisible();
  const actionId = await approve.getAttribute(
    'data-agent-proposal-action-id',
  );
  expect(actionId).toBeTruthy();
  if (!actionId)
    throw new Error('Approve did not publish proposal action identity.');
  // The scripted companion owns the expected turn identity independently of
  // React. Bind the rendered control to that proposal when this is a companion
  // run; local-planner runs still fail loudly if identity is absent.
  const expectedActionId = companionProposalActionIdByPage.get(page);
  if (expectedActionId)
    expect(actionId).toBe(expectedActionId);
  const beforeClick = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
    };
  });
  // The provider may not create a mutation merely by returning a proposal.
  expect(beforeClick).toEqual(beforeApproval);
  await approve.click();
  // Execution may immediately replace the proposal card with a result-review
  // card, and a multi-step goal may follow it with the next proposal. The
  // one-use proof is that the approved proposal identity is no longer exposed
  // by an Approve control — not the absence of every Approve control.
  await expect(
    conversation.locator(
      `button[data-agent-proposal-action-id="${actionId}"]`,
    ),
  ).toHaveCount(0);
}

/**
 * The canonical PROVIDER intake: fill the goal, prepare the exact preview, tick
 * the direct-provider consent, press the primary action, and approve the one
 * proposal it returns.
 *
 * ## Why the name says "Provider" (CR4's RENAME lane, 2026-09-04)
 * It was `prepareAndRunAgentGoal` until CR4 gave the keyless seat a second
 * intake with no consent checkbox at all (ADR 0070's Instant posture). A helper
 * whose third statement checks a checkbox named
 * `agentRunDirectProviderConsentSentenceV1('Google Gemini', …)` was never
 * source-neutral — every one of its eleven callers installs the scripted
 * companion — and a source-neutral NAME over a provider-only body is exactly
 * how a keyless regression hides inside a green provider suite. So the name
 * states the seat, and the keyless seat has its own helper
 * (`runInstantLocalGoal`, `tests/e2e/instant-local.agent-run.browser.spec.ts`),
 * which asserts that neither of these two consent surfaces appears.
 *
 * Neither helper branches on a build default: the seat is chosen by which one
 * the scenario calls, and each one fails loudly on the other seat's surfaces.
 */
async function prepareAndRunProviderGoal(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
  goal: string,
): Promise<void> {
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(goal);
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
}

async function reviewAndApproveAgentProposal(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  await workspace.getByRole('button', { name: 'Review & Continue' }).click();
  await approvePendingAgentProposal(page, workspace);
}

async function activeAgentLayerHandle(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    if (!document) throw new Error('Agent Run document unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active Agent layer handle unavailable.');
    return graph.activeHandle;
  });
}

async function agentRunDocumentFacts(page: Page): Promise<{
  activeLayerHasMask: boolean;
  adjustmentLayerCount: number;
  effectTypes: string[];
  selectionActive: boolean;
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const active = document?.layers.find((layer) => layer.id === document.activeLayerId);
    return {
      activeLayerHasMask: active?.hasMask === true,
      adjustmentLayerCount: document?.layers.filter((layer) => layer.type === 'adjustment').length ?? 0,
      effectTypes: document?.layers.flatMap((layer) => layer.effects.map((effect) => effect.type)) ?? [],
      selectionActive: document?.selection !== null && document?.selection !== undefined,
    };
  });
}

type AgentRunLayerStoreFacts = {
  activeLayerId: string | null;
  documentId: string | null;
  layers: Array<{
    effects: string[];
    id: string;
    name: string;
    type: string;
  }>;
  redo: number;
  revision: number | null;
  undo: number;
};

async function agentRunLayerStoreFacts(page: Page): Promise<AgentRunLayerStoreFacts> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      activeLayerId: state.document?.activeLayerId ?? null,
      documentId: state.document?.id ?? null,
      layers: (state.document?.layers ?? []).map((layer) => ({
        effects: layer.effects.map((effect) => effect.type),
        id: layer.id,
        name: layer.name,
        type: layer.type,
      })),
      redo: state.history.redoStack.length,
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
    };
  });
}

async function closeAgentWorkspaceAndAssertAdjustmentLayer(
  page: Page,
): Promise<void> {
  const close = page.getByRole('button', { name: 'Close the Agent workspace' });
  await expect(close).toBeVisible();
  await expect(close).toBeEnabled();
  await close.click();
  await expect(askEntryButton(page)).toBeVisible();
  const adjustmentLayer = page.locator(
    '[role="row"][data-layer-name="Brightness-Contrast"]',
  );
  await expect(adjustmentLayer).toHaveCount(1);
  await expect(adjustmentLayer).toBeVisible();
}

function reviewedProcedureJson(
  steps: readonly Record<string, unknown>[],
): string {
  return JSON.stringify({
    version: 'agent-procedure-v1',
    title: 'Two checked layer edits',
    steps,
  });
}

test('keeps a cold first Agent Run open honest and focusable while its lazy chunk loads', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 900, width: 720 });
  await prepareAgentRunEditor(page, 'Agent Run cold-loading proof');

  const shellRequest = /\/src\/ui\/automation\/agentRun\/workspace\/AgentWorkspaceShell\.tsx(?:\?|$)/;
  let intercepted = false;
  let releaseRequest: (value: void | PromiseLike<void>) => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });
  await page.route(shellRequest, async (route) => {
    intercepted = true;
    await held;
    await route.continue();
  });

  const opener = askEntryButton(page);
  await opener.click();

  try {
    await expect.poll(() => intercepted).toBe(true);
    const loading = page.locator('[data-agent-workspace-loading="true"]');
    const frame = page.locator('[data-agent-workspace-modal-frame="open"]');
    await expect(loading).toBeVisible();
    await expect(frame).toHaveAttribute('data-agent-workspace-sheet', 'open');
    await expect(loading).toHaveAttribute('aria-busy', 'true');
    await expect(loading).toContainText('Loading Agent Run…');
    expect(
      await page.locator('#canvas-workspace').evaluate((element) =>
        Boolean(element.closest('[inert]')),
      ),
    ).toBe(true);
    const cancel = loading.getByRole('button', {
      name: 'Cancel opening Agent Run',
    });
    await expect(cancel).toBeFocused();
    await frame.evaluate((element) => {
      (window as Window & { __agentLoadingFrame?: Element }).__agentLoadingFrame = element;
    });
    expect(
      await cancel.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height >= 44 && rect.width >= 44;
      }),
    ).toBe(true);

    releaseRequest();
    // The held chunk is the shell's, and the shell is what the entry opens.
    // CP17 made Ask the entry's destination, so the resolved shell displays
    // Ask; the specialized legacy workspace this file exercises is one
    // explicit `End Ask & Open Agent Run` exit further on. The subject here —
    // the cold lazy-load boundary is honest, inert-scoped and focusable —
    // belongs to the shell either way.
    const ask = await expectAskReady(page);
    expect(await frame.evaluate((element) =>
      (window as Window & { __agentLoadingFrame?: Element }).__agentLoadingFrame === element,
    )).toBe(true);
    await expect(ask.locator('[data-ask-composer="true"]')).toBeFocused();
    const workspace = await endAskAndOpenLegacyAgentRun(page);
    const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
    await expect(goal).toBeFocused();
    expect(await frame.evaluate((element) =>
      (window as Window & { __agentLoadingFrame?: Element }).__agentLoadingFrame === element,
    )).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
    await expect(opener).toBeFocused();
  } finally {
    releaseRequest();
    await page.unroute(shellRequest);
  }
  browserErrors.assertClean();
});

test('keeps Agent Run contained in a real modal focus scope at a 720 CSS-pixel viewport', async ({
  page,
}) => {
  // IMP30: below 900 px there is no canvas left to stage beside a column, so
  // the workspace presents as a full-height modal sheet over the canvas. The
  // containment property this test guards is unchanged — the surface must not
  // widen the document or scroll horizontally at narrow widths — only the
  // container moved from the Pro dock to the sheet.
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 900, width: 720 });
  await openAgentRun(page, 'Agent Run narrow-sheet proof');

  const sheet = page.getByRole('dialog', { name: 'Agent Run' });
  const opener = askEntryButton(page);
  const goal = sheet.getByRole('textbox', { name: 'Agent Run goal' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  await expect(goal).toBeFocused();

  const metrics = await page.evaluate(() => {
    const sheetElement = document.querySelector<HTMLElement>(
      '[data-agent-workspace-sheet="open"]',
    );
    const workspace = document.querySelector<HTMLElement>(
      'section[aria-label="Interactive Agent Run"]',
    );
    if (!sheetElement || !workspace)
      throw new Error('Agent Run sheet metrics unavailable.');
    const sheetRect = sheetElement.getBoundingClientRect();
    return {
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      sheetLeft: sheetRect.left,
      sheetRight: sheetRect.right,
      workspaceClientWidth: workspace.clientWidth,
      workspaceScrollWidth: workspace.scrollWidth,
    };
  });

  expect(metrics.documentClientWidth).toBe(720);
  expect(metrics.documentScrollWidth).toBeLessThanOrEqual(
    metrics.documentClientWidth,
  );
  expect(metrics.sheetLeft).toBeGreaterThanOrEqual(0);
  expect(metrics.sheetRight).toBeLessThanOrEqual(
    metrics.documentClientWidth + 1,
  );
  expect(metrics.workspaceScrollWidth).toBeLessThanOrEqual(
    metrics.workspaceClientWidth + 1,
  );

  // The dialog claim is functional: background branches are inert, an
  // explicit outside-focus attempt stays contained, and both Tab directions
  // wrap across the sheet's real header/body boundary.
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(true);
  await opener.evaluate((element) => (element as HTMLElement).focus());
  await expect
    .poll(() =>
      sheet.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  const tabBoundary = await sheet.evaluate((element) => {
    const focusable = Array.from(
      element.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, textarea:not(:disabled), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (candidate) =>
        !candidate.closest('[inert], [aria-hidden="true"]') &&
        candidate.getClientRects().length > 0,
    );
    if (focusable.length === 0)
      throw new Error('Agent Run focus boundary unavailable.');
    return { count: focusable.length };
  });
  expect(tabBoundary.count).toBeGreaterThan(2);
  await goal.focus();
  for (let index = 0; index < tabBoundary.count + 2; index += 1) {
    await page.keyboard.press('Tab');
    expect(
      await sheet.evaluate((element) => element.contains(document.activeElement)),
    ).toBe(true);
  }
  for (let index = 0; index < tabBoundary.count + 2; index += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(
      await sheet.evaluate((element) => element.contains(document.activeElement)),
    ).toBe(true);
  }

  // Closed details content can report client rects in Chrome even though the
  // browser will not Tab into it. Put one after the real final control and
  // prove the frame's forward and reverse boundaries use browser visibility.
  await sheet.evaluate((element) => {
    const visible = Array.from(element.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, textarea:not(:disabled), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
    )).filter((candidate) =>
      !candidate.closest('[hidden], [inert], [aria-hidden="true"]') &&
      candidate.getClientRects().length > 0 &&
      (typeof candidate.checkVisibility !== 'function' || candidate.checkVisibility()),
    );
    const first = visible[0];
    if (!first) throw new Error('Agent Run first focus target unavailable.');
    first.dataset.agentModalTestFirst = 'true';
    const details = document.createElement('details');
    details.innerHTML = '<summary data-agent-modal-test-summary="true">Test disclosure</summary><button type="button">Hidden test action</button>';
    element.append(details);
  });
  const firstVisible = sheet.locator('[data-agent-modal-test-first="true"]');
  const closedSummary = sheet.locator('[data-agent-modal-test-summary="true"]');
  await closedSummary.focus();
  await page.keyboard.press('Tab');
  await expect(firstVisible).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(closedSummary).toBeFocused();

  const close = sheet.getByRole('button', {
    name: 'Close the Agent workspace',
  });
  expect(
    await close.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.height >= 44 && rect.width >= 44;
    }),
  ).toBe(true);

  // A portalled child owns focus and Escape. One key closes only that child;
  // the parent sheet stays open and restores the exact trigger.
  const capabilityHeading = `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} Capabilities`;
  const capabilityTrigger = sheet.getByRole('button', {
    exact: false,
    name: capabilityHeading,
  });
  await capabilityTrigger.click();
  const capabilityDialog = page.getByRole('dialog', {
    name: 'Browse Agent Capabilities',
  });
  await expect(capabilityDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(capabilityDialog).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(capabilityTrigger).toBeFocused();

  // An allowUi editor command opens a bespoke Radix portal, not the shared
  // Agent dialog primitive. It still owns focus above the sheet and one
  // Escape closes only that child.
  const commandResult = await page.evaluate(async () => {
    const api = (
      window as Window & {
        gimpshopAutomation?: {
          runEditorCommand: (request: {
            allowUi: boolean;
            id: string;
          }) => Promise<{ outcome: string }>;
        };
      }
    ).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.runEditorCommand({
      allowUi: true,
      id: 'editor.edit.command-palette',
    });
  });
  expect(commandResult.outcome).toBe('opened-ui');
  // CP17 renamed the command centre to `Search Commands`; the dialog's
  // accessible name comes from `ASK_ENTRY_COPY.searchTitle`, so read it from
  // the copy module rather than matching a sentence this suite invented.
  const commandDialog = page.getByRole('dialog', {
    exact: true,
    name: ASK_ENTRY_COPY.searchTitle,
  });
  await expect(commandDialog).toBeVisible();
  await expect
    .poll(() =>
      commandDialog.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(commandDialog).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect
    .poll(() =>
      sheet.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  // The run had no inner Escape action left to consume. The parent modal owns
  // that otherwise-unhandled Escape and restores its exact launcher.
  await goal.focus();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
  browserErrors.assertClean();
});

test('preserves the exact Agent Run draft and focus across the 900 to 899 sheet breakpoint', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 820, width: 900 });
  await openAgentRun(page, 'Agent Run breakpoint focus proof');

  const goal = page.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Keep this exact draft and focus across the breakpoint.');
  await goal.focus();
  await page.evaluate(() => {
    const goalNode = document.querySelector('#agent-run-goal');
    if (!goalNode) throw new Error('Agent Run goal node unavailable.');
    (window as Window & { __agentBreakpointGoal?: Element }).__agentBreakpointGoal =
      goalNode;
  });

  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(false);

  await page.setViewportSize({ height: 820, width: 899 });
  const sheet = page.getByRole('dialog', { name: 'Agent Run' });
  await expect(sheet).toBeVisible();
  await expect(goal).toHaveValue(
    'Keep this exact draft and focus across the breakpoint.',
  );
  await expect(goal).toBeFocused();
  expect(
    await page.evaluate(() => {
      const saved = (window as Window & { __agentBreakpointGoal?: Element })
        .__agentBreakpointGoal;
      return saved === document.querySelector('#agent-run-goal');
    }),
  ).toBe(true);
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(true);

  // Zen temporarily owns the stage without unmounting the live run. The
  // hidden sheet must release modality, then reclaim it with the same draft
  // node when Zen exits.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setZenMode(true);
  });
  await expect(sheet).toHaveCount(0);
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(false);
  expect(
    await page.evaluate(() => {
      const saved = (window as Window & { __agentBreakpointGoal?: Element })
        .__agentBreakpointGoal;
      return saved === document.querySelector('#agent-run-goal');
    }),
  ).toBe(true);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setZenMode(false);
  });
  await expect(sheet).toBeVisible();
  await expect(goal).toBeFocused();
  await expect(goal).toHaveValue(
    'Keep this exact draft and focus across the breakpoint.',
  );

  const ledger = page.getByRole('button', { exact: true, name: 'Ledger' });
  await ledger.focus();
  await expect(ledger).toBeFocused();
  await page.evaluate(() => {
    const ledgerNode = document.querySelector(
      '[data-agent-workspace-ledger-toggle="true"]',
    );
    if (!ledgerNode) throw new Error('Agent Run ledger control unavailable.');
    (
      window as Window & { __agentBreakpointControl?: Element }
    ).__agentBreakpointControl = ledgerNode;
  });

  await page.setViewportSize({ height: 820, width: 900 });
  await expect(sheet).toHaveCount(0);
  await expect(goal).toHaveValue(
    'Keep this exact draft and focus across the breakpoint.',
  );
  expect(
    await page.evaluate(() => {
      const saved = (window as Window & { __agentBreakpointGoal?: Element })
        .__agentBreakpointGoal;
      return saved === document.querySelector('#agent-run-goal');
    }),
  ).toBe(true);
  await expect(ledger).toBeFocused();
  expect(
    await page.evaluate(() => {
      const saved = (
        window as Window & { __agentBreakpointControl?: Element }
      ).__agentBreakpointControl;
      return (
        saved ===
        document.querySelector('[data-agent-workspace-ledger-toggle="true"]')
      );
    }),
  ).toBe(true);

  await page.setViewportSize({ height: 820, width: 899 });
  await expect(sheet).toBeVisible();
  await expect(ledger).toBeFocused();
  expect(
    await page.evaluate(() => {
      const saved = (
        window as Window & { __agentBreakpointControl?: Element }
      ).__agentBreakpointControl;
      return (
        saved ===
        document.querySelector('[data-agent-workspace-ledger-toggle="true"]')
      );
    }),
  ).toBe(true);

  await page.setViewportSize({ height: 820, width: 900 });
  await expect(sheet).toHaveCount(0);
  const canvas = page.locator('#canvas-workspace');

  // A marked Radix portal keeps ownership while the live column crosses into
  // the sheet. The eager frame must not claim focus behind it on that frame.
  const commandResult = await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: {
        runEditorCommand: (request: { allowUi: boolean; id: string }) => Promise<{ outcome: string }>;
      };
    }).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.runEditorCommand({ allowUi: true, id: 'editor.edit.command-palette' });
  });
  expect(commandResult.outcome).toBe('opened-ui');
  const commandDialog = page.getByRole('dialog', {
    exact: true,
    name: ASK_ENTRY_COPY.searchTitle,
  });
  await expect(commandDialog).toBeVisible();
  await expect.poll(() =>
    commandDialog.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(true);
  await page.setViewportSize({ height: 820, width: 899 });
  await expect(sheet).toBeVisible();
  await expect(commandDialog).toBeVisible();
  await expect.poll(() =>
    commandDialog.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(true);
  await page.keyboard.press('Escape');
  await expect(commandDialog).toHaveCount(0);
  await expect.poll(() =>
    sheet.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(true);

  // Leaving modal presentation clears its return claim. Closing the preserved
  // frame from the column must leave the current canvas focus in place.
  await page.setViewportSize({ height: 820, width: 900 });
  await expect(sheet).toHaveCount(0);
  await canvas.focus();
  await expect(canvas).toBeFocused();
  expect(
    await canvas.evaluate((element) => Boolean(element.closest('[inert]'))),
  ).toBe(false);
  await page.evaluate(async () => {
    const layout = await import('/src/lib/shell/agentWorkspaceLayout.ts');
    layout.useAgentWorkspaceStore.getState().closeWorkspace();
  });
  await expect(canvas).toBeFocused();
  browserErrors.assertClean();
});

test('runs an imported reviewed procedure locally with an exact review between native edits', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Reviewed procedure proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // A goal beside the steps, so the intake's own action is something the
  // procedure's lease can be seen to hold and release.
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Inspect the active layer without changing pixels.');
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  await openSteps(workspace);
  const procedure = workspace.getByRole('region', {
    name: 'Reviewed Procedure',
  });
  const initial = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const active = state.document?.layers.find(
      (layer) => layer.id === state.document?.activeLayerId,
    );
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? 0,
      visible: active?.visible ?? null,
    };
  });
  expect(initial).toEqual({ history: 0, revision: 1, visible: true });

  const imported = reviewedProcedureJson([
    {
      id: 'status',
      title: 'Check document',
      tool: 'gimpshop.get_status',
      args: {},
    },
    {
      id: 'hide',
      title: 'Hide active layer',
      tool: 'gimpshop.set_layer_properties',
      target: 'active-layer',
      args: { visible: false },
    },
    {
      id: 'show',
      title: 'Show active layer',
      tool: 'gimpshop.set_layer_properties',
      target: 'active-layer',
      args: { visible: true },
    },
  ]);
  await procedure
    .getByRole('textbox', { name: 'Reviewed procedure JSON' })
    .fill(imported);
  await procedure
    .getByRole('button', { name: 'Review Imported Procedure' })
    .click();
  await expect(procedure).toContainText(
    'Two checked layer edits · 2/4 edits · provider contacted: no · in-tab only',
  );
  await procedure
    .getByRole('checkbox', {
      name: 'I acknowledge that mutations are local, review-gated, and undoable.',
    })
    .check();
  await procedure
    .getByRole('button', { name: 'Prepare Local Preview' })
    .click();
  await expect(
    procedure.getByRole('img', { name: 'Exact local procedure preview' }),
  ).toBeVisible();

  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-local-outcome',
    'committed',
  );
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-result-code',
    'review-required',
  );
  await expect(procedure).toHaveAttribute('data-agent-procedure-step', '2');
  await expect(procedure).toContainText('Step hide: revision 1 → 2');
  // The shared execution lease: while the procedure holds it, the intake's
  // own action is unavailable (what the retired mode tab used to show).
  await expect(primaryAgentAction(workspace)).toBeDisabled();
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          history: state.history.undoStack.length,
          revision: state.document?.revision ?? 0,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ history: 1, revision: 2, visible: false });
  expect(requestCount()).toBe(0);

  await procedure
    .getByRole('button', { name: 'Keep Result & Continue Procedure' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-result-code',
    'review-required',
  );
  await expect(procedure).toHaveAttribute('data-agent-procedure-step', '3');
  await expect(procedure).toContainText('Step show: revision 2 → 3');
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          history: state.history.undoStack.length,
          revision: state.document?.revision ?? 0,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ history: 2, revision: 3, visible: true });
  expect(requestCount()).toBe(0);

  await procedure
    .getByRole('button', { name: 'Keep Result & Continue Procedure' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-status',
    'complete',
  );
  await expect(procedure).toContainText(
    'Procedure complete. All local steps finished.',
  );
  await expect(primaryAgentAction(workspace)).toBeEnabled();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
  });
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          redo: state.history.redoStack.length,
          undo: state.history.undoStack.length,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ redo: 1, undo: 1, visible: false });
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().redo();
  });
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          redo: state.history.redoStack.length,
          undo: state.history.undoStack.length,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ redo: 0, undo: 2, visible: true });
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('recaptures consent on authority-profile changes and returns focus from Project L Jobs', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Authority profile UX proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  const goalText = 'Inspect the active layer without changing pixels.';
  await goal.fill(goalText);
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(consent).toHaveAccessibleName(AGENT_CONSENT);
  await consent.check();

  // OAS M4c (ruling 5c): opening a step list beside the prompt is not a
  // profile change — the consent stands. The profile change a person can
  // still make is Project L, and that is what recaptures.
  await openSteps(workspace);
  await expect(consent).toHaveCount(1);
  const recaptureStatus = workspace.locator(
    '[data-agent-run-status-code="profile-changed-recapture-required"]',
  );
  await expect(recaptureStatus).toHaveCount(0);

  await workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary')
    .click();
  const projectL = workspace.getByRole('button', { name: /Project L/u });
  await projectL.click();
  await expect(consent).toHaveCount(0);
  // IMP30 status panel: the container carries the closed state label
  // ("Waiting for you") beside the status sentence, so assert the exact
  // sentence by containment rather than whole-node text.
  await expect(recaptureStatus).toContainText(
    STATUS_COPY['profile-changed-recapture-required'],
  );
  await expect(recaptureStatus).toBeVisible();
  await expect(recaptureStatus).toHaveCount(1);
  await expect(workspace).toContainText(
    AGENT_PROJECT_L_EXECUTION_ROUTE_COPY,
  );
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(projectL).toBeFocused();
  const globalJobs = page.getByRole('button', {
    name: /Open automation jobs/u,
  });
  await expect(globalJobs).toBeVisible();
  await globalJobs.click();
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(globalJobs).toBeFocused();
  await expect(
    workspace.getByTestId('agent-run-interactive-s-consent'),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('keeps the Agent Run goal and current next action together on the first screen', async ({
  page,
}) => {
  await page.setViewportSize({ height: 720, width: 390 });
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Agent Run first-screen hierarchy proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  const action = primaryAgentAction(workspace);
  const settings = workspace.getByTestId('agent-run-settings');
  const narrowDrawer = page.getByRole('dialog', { name: 'Agent Run' });

  await expect(narrowDrawer).toBeVisible();
  await expect(narrowDrawer).toContainText(
    AGENT_RUN_HEADER_SUMMARY_COPY,
  );
  await expect(
    narrowDrawer.getByRole('button', { name: 'Close the Agent workspace' }),
  ).toBeVisible();
  await expect(goal).toBeVisible();
  await expect(goal).toBeFocused();
  expect(
    await narrowDrawer
      .getByRole('button', { name: 'Close the Agent workspace' })
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height >= 44 && rect.width >= 44;
      }),
  ).toBe(true);
  await expect(action).toHaveAccessibleName('Prepare Exact Preview');
  await expect(action).toBeVisible();
  await expect(settings).not.toHaveAttribute('open');
  await expect(
    workspace.locator('[data-agent-run-primary-action]'),
  ).toHaveCount(1);
  await expect(
    workspace.getByRole('button', { name: 'Ask Gemini For A Proposal' }),
  ).toHaveCount(0);
  await expect(workspace.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  expect(
    await action.evaluate((element) => {
      let scrollAncestor = element.parentElement;
      while (scrollAncestor) {
        const overflowY = getComputedStyle(scrollAncestor).overflowY;
        if (
          (overflowY === 'auto' || overflowY === 'scroll') &&
          scrollAncestor.scrollHeight > scrollAncestor.clientHeight
        ) {
          break;
        }
        scrollAncestor = scrollAncestor.parentElement;
      }
      const drawer = element.closest('[role="dialog"]');
      if (!scrollAncestor || !drawer) return false;
      const actionRect = element.getBoundingClientRect();
      const scrollRect = scrollAncestor.getBoundingClientRect();
      const drawerRect = drawer.getBoundingClientRect();
      return (
        actionRect.top >= scrollRect.top &&
        actionRect.bottom <= scrollRect.bottom &&
        actionRect.left >= drawerRect.left &&
        actionRect.right <= drawerRect.right &&
        scrollAncestor.scrollTop === 0
      );
    }),
  ).toBe(true);
  expect(
    await goal.evaluate((element, settingsTestId) => {
      const settingsElement = document.querySelector(
        `[data-testid="${settingsTestId}"]`,
      );
      const actionElement = document.querySelector(
        '[data-agent-run-primary-action]',
      );
      // OAS M6 — the Plan Mode checkbox is a position of the pace now (inside
      // the composer, above the action); the run source is the first optional
      // setup control after the action.
      const runSourceElement = document.querySelector(
        '[data-testid="agent-run-source-selector"]',
      );
      if (!actionElement || !runSourceElement || !settingsElement) return false;
      const goalBeforeAction = Boolean(
        element.compareDocumentPosition(actionElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      const actionBeforeRunSource = Boolean(
        actionElement.compareDocumentPosition(runSourceElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      const runSourceBeforeSettings = Boolean(
        runSourceElement.compareDocumentPosition(settingsElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      return goalBeforeAction && actionBeforeRunSource && runSourceBeforeSettings;
    }, 'agent-run-settings'),
  ).toBe(true);

  // Derived from the catalog the UI itself renders from, so a capability
  // added by a future round moves this spec automatically instead of
  // stranding a stale literal.
  const capabilityHeading = `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} Capabilities`;
  await expect(narrowDrawer.getByText(capabilityHeading)).toBeVisible();
  await expect(
    narrowDrawer.getByText(
      `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun.toString()} ready · ${AGENT_CAPABILITY_STARTERS_V1.length.toString()} guided starters`,
    ),
  ).toBeVisible();
  const capabilityTrigger = narrowDrawer.getByRole('button', {
    name: capabilityHeading,
    exact: false,
  });
  await capabilityTrigger.click();
  const capabilityDialog = page.getByRole('dialog', {
    name: 'Browse Agent Capabilities',
  });
  await expect(capabilityDialog).toBeVisible();
  const guidedSearch = capabilityDialog.getByRole('searchbox', {
    name: 'Search guided starters',
  });
  await expect(guidedSearch).toBeFocused();
  await expect(
    capabilityDialog.getByRole('button', {
      name: `Guided Starters (${AGENT_CAPABILITY_STARTERS_V1.length.toString()})`,
    }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(capabilityDialog).toContainText(
    `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} capability families`,
  );
  await expect(capabilityDialog).toContainText(
    `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun.toString()} ready in Agent Run`,
  );
  await expect(capabilityDialog).toContainText(
    `${AGENT_CAPABILITY_STARTERS_V1.length.toString()} guided starters`,
  );
  expect(
    await capabilityDialog.evaluate(
      (dialog) =>
        Array.from(dialog.querySelectorAll<HTMLElement>('*')).filter(
          (element) => {
            const overflowY = getComputedStyle(element).overflowY;
            return (
              (overflowY === 'auto' || overflowY === 'scroll') &&
              element.scrollHeight > element.clientHeight
            );
          },
        ).length,
    ),
  ).toBeLessThanOrEqual(1);
  const closeCapabilities = capabilityDialog.getByRole('button', {
    name: 'Close Browse Agent Capabilities dialog',
  });
  await expect
    .poll(() =>
      closeCapabilities.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height >= 44 && rect.width >= 44;
      }),
    )
    .toBe(true);
  await capabilityDialog
    .getByRole('button', {
      name: `All Capabilities (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()})`,
    })
    .click();
  await expect(
    capabilityDialog.getByRole('button', {
      name: `All (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()})`,
    }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    capabilityDialog.getByText(
      `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} results shown.`,
    ),
  ).toBeAttached();
  const capabilitySearch = capabilityDialog.getByRole('searchbox', {
    name: 'Search agent capabilities',
  });
  await capabilitySearch.fill('text creation');
  const textCapability = capabilityDialog.locator(
    '[data-agent-capability="text-creation"]',
  );
  const useExample = textCapability.getByRole('button', {
    name: 'Use Example',
  });
  await expect(useExample).toBeEnabled();
  await expect
    .poll(() =>
      useExample.evaluate(
        (element) => element.getBoundingClientRect().height >= 44,
      ),
    )
    .toBe(true);
  await useExample.click();
  await expect(capabilityDialog).toHaveCount(0);
  await expect(goal).toHaveValue(
    'Add a text layer “Fresh” in white at font size 48.',
  );
  await expect(goal).toBeFocused();
  await expect(action).toBeVisible();
  expect(requestCount()).toBe(0);

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  await capabilityDialog
    .getByRole('button', {
      name: `All Capabilities (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()})`,
    })
    .click();
  await capabilityDialog
    .getByRole('button', {
      name: `Local Review (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.reviewedLocal.toString()})`,
    })
    .click();
  await capabilitySearch.fill('export');
  await expect(capabilitySearch).toHaveValue('export');
  await expect(capabilityDialog).toContainText('Local Review Required');
  await page.keyboard.press('Escape');
  await expect(capabilityDialog).toHaveCount(0);
  await expect(capabilityTrigger).toBeFocused();

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  const reopenedGuidedSearch = capabilityDialog.getByRole('searchbox', {
    name: 'Search guided starters',
  });
  await expect(reopenedGuidedSearch).toBeFocused();
  await reopenedGuidedSearch.fill('jobs');
  const jobsStarter = capabilityDialog.getByTestId(
    'agent-capability-starter-review-agent-jobs',
  );
  await jobsStarter.getByRole('button', { name: 'Open Local Handoff' }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(goal).toBeFocused();

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  const candidateStarter = capabilityDialog.getByTestId(
    'agent-capability-starter-compare-active-layer-opacity',
  );
  await candidateStarter
    .getByRole('button', { name: 'Use This Capability' })
    .click();
  const generateCandidates = workspace.getByRole('button', {
    name: 'Generate Candidates',
  });
  await expect(generateCandidates).toBeVisible();
  await expect(generateCandidates).toBeFocused();
  expect(
    await generateCandidates.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.height >= 44 &&
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth
      );
    }),
  ).toBe(true);
  expect(requestCount()).toBe(0);

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  await capabilityDialog
    .getByRole('searchbox', { name: 'Search guided starters' })
    .fill('approved background');
  const backgroundStarter = capabilityDialog.getByTestId(
    'agent-capability-starter-blur-approved-background',
  );
  await backgroundStarter
    .getByRole('button', { name: 'Open Local Handoff' })
    .click();
  await expect(goal).toHaveValue(
    AGENT_LOCAL_REGION_STARTER_GOAL_COPY,
  );
  /*
    OAS M4c (ruling 5b) — no separate "Continue in Local Region Review"
    affordance: the starter's spatial goal is announced beside the prompt, and
    the region review is M2's pause, opened in place by the intake's Mark.
    Cancelling it puts the intake back exactly where it was, goal intact, with
    nothing sent.
  */
  await expect(
    workspace.getByRole('heading', { name: 'Continue in Local Region Review' }),
  ).toHaveCount(0);
  await workspace.getByRole('button', { name: AGENT_INTAKE_MARK_COPY, exact: true }).click();
  const regionPause = page.getByRole('region', { name: 'Local Region Treatment' });
  await expect(regionPause).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await regionPause.getByRole('button', { name: 'Close Local Treatment' }).click();
  await expect(regionPause).toHaveCount(0);
  await expect(workspace).toBeVisible();
  await expect(goal).toHaveValue(AGENT_LOCAL_REGION_STARTER_GOAL_COPY);
  await expect(workspace.locator('[data-agent-run-stage="paused"]')).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('keeps a matching local outcome-memory note inert and reachable at 390px', async ({
  page,
}) => {
  await page.setViewportSize({ height: 720, width: 390 });
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (_turn, request) => {
    const activeHandle = request.observation.documentGraph?.activeHandle;
    if (!activeHandle) throw new Error('Active layer handle unavailable.');
    return {
      args: { layer: activeHandle, opacityBps: 5_000 },
      kind: 'tool-call',
      tool: 'gimpshop.set_layer_properties',
    };
  });
  await openAgentRun(page, 'Agent Run outcome-memory proof', 'compact-raster');
  expect(
    await page.evaluate(async () => {
      const memory = await import('/src/lib/automation/project/memory/index.ts');
      const database = new memory.AutomationMemoryDatabase();
      const result = await database.recordInteractiveRunOutcome({
        capabilityId: 'layer-properties',
        action: 'layer-properties',
        taskProfile: {
          taskPack: 'general-layer-polish',
          assetClass: 'graphic',
          effects: ['layer-properties'],
          complexity: 'simple',
        },
        parameters: [{ key: 'opacity-bps', value: 5_000 }],
        result: {
          status: 'accepted',
          mutationBand: '1',
          assertionsPassed: 1,
          milestoneReviews: 1,
          recoveryCount: 0,
        },
        completion: 'complete',
        mutationSettlement: 'proven',
        humanReview: 'accepted',
      });
      return result.status;
    }),
  ).toBe('created');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const proposalHeading = workspace.getByRole('heading', {
    name: 'Change Layer Properties',
  });
  await expect(proposalHeading).toBeVisible();
  await expect(proposalHeading).toBeFocused();
  const note = workspace.getByRole('note');
  await expect(note).toContainText('Kept before on this device');
  await expect(note).toContainText(
    'This example does not approve, alter, or run the current proposal.',
  );
  await expect(note.locator('button, input, [tabindex]')).toHaveCount(0);
  await note.scrollIntoViewIfNeeded();
  await expect(proposalHeading).toBeFocused();

  for (const surface of [workspace, note, page.locator('html')]) {
    const dimensions = await surface.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  }
  const beforeApproval = await editorMutationState(page);
  await expect(conversation.getByRole('button', { name: 'Approve' })).toBeVisible();
  expect(requestCount()).toBe(1);
  await approvePendingAgentProposal(page, workspace);
  await expect(
    workspace.getByRole('heading', { name: 'Applied — Review Result' }),
  ).toBeVisible();
  const afterApproval = await editorMutationState(page);
  expect(afterApproval.revision).toBe(beforeApproval.revision! + 1);
  expect(afterApproval.undo).toBe(beforeApproval.undo + 1);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

type GeometryResourceState = Readonly<{
  documentWidth: number;
  documentHeight: number;
  revision: number;
  undo: number;
  sourceWidth: number;
  sourceHeight: number;
  source: readonly number[];
  masks: readonly Readonly<{ id: string; type: string; width: number; height: number; data: readonly number[] }>[];
}>;

async function prepareAsymmetricGeometryResources(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const uploadActiveMask = () => {
      const live = editor.useEditorStore.getState();
      const layer = live.document?.layers.find((candidate) => candidate.id === live.document?.activeLayerId);
      if (!layer || !live.resourceBridge) throw new Error('Geometry mask target unavailable.');
      live.addLayerMask('white');
      const current = editor.useEditorStore.getState();
      const admitted = current.document?.layers.find((candidate) => candidate.id === layer.id);
      if (!admitted?.hasMask || !current.resourceBridge) throw new Error('Geometry mask allocation failed.');
      const { w, h } = admitted.sourceSize;
      current.resourceBridge.uploadMask(admitted.id, w, h, Float32Array.from({ length: w * h }, (_, index) => ((index * 37 + 11) % 101) / 100));
      current.setActiveEditTarget(null);
    };
    uploadActiveMask();
    editor.useEditorStore.getState().addGroup({ name: 'Geometry Group' });
    uploadActiveMask();
    editor.useEditorStore.getState().addAdjustmentLayer('brightness-contrast');
    uploadActiveMask();
    editor.useEditorStore.getState().clearHistory();
  });
}

async function geometryResourceState(page: Page): Promise<GeometryResourceState> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const document = state.document;
    const bridge = state.resourceBridge;
    if (!document || !bridge?.readLayerPixels || !bridge.readMaskPixels) throw new Error('Geometry readback unavailable.');
    const raster = document.layers.find((layer) => layer.type === 'raster');
    if (!raster) throw new Error('Geometry raster unavailable.');
    const source = bridge.readLayerPixels(raster);
    if (!source) throw new Error('Geometry source readback failed.');
    return {
      documentWidth: document.width,
      documentHeight: document.height,
      revision: document.revision,
      undo: state.history.undoStack.length,
      sourceWidth: source.width,
      sourceHeight: source.height,
      source: Array.from(source.data),
      masks: document.layers.filter((layer) => layer.hasMask).map((layer) => {
        const mask = bridge.readMaskPixels!(layer);
        if (!mask) throw new Error('Geometry mask readback failed.');
        return { id: layer.id, type: layer.type, width: mask.width, height: mask.height, data: Array.from(mask.data) };
      }),
    };
  });
}

function transformCanonicalRgba(
  input: readonly number[],
  width: number,
  height: number,
  operation: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw',
): readonly number[] {
  const rotated = operation.startsWith('rotate');
  const outputWidth = rotated ? height : width;
  const output = new Array<number>(input.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const targetX = operation === 'flip-horizontal' ? width - 1 - x
        : operation === 'rotate-90-cw' ? height - 1 - y
          : operation === 'rotate-90-ccw' ? y : x;
      const targetY = operation === 'flip-vertical' ? height - 1 - y
        : operation === 'rotate-90-cw' ? x
          : operation === 'rotate-90-ccw' ? width - 1 - x : y;
      const sourceOffset = (y * width + x) * 4;
      const targetOffset = (targetY * outputWidth + targetX) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        output[targetOffset + channel] = input[sourceOffset + channel]!;
      }
    }
  }
  return output;
}

async function installGeometryRestoreFault(
  page: Page,
  mode: 'first-call' | 'every-call',
): Promise<void> {
  await page.evaluate(async (faultMode) => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.restoreAgentDocumentGeometryResourcesChecked;
    let calls = 0;
    Compositor.prototype.restoreAgentDocumentGeometryResourcesChecked = function (
      plan,
      bundle,
      maxBytes,
    ) {
      calls += 1;
      if (faultMode === 'every-call' || calls === 1) {
        throw new Error('Injected Agent geometry restore fault.');
      }
      return original.call(this, plan, bundle, maxBytes);
    };
  }, mode);
}

async function installGeometryStorageObserver(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.captureAgentDocumentGeometryResources;
    const observed: Array<{ source: string | null; mask: string | null }> = [];
    (window as unknown as { __agentGeometryStorage?: typeof observed }).__agentGeometryStorage = observed;
    Compositor.prototype.captureAgentDocumentGeometryResources = function (plan, maxBytes) {
      const captured = original.call(this, plan, maxBytes);
      observed.push(...captured.entries.map((entry) => ({
        source: entry.source?.storage ?? null,
        mask: entry.mask?.storage ?? null,
      })));
      return captured;
    };
  });
}

async function geometryStorageObservation(page: Page) {
  return page.evaluate(() => (
    (window as unknown as { __agentGeometryStorage?: Array<{ source: string | null; mask: string | null }> }).__agentGeometryStorage ?? []
  ));
}

async function geometryIsolationState(page: Page) {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      active: state.automationDocumentIsolationActive,
      quarantine: state.automationIsolationQuarantine,
    };
  });
}

async function prepareGeometryProposal(
  page: Page,
  operation: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw',
) {
  await installReadyCompanion(page, () => ({
    kind: 'tool-call',
    tool: 'gimpshop.resize_canvas',
    args: { operation },
  }));
  await prepareAgentRunEditor(page, `Agent geometry ${operation}`, 'compact-raster');
  await prepareAsymmetricGeometryResources(page);
  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  const goal = operation === 'flip-horizontal'
    ? 'Flip the whole document horizontally.'
    : operation === 'flip-vertical'
      ? 'Flip the whole document vertically.'
      : operation === 'rotate-90-cw'
        ? 'Rotate the whole document 90 degrees clockwise.'
        : 'Rotate the whole document 90 degrees counterclockwise.';
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(goal);
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  return workspace;
}

for (const geometryOperation of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw'] as const) {
  test(`Agent whole-document geometry ${geometryOperation} transforms real source and non-raster mask bytes with exact undo and redo`, async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    const workspace = await prepareGeometryProposal(page, geometryOperation);
    const before = await geometryResourceState(page);
    expect(before.masks.map((entry) => entry.type)).toEqual(['raster', 'group', 'adjustment']);
    await installGeometryStorageObserver(page);
    await approvePendingAgentProposal(page, workspace);
    await expect.poll(async () => (await geometryResourceState(page)).revision).toBe(before.revision + 1);
    await expect(workspace.getByRole('heading', { name: 'Applied — Review Result' }).or(
      workspace.getByRole('button', { name: 'Prepare Recovery Preview' }),
    )).toBeVisible();

    const after = await geometryResourceState(page);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.undo).toBe(before.undo + 1);
    expect(after.source).toEqual(transformCanonicalRgba(
      before.source,
      before.sourceWidth,
      before.sourceHeight,
      geometryOperation,
    ));
    expect(after.masks.map((entry) => entry.data)).toEqual(before.masks.map((entry) => transformCanonicalRgba(
      entry.data,
      entry.width,
      entry.height,
      geometryOperation,
    )));
    const storage = await geometryStorageObservation(page);
    const sourceStorage = storage.filter((entry) => entry.source !== null);
    const maskStorage = storage.filter((entry) => entry.mask !== null);
    expect(sourceStorage.length).toBeGreaterThan(0);
    expect(maskStorage.length).toBeGreaterThan(0);
    expect(sourceStorage.every((entry) => entry.source === 'rgba16f-float32')).toBe(true);
    expect(maskStorage.every((entry) => entry.mask === 'rgba8')).toBe(true);
    if (geometryOperation.startsWith('rotate')) {
      expect([after.documentWidth, after.documentHeight]).toEqual([before.documentHeight, before.documentWidth]);
      expect([after.sourceWidth, after.sourceHeight]).toEqual([before.sourceHeight, before.sourceWidth]);
      expect(after.masks.map(({ width, height }) => [width, height])).toEqual(before.masks.map(({ width, height }) => [height, width]));
    }

    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().undo());
    const undone = await geometryResourceState(page);
    expect({ ...undone, revision: before.revision, undo: before.undo }).toEqual(before);
    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().redo());
    const redone = await geometryResourceState(page);
    expect(redone).toEqual(after);
    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().undo());
    const undoneAgain = await geometryResourceState(page);
    expect({ ...undoneAgain, revision: before.revision, undo: before.undo }).toEqual(before);
    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().redo());
    expect(await geometryResourceState(page)).toEqual(after);
    expect(await geometryIsolationState(page)).toEqual({ active: false, quarantine: null });
    browserErrors.assertClean();
  });
}

test('Agent whole-document geometry restores exact real GPU bytes after an injected apply failure', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await prepareGeometryProposal(page, 'flip-horizontal');
  const before = await geometryResourceState(page);
  await installGeometryRestoreFault(page, 'first-call');

  await approvePendingAgentProposal(page, workspace);
  await expect(workspace.locator('[data-agent-run-activity="failed"]')).toBeVisible();

  expect(await geometryResourceState(page)).toEqual(before);
  expect(await geometryIsolationState(page)).toEqual({ active: false, quarantine: null });
  browserErrors.assertClean();
});

test('Agent whole-document geometry quarantines real GPU recovery when apply and rollback both fault', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await prepareGeometryProposal(page, 'rotate-90-cw');
  const before = await geometryResourceState(page);
  await installGeometryRestoreFault(page, 'every-call');

  await approvePendingAgentProposal(page, workspace);
  await expect(page.getByRole('alertdialog', { name: 'Automation Recovery Required' })).toBeVisible();

  expect(await geometryResourceState(page)).toEqual(before);
  expect(await geometryIsolationState(page)).toEqual({
    active: true,
    quarantine: {
      documentId: expect.any(String),
      reason: 'restore-integrity-failed',
    },
  });
  expect(await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    try {
      editor.useEditorStore.getState().addLayer();
      return 'allowed';
    } catch {
      return 'blocked';
    }
  })).toBe('blocked');
  expect(await geometryResourceState(page)).toEqual(before);
  browserErrors.assertClean();
});

test('keeps the settled profile recapture status visible at 390px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Compact procedure profile status');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // OAS M4c (ruling 5c): the profile change a person can make is Project L
  // (the Procedure M choice is declared by a step list, not picked here).
  await workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary')
    .click();
  await workspace.getByRole('button', { name: /Project L/u }).click();
  await expect(
    workspace.locator(
      '[data-agent-run-status-code="profile-changed-recapture-required"]',
    ),
  ).toContainText(
    STATUS_COPY['profile-changed-recapture-required'],
  );
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('revokes an imported procedure preview on exact-object replacement and does not resume it after reload', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Reviewed procedure replacement proof');

  let workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await openSteps(workspace);
  let procedure = workspace.getByRole('region', { name: 'Reviewed Procedure' });
  await procedure
    .getByRole('textbox', { name: 'Reviewed procedure JSON' })
    .fill(
      reviewedProcedureJson([
        {
          id: 'hide',
          title: 'Hide active layer',
          tool: 'gimpshop.set_layer_properties',
          target: 'active-layer',
          args: { visible: false },
        },
      ]),
    );
  await procedure
    .getByRole('button', { name: 'Review Imported Procedure' })
    .click();
  await procedure
    .getByRole('checkbox', {
      name: 'I acknowledge that mutations are local, review-gated, and undoable.',
    })
    .check();
  await procedure
    .getByRole('button', { name: 'Prepare Local Preview' })
    .click();
  await expect(
    procedure.getByRole('img', { name: 'Exact local procedure preview' }),
  ).toBeVisible();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Reviewed procedure document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(
    procedure.getByRole('img', { name: 'Exact local procedure preview' }),
  ).toHaveCount(0);
  await expect(
    procedure.getByRole('button', { name: 'Run Until Next Review' }),
  ).toBeDisabled();
  await expect(procedure).toContainText(
    'The exact local preview is stale because the document object or revision changed.',
  );
  expect(requestCount()).toBe(0);

  await page.reload();
  await openAgentRun(page, 'Reviewed procedure reload proof');
  workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await openSteps(workspace);
  procedure = workspace.getByRole('region', { name: 'Reviewed Procedure' });
  await expect(
    procedure.getByRole('textbox', { name: 'Reviewed procedure JSON' }),
  ).toHaveValue('');
  await expect(procedure).toContainText(
    'Paste a reviewed procedure JSON. No data is sent to Gemini or saved to Jobs.',
  );
  await expect(
    procedure.getByRole('button', { name: 'Run Until Next Review' }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('delivers Show and Focus Automation Panel commands through a closed narrow Inspector drawer', async ({
  page,
}) => {
  // Regression spec for an IMP47-found dead handoff (IMP30 fallout): the
  // dock's `focus` handler hunted `#agent-run-goal`, which since IMP30 mounts
  // only inside the separate Agent workspace, so
  // `editor.window.focus-automation-panel` promised a focus it could no
  // longer deliver. Fixed: `dispatchAutomationPanelCommand("focus")` opens
  // the Agent workspace (`openAgentWorkspace`), and the workspace's own
  // opening-focus handoff claims the goal field — at this width as the
  // agent's OWN sheet, never the Inspector drawer. "show" still names the
  // Automation panel and keeps its drawer behavior.
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 900, width: 699 });
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
    const api = (window as AgentAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({
      height: 96,
      name: 'Narrow Automation command proof',
      width: 128,
    });
  });
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible())
    await restore.getByRole('button', { name: 'Discard' }).click();
  await page
    .getByText('Narrow Automation command proof', { exact: true })
    .click();

  const sheet = page.locator('[data-narrow-panel-sheet="open"]');
  const trigger = page.getByRole('button', { name: 'Open Inspector drawer' });
  await expect(sheet).toHaveCount(0);

  await page.evaluate(async () => {
    const panelDock = await import('/src/lib/shell/panelDock.ts');
    panelDock.dispatchAutomationPanelCommand('show');
  });
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: /^Collapse Automation panel\./ }),
  ).toHaveAttribute('aria-expanded', 'true');

  await sheet.getByRole('button', { name: 'Close Automation drawer' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page.evaluate(async () => {
    const panelDock = await import('/src/lib/shell/panelDock.ts');
    panelDock.dispatchAutomationPanelCommand('focus');
  });
  // "focus" opens the dedicated Agent workspace — at 699 px its own sheet —
  // and hands focus to the goal field. The Inspector drawer stays closed:
  // the dock no longer hosts the field this command promises.
  const agentSheet = page.locator('[data-agent-workspace-sheet="open"]');
  await expect(agentSheet).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(agentSheet.getByLabel('Agent Run goal')).toBeFocused();
  browserErrors.assertClean();
});

test('guards a live paused Agent Run behind a confirmed, cost-stating close', async ({
  page,
}) => {
  // Regression spec for an IMP47-found honesty gap (IMP30 fallout): the
  // IMP30 shell unmounts `AgentRunWorkspace` when the workspace closes, so
  // one un-confirmed click on "Close the Agent workspace" silently discarded
  // a live paused run and its receipts — while "Clear Run & Receipts" states
  // that cost before taking it. Fixed: throughout every nonterminal stage the
  // Close control raises a confirm that states the cost ("discards this run,
  // its receipts, and its journal … applied edits … stay
  // undoable"); Keep Working preserves everything, Close & Discard Run takes
  // the stated cost, and a plain close with no live run stays one click.
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await page.setViewportSize({ height: 900, width: 699 });
  await openAgentRun(page, 'Narrow Agent Run preservation proof');

  // IMP30: at 699 px Agent Run presents as its own modal sheet, not the
  // narrow Inspector drawer.
  const sheet = page.locator('[data-agent-workspace-sheet="open"]');
  const workspace = sheet.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  // IMP30 portals receipts out of the workspace region and into the shell's
  // Ledger drawer. Open that real destination before proving close preserves
  // it; a workspace-scoped locator cannot cross the portal's DOM boundary.
  const ledger = sheet.getByRole('region', { name: 'Run ledger' });
  const ledgerToggle = sheet.getByRole('button', { name: 'Ledger' });
  if ((await ledgerToggle.getAttribute('aria-expanded')) !== 'true')
    await ledgerToggle.click();
  await expect(ledger).toHaveAttribute('data-agent-workspace-ledger', 'open');
  await expect(
    ledger.getByRole('list', { name: 'Agent Run receipts' }),
  ).toBeVisible();

  const stateBeforeClose = await sheet.evaluate((element) => ({
    goal:
      element.querySelector<HTMLTextAreaElement>('#agent-run-goal')?.value ??
      null,
    receipts: element.querySelectorAll('[aria-label="Agent Run receipts"] li')
      .length,
    stage:
      element.querySelector<HTMLElement>('[data-agent-run-stage]')?.dataset
        .agentRunStage ?? null,
    turns: element.textContent?.match(/Turns \d+\/\d+/)?.[0] ?? null,
  }));
  expect(stateBeforeClose).toMatchObject({
    goal: 'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    stage: 'paused',
    turns: `Turns 1/${AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns.toString()}`,
  });
  expect(stateBeforeClose.receipts).toBeGreaterThan(0);

  // The focused Close control opens a Radix tooltip. Its highest-layer Escape
  // ownership dismisses that help first and preserves the live run. Once the
  // tooltip is observably absent, a second Escape reaches the lazy live-run
  // guard, raises the cost-stating confirm, and discards nothing.
  const closeButton = sheet.getByRole('button', {
    name: 'Close the Agent workspace',
  });
  await closeButton.focus();
  const closeTooltip = page.getByRole('tooltip', {
    name: 'Close the Agent workspace',
  });
  await expect(closeTooltip).toBeVisible();
  await page.keyboard.press('Escape');
  const confirm = page.getByRole('alertdialog', {
    name: 'Close the Agent Workspace?',
  });
  await expect(closeTooltip).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(
    await sheet.evaluate(
      (element) =>
        element.querySelectorAll('[aria-label="Agent Run receipts"] li').length,
    ),
  ).toBe(stateBeforeClose.receipts);

  await page.keyboard.press('Escape');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    'discards this run, its receipts, and its journal',
  );
  await expect(confirm).toContainText('stay undoable in History');
  await confirm.getByRole('button', { name: 'Keep Working' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    ledger.getByRole('list', { name: 'Agent Run receipts' }),
  ).toBeVisible();
  expect(
    await sheet.evaluate(
      (element) =>
        element.querySelectorAll('[aria-label="Agent Run receipts"] li').length,
    ),
  ).toBe(stateBeforeClose.receipts);

  // Confirming takes exactly the stated cost: the run is discarded, while
  // the applied edit stays committed and undoable in History.
  await closeButton.click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Close & Discard Run' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByRole('region', { exact: true, name: 'Interactive Agent Run' }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      const state = editor.useEditorStore.getState();
      return {
        effectTypes: state.document?.layers.flatMap((layer) =>
          layer.effects.map((effect) => effect.type),
        ),
        undoLabels: state.history.undoStack.map((command) => command.label),
      };
    }),
  ).toMatchObject({
    effectTypes: expect.arrayContaining(['brightness-contrast']),
    undoLabels: expect.arrayContaining([expect.stringMatching(/agent/i)]),
  });

  const canvas = page.locator('#canvas-workspace');
  await canvas.focus();
  await expect(canvas).toBeFocused();
  await canvas.hover();

  // A plain close with no live run stays one click: the reopened workspace
  // is idle, so Close needs no confirmation.
  await openLegacyAgentRunWorkspace(page);
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toBeVisible();
  await sheet
    .getByRole('button', { name: 'Close the Agent workspace' })
    .click();
  await expect(confirm).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();

  // AX9 — the third door, end to end. Drive a fresh run to the consent
  // checkpoint after an applied edit — the boundary the safe-boundary
  // auto-save provably covers (see the "creates a fresh consent checkpoint"
  // spec below) and therefore the boundary where the shared writer predicate
  // lets Park be offered. Park it from the same confirm, find it waiting in
  // Jobs, continue it, and get exactly the goal sentence back as a draft:
  // idle posture, no preview, no consent. (At the applied-result and
  // proposal-review pauses the live turn still owns the run, so the writer
  // refuses and Park is honestly not offered there.)
  await installReadyCompanion(page, (turn) => {
    if (turn === 1 || turn === 2) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  const parkedGoal = 'Reduce noise across the whole photo.';
  await openAgentRun(page, 'AX9 park and resume proof');
  const parkedSheet = page.locator('[data-agent-workspace-sheet="open"]');
  const parkedWorkspace = parkedSheet.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await parkedWorkspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(parkedGoal);
  await parkedWorkspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await parkedWorkspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(parkedWorkspace).click();
  await approvePendingAgentProposal(page, parkedWorkspace);
  await expect(
    parkedWorkspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  // The auto-save signal: this pause is a real safe boundary, so Park can be.
  await expect(parkedWorkspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );

  await parkedSheet
    .getByRole('button', { name: 'Close the Agent workspace' })
    .click();
  await expect(confirm).toBeVisible();
  // The two pinned cost clauses survive on the three-door body verbatim.
  await expect(confirm).toContainText(
    'discards this run, its receipts, and its journal',
  );
  await expect(confirm).toContainText('stay undoable in History');
  await confirm.getByRole('button', { name: 'Park Run & Close' }).click();
  await expect(parkedSheet).toHaveCount(0);

  // The parked run waits in Jobs under waiting-on-you words, newest first.
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.getByRole('button', { name: /Open automation jobs/u }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  await expect(
    jobs.getByText(/Waiting on you\. This run stopped at a safe point/).first(),
  ).toBeVisible();
  const continueParked = jobs
    .getByRole('button', { name: 'Open Recovery in Agent Run' })
    .first();
  await expect(continueParked).toBeVisible();
  await continueParked.click();
  await expect(jobs).toHaveCount(0);

  // Mounting the workspace drains the recovery locator: the parked goal
  // comes back as a draft and nothing else does.
  await openLegacyAgentRunWorkspace(page);
  const reopened = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByRole('textbox', { name: 'Agent Run goal' }),
  ).toHaveValue(parkedGoal);
  await expect(reopened).toContainText(
    'Only your own goal text, saved on this device',
  );
  // Idle posture, stated twice: no nonterminal stage attribute anywhere (the
  // idle status panel may legitimately be hidden once the companion probe
  // settles), and the primary action is back to square one.
  await expect(
    reopened.locator('[data-agent-run-stage]:not([data-agent-run-stage="idle"])'),
  ).toHaveCount(0);
  await expect(primaryAgentAction(reopened)).toHaveAccessibleName(
    'Prepare Exact Preview',
  );
  await expect(
    reopened.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toHaveCount(0);
  await expect(
    reopened.getByTestId('agent-run-interactive-s-consent'),
  ).toHaveCount(0);
  browserErrors.assertClean();
});

test('rejects a same-ID same-revision document replacement after exact preview review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Agent Run exact-object proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Inspect the active photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  // Replacing the exact Document object invalidates the reviewed preview. The
  // inspector stays mounted, but the stale consent and dispatch authority are
  // gone before an old request could be sent.
  await expect(consent).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toHaveCount(0);
  await expect(primaryAgentAction(workspace)).toHaveAccessibleName(
    'Prepare Exact Preview',
  );
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  await expect(
    workspace.getByRole('button', { name: 'Ask Gemini For A Proposal' }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('revokes checked preview consent synchronously while a replacement capture is deferred', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Agent Run deferred preview proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await goal.fill('Inspect the active photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();

  await page.evaluate(() => {
    const original = OffscreenCanvas.prototype.convertToBlob;
    let holdNextPng = true;
    let release: (() => void) | null = null;
    OffscreenCanvas.prototype.convertToBlob =
      function deferredAgentPreviewEncode(
        options?: ImageEncodeOptions,
      ): Promise<Blob> {
        const encoded = original.call(this, options);
        if (!holdNextPng || options?.type !== 'image/png') return encoded;
        holdNextPng = false;
        return new Promise<Blob>((resolve, reject) => {
          release = () => {
            void encoded.then(resolve, reject);
          };
        });
      };
    (
      window as Window & { releaseDeferredAgentPreview?: () => void }
    ).releaseDeferredAgentPreview = () => release?.();
  });

  await workspace
    .getByRole('button', { name: 'Refresh Exact Preview' })
    .click();
  await expect(consent).toHaveCount(0);
  await expect(primaryAgentAction(workspace)).toBeDisabled();
  expect(requestCount()).toBe(0);

  await page.evaluate(() =>
    (
      window as Window & { releaseDeferredAgentPreview?: () => void }
    ).releaseDeferredAgentPreview?.(),
  );
  const freshConsent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(freshConsent).toBeVisible();
  await freshConsent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('returns latest-first bounded numeric inspection receipts to the next Gemini turns without mutating', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const receivedReads: AgentRequest['readResults'][] = [];
  // Serial turn gate (see "pauses before a turn-eight visual check"): instant
  // consecutive read cards swap in place with no unmount gap, so hold every
  // follow-on response until the test releases it — a real signal — to keep
  // the one-use disappearing-Approve contract observable.
  let releaseHeldTurn: (() => void) | null = null;
  const requestCount = await installReadyCompanion(page, async (turn, request) => {
    receivedReads.push(request.readResults);
    if (turn >= 2) {
      await new Promise<void>((resolve) => {
        releaseHeldTurn = resolve;
      });
    }
    if (turn === 1 || turn === 2) {
      return {
        args: { metrics: ['contrast'], scope: 'document' },
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  const releaseNextHeldTurn = async (): Promise<void> => {
    await expect.poll(() => releaseHeldTurn !== null).toBe(true);
    const release = releaseHeldTurn;
    releaseHeldTurn = null;
    release?.();
  };
  await openAgentRun(page, 'Agent Run bounded inspection proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });

  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Inspect the overall image contrast before deciding whether any adjustment is needed.',
  );
  await releaseNextHeldTurn();
  await approvePendingAgentProposal(page, workspace);
  await releaseNextHeldTurn();
  await approvePendingAgentProposal(page, workspace);

  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(3);
  expect(receivedReads[0]).toEqual([]);
  expect(receivedReads[1]).toHaveLength(1);
  expect(receivedReads[2]).toHaveLength(2);
  expect(receivedReads[2]?.map((entry) => entry.actionId)).toEqual([
    'browser-action-2',
    'browser-action-1',
  ]);
  for (const entry of receivedReads[2] ?? []) {
    expect(entry.documentRevision).toBe(1);
    expect(entry.observationDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(entry.result.scope).toBe('document');
    expect(entry.result.metrics).toHaveProperty('contrast');
    expect(JSON.stringify(entry)).not.toContain('data');
  }
  const history = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().history.undoStack.length;
  });
  expect(history).toBe(0);
  browserErrors.assertClean();
});

test('reads a bounded rect through the mounted Canvas and preserves document history', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requests: AgentRequest[] = [];
  // Serial turn gate (see "pauses before a turn-eight visual check"): the
  // follow-on finish card otherwise swaps in place of the read card with no
  // unmount gap, racing the one-use disappearing-Approve contract.
  let releaseHeldTurn: (() => void) | null = null;
  const requestCount = await installReadyCompanion(page, async (turn, request) => {
    requests.push(request);
    if (turn >= 2) {
      await new Promise<void>((resolve) => {
        releaseHeldTurn = resolve;
      });
    }
    if (turn === 1) {
      return {
        args: {
          metrics: ['channel-means', 'contrast'],
          rect: { height: 24, width: 32, x: 8, y: 8 },
          scope: 'rect',
        },
        kind: 'tool-call',
        tool: 'gimpshop.inspect_rect',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  const releaseNextHeldTurn = async (): Promise<void> => {
    await expect.poll(() => releaseHeldTurn !== null).toBe(true);
    const release = releaseHeldTurn;
    releaseHeldTurn = null;
    release?.();
  };
  await openAgentRun(page, 'Agent Run mounted rect inspection proof', 'compact-raster');
  const before = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Inspect the bounded rectangle at x 8 y 8 with width 32 and height 24 before deciding whether any edit is needed.',
  );
  await releaseNextHeldTurn();
  await approvePendingAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(2);
  expect(requests[1]?.readResults).toHaveLength(1);
  const read = requests[1]?.readResults?.[0];
  expect(read?.result.scope).toBe('rect');
  expect(read?.result.metrics).toHaveProperty('channel-means');
  expect(read?.result.metrics).toHaveProperty('contrast');
  expect(JSON.stringify(read)).not.toContain('data');
  const after = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(after).toEqual(before);
  browserErrors.assertClean();
});

test('routes a provider rectangle selection to Local Region Review without mutating selection', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      disposition: 'local-region-review-required',
      rect: { height: 24, width: 32, x: 8, y: 8 },
      version: 'agent-select-rect-v2',
    },
    kind: 'tool-call',
    tool: 'gimpshop.select_rect',
  }));
  await openAgentRun(page, 'Agent Run spatial selection review proof', 'compact-raster');
  const before = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Select the rectangle at x 8 y 8 with width 32 and height 24 for a local region review.',
  );
  /*
    OAS M4c (ruling 5b) — the reviewed run does not stop at a "Continue in
    Local Region Review" affordance: it pauses in place into M2's region pause,
    the same way a task run does, with the provider's rectangle riding along
    as display-only advice. The run is not settled and nothing else is sent.
  */
  const local = page.getByRole('region', { name: 'Local Region Treatment' });
  await expect(local).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await expect(local).toContainText('Target 1 of 1');
  expect(requestCount()).toBe(1);
  const after = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(after).toEqual(before);
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByLabel('Agent Suggested Region')).toContainText(
    'Agent suggestion: x 8, y 8, width 32, height 24.',
  );
  await expect(local.getByLabel('Agent Suggested Region')).toContainText(
    'display-only advice, not a selection, mask, treatment, approval, or execution authority.',
  );
  const beforeAdd = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  await expect(
    local.getByRole('heading', { name: 'Regions (0/8)' }),
  ).toBeVisible();
  await local.getByRole('button', { name: 'Add Suggested Region' }).click();
  await expect(
    local.getByRole('heading', { name: 'Regions (1/8)' }),
  ).toBeVisible();
  const afterAdd = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(afterAdd).toEqual(beforeAdd);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    local.getByRole('button', { name: 'Add Suggested Region' }),
  ).toHaveCount(0);
  await expect(
    local.getByRole('radio', { name: /Regional Blur/ }),
  ).toBeVisible();
  expect(
    await page
      .locator('html')
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await local.getByRole('radio', { name: /Regional Blur/ }).check();
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(
    local.getByAltText('Reviewed local treatment result'),
  ).toBeVisible();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  await expect(local).toContainText(
    'Result approved. Download the reviewed copy when ready.',
  );
  const approvedState = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  const undoneState = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(undoneState).toEqual(approvedState);
  await expect(local).not.toContainText('Automation Jobs');
  // Finish the lane (the one target is skipped after its review), then settle
  // the pause: it returns to the same run, still paused where the rectangle
  // left it, and no turn was spent by the pause.
  await local.getByRole('button', { name: 'Skip Target', exact: true }).click();
  const skipConfirm = page.getByRole('alertdialog', { name: 'Skip This Target?' });
  await expect(skipConfirm).toBeVisible();
  await skipConfirm.getByRole('button', { name: 'Skip Target', exact: true }).click();
  await expect(page.getByText(/Local review complete/u)).toBeVisible();
  await page.getByRole('button', { name: 'Return to This Run', exact: true }).click();
  await expect(page.getByText(/Local review complete/u)).toHaveCount(0);
  await expect(workspace).toBeVisible();
  await expect(workspace).toContainText(
    STATUS_COPY['local-region-review-settled'],
  );
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('adds one explicit non-destructive adjustment and pauses on an unchecked fresh preview', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const providerRequests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (_turn, request) => {
    providerRequests.push(request);
    return {
      args: {
        action: 'add',
        op: 'brightness-contrast',
        params: { contrast: 0.2 },
        target: 'document',
      },
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
    };
  });
  await openAgentRun(page, 'Agent Run adjustment checkpoint proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);

  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
  );

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    return {
      history: editor.useEditorStore.getState().history.undoStack.length,
      revision: document?.revision,
      effects:
        document?.layers.flatMap((layer) =>
          layer.effects.map((effect) => effect.type),
        ) ?? [],
    };
  });
  expect(state.history).toBe(1);
  expect(state.revision).toBe(2);
  expect(state.effects).toContain('brightness-contrast');

  await workspace.getByRole('button', { name: 'Undo' }).click();
  await expect(workspace).toContainText(
    STATUS_COPY['result-undone'],
  );
  // A prefix, not the whole sentence: a negative assertion gets weaker the
  // longer its needle, so this stays the shortest fragment unique to the
  // document-switch teardown.
  await expect(workspace).not.toContainText(
    ACTIVE_DOCUMENT_SWITCHED_PREFIX,
  );
  const revertedState = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      effects:
        current.document?.layers.flatMap((layer) =>
          layer.effects.map((effect) => effect.type),
        ) ?? [],
      history: current.history.undoStack.length,
      revision: current.document?.revision,
    };
  });
  expect(revertedState).toEqual({ effects: [], history: 0, revision: 1 });
  await expect(
    workspace.locator(
      '[data-agent-run-stage="stopped"][data-agent-run-status-code="result-undone"]',
    ),
  ).toBeVisible();
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toBeVisible();
  expect(requestCount()).toBe(1);

  await expectFreshPreviewRecapture(workspace);
  await primaryAgentAction(workspace).click();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await expect(
    workspace
      .getByRole('region', {
        exact: true,
        name: 'Agent Run Conversation',
      })
      .getByRole('button', { name: 'Approve' }),
  ).toBeVisible();

  expect(requestCount()).toBe(2);
  expect(providerRequests).toHaveLength(2);
  expect(providerRequests[1]?.runId).not.toBe(providerRequests[0]?.runId);
  expect(providerRequests[1]?.turn).toBe(1);
  expect(providerRequests[1]?.journal).toEqual([]);
  expect(providerRequests[1]?.readResults ?? []).toEqual([]);
  expect(providerRequests[1]?.checkpointDiffResults ?? []).toEqual([]);
  browserErrors.assertClean();
});

test('flips the layered sample active raster through the checked resource bridge and restores exact resources', async ({
  page,
}, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const providerRequests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (turn, request) => {
    providerRequests.push(request);
    if (turn !== 1)
      throw new Error(
        'The raster flip fixture must stop after one provider turn.',
      );
    return {
      args: { layer: targetHandle, operation: 'flip-horizontal' },
      kind: 'tool-call',
      tool: 'gimpshop.transform_raster_layer',
    };
  });

  // The sample opens with its editable headline selected. Select a real,
  // visible raster layer before mounting Agent Run so the provider observes
  // the exact active opaque handle that the Canvas resource gateway resolves.
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const layer = document?.layers.find(
      (candidate) =>
        candidate.name === 'Hero glass card' && candidate.type === 'raster',
    );
    if (!layer) throw new Error('Layered sample hero raster unavailable.');
    editor.useEditorStore.getState().setActiveLayer(layer.id);
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await settleRender(page);
  // IMP30: the workspace opens from the top bar, not the dock accordion.
  await openLegacyAgentRunWorkspace(page);
  await expect(
    page.getByRole('region', { exact: true, name: 'Interactive Agent Run' }),
  ).toBeVisible();

  const localPreflight = await page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const observationModule =
      await import('/src/lib/automation/agent/review/agentObservation.ts');
    const policyModule =
      await import('/src/lib/automation/agent/agentExecutionPolicy.ts');
    const protocolModule =
      await import('/src/lib/automation/agent/agentRunProtocol.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const api = (
      window as AgentAutomationWindow & {
        gimpshopAutomation?: { getStatus: () => Record<string, unknown> };
      }
    ).gimpshopAutomation;
    if (!document || !api)
      throw new Error('Agent Run raster preflight unavailable.');
    const activeLayer = document.layers.find(
      (layer) => layer.id === document.activeLayerId,
    );
    if (!activeLayer || activeLayer.type !== 'raster')
      throw new Error('Active sample layer is not raster.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active raster handle unavailable.');
    const status = api.getStatus() as never;
    const observation = await observationModule.buildAgentObservationV1(
      status,
      [],
      undefined,
      graph,
    );
    const call = {
      arguments: { layer: graph.activeHandle, operation: 'flip-horizontal' },
      name: 'gimpshop.transform_raster_layer',
    };
    return {
      activeHandle: graph.activeHandle,
      activeLayerType: activeLayer.type,
      observationParses:
        protocolModule.parseAgentObservationV1(observation) !== null,
      policy: policyModule.classifyAgentExecutionCall(call, {
        activeLayerHandle: graph.activeHandle,
        basedOnStatus: status,
        goal: 'Flip the active layer horizontally.',
        status,
      }),
    };
  });
  expect(localPreflight).toMatchObject({
    activeHandle: expect.stringMatching(/^layer-/),
    activeLayerType: 'raster',
    observationParses: true,
    policy: {
      code: 'allowed_raster_transform',
      disposition: 'reversible-recipe-auto-executable',
    },
  });
  targetHandle = localPreflight.activeHandle;

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // This spec compares canvas pixels across the run, so the drawer is opened
  // only around the ledger assertions below and closed again before the next
  // capture; see closeAgentRunLedger.
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Flip the active layer horizontally.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  await consent.check();

  await page.evaluate(async () => {
    const compositorModule = await import('/src/engine/Compositor.ts');
    const prototype = compositorModule.Compositor.prototype;
    const capture = prototype.captureLayerResourceSnapshot;
    const restore = prototype.restoreLayerResourceSnapshotChecked;
    const evidence: { captures: unknown[]; restores: unknown[] } = {
      captures: [],
      restores: [],
    };
    prototype.captureLayerResourceSnapshot =
      function captureAgentRasterEvidence(layerId, maxBytes) {
        const snapshot = capture.call(this, layerId, maxBytes);
        if (snapshot) evidence.captures.push(snapshot);
        return snapshot;
      };
    prototype.restoreLayerResourceSnapshotChecked =
      function restoreAgentRasterEvidence(snapshot, maxBytes) {
        evidence.restores.push(snapshot);
        return restore.call(this, snapshot, maxBytes);
      };
    Object.defineProperty(window, '__agentRasterEvidence', {
      configurable: true,
      value: evidence,
    });
  });

  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'agent-raster-before');
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  const ledger = await openAgentRunLedger(page);

  await expect(ledger).toContainText(
    'Flipped the active raster layer horizontally. Undo is available.',
  );
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  expect(requestCount()).toBe(1);
  expect(providerRequests).toHaveLength(1);
  const providerGraph = providerRequests[0]?.observation.documentGraph;
  expect(providerGraph).toMatchObject({ activeHandle: targetHandle });
  for (const layer of providerGraph?.layers ?? []) {
    expect(Object.keys(layer)).not.toContain('id');
    expect(Object.keys(layer)).toContain('handle');
  }

  const committed = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      labels: state.history.undoStack.map((command) => command.label),
      redo: state.history.redoStack.length,
      revision: state.document?.revision,
    };
  });
  expect(committed).toEqual({
    history: 1,
    labels: ['Agent Flip Horizontal'],
    redo: 0,
    revision: 2,
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await ledger.getByRole('button', { name: 'Copy Run Receipt' }).click();
  const receiptValue = JSON.parse(
    await page.evaluate(() => navigator.clipboard.readText()),
  ) as unknown;
  const terminalStatus =
    receiptValue &&
    typeof receiptValue === 'object' &&
    !Array.isArray(receiptValue) &&
    'terminal' in receiptValue &&
    receiptValue.terminal &&
    typeof receiptValue.terminal === 'object' &&
    !Array.isArray(receiptValue.terminal) &&
    'status' in receiptValue.terminal &&
    typeof receiptValue.terminal.status === 'string'
      ? receiptValue.terminal.status
      : null;
  expect(terminalStatus).toBe(
    await workspace
      .locator('[data-agent-run-status-code]')
      .getAttribute('data-agent-run-status-code'),
  );
  expect(scoreLiveAgentReceipt(receiptValue)).toEqual({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  });

  await closeAgentRunLedger(page);
  await settleRender(page);
  const after = await canvasArtifact(page, testInfo, 'agent-raster-after');
  const beforeCompositePixelHash = sha256(before.pixels);
  const afterCompositePixelHash = sha256(after.pixels);
  expect(afterCompositePixelHash).not.toBe(beforeCompositePixelHash);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
  });
  await settleRender(page);
  const undone = await canvasArtifact(page, testInfo, 'agent-raster-undo');
  expectCanvasArtifactsEqual(undone, before, {
    maxChannelDelta: 2,
    maxChangedPixelRatio: 0.001,
  });

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().redo();
  });
  await settleRender(page);
  const redone = await canvasArtifact(page, testInfo, 'agent-raster-redo');
  expectCanvasArtifactsEqual(redone, after, {
    maxChannelDelta: 2,
    maxChangedPixelRatio: 0.001,
  });

  const resourceEvidence = await page.evaluate(() => {
    const evidence = (
      window as Window & {
        __agentRasterEvidence?: { captures: unknown[]; restores: unknown[] };
      }
    ).__agentRasterEvidence;
    if (!evidence) throw new Error('Raster resource evidence unavailable.');
    const byteView = (value: unknown): Uint8Array | null => {
      if (value instanceof ArrayBuffer) return new Uint8Array(value);
      if (ArrayBuffer.isView(value))
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      return null;
    };
    const bytesEqual = (left: unknown, right: unknown): boolean => {
      const a = byteView(left);
      const b = byteView(right);
      if (!a || !b || a.byteLength !== b.byteLength) return false;
      for (let index = 0; index < a.length; index += 1)
        if (a[index] !== b[index]) return false;
      return true;
    };
    const snapshotEqual = (left: unknown, right: unknown): boolean => {
      if (
        !left ||
        !right ||
        typeof left !== 'object' ||
        typeof right !== 'object'
      )
        return false;
      const a = left as {
        source?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        };
        mask?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        } | null;
      };
      const b = right as {
        source?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        };
        mask?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        } | null;
      };
      const source = a.source;
      const expected = b.source;
      if (
        !source ||
        !expected ||
        source.width !== expected.width ||
        source.height !== expected.height ||
        source.storage !== expected.storage ||
        !source.data ||
        !expected.data
      )
        return false;
      if (!bytesEqual(source.data.buffer, expected.data.buffer)) return false;
      if (a.mask === null || b.mask === null) return a.mask === b.mask;
      return (
        !!a.mask &&
        !!b.mask &&
        a.mask.width === b.mask.width &&
        a.mask.height === b.mask.height &&
        a.mask.storage === b.mask.storage &&
        !!a.mask.data &&
        !!b.mask.data &&
        bytesEqual(a.mask.data.buffer, b.mask.data.buffer)
      );
    };
    return {
      captureCount: evidence.captures.length,
      restoreCount: evidence.restores.length,
      sourceAndAfterDiffer: !snapshotEqual(
        evidence.captures[0],
        evidence.captures[1],
      ),
      undoRestoresSource: snapshotEqual(
        evidence.restores[0],
        evidence.captures[0],
      ),
      redoRestoresAfter: snapshotEqual(
        evidence.restores[1],
        evidence.captures[1],
      ),
    };
  });
  expect(resourceEvidence.captureCount).toBeGreaterThanOrEqual(2);
  expect(resourceEvidence).toMatchObject({
    restoreCount: 2,
    sourceAndAfterDiffer: true,
    undoRestoresSource: true,
    redoRestoresAfter: true,
  });
  browserErrors.assertClean();
});

test('adds a visible text layer through the local WebGL bridge with one undoable edit', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: { content: 'Agent Text Proof' },
    kind: 'tool-call',
    tool: 'gimpshop.add_text_layer',
  }));
  await openAgentRun(page, 'Agent Run text layer proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);

  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Add a text layer “Agent Text Proof”.',
  );

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  expect(requestCount()).toBe(1);
  const committed = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision,
      text:
        state.document?.layers
          .filter((layer) => layer.text)
          .map((layer) => ({
            content: layer.text?.content,
            visible: layer.visible,
          })) ?? [],
    };
  });
  expect(committed).toEqual({
    history: 1,
    revision: 2,
    text: [{ content: 'Agent Text Proof', visible: true }],
  });

  const restored = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const afterUndo = editor.useEditorStore.getState();
    const undoTextCount =
      afterUndo.document?.layers.filter((layer) => layer.text).length ?? 0;
    editor.useEditorStore.getState().redo();
    const afterRedo = editor.useEditorStore.getState();
    return {
      redoHistory: afterRedo.history.redoStack.length,
      redoText:
        afterRedo.document?.layers
          .filter((layer) => layer.text)
          .map((layer) => layer.text?.content) ?? [],
      undoHistory: afterUndo.history.undoStack.length,
      undoTextCount,
    };
  });
  expect(restored).toEqual({
    redoHistory: 0,
    redoText: ['Agent Text Proof'],
    undoHistory: 0,
    undoTextCount: 0,
  });
  browserErrors.assertClean();
});

test('admits the initial preview plus four post-edit review previews before visual budget exhaustion', () => {
  // AgentRunWorkspace derives its displayed/captured visual budget from the
  // FLAT default budget; the protocol constant is the wire ceiling. ADR 0025
  // raised the cost budgets (20 turns / 12 observations, ceiling 24) while
  // the four-mutation authority budget is unchanged. The boundary this test
  // protects: the default budget always admits the initial reviewed preview
  // plus one post-edit review preview for every permitted mutation — without
  // making five sequential WebGL resource mutations depend on a renderer
  // timing race.
  expect(MAX_AGENT_VISUAL_OBSERVATIONS).toBe(24);
  expect(AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations).toBe(12);
  const budget = parseAgentRunBudgetV1({ ...AGENT_RUN_DEFAULT_BUDGET_V1 });
  expect(budget).toEqual(AGENT_RUN_DEFAULT_BUDGET_V1);
  expect(1 + AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations).toBeLessThanOrEqual(
    budget?.maxVisualObservations ?? 0,
  );
});

test('reverts the exact preceding Agent mutation and pauses for a fresh review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) =>
    turn === 1
      ? {
          args: {
            action: 'add',
            op: 'brightness-contrast',
            params: { contrast: 0.2 },
            target: 'document',
          },
          kind: 'tool-call',
          tool: 'gimpshop.add_adjustment',
        }
      : {
          args: {},
          kind: 'tool-call',
          tool: 'gimpshop.revert_last_agent_change',
        },
  );
  await openAgentRun(page, 'Agent Run exact revert proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2, then revert the last agent change.',
  );

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  expect(requestCount()).toBe(2);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      revision: current.document?.revision,
      effects: current.document?.layers.flatMap((layer) => layer.effects),
      redo: current.history.redoStack.length,
      undo: current.history.undoStack.length,
    };
  });
  expect(state.revision).toBe(1);
  expect(state.effects).toHaveLength(0);
  expect(state.undo).toBe(0);
  expect(state.redo).toBe(1);
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toContainText('revision 1 → 2');
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toContainText('revision 2 → 1');
  browserErrors.assertClean();
});

test('restores a resource-backed Agent photo action into a local-only final review', async ({
  page,
}, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  const providerRequests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (turn, request) => {
    providerRequests.push(request);
    if (turn === 1) {
      return {
        args: {
          steps: [{ type: 'apply-photo-action', action: 'adaptive-equalize' }],
        },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    if (turn === 2) {
      return {
        args: {},
        kind: 'tool-call',
        tool: 'gimpshop.revert_last_agent_change',
      };
    }
    throw new Error('The resource restore fixture permits exactly two turns.');
  });

  // This recipe is deliberately whole-image-only. Use the stable single-raster
  // document created by the Agent Run helper rather than a raster nested in a
  // layered sample, which the local policy must reject.
  await openAgentRun(page, 'Agent resource revert proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // This spec compares canvas pixels across the resource revert, so the
  // drawer is opened only around the ledger assertions below and closed again
  // before the next capture; see closeAgentRunLedger.

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Correct the overall photo exposure and contrast, then revert the last agent change.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  await consent.check();
  await expect(consent).toBeChecked();
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  await settleRender(page);
  const before = await canvasArtifact(
    page,
    testInfo,
    'agent-resource-revert-before',
  );
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  const afterMutation = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      redo: state.history.redoStack.length,
      revision: state.document?.revision,
      undo: state.history.undoStack.length,
    };
  });
  expect(afterMutation).toEqual({ redo: 0, revision: 2, undo: 1 });
  await settleRender(page);
  const after = await canvasArtifact(
    page,
    testInfo,
    'agent-resource-revert-after',
  );
  // The stable whole-image policy fixture is a blank single raster. Adaptive
  // equalize still creates a resource-backed revision/receipt, while its
  // uniform pixels are intentionally visually unchanged; exact restoration is
  // asserted after the resource revert below.
  expect(sha256(after.pixels)).toBe(sha256(before.pixels));

  // A resource restore intentionally publishes an undo as a new document
  // revision. Stop synchronously at that publication so the implementation's
  // deterministic local-only final-review path is exercised without a turn 3.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    let stopped = false;
    const unsubscribe = editor.useEditorStore.subscribe((state) => {
      if (
        stopped ||
        state.document?.revision !== 3 ||
        state.history.undoStack.length !== 0 ||
        state.history.redoStack.length !== 1
      )
        return;
      stopped = true;
      unsubscribe();
      const stop = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button'),
      ).find(
        (candidate) =>
          candidate.textContent?.trim() === 'Stop' &&
          candidate.offsetParent !== null,
      );
      if (!stop)
        throw new Error(
          'Visible Agent Run Stop control unavailable at resource restore.',
        );
      stop.click();
    });
  });
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  await expect(workspace).toContainText(
    AGENT_RUN_LOCAL_FINAL_REVIEW_COPY,
  );
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  const ledger = await openAgentRunLedger(page);
  await expect(
    ledger.getByRole('button', { name: 'Copy Run Receipt' }),
  ).toBeVisible();
  await expect(
    ledger.getByRole('button', { name: 'Download Run Receipt' }),
  ).toBeVisible();
  const journal = ledger.getByRole('list', {
    name: 'Full bounded Agent Run journal',
  });
  await expect(journal).toContainText('ok · mutation · revision 1 → 2');
  await expect(journal).toContainText('ok · mutation · revision 2 → 3');
  expect(requestCount()).toBe(2);
  expect(providerRequests.map((request) => request.turn)).toEqual([1, 2]);

  const restored = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      redo: state.history.redoStack.length,
      revision: state.document?.revision,
      undo: state.history.undoStack.length,
    };
  });
  expect(restored).toEqual({ redo: 1, revision: 3, undo: 0 });
  await closeAgentRunLedger(page);
  await settleRender(page);
  const reverted = await canvasArtifact(
    page,
    testInfo,
    'agent-resource-revert-restored',
  );
  expectCanvasArtifactsEqual(reverted, before, {
    maxChannelDelta: 2,
    maxChangedPixelRatio: 0.001,
  });
  browserErrors.assertClean();
});

test('invalidates the Agent revert checkpoint when a human edit intervenes', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) =>
    turn === 1
      ? {
          args: {
            action: 'add',
            op: 'brightness-contrast',
            params: { contrast: 0.2 },
            target: 'document',
          },
          kind: 'tool-call',
          tool: 'gimpshop.add_adjustment',
        }
      : {
          args: {},
          kind: 'tool-call',
          tool: 'gimpshop.revert_last_agent_change',
        },
  );
  await openAgentRun(page, 'Agent Run intervening edit proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2, then revert the last agent change.',
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    if (!state.document?.activeLayerId)
      throw new Error('Active layer unavailable for human edit.');
    state.setLayerOpacity(state.document.activeLayerId, 0.7);
  });

  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      redo: current.history.redoStack.length,
      undo: current.history.undoStack.length,
    };
  });
  expect(state.undo).toBe(2);
  expect(state.redo).toBe(0);
  browserErrors.assertClean();
});

test('stops a queued provider proposal before it can commit local work', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let releaseProposal: (() => void) | null = null;
  let markProposalReceived: (() => void) | null = null;
  const proposalReceived = new Promise<void>((resolve) => {
    markProposalReceived = resolve;
  });
  const requestCount = await installReadyCompanion(page, async () => {
    markProposalReceived?.();
    await new Promise<void>((resolve) => {
      releaseProposal = resolve;
    });
    return {
      args: {
        action: 'add',
        op: 'brightness-contrast',
        params: { contrast: 0.2 },
        target: 'document',
      },
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
    };
  });
  await openAgentRun(page, 'Agent Run stop-before-commit proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await proposalReceived;
  // The transport is still pending, so no conversation card nor local edit
  // exists for Stop to approve.
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);
  await workspace.getByRole('button', { name: 'Stop' }).click();
  (releaseProposal as (() => void) | null)?.();

  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  expect(requestCount()).toBe(1);
  const history = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().history.undoStack.length;
  });
  expect(history).toBe(0);
  browserErrors.assertClean();
});

test('clears stale authority when the document changes during provider transport', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let releaseProposal: (() => void) | null = null;
  let markProposalReceived: (() => void) | null = null;
  const proposalReceived = new Promise<void>((resolve) => {
    markProposalReceived = resolve;
  });
  const requestCount = await installReadyCompanion(page, async () => {
    markProposalReceived?.();
    await new Promise<void>((resolve) => {
      releaseProposal = resolve;
    });
    return {
      args: {
        action: 'add',
        op: 'brightness-contrast',
        params: { contrast: 0.2 },
        target: 'document',
      },
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
    };
  });
  await openAgentRun(page, 'Agent Run provider document-switch proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await proposalReceived;

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  (releaseProposal as (() => void) | null)?.();
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ revision: 1, undo: 0 });
  browserErrors.assertClean();
});

test('removes an exact proposal when the document changes during local review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run proposal document-switch proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(conversation).toHaveCount(0);
  await expect(
    workspace.getByRole('region', { name: 'Exact proposal review details' }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ revision: 1, undo: 0 });
  browserErrors.assertClean();
});

test('aborts a queued local mutation when the exact document object changes', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run queued document-switch proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });

  await page.evaluate(() => {
    const scope = window as Window & {
      agentRunTestLockHeld?: boolean;
      releaseAgentRunTestLock?: () => void;
    };
    void navigator.locks.request(
      'gimpshop-automation-execution',
      { mode: 'exclusive' },
      async () => {
        scope.agentRunTestLockHeld = true;
        await new Promise<void>((resolve) => {
          scope.releaseAgentRunTestLock = resolve;
        });
      },
    );
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          (window as Window & { agentRunTestLockHeld?: boolean })
            .agentRunTestLockHeld,
        ),
      ),
    )
    .toBe(true);

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);

  await page.evaluate(() => {
    (
      window as Window & { releaseAgentRunTestLock?: () => void }
    ).releaseAgentRunTestLock?.();
  });
  await expectFreshPreviewRecapture(workspace);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      effects: current.document?.layers.flatMap((layer) => layer.effects)
        .length,
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ effects: 0, revision: 1, undo: 0 });
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('keeps a mutating proposal inert until one approval and makes Revise require fresh evidence', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run revise freshness proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const beforeReview = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
    };
  });
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(conversation).toBeVisible();
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
  await conversation.getByRole('button', { name: 'Start Over' }).click();
  await expect(conversation).toHaveCount(0);
  const afterRevise = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
    };
  });
  expect(afterRevise).toEqual(beforeReview);
  // Revise removes the transient proposal and its reviewed segment, but keeps
  // the editable goal draft so the operator can refine it. The main run button
  // may itself use an “Approve …” label, so scope this assertion to the
  // disappeared proposal card rather than a broad accessible-name match.
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('textbox', { name: 'Agent Run goal' }),
  ).toHaveValue(
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
  );
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('keeps an in-flight post-commit capture as an exact local-only Stop review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run stopped post-commit preview proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await page.evaluate(() => {
    const original = OffscreenCanvas.prototype.convertToBlob;
    // ADR 0033 multi-part capture can encode more than one PNG per review
    // (current + pre-edit + diff parts), so hold and release EVERY pending
    // encode — a single-slot release would strand the later encodes and the
    // local-only Stop review would never finish assembling.
    const releases: Array<() => void> = [];
    OffscreenCanvas.prototype.convertToBlob = function holdPostCommitEncode(
      options?: ImageEncodeOptions,
    ): Promise<Blob> {
      const encoded = original.call(this, options);
      if (options?.type !== 'image/png') return encoded;
      return new Promise<Blob>((resolve, reject) => {
        releases.push(() => void encoded.then(resolve, reject));
        (
          window as Window & { postCommitEncodeStarted?: boolean }
        ).postCommitEncodeStarted = true;
      });
    };
    (
      window as Window & { releasePostCommitEncode?: () => void }
    ).releasePostCommitEncode = () => {
      // Restore the original first: a release can trigger follow-up captures,
      // and those must encode normally rather than re-arm the hold.
      OffscreenCanvas.prototype.convertToBlob = original;
      for (const release of releases.splice(0)) release();
    };
  });
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          (window as Window & { postCommitEncodeStarted?: boolean })
            .postCommitEncodeStarted,
        ),
      ),
    )
    .toBe(true);
  await workspace.getByRole('button', { name: 'Stop' }).click();
  await page.evaluate(() =>
    (
      window as Window & { releasePostCommitEncode?: () => void }
    ).releasePostCommitEncode?.(),
  );
  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  await expect(workspace).toContainText('Local-only final review');
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      effects: current.document?.layers.flatMap((layer) => layer.effects)
        .length,
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ effects: 1, revision: 2, undo: 1 });
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toContainText('visual-observation · revision 2 → 2 · review-required');
  await workspace.getByRole('button', { name: 'Clear Run & Receipts' }).click();
  await expect(workspace).toContainText('Run cleared.');
  await expect(
    workspace.getByRole('region', { name: 'Agent Run Conversation' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Before local edit' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'After local edit' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: 'Keep Result' }),
  ).toHaveCount(0);
  await expect(workspace.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  // The cleared run holds no lease: a step list can be opened again.
  await expect(
    workspace.locator('[data-agent-intake-affordance="steps"]'),
  ).toBeEnabled();
  browserErrors.assertClean();
});

test('runs a reversible edit through fresh consent and verifies it with a new exact preview', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: {
          layer: targetHandle,
          opacityBps: 4200,
        },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 2)
      return { kind: 'visual-check', reasonCode: 'verify-result' };
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Agent Run browser proof', 'compact-raster');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const localLayerPreflight = await page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const observationModule =
      await import('/src/lib/automation/agent/review/agentObservation.ts');
    const policyModule =
      await import('/src/lib/automation/agent/agentExecutionPolicy.ts');
    const protocolModule =
      await import('/src/lib/automation/agent/agentRunProtocol.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const api = (
      window as AgentAutomationWindow & {
        gimpshopAutomation?: AgentAutomationWindow['gimpshopAutomation'] & {
          getStatus: () => Record<string, unknown>;
        };
      }
    ).gimpshopAutomation;
    if (!document || !api) throw new Error('Agent Run preflight unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    const activeHandle = graph?.activeHandle ?? null;
    const status = api.getStatus() as never;
    const observation = await observationModule.buildAgentObservationV1(
      status,
      [],
      undefined,
      graph,
    );
    const call = {
      arguments: { layer: activeHandle, opacityBps: 4200 },
      name: 'gimpshop.set_layer_properties',
    };
    return {
      activeHandle,
      commandDescriptors: (
        observation.summary as typeof observation.summary & {
          readonly commands?: undefined;
        }
      ).commands,
      observationParses:
        protocolModule.parseAgentObservationV1(observation) !== null,
      policy: policyModule.classifyAgentExecutionCall(call, {
        activeLayerHandle: activeHandle,
        basedOnStatus: status,
        goal: 'Set the active layer opacity to 42%.\nPreserve the overall tone.',
        status,
      }),
    };
  });
  expect(localLayerPreflight).toMatchObject({
    activeHandle: expect.stringMatching(/^layer-/),
    observationParses: true,
    policy: {
      code: 'allowed_reversible_recipe',
      disposition: 'reversible-recipe-auto-executable',
    },
  });
  targetHandle = localLayerPreflight.activeHandle!;
  const settingsSummary = workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary');
  await settingsSummary.click();
  await expect(
    workspace.getByRole('button', { name: 'Recheck Connection' }),
  ).toBeVisible();
  await settingsSummary.click();
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Set the active layer opacity to 42%.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await consent.check();
  await goal.fill(
    'Set the active layer opacity to 42%.\nPreserve the overall tone.',
  );
  await expect(consent).toHaveCount(0);
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const refreshedConsent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await expect(refreshedConsent).not.toBeChecked();
  await refreshedConsent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText(
    AGENT_LAYER_PROPERTIES_MUTATION_DETAIL_COPY,
  );
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(3);
  browserErrors.assertClean();
});

test('routes a multiline spatial goal into the exact human-owned local review without a Gemini turn', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.unroute('**' + STATUS_PATH);
  await page.route('**' + STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ready: false, reason: 'unavailable' }),
      status: 200,
    });
  });
  await openAgentRun(page, 'Spatial handoff browser proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Remove all red logos or text from the background.\nPreserve the subject.',
    );
  /*
    OAS M4c (ruling 5b) — a spatial goal offers no provider transfer, no exact
    preview and no consent, and no separate "Continue in Local Region Review"
    affordance either: the region review is M2's pause, opened in place by the
    intake's Mark. Cancelling it leaves the intake exactly where it was.
  */
  await expect(
    workspace.getByRole('heading', { name: 'Continue in Local Region Review' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByText('Google Gemini Transfer', { exact: true }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('checkbox', {
      name: AGENT_CONSENT,
    }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);

  const mark = workspace.getByRole('button', { name: AGENT_INTAKE_MARK_COPY, exact: true });
  await mark.click();
  const dialog = page.getByRole('region', { name: 'Local Region Treatment' });
  await expect(dialog).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close Local Treatment' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(workspace).toBeVisible();
  await expect(mark).toHaveAccessibleName(AGENT_INTAKE_MARK_COPY);
  await expect(workspace.locator('[data-agent-run-stage="paused"]')).toHaveCount(0);
  await expect(
    workspace.getByRole('textbox', { name: 'Agent Run goal' }),
  ).toHaveValue(
    'Remove all red logos or text from the background.\nPreserve the subject.',
  );
  expect(requestCount()).toBe(0);

  await mark.click();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: 'Local Region Treatment' }),
  ).toBeVisible();
  await expect(dialog).toContainText('Target 1 of 1');
  await dialog.getByRole('button', { name: 'Load Source Locally' }).click();
  await dialog
    .getByText('Help Me Locate Regions With Gemini…', { exact: true })
    .click();
  await expect(
    dialog.getByRole('heading', { name: 'Optional Region Suggestions' }),
  ).toBeVisible();
  await expect(dialog.getByLabel('What should be located?')).toHaveValue(
    'Remove all red logos or text from the background.\nPreserve the subject.',
  );
  await expect(dialog).toContainText('Carried from your reviewed local goal.');
  await expect(
    dialog.getByRole('button', { name: 'Prepare Suggestion Preview' }),
  ).toBeVisible();
  browserErrors.assertClean();
});

test('pauses after the first confirmed mutation instead of dispatching an unreviewed follow-on action', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { layer: targetHandle, opacityBps: 4200 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 2) {
      return {
        args: { layer: targetHandle, visible: false },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    return {
      args: {},
      kind: 'tool-call',
      tool: 'gimpshop.get_status',
    };
  });
  await openAgentRun(page, 'Final turn review proof', 'compact-raster');

  targetHandle = await page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    if (!document) throw new Error('Agent Run preflight unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active Agent layer handle unavailable.');
    return graph.activeHandle;
  });

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 42%, then hide the active layer.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace
    .getByRole('checkbox', {
      name: AGENT_CONSENT,
    })
    .check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  expect(requestCount()).toBe(1);
  const activeLayer = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const layer = document?.layers.find(
      (candidate) => candidate.id === document.activeLayerId,
    );
    return layer ? { opacity: layer.opacity, visible: layer.visible } : null;
  });
  expect(activeLayer).toEqual({ opacity: 0.42, visible: true });
  browserErrors.assertClean();
});

test('pauses before a turn-eight visual check after a confirmed mutation', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  // Serial turn gate: identical instant read proposals swap the conversation
  // card in place with no unmount gap, which makes the one-use "Approve
  // disappears" contract unobservable. Holding every follow-on response until
  // the test releases it re-opens that observable gap — the release is a real
  // signal the test controls, never a timer.
  let releaseHeldTurn: (() => void) | null = null;
  const requestCount = await installReadyCompanion(page, async (turn) => {
    if (turn >= 2) {
      await new Promise<void>((resolve) => {
        releaseHeldTurn = resolve;
      });
    }
    if (turn === 7) {
      return {
        args: { layer: targetHandle, opacityBps: 4200 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 8)
      return { kind: 'visual-check', reasonCode: 'verify-result' };
    return { args: {}, kind: 'tool-call', tool: 'gimpshop.get_status' };
  });
  const releaseNextHeldTurn = async (): Promise<void> => {
    await expect.poll(() => releaseHeldTurn !== null).toBe(true);
    const release = releaseHeldTurn;
    releaseHeldTurn = null;
    release?.();
  };
  await openAgentRun(page, 'Turn eight finish review proof', 'compact-raster');
  targetHandle = await page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    if (!document) throw new Error('Agent Run preflight unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active Agent layer handle unavailable.');
    return graph.activeHandle;
  });
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 42%.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace
    .getByRole('checkbox', {
      name: AGENT_CONSENT,
    })
    .check();
  await primaryAgentAction(workspace).click();
  // Approving each held turn: the follow-on dispatch parks at the gate, so
  // the Approve control genuinely unmounts between reviews and the helper's
  // one-use contract holds for every turn, reads and mutation alike.
  await approvePendingAgentProposal(page, workspace);
  for (let turn = 2; turn <= 7; turn += 1) {
    await releaseNextHeldTurn();
    await approvePendingAgentProposal(page, workspace);
  }

  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(requestCount()).toBe(7);
  browserErrors.assertClean();
});

test('runs a whole-image denoise recipe with a witnessed local edit and fresh visual consent', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    if (turn === 2)
      return { kind: 'visual-check', reasonCode: 'verify-result' };
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Denoise Agent proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(3);
  browserErrors.assertClean();
});

test('creates a fresh consent checkpoint immediately after the first local mutation', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1 || turn === 2) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Repeated denoise checkpoint proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  // The workspace's WATCH line carries one live status at a time, and this is
  // the one spec that deliberately waits for an *asynchronous* Jobs checkpoint
  // whose own status supersedes it. The requirement itself is proven twice
  // over: verbatim in the ledger's durable timeline here, and structurally by
  // the paused stage plus the unchecked consent checkbox asserted below.
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.locator(
      '[data-agent-run-status-code="proposal-execution-failed"]',
    ),
  ).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  // Let the successful asynchronous Jobs checkpoint settle. Its redacted
  // projection must never consume the in-tab raw handoff receipt.
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );
  const receiptHandoff = ledger.getByRole('region', {
    name: 'Run receipt handoff',
  });
  const fullJournal = ledger.getByRole('list', {
    name: 'Full bounded Agent Run journal',
  });
  const receiptBeforeCheckpointIdle = await receiptHandoff.textContent();
  const journalBeforeCheckpointIdle = await fullJournal.textContent();
  expect(receiptBeforeCheckpointIdle).toContain('journal entries');
  expect(journalBeforeCheckpointIdle).toContain('revision 1 → 2');
  // The "The recovery checkpoint in Jobs now covers…" assertion above is the signal
  // that the asynchronous checkpoint write completed. What remains to prove is
  // a negative — that no later commit swaps the raw in-tab receipt for the
  // redacted projection — so sample it across real animation frames instead of
  // sleeping, and fail on the first divergent frame.
  await expectStableAcrossFrames(
    page,
    async () => ({
      journal: await fullJournal.textContent(),
      receipt: await receiptHandoff.textContent(),
    }),
    {
      message:
        'The redacted checkpoint projection consumed the in-tab raw handoff receipt or journal.',
    },
  );
  await expect(receiptHandoff).toHaveText(receiptBeforeCheckpointIdle ?? '');
  await expect(fullJournal).toHaveText(journalBeforeCheckpointIdle ?? '');
  const undoCountBeforeReview = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().history.undoStack.length;
  });
  expect(undoCountBeforeReview).toBe(1);
  expect(requestCount()).toBe(1);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(
    ledger.getByRole('region', { name: 'Run receipt handoff' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('region', { name: 'Agent Run Conversation' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Before local edit' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'After local edit' }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('sends exactly one numeric checkpoint diff after native commit and fresh consent', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (turn, request) => {
    requests.push(request);
    if (turn === 1) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Agent Run checkpoint diff payload proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(2);
  expect(requests[1]?.journal).toHaveLength(2);
  expect(requests[1]?.journal).toEqual([
    expect.objectContaining({
      kind: 'execution',
      outcome: 'ok',
      sideEffect: 'mutation',
      tool: 'gimpshop.apply_recipe',
    }),
    expect.objectContaining({
      kind: 'validation',
      outcome: 'ok',
      sideEffect: 'visual-observation',
      tool: 'gimpshop.apply_recipe',
    }),
  ]);
  expect(JSON.stringify(requests[1]?.journal)).not.toContain('settlement');
  expect(JSON.stringify(requests[1]?.journal)).not.toContain('receiptDigest');
  expect(requests[1]?.checkpointDiffResults).toHaveLength(1);
  const checkpoint = requests[1]?.checkpointDiffResults?.[0];
  expect(checkpoint?.actionId).toBe('checkpoint-2');
  expect(checkpoint?.result.algorithm).toBe('srgb8-rgba-absolute-v1');
  expect(checkpoint?.result.scope).toBe('document');
  expect(checkpoint?.result.revision).toBe(2);
  expect(checkpoint?.result.metrics).toEqual({
    'changed-pixel-coverage': expect.any(Number),
    'mean-absolute-rgba-delta': expect.any(Number),
    'max-absolute-rgba-delta': expect.any(Number),
    // IMP43 (ADR 0034 program, perception lane): checkpoint diffs also carry
    // CIEDE2000 mean/p95 delta-E as bounded basis-point integers.
    'mean-delta-e': expect.any(Number),
    'p95-delta-e': expect.any(Number),
  });
  expect(JSON.stringify(checkpoint)).not.toContain('pixels');
  expect(JSON.stringify(checkpoint)).not.toContain('data');
  browserErrors.assertClean();
});

test('prepares an exact local-only review when a provider turn fails after a confirmed edit', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(
    page,
    () => ({
      args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
      kind: 'tool-call',
      tool: 'gimpshop.apply_recipe',
    }),
    { failOnTurn: 2 },
  );
  await openAgentRun(page, 'Post-mutation provider failure proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );
  await consent.check();
  await workspace.getByRole('button', { name: 'Review & Continue' }).click();
  await expect(workspace).toContainText(
    AGENT_RUN_LOCAL_FINAL_REVIEW_COPY,
  );
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-status-code="invalid-response"]'),
  ).toBeVisible();
  await expect(consent).toHaveCount(0);
  expect(requestCount()).toBe(2);
  browserErrors.assertClean();
});

for (const terminal of [
  {
    name: 'no-safe-action finish',
    proposal: { kind: 'finish', outcomeCode: 'no-safe-action' },
    finalCopy: 'Gemini found no safe next action.',
  },
  {
    name: 'capability gap',
    proposal: { kind: 'capability-gap', reasonCode: 'unsupported-command' },
    finalCopy:
      CAPABILITY_GAP_COPY['unsupported-command'],
    statusCodePrefix: 'capability-gap-',
  },
] as const) {
  test(`requires exact post-mutation evidence before ${terminal.name}`, async ({
    page,
  }) => {
    const browserErrors = collectBrowserErrors(page);
    const requestCount = await installReadyCompanion(page, (turn) => {
      if (turn === 1) {
        return {
          args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
          kind: 'tool-call',
          tool: 'gimpshop.apply_recipe',
        };
      }
      return terminal.proposal;
    });
    await openAgentRun(page, `Post-mutation ${terminal.name} proof`);
    const workspace = page.getByRole('region', {
      exact: true,
      name: 'Interactive Agent Run',
    });
    const ledger = await openAgentRunLedger(page);
    const consent = workspace.getByRole('checkbox', {
      name: AGENT_CONSENT,
    });
    await workspace
      .getByRole('textbox', { name: 'Agent Run goal' })
      .fill('Reduce noise across the whole photo.');
    await workspace
      .getByRole('button', { name: 'Prepare Exact Preview' })
      .click();
    await consent.check();
    await primaryAgentAction(workspace).click();
    await approvePendingAgentProposal(page, workspace);

    await expect(ledger).toContainText(
      'Applied Denoise. Undo is available.',
    );
    await expect(ledger).toContainText(
      STATUS_COPY['visual-check-required'],
    );
    await expect(
      workspace.getByRole('button', { name: 'Review & Continue' }),
    ).toBeVisible();
    expect(requestCount()).toBe(1);

    await consent.check();
    await reviewAndApproveAgentProposal(page, workspace);
    const terminalStatus =
      'statusCodePrefix' in terminal
        ? workspace.locator(
            `[data-agent-run-status-code^="${terminal.statusCodePrefix}"]`,
          )
        : workspace;
    await expect(terminalStatus).toContainText(terminal.finalCopy);
    expect(requestCount()).toBe(2);
    browserErrors.assertClean();
  });
}

// ---------------------------------------------------------------------------
// IMP11 — legible Agent Runs (ADR 0009/0010) real-browser coverage.
// ---------------------------------------------------------------------------

const STREAM_INTENT_CHUNKS = [
  'Adding a gentle contrast ',
  'boost to the whole photo.',
] as const;
const STREAM_INTENT = STREAM_INTENT_CHUNKS.join('');

/** Deterministic pass: any observed non-null value lies inside [0, 10000]. */
const EXPECTATION_ALWAYS_PASS = JSON.stringify({
  version: 'agent-outcome-expectation-v1',
  scope: 'whole-image',
  assertions: [
    { metric: 'luminance-p50', comparator: 'within', rangeBp: [0, 10_000] },
  ],
});
/**
 * Deterministic fail: p01 <= p99 always, so no real luminance distribution
 * can put p01 above 5000 while p99 stays below it. (The grammar allows each
 * metric at most once, so the contradiction spans two distinct metrics.)
 */
const EXPECTATION_ALWAYS_FAIL = JSON.stringify({
  version: 'agent-outcome-expectation-v1',
  scope: 'whole-image',
  assertions: [
    { metric: 'luminance-p01', comparator: 'within', rangeBp: [5_001, 10_000] },
    { metric: 'luminance-p99', comparator: 'within', rangeBp: [0, 4_999] },
  ],
});

async function editorMutationState(page: Page): Promise<{
  effects: number;
  redo: number;
  revision: number | null;
  undo: number;
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      effects:
        state.document?.layers.flatMap((layer) => layer.effects).length ?? 0,
      redo: state.history.redoStack.length,
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
    };
  });
}

test('streams closed turn stages and a live labeled Agent says preview that finalizes on the proposal card', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  // The gated in-page NDJSON companion. Playwright's route.fulfill cannot
  // pace chunks, so the turn fetch is wrapped before page load: each stream
  // event is released explicitly from the test, which lets the suite assert
  // the on-screen stage copy progression instead of only the final state.
  await page.addInitScript(
    ({ chunks }) => {
      const scope = window as Window & {
        __agentStreamAccept?: string | null;
        __agentStreamReleased?: number;
        __agentStreamRequests?: number;
      };
      scope.__agentStreamAccept = null;
      scope.__agentStreamReleased = 0;
      scope.__agentStreamRequests = 0;
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof Request
              ? input.url
              : String(input);
        if (!url.includes('/__gimpshop/local-ai/agent/turn'))
          return originalFetch(input, init);
        scope.__agentStreamRequests = (scope.__agentStreamRequests ?? 0) + 1;
        scope.__agentStreamAccept = new Headers(init?.headers).get('accept');
        const request = JSON.parse(
          typeof init?.body === 'string' ? init.body : '{}',
        ) as {
          observation: { observationDigest: string };
          runId: string;
          turn: number;
        };
        const protocol = (await import(
          '/src/lib/automation/agent/agentRunProtocol.ts'
        )) as typeof import('@/lib/automation/agent/agentRunProtocol');
        const companion = (await import(
          '/src/lib/automation/provider/agentCompanion.ts'
        )) as typeof import('@/lib/automation/provider/agentCompanion');
        const parsedProposal = protocol.parseAgentProposalV1({
          args: {
            action: 'add',
            op: 'brightness-contrast',
            params: { contrast: 0.2 },
            target: 'document',
          },
          kind: 'tool-call',
          tool: 'gimpshop.add_adjustment',
        });
        if (!parsedProposal)
          throw new Error('Stream fixture proposal is invalid.');
        const intent = chunks.join('');
        const { actionDigest } =
          await companion.fingerprintAgentResponseCorrelationV2(
            parsedProposal,
            undefined,
            { expectation: null, intent },
          );
        const envelope = {
          actionDigest,
          actionId: 'browser-action-' + String(request.turn),
          basedOnObservationDigest: request.observation.observationDigest,
          intent,
          model: 'gemini-3.6-flash',
          profile: 'agentic-reasoning-v1',
          proposal: parsedProposal,
          runId: request.runId,
          turn: request.turn,
          version: 'agent-run-v1',
        };
        const events: Record<string, unknown>[] = [
          { kind: 'status', stage: 'preparing' },
          { kind: 'status', stage: 'request-sent' },
          { kind: 'status', stage: 'provider-response' },
          { kind: 'intent-delta', text: chunks[0] },
          { kind: 'intent-delta', text: chunks[1] },
          { kind: 'status', stage: 'validating' },
          { envelope, kind: 'proposal' },
          { kind: 'terminal', outcome: 'proposal' },
        ];
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            for (let index = 0; index < events.length; index += 1) {
              while ((scope.__agentStreamReleased ?? 0) < index + 1) {
                await new Promise((resolve) => setTimeout(resolve, 20));
              }
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({ seq: index + 1, ...events[index] }) + '\n',
                ),
              );
            }
            controller.close();
          },
        });
        return new Response(stream, {
          headers: { 'content-type': 'application/x-ndjson' },
          status: 200,
        });
      };
    },
    { chunks: STREAM_INTENT_CHUNKS },
  );
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Agent Run stream stage proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const release = (upTo: number) =>
    page.evaluate((released) => {
      (window as Window & { __agentStreamReleased?: number })
        .__agentStreamReleased = released;
    }, upTo);
  const streamStatus = workspace.locator('[data-agent-run-stream-stage]');

  // Closed stage enum → enum-driven local copy, in wire order.
  await release(1);
  await expect(streamStatus).toHaveAttribute(
    'data-agent-run-stream-stage',
    'preparing',
  );
  await expect(streamStatus).toContainText(
    'Preparing one bounded turn for Gemini…',
  );
  await release(2);
  await expect(streamStatus).toHaveAttribute(
    'data-agent-run-stream-stage',
    'request-sent',
  );
  await expect(streamStatus).toContainText('Request sent to Gemini…');

  // A partial intent renders live, only inside the labeled Agent says block.
  await release(4);
  const liveAside = workspace.locator('aside[aria-label="Agent says"]');
  await expect(liveAside).toContainText('Adding a gentle contrast');
  await expect(liveAside).not.toContainText('whole photo');

  await release(8);
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
  // The transient stream preview is gone; the digest-bound envelope intent is
  // the only narration left, inside the card's labeled block.
  await expect(streamStatus).toHaveCount(0);
  await expect(
    conversation.locator('aside[aria-label="Agent says"]'),
  ).toContainText(STREAM_INTENT);

  // Model narration never leaks outside an explicitly labeled Agent says
  // block — not into status copy, buttons, details, or receipts.
  const strayNarration = await page.evaluate((needle) => {
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    const offenders: string[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent ?? '';
      if (!text.includes(needle)) continue;
      if (!node.parentElement?.closest('[aria-label="Agent says"]'))
        offenders.push(text);
    }
    return offenders;
  }, 'gentle contrast');
  expect(strayNarration).toEqual([]);

  const wire = await page.evaluate(() => {
    const scope = window as Window & {
      __agentStreamAccept?: string | null;
      __agentStreamRequests?: number;
    };
    return {
      accept: scope.__agentStreamAccept ?? null,
      requests: scope.__agentStreamRequests ?? 0,
    };
  });
  expect(wire).toEqual({ accept: 'application/x-ndjson', requests: 1 });
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('rides rejected-proposal feedback on the next turn request and refuses feedback after a consent break', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const providerRequests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (_turn, request) => {
    providerRequests.push(request);
    return {
      args: {
        action: 'add',
        op: 'brightness-contrast',
        params: { contrast: 0.2 },
        target: 'document',
      },
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
    };
  });
  await openAgentRun(page, 'Agent Run feedback steering proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // Opened on quiet ground, before the run starts. The feedback-turn line below is
  // history, and the workspace WATCH region shows only the CURRENT status, so by the
  // time the next proposal arrives that sentence survives only in the portaled ledger.
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
  await expect(workspace).toContainText(
    `Turns 1/${AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns.toString()}`,
  );
  await expect(workspace.getByTestId('agent-run-budget-meter')).toContainText(
    'Edits 0/4',
  );
  expect(await workspace.textContent()).not.toMatch(/\$|\bprice\b|\bcost\b/iu);

  // Steering without teardown: typed feedback replaces this proposal with the
  // next ordinary provider turn instead of starting the run over.
  await conversation
    .getByRole('textbox', { name: 'Reject with feedback' })
    .fill('Prefer a subtler contrast change.');
  await conversation
    .getByRole('button', { name: 'Send Feedback & Continue' })
    .click();
  await expect(ledger).toContainText(
    STATUS_COPY['operator-feedback-turn'],
  );
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
  await expect(workspace).toContainText(
    `Turns 2/${AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns.toString()}`,
  );
  expect(requestCount()).toBe(2);
  expect(providerRequests[0]?.operatorFeedback).toBeUndefined();
  expect(providerRequests[1]?.turn).toBe(2);
  expect(providerRequests[1]?.operatorFeedback).toEqual({
    consentAcknowledged: true,
    text: 'Prefer a subtler contrast change.',
  });
  // The rejected proposal was discarded, never executed.
  expect(await editorMutationState(page)).toEqual({
    effects: 0,
    redo: 0,
    revision: 1,
    undo: 0,
  });

  // Consent break: every break of the reviewed segment (this one replaces the
  // exact document object) tears the proposal card down with its feedback
  // channel, so no further typed feedback can be classified or serialized.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(conversation).toHaveCount(0);
  await expect(
    workspace.getByRole('textbox', { name: 'Reject with feedback' }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  expect(requestCount()).toBe(2);
  expect(await editorMutationState(page)).toEqual({
    effects: 0,
    redo: 0,
    revision: 1,
    undo: 0,
  });
  browserErrors.assertClean();
});

for (const verdict of [
  {
    badgeCopy: 'Matched expectation',
    expectation: EXPECTATION_ALWAYS_PASS,
    name: 'pass',
  },
  {
    badgeCopy: AGENT_OUTCOME_FAIL_LABEL_COPY,
    expectation: EXPECTATION_ALWAYS_FAIL,
    name: 'fail',
  },
] as const) {
  test(`evaluates a proposal expectation to ${verdict.name} from local numeric evidence without auto-keeping or undoing`, async ({
    page,
  }) => {
    const browserErrors = collectBrowserErrors(page);
    let targetHandle = '';
    const requestCount = await installReadyCompanion(page, () => ({
      args: { layer: targetHandle, opacityBps: 4200 },
      expectation: verdict.expectation,
      intent: 'Soften the active layer slightly.',
      kind: 'tool-call',
      tool: 'gimpshop.set_layer_properties',
    }));
    // The compact raster has real pixel content, so whole-image luminance
    // percentiles resolve to numbers instead of reading as absent.
    await openAgentRun(page, `Expectation ${verdict.name} badge proof`, 'compact-raster');
    targetHandle = await activeAgentLayerHandle(page);
    const workspace = page.getByRole('region', {
      exact: true,
      name: 'Interactive Agent Run',
    });
    await workspace
      .getByRole('textbox', { name: 'Agent Run goal' })
      .fill('Set the active layer opacity to 42%.');
    await workspace
      .getByRole('button', { name: 'Prepare Exact Preview' })
      .click();
    await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
    await primaryAgentAction(workspace).click();

    // The compact closed-copy expectation line and the labeled narration ride
    // the proposal card before any approval.
    // IMP35 (slate 3.4) deliberate change: the line is attributed to the
    // agent ("Agent predicts:"), never spoken in the system's voice.
    await expect(workspace.getByTestId('agent-run-expectation')).toContainText(
      'Agent predicts: ',
    );
    await expect(
      workspace.locator('aside[aria-label="Agent says"]'),
    ).toContainText('Soften the active layer slightly.');
    await approvePendingAgentProposal(page, workspace);

    const badge = workspace.locator('[data-agent-outcome-verdict]');
    await expect(badge).toHaveAttribute(
      'data-agent-outcome-verdict',
      verdict.name,
    );
    await expect(badge).toContainText(verdict.badgeCopy);
    await expect(badge).toContainText(
      AGENT_OUTCOME_ADVISORY_COPY,
    );
    // Advisory only: the reviewed edit stays applied either way, and the
    // interactive-mode badge never auto-undoes.
    const applied = await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      const current = editor.useEditorStore.getState();
      const active = current.document?.layers.find(
        (layer) => layer.id === current.document?.activeLayerId,
      );
      return {
        opacity: active?.opacity ?? null,
        redo: current.history.redoStack.length,
        revision: current.document?.revision ?? null,
        undo: current.history.undoStack.length,
      };
    });
    expect(applied).toEqual({ opacity: 0.42, redo: 0, revision: 2, undo: 1 });
    await expect(
      workspace.getByTestId('agent-run-budget-meter'),
    ).toContainText(
      `Turn 1/${AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns.toString()}`,
    );
    await expect(
      workspace.getByTestId('agent-run-budget-meter'),
    ).toContainText('Edits 1/4');
    expect(await workspace.textContent()).not.toMatch(
      /\$|\bprice\b|\bcost\b/iu,
    );
    expect(requestCount()).toBe(1);
    browserErrors.assertClean();
  });
}

test('auto-undoes a milestone-deferred mutation whose expectation failed and surfaces the review card', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { layer: targetHandle, opacityBps: 4200 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 2) {
      // A second explicit layer-properties value in the same goal would fail
      // the exact-value proof for turn 1, so turn 2 hides the layer instead.
      return {
        args: { layer: targetHandle, visible: false },
        expectation: EXPECTATION_ALWAYS_FAIL,
        intent: 'Hide the layer to compare the result.',
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    throw new Error('The milestone assertion fixture permits two turns.');
  });
  // Two real rasters: the opaque base keeps whole-image luminance inspection
  // numeric, so the failed expectation reads `fail` rather than unverifiable.
  await openAgentRun(page, 'Milestone assertion auto-undo proof', 'compact-two-rasters');
  targetHandle = await activeAgentLayerHandle(page);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Set the active layer opacity to 42%, then hide the active layer.',
  );
  // The first mutation committed and paused for its exact result review.
  await expect(ledger).toContainText(
    AGENT_LAYER_PROPERTIES_MUTATION_DETAIL_COPY,
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(requestCount()).toBe(1);

  // ADR 0010: an explicit human gesture grants the layer-properties class for
  // this document and run, which makes Review At Milestones reachable.
  await workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary')
    .click();
  await workspace
    .getByRole('button', {
      name: 'Allow Layer Properties until milestone review',
    })
    .click();
  await workspace
    .getByRole('button', { name: 'Confirm allow Layer Properties' })
    .click();
  const milestoneRadio = workspace.getByRole('radio', {
    name: /Review At Milestones/u,
  });
  await expect(milestoneRadio).toBeEnabled();
  await milestoneRadio.check();
  await expect(milestoneRadio).toBeChecked();

  // The dial change revoked preview and consent; continue the same run with a
  // fresh reviewed segment.
  await workspace
    .getByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview/u })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await workspace.getByRole('button', { name: 'Review & Continue' }).click();

  // The allowlisted turn-2 mutation executes without an Approve pause and its
  // failed expectation forces the checked Undo path instead of a silent
  // milestone batch. ADR 0026: the automatic revert-and-re-attempt path lives
  // exactly here (review already deferred to a milestone), so the deferred
  // edit is proven undone, its authority unit is refunded, and the run stays
  // OPEN for a re-attempt under fresh preview + consent — it no longer closes
  // as it did before the repair loop shipped.
  await expect(workspace).toContainText(
    STATUS_COPY['repair-attempt-reverted'],
  );
  // The repair pause surfaces the measured miss itself: per-metric shortfall
  // in plain percent, with the basis-point telemetry behind the collapsed
  // Measurement details disclosure — not a silent milestone batch, and not
  // the result-review verdict badge (that card belongs to the operator-owned
  // Keep/Undo flow, which the automatic milestone path replaced here).
  await expect(workspace).toContainText(
    /short of the expected change|past the expected change/,
  );
  await expect(
    workspace.getByText('Measurement details', { exact: true }),
  ).toBeVisible();
  await expect(
    workspace.getByRole('region', { name: 'Milestone review' }),
  ).toHaveCount(0);
  // Open for repair, waiting on the operator — not stopped.
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(requestCount()).toBe(2);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    const active = current.document?.layers.find(
      (layer) => layer.id === current.document?.activeLayerId,
    );
    return {
      opacity: active?.opacity ?? null,
      redo: current.history.redoStack.length,
      revision: current.document?.revision ?? null,
      undo: current.history.undoStack.length,
      visible: active?.visible ?? null,
    };
  });
  expect(state).toEqual({
    opacity: 0.42,
    redo: 1,
    revision: 2,
    undo: 1,
    visible: true,
  });
  browserErrors.assertClean();
});

// Real-browser Preview/Compare Options exercise the disposable branch for
// real: the proposal-preview coordinator runs the checked executor inside
// editorStore.withRevertedDocumentState, whose transient branch commit
// publishes a *different* document object to the store. The workspace's
// document-identity watcher must read that publication as the transient
// branch (the store's automationDocumentIsolationActive flag), not as an
// operator document switch, and still re-check identity fail-closed once the
// branch settles. The jsdom suite cannot cover this because its mocked
// withRevertedDocumentState never touches the store.
test('previews an uncommitted proposal capture and stages one exact local option', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    expectation: EXPECTATION_ALWAYS_PASS,
    intent: 'Boost the overall contrast slightly.',
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run uncommitted preview proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const approve = conversation.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeVisible();
  const proposalActionId = expectedCompanionProposalActionId(page);
  await expect(approve).toHaveAttribute(
    'data-agent-proposal-action-id',
    proposalActionId,
  );
  const previewSection = workspace.getByRole('region', {
    name: 'Local proposal preview',
  });
  await expect(
    previewSection.getByRole('button', { name: 'Preview' }),
  ).toBeVisible();
  await expect(
    previewSection.getByRole('button', { name: 'Compare Options' }),
  ).toBeVisible();
  const before = await editorMutationState(page);
  expect(before).toEqual({ effects: 0, redo: 0, revision: 1, undo: 0 });

  // The preview renders inside a disposable Canvas branch: the capture shows
  // without any committed revision, history entry, or effect.
  await previewSection.getByRole('button', { name: 'Preview' }).click();
  await expect(
    workspace.getByRole('img', {
      name: AGENT_PROPOSAL_PREVIEW_ALT_COPY,
    }),
  ).toBeVisible();
  expect(await editorMutationState(page)).toEqual(before);

  await previewSection
    .getByRole('button', { name: 'Compare Options' })
    .click();
  const optionsHeading = workspace.getByRole('heading', {
    name: 'Compare Options',
  });
  await expect(optionsHeading).toBeVisible();
  const optionSheet = optionsHeading.locator('..');
  await expect(optionSheet.getByRole('img')).toHaveCount(1);
  await expect(
    workspace.getByRole('radio', { name: 'Subtle, Contrast 0.1' }),
  ).toBeVisible();
  const proposed = workspace.getByRole('radio', {
    name: 'Proposed, Contrast 0.2',
  });
  await expect(proposed).toBeChecked();
  await expect(proposed).toBeFocused();
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toHaveCount(0);
  expect(await editorMutationState(page)).toEqual(before);

  // Escape works from the autofocused radio (an input that the global typing
  // shortcut guard intentionally ignores) and restores the originating
  // control's focus without consuming an option.
  await page.keyboard.press('Escape');
  await expect(optionsHeading).toHaveCount(0);
  await expect(
    previewSection.getByRole('button', { name: 'Compare Options' }),
  ).toBeFocused();
  expect(await editorMutationState(page)).toEqual(before);

  // The visible Back path provides the same no-op focus handoff.
  await previewSection.getByRole('button', { name: 'Compare Options' }).click();
  await expect(optionsHeading).toBeVisible();
  await optionSheet.getByRole('button', { name: 'Back to Proposal' }).click();
  await expect(
    previewSection.getByRole('button', { name: 'Compare Options' }),
  ).toBeFocused();
  expect(await editorMutationState(page)).toEqual(before);

  // Mounted phone-width proof: the decision surface remains contained, every
  // option/action target stays at least 44px high, and the one-hero layout is
  // still operable after the responsive workspace switches presentation.
  await page.setViewportSize({ width: 390, height: 844 });
  await previewSection.getByRole('button', { name: 'Compare Options' }).click();
  await expect(optionsHeading).toBeVisible();
  await expect(optionSheet.getByRole('img')).toHaveCount(1);

  // The outer narrow workspace is a modal, but it remains the keymap's owning
  // surface. Escape dismisses only this inline comparison and keeps the live
  // Agent workspace open; the parent sheet must not open its discard-run path.
  await page.keyboard.press('Escape');
  await expect(optionsHeading).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toBeVisible();
  await expect(
    previewSection.getByRole('button', { name: 'Compare Options' }),
  ).toBeFocused();
  await previewSection.getByRole('button', { name: 'Compare Options' }).click();
  await expect(optionsHeading).toBeVisible();

  for (const target of [
    optionSheet.locator('label[data-agent-proposal-option="subtle"]'),
    optionSheet.locator('label[data-agent-proposal-option="proposed"]'),
    optionSheet.locator('label[data-agent-proposal-option="strong"]'),
    optionSheet.getByRole('button', { name: /^Use Proposed/ }),
    optionSheet.getByRole('button', { name: 'Back to Proposal' }),
  ]) {
    const box = await target.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  for (const surface of [workspace, optionSheet]) {
    const dimensions = await surface.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  }
  const strongVariant = workspace.getByRole('radio', {
    name: 'Strong, Contrast 0.3',
  });
  await strongVariant.check();
  await workspace
    .getByRole('button', { name: /^Use Strong · Contrast 0\.3/ })
    .click();

  // Selection swaps the pending review card to the exact variant proposal. It
  // is still the same consent object, so the original proposal action id stays
  // bound while the model's expectation is dropped.
  await expect(workspace).toContainText(
    PROPOSAL_PREVIEW_COPY['variant-selected'],
  );
  await expect(
    workspace.getByRole('region', { name: 'Exact proposal review details' }),
  ).toContainText('0.3');
  await expect(workspace.getByTestId('agent-run-expectation')).toHaveCount(0);
  await expect(conversation.getByRole('button', { name: 'Approve' })).toHaveAttribute(
    'data-agent-proposal-action-id',
    proposalActionId,
  );
  expect(await editorMutationState(page)).toEqual(before);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('reviews a committed result through the visual comparator with wipe and heatmap modes', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Agent Run diff comparator proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
  // A photo-action recipe is not a previewable family: no Preview affordance.
  await expect(
    workspace.getByRole('region', { name: 'Local proposal preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { exact: true, name: 'Preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { exact: true, name: 'Compare Options' }),
  ).toHaveCount(0);
  await approvePendingAgentProposal(page, workspace);

  // The result review renders the interactive comparator with the exact
  // contract alt texts instead of a static two-up.
  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await expect(
    conversation.getByRole('img', { name: 'Before local edit' }),
  ).toBeVisible();
  await expect(
    conversation.getByRole('img', { name: 'After local edit' }),
  ).toBeVisible();
  const modeGroup = conversation.getByRole('group', {
    name: 'Comparison mode',
  });
  await expect(
    modeGroup.getByRole('button', { name: 'Side-by-side' }),
  ).toHaveAttribute('aria-pressed', 'true');

  // Wipe mode presents the slider divider; its aria contract and real
  // arrow-key stepping are proven by the dedicated wipe spec below.
  await modeGroup.getByRole('button', { name: 'Wipe' }).click();
  await expect(
    conversation.getByRole('slider', { name: 'Wipe divider position' }),
  ).toBeVisible();

  // The checkpoint capture→diff cycle produced a heatmap raster locally.
  const heatmapMode = modeGroup.getByRole('button', { name: 'Heatmap' });
  await expect(heatmapMode).toBeEnabled();
  await heatmapMode.click();
  await expect(heatmapMode).toHaveAttribute('aria-pressed', 'true');
  await expect(
    conversation.getByRole('img', { name: 'Change heatmap' }),
  ).toBeVisible();
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('steps the wipe divider comparator with real arrow keys', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Agent Run keyboard wipe proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Reduce noise across the whole photo.',
  );
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await conversation
    .getByRole('group', { name: 'Comparison mode' })
    .getByRole('button', { name: 'Wipe' })
    .click();
  const divider = conversation.getByRole('slider', {
    name: 'Wipe divider position',
  });
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '52');
  await divider.press('Shift+ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '62');
  await divider.press('Home');
  await expect(divider).toHaveAttribute('aria-valuenow', '0');
  await divider.press('End');
  await expect(divider).toHaveAttribute('aria-valuenow', '100');
  // The keystrokes drove the comparator only: no layer nudge, no new
  // history entry, and the run's single reviewed mutation is untouched.
  expect(
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      return editor.useEditorStore.getState().history.undoStack.length;
    }),
  ).toBe(1);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('stores a terminal run in history, drafts Use as New Goal without starting anything, and deletes it', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  // History persists only runs whose redacted receipt carries journal or
  // inspection evidence, so this run performs one numeric read first.
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { metrics: ['contrast'], scope: 'document' },
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Agent Run history proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const storedGoal =
    'Inspect the overall image contrast before deciding whether any adjustment is needed.';
  await prepareAndRunProviderGoal(page, workspace, storedGoal);
  await approvePendingAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(2);

  // The terminal run landed in the local-only IndexedDB ledger. The panel
  // snapshots its list on mount (before this run ended), so refresh it.
  await ledger
    .getByTestId('agent-run-history')
    .locator(':scope > summary')
    .click();
  const historyPanel = ledger.getByRole('region', {
    name: 'Agent Run History',
  });
  const storedRuns = historyPanel.getByRole('list', {
    name: 'Stored Agent Runs',
  });
  const storedRow = storedRuns.getByRole('button').first();
  await expect
    .poll(async () => {
      if ((await storedRuns.count()) > 0) return storedRuns.count();
      await historyPanel.getByRole('button', { name: 'Refresh' }).click();
      return storedRuns.count();
    })
    .toBeGreaterThan(0);
  await expect(storedRow).toBeVisible();
  await expect(storedRow).toContainText('Completed');
  await expect(storedRow).toContainText('Inspect the overall image contrast');

  await storedRow.click();
  await expect(ledger).toContainText(
    'Your goal (stored on this device only)',
  );

  // Use as New Goal drafts the textarea and nothing else: no dispatch, no
  // consent, no run.
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Draft placeholder goal.');
  await ledger.getByRole('button', { name: 'Use as New Goal' }).click();
  await expect(goal).toHaveValue(storedGoal);
  await expect(goal).toBeFocused();
  await expect(
    workspace.getByTestId('agent-run-interactive-s-consent'),
  ).toHaveCount(0);
  expect(requestCount()).toBe(2);

  // Delete is confirmed, real, and leaves the calm empty state.
  await ledger.getByRole('button', { name: 'Delete Stored Run' }).click();
  await page.getByRole('button', { name: 'Delete Run' }).click();
  await expect(ledger).toContainText(
    'Deleted the stored run, including its goal text.',
  );
  await expect(ledger).toContainText(
    'No stored runs yet. Finished Agent Runs are kept here, on this device, for later review.',
  );
  await expect(storedRuns).toHaveCount(0);
  expect(requestCount()).toBe(2);
  browserErrors.assertClean();
});

// IMP22-F found the response-admission path refusing every Color Range turn
// (the parser's canonical output exceeded its own key cap); the checkpoint
// fixed the cap and added a wire-idempotency guard. Two more policy facts
// shape this spec, and both are deliberate product behaviour, not bugs:
// numeric parameters must be named in the goal (a provider-invented
// threshold or contrast is refused), and a goal that mentions a mask is a
// spatial request, so masks and whole-image effects cannot share one goal —
// the composition runs as two narrow reviewed goals, which is the real UX.
test('runs Color Range, selection mask, then a whole-image effect across reviewed goals', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  expect(parseAgentProposalV1({
    args: { operation: 'color-range', reference: 'background', threshold: 24 },
    kind: 'tool-call',
    tool: 'gimpshop.manage_selection',
  })).not.toBeNull();
  let phase = 1;
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (phase === 1) {
      if (turn === 1) return {
        args: { operation: 'color-range', reference: 'background', threshold: 24 },
        kind: 'tool-call',
        tool: 'gimpshop.manage_selection',
      };
      if (turn === 2) return {
        args: { operation: 'add-mask-from-selection' },
        kind: 'tool-call',
        tool: 'gimpshop.manage_layer_mask',
      };
      return { kind: 'finish', outcomeCode: 'completed' };
    }
    if (phase === 2) {
      if (turn === 1) return {
        args: { operation: 'clear' },
        kind: 'tool-call',
        tool: 'gimpshop.manage_selection',
      };
      return { kind: 'finish', outcomeCode: 'completed' };
    }
    if (turn === 1) return {
      args: { action: 'add', op: 'brightness-contrast', params: { brightness: 0, contrast: 0.2 }, target: 'document' },
      kind: 'tool-call',
      tool: 'gimpshop.manage_effect',
    };
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Color Range mask adjustment proof');
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  const ledger = await openAgentRunLedger(page);
  const journal = ledger.getByRole('list', { name: 'Full bounded Agent Run journal' });

  // Goal 1 — the blank sample document is filled with the background color,
  // so a background-referenced Color Range yields real coverage for the mask.
  // ADR 0057 admits the ordinary, bounded noun phrase “the selection” while
  // keeping the explicit target-layer tail and every state/region gate.
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(
    'Select a color range from the background color with threshold 24, then add a mask from the selection to the active layer.',
  );
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect.poll(() => agentRunDocumentFacts(page)).toMatchObject({ selectionActive: true });

  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect.poll(() => agentRunDocumentFacts(page)).toMatchObject({ activeLayerHasMask: true });
  await expect(journal).toContainText('manage_selection');
  await expect(journal).toContainText('manage_layer_mask');

  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(3);

  // Goal 2 — the clear proof literally requires "clear/deselect the
  // selection" (agentExecutionPolicy), while any goal containing "selection"
  // alongside an effect is a spatial request. The two therefore cannot share
  // a goal: clearing is its own reviewed run.
  phase = 2;
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(
    'Clear the selection.',
  );
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect.poll(() => agentRunDocumentFacts(page)).toMatchObject({ selectionActive: false });

  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(5);

  // Goal 3 — with no selection and no selection language, the whole-image
  // effect is admissible; every registry parameter is named because the
  // policy binds each one to the goal.
  phase = 3;
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(
    'Add a brightness contrast effect to the whole image: brightness: 0, contrast = 0.2.',
  );
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect.poll(() => agentRunDocumentFacts(page)).toMatchObject({ effectTypes: expect.arrayContaining(['brightness-contrast']) });
  await expect(workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' })).toBeVisible();
  await expect(journal).toContainText('manage_effect');

  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(7);
  browserErrors.assertClean();
});

test('authors an adjustment layer, applies clarity-pop, and renders a closed refusal', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let phase: 'authoring' | 'look' = 'authoring';
  const requestCount = await installReadyCompanion(page, (turn, request) => {
    if (phase === 'authoring' && turn === 1) return {
      args: { action: 'add-adjustment-layer', op: 'brightness-contrast' },
      kind: 'tool-call',
      tool: 'gimpshop.manage_layer_stack',
    };
    if (phase === 'look' && turn === 1) return {
      args: { layer: request.observation.documentGraph?.activeHandle, presetId: 'clarity-pop' },
      kind: 'tool-call',
      tool: 'gimpshop.apply_portable_look',
    };
    return { kind: 'capability-gap', reasonCode: 'unsupported-command' };
  });
  await openAgentRun(page, 'Adjustment layer and clarity proof', true);
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  const before = await agentRunLayerStoreFacts(page);

  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(
    'Add a brightness contrast adjustment layer, then apply the clarity pop look to the active layer.',
  );
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  // Turn one must settle at a fresh, unchecked consent boundary. No second
  // request or mutation is authorized by the first proposal's approval.
  await expect(consent).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(workspace.getByRole('button', { name: 'Review & Continue' })).toBeDisabled();
  expect(requestCount()).toBe(1);
  const after = await agentRunLayerStoreFacts(page);
  const beforeLayerIds = new Set(before.layers.map((layer) => layer.id));
  const retainedLayers = after.layers.filter((layer) => beforeLayerIds.has(layer.id));
  const addedLayers = after.layers.filter((layer) => !beforeLayerIds.has(layer.id));
  expect(after.documentId).toBe(before.documentId);
  expect(after.revision).toBe((before.revision ?? 0) + 1);
  expect(after.undo).toBe(before.undo + 1);
  expect(after.redo).toBe(before.redo);
  expect(retainedLayers).toEqual(before.layers);
  expect(addedLayers).toEqual([
    {
      effects: ['brightness-contrast'],
      id: expect.any(String),
      name: 'Brightness-Contrast',
      type: 'adjustment',
    },
  ]);
  expect(addedLayers.flatMap((layer) => layer.effects)).not.toContain('clarity');
  expect(addedLayers.flatMap((layer) => layer.effects)).not.toContain('vibrance');
  await expect(consent).toBeVisible();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  // Native authoring selects the adjustment. Portable looks require an active
  // raster, so the fixture returns a closed refusal for this turn.
  await expect(workspace).toContainText(CAPABILITY_GAP_COPY['unsupported-command']!);
  await expect(workspace.locator('[data-agent-run-stage="finished"][data-agent-run-status-code="capability-gap-unsupported-command"]')).toBeVisible();
  await expect(ledger.getByRole('list', { name: 'Agent Run receipts' })
    .getByText(CAPABILITY_GAP_COPY['unsupported-command']!, { exact: true })).toBeVisible();
  expect(requestCount()).toBe(2);
  expect(await agentRunLayerStoreFacts(page)).toEqual(after);

  // Keep the look/refusal tail real: explicitly select an existing pixel raster,
  // then give this new run its own goal, exact preview, and consent.
  await closeAgentWorkspaceAndAssertAdjustmentLayer(page);
  const lookTarget = before.layers.find(layer => layer.name === 'Hero glass card')!;
  expect(lookTarget.type).toBe('raster');
  await page.locator(`[role="row"][data-layer-id="${lookTarget.id}"]`).click();
  await openLegacyAgentRunWorkspace(page);
  await openAgentRunLedger(page);
  phase = 'look';
  const beforeLook = await agentRunLayerStoreFacts(page);
  expect(beforeLook.activeLayerId).toBe(lookTarget.id);
  await prepareAndRunProviderGoal(page, workspace, 'Apply the clarity pop look to the active layer.');
  await expect(consent).toBeVisible();
  await expect(consent).not.toBeChecked();
  const afterLook = await agentRunLayerStoreFacts(page);
  expect(afterLook.revision).toBe((beforeLook.revision ?? 0) + 1);
  expect(afterLook.undo).toBe(beforeLook.undo + 1);
  expect(afterLook.redo).toBe(beforeLook.redo);
  expect(afterLook.layers.find(layer => layer.id === lookTarget.id)?.effects).toEqual([
    ...beforeLook.layers.find(layer => layer.id === lookTarget.id)!.effects,
    'clarity', 'vibrance',
  ]);
  await expect.poll(() => agentRunDocumentFacts(page)).toMatchObject({ effectTypes: expect.arrayContaining(['clarity', 'vibrance']) });
  await expect(workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' })).toBeVisible();

  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(CAPABILITY_GAP_COPY['unsupported-command']!);
  await expect(workspace.locator('[data-agent-run-stage="finished"][data-agent-run-status-code="capability-gap-unsupported-command"]')).toBeVisible();
  await expect(ledger.getByRole('list', { name: 'Agent Run receipts' })
    .getByText(CAPABILITY_GAP_COPY['unsupported-command']!, { exact: true })).toBeVisible();
  expect(requestCount()).toBe(4);
  expect(await agentRunLayerStoreFacts(page)).toEqual(afterLook);
  browserErrors.assertClean();
  await closeAgentWorkspaceAndAssertAdjustmentLayer(page);
  browserErrors.assertClean();
});


test('stops for an external edit during an action after accepting its own authoring commit', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let releaseResponse!: () => void;
  const heldResponse = new Promise<void>((resolve) => { releaseResponse = resolve; });
  const requestCount = await installReadyCompanion(page, async (turn) => {
    if (turn === 1) return {
      args: { action: 'add-adjustment-layer', op: 'brightness-contrast' },
      kind: 'tool-call',
      tool: 'gimpshop.manage_layer_stack',
    };
    // Keep the action in flight until the external-change fence has settled.
    // A late response or downstream stale-response guard cannot pass this test.
    await heldResponse;
    return { kind: 'capability-gap', reasonCode: 'unsupported-command' };
  });
  await openAgentRun(page, 'External edit after authoring proof', 'compact-raster');
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  const before = await agentRunLayerStoreFacts(page);
  try {
    await prepareAndRunProviderGoal(page, workspace,
      'Add a brightness contrast adjustment layer, then apply the clarity pop look to the active layer.');
    await expect(consent).toBeVisible();
    await expect(consent).not.toBeChecked();
    const committed = await agentRunLayerStoreFacts(page);
    expect(committed.revision).toBe((before.revision ?? 0) + 1);
    expect(committed.undo).toBe(before.undo + 1);
    expect(requestCount()).toBe(1);

    await consent.check();
    await workspace.getByRole('button', { name: 'Review & Continue' }).click();
    await expect.poll(requestCount).toBe(2);
    // A real native command outside Agent Run, not a provider proposal or an
    // injected status value. It adds its own revision and Undo entry.
    const external = await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      const before = useEditorStore.getState().document;
      if (!before?.activeLayerId) throw new Error('External edit target missing.');
      useEditorStore.getState().setLayerOpacity(before.activeLayerId, 0.42);
      const after = useEditorStore.getState().document;
      return { changedObject: after !== before, opacity: after?.layers.find(layer => layer.id === before.activeLayerId)?.opacity };
    });
    expect(external).toEqual({ changedObject: true, opacity: 0.42 });
    const after = await agentRunLayerStoreFacts(page);
    expect(after.documentId).toBe(committed.documentId);
    expect(after.revision).toBe((committed.revision ?? 0) + 1);
    expect(after.undo).toBe(committed.undo + 1);
    expect(after.redo).toBe(committed.redo);
    await expect(ledger.getByRole('list', { name: 'Agent Run receipts' })
      .getByText(STATUS_COPY['document-changed-during-action'], { exact: true })).toBeVisible();
    await expect(workspace.locator('[data-agent-run-stage="stopped"]')).toBeVisible();
    await expect(consent).toBeHidden();
    expect(requestCount()).toBe(2);
    expect(await agentRunLayerStoreFacts(page)).toEqual(after);
    browserErrors.assertClean();
  } finally {
    releaseResponse();
  }
});

/* -------------------------------------------------------------------------- *
 * IMP23 lane F — merged-plan browser contract
 * -------------------------------------------------------------------------- */

// The lexicon's R2 recipe is intentionally the fixed vignette treatment only.
const R2_BACKGROUND_GOAL = 'Select the background, mask it, and add a vignette.';
const NEGATED_BACKGROUND_GOAL =
  'Make a warm vintage look but do not touch the sky.';

async function waitForAgentRunQuietGround(
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  // The workspace keeps the preparatory stage while a goal is editable, so
  // button enablement is the truthful quiet-ground signal: a disabled primary
  // action is the one state in which a click could race capture or dispatch.
  await expect
    .poll(async () => {
      const primary = primaryAgentAction(workspace);
      return (await primary.count()) === 0 || (await primary.isEnabled());
    })
    .toBe(true);
}

async function chooseLocalPlanner(
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  const source = workspace.getByTestId('agent-run-source-disclosure');
  await expect(source.locator("summary[aria-label='Run source']")).toBeVisible();
  await source.locator("summary[aria-label='Run source']").click();
  const localPlanner = workspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
  await expect(localPlanner).toBeChecked();
}

test('applies exact opacity to a fresh transparent Quick Canvas without inventing document drift', async ({
  page,
}) => {
  await page.setViewportSize({ height: 720, width: 390 });
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page
    .getByRole('button', {
      name: 'Create a quick 1600 by 1000 pixel transparent canvas',
    })
    .click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await settleRender(page);
  const initial = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    Reflect.set(window, '__freshQuickCanvasDocument', state.document);
    return {
      opacity: state.document?.layers[0]?.opacity ?? null,
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
    };
  });
  expect(initial).toEqual({ opacity: 1, revision: 1, undo: 0 });

  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(workspace).toBeVisible();
  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 80%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await primaryAgentAction(workspace).click();
  // CR1 §4.2 — this case runs at 390 px, and on the keyless seat a shown local
  // proposal collapses the sheet to the non-modal peek strip, which takes the
  // review column out of the accessibility tree. The subject here is exactness,
  // not the phone form (`tests/e2e/touch-agent-run.browser.spec.ts` owns that
  // contract), so leave peek through its documented exit first. The exit is
  // ordered — presentation restored, then focus handed to the proposal heading
  // — which is why the pre-CR1 focus assertion below is unchanged.
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  await expect(peekSheet).toHaveCount(1);
  await page.locator('[data-agent-canvas-reply-back="true"]').click();
  await expect(peekSheet).toHaveCount(0);
  const proposalHeading = workspace.getByRole('heading', {
    name: 'Change Layer Properties',
  });
  await expect(proposalHeading).toBeVisible();
  await expect(proposalHeading).toBeFocused();
  await expect(
    workspace.getByRole('region', { name: 'Exact proposal review details' }),
  ).toContainText('Opacity: 80%');
  await expect(
    workspace.getByTestId('agent-run-local-planner-intent'),
  ).toContainText('proposing the one bounded edit');
  expect(await editorMutationState(page)).toMatchObject({
    revision: initial.revision,
    undo: initial.undo,
  });
  expect(
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      return (
        editor.useEditorStore.getState().document ===
        Reflect.get(window, '__freshQuickCanvasDocument')
      );
    }),
  ).toBe(true);
  await expect(workspace).not.toContainText(
    STATUS_COPY['document-changed-during-action'],
  );
  await approvePendingAgentProposal(page, workspace);
  await expect(
    workspace.getByRole('heading', { name: 'Applied — Review Result' }),
  ).toBeVisible();
  expect(
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      const state = editor.useEditorStore.getState();
      return {
        opacity: state.document?.layers[0]?.opacity ?? null,
        revision: state.document?.revision ?? null,
        redo: state.history.redoStack.length,
        undo: state.history.undoStack.length,
      };
    }),
  ).toEqual({
    opacity: 0.8,
    revision: initial.revision! + 1,
    redo: 0,
    undo: initial.undo + 1,
  });
  const dimensions = await workspace.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  browserErrors.assertClean();
});

/**
 * CR1 §10.4 arm A — the keyless seat answers on the live canvas.
 *
 * On this seat there is no disposable branch to encode and restore: the
 * proposal's exact after-shape is rendered by the real compositor under a
 * Canvas-minted lease, so the proof has to be the canvas's own lease marker
 * (`data-transient-document-preview-active`), the accessible chip host that
 * stands in for the aria-hidden canvas chip, and the one persistent polite
 * channel carrying CR1's exact shown sentence. Nothing may be applied until
 * the ordinary Approve, which must then leave exactly one revision and one
 * History entry behind.
 *
 * The provider route is a different code path and keeps its own pins in
 * 'previews an uncommitted proposal capture and stages one exact local
 * option' above — its Preview / Compare Options assertions are untouched.
 */
test('shows the exact local proposal on the live canvas', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'CR1 live canvas proposal proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const canvas = page.locator('#canvas-workspace');
  // Quiet ground, before anything saturates the main thread: the canvas holds
  // no speculative frame and the chip host does not exist yet.
  await expect(canvas).toHaveCount(1);
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await expect(
    workspace.locator('[data-agent-canvas-reply-controls="true"]'),
  ).toHaveCount(0);
  const before = await editorMutationState(page);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();

  // The single bounded local edit, reviewed exactly as the Skill proof above
  // reviews it — this is the same starter goal, on the same keyless route.
  await expect(
    workspace.getByTestId('agent-run-local-planner-intent'),
  ).toContainText('proposing the one bounded edit');
  const details = workspace.getByRole('region', {
    name: 'Exact proposal review details',
  });
  await expect(details).toBeVisible();
  // Title and target are read from the card rather than retyped, so the
  // announcement below is proved to describe THIS proposal: the same closed
  // humanization feeds the card, the canvas sentence, and the chip's name.
  const title = (await details.getByRole('heading').innerText()).trim();
  const target = (
    await details.locator('dl > div').first().locator('dd').innerText()
  ).trim();
  expect(title).toBe('Change Layer Properties');
  expect(target).not.toBe('');

  // The live canvas is holding the derived after-shape under its lease.
  await expect(canvas).toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  const chipHost = workspace.locator(
    '[data-agent-canvas-reply-controls="true"]',
  );
  await expect(chipHost).toHaveCount(1);
  await expect(chipHost).toHaveAttribute(
    'data-agent-canvas-reply-status',
    'showing',
  );
  const trigger = chipHost.locator('[data-agent-canvas-reply-trigger="true"]');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveText(AGENT_CANVAS_REPLY_TRIGGER_COPY);
  await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toHaveAttribute(
    'aria-controls',
    'agent-canvas-reply-frames',
  );

  // One persistent polite channel carries the exact shown sentence; the
  // visual canvas chip beside it stays out of the accessibility tree.
  const announcement = canvas.getByText(
    agentCanvasReplyShownSentenceV1(title, target),
    { exact: true },
  );
  await expect(announcement).toHaveCount(1);
  await expect(announcement).toHaveAttribute('aria-live', 'polite');
  await expect(
    canvas.locator('[data-transient-document-preview-chip="true"]'),
  ).toHaveAttribute('aria-hidden', 'true');

  // Showing is not applying: no store write, no revision, no History entry.
  expect(await editorMutationState(page)).toEqual(before);

  await approvePendingAgentProposal(page, workspace);

  // Approval clears the lease and commits exactly one revision and one entry.
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await expect(
    canvas.locator('[data-transient-document-preview-chip="true"]'),
  ).toHaveCount(0);
  await expect(chipHost).toHaveCount(0);
  expect(await editorMutationState(page)).toEqual({
    effects: before.effects,
    redo: 0,
    revision: (before.revision ?? 0) + 1,
    undo: before.undo + 1,
  });
  browserErrors.assertClean();
});

test('stops one unavailable image-dependent check truthfully on a transparent Quick Canvas', async ({
  page,
}) => {
  await page.setViewportSize({ height: 720, width: 390 });
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page
    .getByRole('button', {
      name: 'Create a quick 1600 by 1000 pixel transparent canvas',
    })
    .click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await settleRender(page);

  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(workspace).toBeVisible();
  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Add an exposure adjustment to the whole image with exposure 0.5.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  const before = await editorMutationState(page);
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(workspace).toContainText('stopped after one local check');
  await expect(workspace).toContainText(
    statusMessage('local-inspection-unavailable', { runSource: 'local-planner' }),
  );
  await expect(workspace).not.toContainText('error details from the provider');
  await expect(workspace).not.toContainText(
    STATUS_COPY['document-changed-during-action'],
  );
  await expect(
    workspace.getByRole('button', { exact: true, name: 'Approve' }),
  ).toHaveCount(0);
  expect(await editorMutationState(page)).toEqual(before);
  const dimensions = await workspace.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  browserErrors.assertClean();
});

async function startPlanEligibleLocalGoal(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
  goal = R2_BACKGROUND_GOAL,
): Promise<void> {
  await chooseLocalPlanner(workspace);
  // ADR 0021 §Decision 4: the plan card itself is the re-timing consent, so
  // arming Plan Mode — the pace's "Review the plan, then run" position (OAS
  // M6) — needs no trust-dial or session-grant ceremony first.
  await selectAgentIntakePace(workspace, 'plan');
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(goal);
  const prepare = workspace.getByRole('button', { name: 'Prepare Exact Preview' });
  if (await prepare.count()) {
    await expect(prepare).toBeEnabled();
    await prepare.click();
  }
  const previewConsent = workspace.getByTestId(
    'agent-run-interactive-s-consent',
  );
  await expect(previewConsent).toBeVisible();
  await expect(previewConsent).toBeEnabled();
  await previewConsent.check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();
  // Keep Page in this helper's contract so callers cannot silently omit the
  // browser context that observes revision/history around plan approval.
  expect(page).toBeTruthy();
}

async function expectPlanReviewCard(
  workspace: ReturnType<Page['getByRole']>,
): Promise<ReturnType<Page['getByTestId']>> {
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect.poll(async () => card.count()).toBe(1);
  await expect(card).toBeVisible();
  await expect(
    workspace
      .locator('[data-agent-run-region="decision"]')
      .getByTestId('agent-run-plan-review'),
  ).toHaveCount(1);
  const planHeading = card.getByRole('heading', { name: 'Review This Plan' });
  await expect(planHeading).toBeFocused();
  const wayfinder = primaryAgentAction(workspace);
  await expect(wayfinder).toHaveAccessibleName('Go to Plan Review ↓');
  await expect(wayfinder).toBeEnabled();
  await wayfinder.click();
  await expect(planHeading).toBeFocused();
  // IMP35: every multi-step plan begins with one bounded inspection step —
  // a numeric baseline read that costs an observation, never an edit — so
  // the run can measure its own work. The three R2 working steps follow it.
  const steps = card.locator('[data-agent-plan-step-tool]');
  await expect(steps).toHaveCount(5);
  await expect(steps.first()).toHaveAttribute(
    'data-agent-plan-step-tool',
    'gimpshop.inspect_image',
  );
  await expect(steps.first()).toHaveAttribute(
    'data-agent-plan-step-prediction',
    'read-only',
  );
  await expect(steps.first()).toContainText('read only · no document change');
  await expect(card).toContainText(/color range/i);
  await expect(card).toContainText(/add mask.*selection/i);
  await expect(card).toContainText(/vignette/i);
  const predictions = card.getByTestId('agent-run-plan-step-prediction');
  await expect(predictions).toHaveCount(4);
  await expect(steps.nth(1)).toHaveAttribute(
    'data-agent-plan-step-prediction',
    'checked-later',
  );
  await expect(predictions.first()).toHaveText(
    AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY,
  );
  await expect(steps.last()).toHaveAttribute(
    'data-agent-plan-step-prediction',
    'directional',
  );
  await expect(predictions.last()).toHaveText(
    'Agent predicts: median brightness decreases',
  );
  await expect(card.getByTestId('agent-run-plan-prediction-note')).toHaveText(
    AGENT_PLAN_PREDICTION_NOTE_COPY,
  );
  return card;
}

test('runs the R2 local plan with one plan approval and per-generation consent', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'IMP23 R2 single-approval proof', 'compact-background');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const before = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return { history: state.history.undoStack.length, revision: state.document?.revision };
  });

  await startPlanEligibleLocalGoal(page, workspace);
  const card = await expectPlanReviewCard(workspace);
  await expect(
    workspace.getByRole('button', { exact: true, name: 'Approve' }),
  ).toHaveCount(0);
  // The rendered card (asserted above) is the quiet ground for this click;
  // the primary action is legitimately disabled while the plan pauses the run.
  await card.getByRole('button', { name: 'Approve Plan' }).click();

  // The merged run continues without mutation proposal cards. Each fresh
  // preview still needs the ordinary generation-scoped acknowledgement when
  // plan sharing is not selected on the card.
  const planApprovalCount = await card
    .getByRole('button', { name: 'Approve Plan' })
    .count();
  expect(planApprovalCount).toBe(0);
  // IMP35 gave every multi-step plan a leading inspection, and reads never
  // ride the plan's milestone deferral (`deferredToMilestone` requires
  // `proposalConsumesMutationV1`), so the merged run pauses exactly once here
  // for the read's ordinary review. The Plan Mode copy now says exactly that
  // ("reads and everything else still pause") — the IMP47-recorded copy
  // defect claimed reads were re-timed. Every mutating step below does merge
  // click-free.
  await approvePendingAgentProposal(page, workspace);
  await expect
    .poll(async () => workspace.getByTestId('agent-run-interactive-s-consent').count())
    .toBe(1);
  await expect(workspace.getByRole('button', { exact: true, name: 'Approve' })).toHaveCount(0);
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        return { history: state.history.undoStack.length, revision: state.document?.revision };
      }),
    )
    .not.toEqual(before);
  browserErrors.assertClean();
});

test('keeps previews standing-consented only for the checked plan', async ({ page }) => {
  await openAgentRun(page, 'IMP23 standing preview consent proof', true);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await startPlanEligibleLocalGoal(page, workspace);
  const card = await expectPlanReviewCard(workspace);
  const standingConsent = card.getByRole('checkbox', {
    name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  });
  await expect(
    card.getByRole('checkbox', {
      name: AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_COPY,
    }),
  ).toHaveCount(0);
  await expect(standingConsent).not.toBeChecked();
  await standingConsent.check();
  await expect(standingConsent).toBeFocused();
  // The rendered card (asserted above) is the quiet ground for this click;
  // the primary action is legitimately disabled while the plan pauses the run.
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  // The plan's leading inspection is a read and reads never defer (see the
  // R2 single-approval spec above), so approve that one read before the
  // click-free mutating steps run.
  await approvePendingAgentProposal(page, workspace);
  const sharingChip = workspace.getByTestId('agent-run-plan-preview-consent-chip');
  await expect.poll(async () => sharingChip.count()).toBe(1);
  await expect(workspace.getByTestId('agent-run-interactive-s-consent')).toHaveCount(0);
  // Four click-free mutations each take a full exact-preview readback.
  await expect
    .poll(async () => workspace.locator("[data-agent-run-stage='finished']").count(), { timeout: 90_000 })
    .toBe(1);
  await expect(sharingChip).toHaveCount(0);
});

test('revoking standing preview consent restores the next generation acknowledgement', async ({
  page,
}) => {
  await openAgentRun(page, 'IMP23 standing preview revocation proof', true);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await startPlanEligibleLocalGoal(page, workspace);
  const card = await expectPlanReviewCard(workspace);
  await card
    .getByRole('checkbox', {
      name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
    })
    .check();
  // The rendered card (asserted above) is the quiet ground for this click;
  // the primary action is legitimately disabled while the plan pauses the run.
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  // The plan's leading inspection is a read and reads never defer (see the
  // R2 single-approval spec above): approve it so the run reaches its next
  // preview generation, where revocation becomes observable.
  await approvePendingAgentProposal(page, workspace);
  const chip = workspace.getByTestId('agent-run-plan-preview-consent-chip');
  const stopSharing = chip.getByRole('button', {
    name: 'Stop using reviewed previews',
  });
  await expect.poll(async () => stopSharing.count()).toBe(1);
  await stopSharing.click();
  await expect(chip).toHaveCount(0);
  await expect
    .poll(async () => workspace.getByTestId('agent-run-interactive-s-consent').count())
    .toBe(1);
});

test('tears down an operation-drifting plan before that operation executes', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  // The local planner follows its own plan by design, so drift needs the
  // scripted companion: the request ordinal distinguishes the initial plan
  // from its approved-plan continuation, because both protocol turns are 1.
  const providerRequests: AgentRequest[] = [];
  const providerResponses: Array<{
    actionId: string;
    proposal: Readonly<Record<string, unknown>>;
  }> = [];
  const requestCount = await installReadyCompanion(page, (_turn, request) => {
    providerRequests.push(request);
    if (providerRequests.length === 1) {
      return {
        kind: 'plan-proposal',
        steps: [
          { operation: 'vignette', targetKind: 'document', tool: 'gimpshop.manage_effect' },
          { operation: 'exposure', targetKind: 'document', tool: 'gimpshop.manage_effect' },
        ],
      };
    }
    // Off-plan operation: the plan's pending step is vignette.
    return {
      args: { action: 'add', op: 'exposure', params: { exposure: 0.25 }, target: 'document' },
      kind: 'tool-call',
      tool: 'gimpshop.manage_effect',
    };
  }, {
    onResponse: ({ actionId, proposal }) => {
      providerResponses.push({ actionId, proposal });
    },
    uniqueActionIdsByRequestOrdinal: true,
  });
  await openAgentRun(page, 'IMP23 operation drift teardown proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await selectAgentIntakePace(workspace, 'plan');
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Add a vignette effect, then an exposure effect: exposure 0.25.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();
  const card = await expectCompanionPlanCard(workspace);
  // The rendered card (asserted above) is the quiet ground for this click;
  // the primary action is legitimately disabled while the plan pauses the run.
  const beforeDrift = await agentRunLayerStoreFacts(page);
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  // The departure (exposure while vignette is pending) tears the plan down
  // BEFORE executing; the step then pauses for its ordinary review.
  await expect
    .poll(async () => workspace.textContent())
    .toMatch(/plan.*drift|drift|departed|dropped/i);
  await expect(workspace.getByRole('button', { exact: true, name: 'Approve' })).toHaveCount(1);
  expect(requestCount()).toBe(2);
  expect(providerRequests).toHaveLength(2);
  expect(providerResponses).toEqual([
    expect.objectContaining({
      actionId: 'browser-action-1',
      proposal: expect.objectContaining({ kind: 'plan-proposal' }),
    }),
    expect.objectContaining({
      actionId: 'browser-action-2',
      proposal: expect.objectContaining({
        args: expect.objectContaining({ op: 'exposure' }),
        kind: 'tool-call',
        tool: 'gimpshop.manage_effect',
      }),
    }),
  ]);
  expect(providerRequests.map((request) => request.turn)).toEqual([1, 1]);
  expect(providerRequests[0]).toMatchObject({
    budget: { maxMutations: 4, maxTurns: 20, maxVisualObservations: 12 },
    journal: [],
  });
  expect(providerRequests[1]).toMatchObject({
    budget: { maxMutations: 2, maxTurns: 6, maxVisualObservations: 3 },
    journal: [
      {
        actionId: 'browser-action-1',
        errorCode: null,
        kind: 'proposal',
        outcome: 'ok',
        revisionAfter: 1,
        revisionBefore: 1,
        sideEffect: 'none',
        summaryCode: 'proposed',
        tool: 'none',
        turn: 0,
      },
    ],
  });
  await expect(
    ledger.getByRole('list', { name: 'Agent Run receipts' }).getByText(
      STATUS_COPY['agent-plan-drift'],
      { exact: true },
    ),
  ).toBeVisible();
  expect(await agentRunLayerStoreFacts(page)).toEqual(beforeDrift);
  browserErrors.assertClean();
});

async function expectCompanionPlanCard(
  workspace: ReturnType<Page['getByRole']>,
): Promise<ReturnType<Page['getByTestId']>> {
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect.poll(async () => card.count()).toBe(1);
  await expect(card.locator('[data-agent-plan-step-tool]')).toHaveCount(2);
  return card;
}

test('saves a completed local edit as a device-only Procedure Skill and reopens it with fresh review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'Local Procedure Skill proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await consent.check();
  await primaryAgentAction(workspace).click();

  // The exact document graph is sufficient: approve the one property edit
  // without an unrelated whole-image inspection proposal.
  await expect(
    workspace.getByTestId('agent-run-local-planner-intent'),
  ).toContainText('proposing the one bounded edit');
  await approvePendingAgentProposal(page, workspace);
  await expect(
    workspace.getByRole('heading', { name: 'Applied — Review Result' }),
  ).toBeVisible();

  // A fresh local preview closes the run; the terminal finish proposal still
  // has its own explicit approval and carries no mutation.
  if ((await consent.count()) === 0) {
    await workspace
      .getByRole('button', {
        name: /Prepare Exact Preview|Refresh Exact Preview/u,
      })
      .click();
  }
  const freshConsent = workspace.getByTestId(
    'agent-run-interactive-s-consent',
  );
  await expect(freshConsent).toBeVisible();
  if (!(await freshConsent.isChecked())) await freshConsent.check();
  const continueRun = primaryAgentAction(workspace);
  await expect(continueRun).toHaveAccessibleName('Review & Continue');
  await expect(continueRun).toBeEnabled();
  await continueRun.click();
  await approvePendingAgentProposal(page, workspace);

  const reuse = workspace.getByRole('region', {
    name: 'Reuse This Run',
  });
  await expect(
    reuse.getByRole('heading', { name: 'Reuse This Run' }),
  ).toBeVisible();
  const beforeSave = await editorMutationState(page);
  await page.setViewportSize({ width: 390, height: 720 });
  /*
   * CR6c (north-star § 11.32) — since the post-edit marks got their phone
   * form, this resize does more than narrow the column: at 390 px the marks
   * of the keyless edit above take CR1's non-modal seat, the sheet drops to
   * peek, and the review column that carries Reuse This Run goes `inert` and
   * `aria-hidden` until the seat's post-commit verdict is pressed. So the seat
   * is resolved first, by its labelled control and never by a coordinate.
   * `Keep` retires the annotation and leaves the edit exactly where it is —
   * the copy module is explicit that this seat never undoes anything — which
   * is why every assertion after it is unchanged, including the mutation-state
   * equality against `beforeSave` captured above.
   *
   * The presence check is polled on quiet ground rather than sampled: the
   * predicate settles either way (the seat mounts, or the review column is
   * still reachable), so a frame of the pre-resize layout cannot answer it.
   */
  const marksStrip = page.locator('[data-agent-look-marks-strip="true"]');
  await expect
    .poll(async () => (await marksStrip.count()) > 0 || (await reuse.count()) > 0)
    .toBe(true);
  if ((await marksStrip.count()) > 0) {
    await expect(marksStrip).toContainText(AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY);
    await marksStrip
      .getByRole('button', { name: AGENT_CANVAS_REPLY_VERB_KEEP_COPY })
      .click();
    await expect(marksStrip).toHaveCount(0);
    await expect(workspace).toBeVisible();
  }
  await reuse.scrollIntoViewIfNeeded();
  for (const surface of [workspace, reuse, page.locator('html')]) {
    const dimensions = await surface.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  }
  const name = reuse.getByLabel('Local skill name');
  const save = reuse.getByRole('button', { name: 'Save to Skill Library' });
  await expect(name).toHaveValue('');
  await expect(save).toBeDisabled();
  await name.fill('browser-opacity-skill');
  await expect(save).toBeEnabled();
  for (const target of [name, save]) {
    const box = await target.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await save.click();
  await expect(reuse).toContainText(
    'Saved “browser-opacity-skill” version 1 locally. Nothing was bound, previewed, or run.',
  );
  await expect(reuse.getByTestId('agent-run-saved-skill')).toContainText(
    'Ready to review: “browser-opacity-skill” version 1.',
  );
  expect(await editorMutationState(page)).toEqual(beforeSave);

  // Saving and loading are separate gestures. Review crosses only an opaque
  // locator; the destination starts with no role binding, preview, or run.
  await reuse.getByRole('button', { name: 'Review Saved Skill' }).click();
  // OAS M4c (ruling 5c): the saved skill lands in the intake's Steps host,
  // which takes focus, instead of a Procedure tab.
  const stepsHost = workspace.getByTestId('agent-run-steps-pause');
  await expect(stepsHost).toBeVisible();
  await expect(stepsHost).toBeFocused();
  await expect(
    workspace.getByRole('heading', { name: 'Reviewed Procedure V3' }),
  ).toBeVisible();
  await expect(workspace.getByLabel('Bind Target layer 1')).toHaveValue('');
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toBeDisabled();
  await expect(
    workspace.locator('[data-agent-procedure-v3-primary-action]'),
  ).toBeDisabled();
  expect(await editorMutationState(page)).toEqual(beforeSave);
  browserErrors.assertClean();
});

test('shows the plan-derived mutation capacity without widening a planless run', async ({
  page,
}) => {
  await openAgentRun(page, 'IMP23 budget truth proof', 'compact-background');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(workspace).toContainText(/Edits 0\/4|0\/4 edits/i);
  await startPlanEligibleLocalGoal(page, workspace);
  const card = await expectPlanReviewCard(workspace);
  // The rendered card (asserted above) is the quiet ground for this click;
  // the primary action is legitimately disabled while the plan pauses the run.
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  // ADR 0022: the approved budget is DERIVED from the plan (3 mutating steps
  // here), never the 8-step wire ceiling. Steps may already be executing.
  await expect(workspace).toContainText(/Edits [0-4]\/4|[0-4]\/4 edits/i);
});

test('routes a direction-only keyless goal to a shipped preset plan', async ({
  page,
}) => {
  // CR2. "Make it a little warmer." states no number, and until now the local
  // planner refused it — a photographer had to invent 0.18. The planner now
  // names an existing shipped preset on an inert plan, the card shows the
  // repository's own label and every concrete value, and nothing runs until
  // the person approves exactly those values.
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'CR2 direction-only preset proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const before = await editorMutationState(page);

  await chooseLocalPlanner(workspace);
  // Plan Mode stays UNARMED: the offer is inert by protocol, and the keyless
  // seat already admits local plan offers because nothing leaves the device.
  await expect(workspace.locator('[data-agent-run-pace="plan"]')).not.toBeChecked();
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Make it a little warmer.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();

  // (1) A two-row inert plan: one read-only baseline, one mutation.
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect.poll(async () => card.count()).toBe(1);
  const steps = card.locator('[data-agent-plan-step-tool]');
  await expect(steps).toHaveCount(2);
  await expect(steps.first()).toHaveAttribute(
    'data-agent-plan-step-tool',
    'gimpshop.inspect_image',
  );
  await expect(steps.first()).toHaveAttribute(
    'data-agent-plan-step-prediction',
    'read-only',
  );
  await expect(steps.last()).toHaveAttribute(
    'data-agent-plan-step-tool',
    'gimpshop.add_adjustment',
  );

  // (2) The shipped label and every concrete value, before approval.
  const preset = card.getByTestId('agent-run-plan-step-preset');
  await expect(preset).toHaveCount(1);
  await expect(preset).toContainText('Warm slightly');
  await expect(preset).toContainText('shipped preset values');
  await expect(preset).toContainText('temperature');
  await expect(preset).toContainText('0.18');
  await expect(preset).toContainText('tint');
  await expect(preset).toContainText('0.04');

  // (3) No refusal, no revision, no history entry before approval — and this
  // seat makes no provider request at all.
  await expect(workspace.getByTestId('agent-run-local-planner-notice')).toHaveCount(0);
  expect(await editorMutationState(page)).toEqual(before);

  // (4) Focus is in the labelled plan region; the standing preview-consent
  // checkbox sits between the step list and the buttons, carries the
  // local-planner copy, and gates nothing.
  const planHeading = card.getByRole('heading', { name: 'Review This Plan' });
  await expect(planHeading).toBeFocused();
  const previewConsent = card.getByRole('checkbox', {
    name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  });
  await expect(previewConsent).toHaveCount(1);
  await expect(previewConsent).not.toBeChecked();
  const approve = card.getByRole('button', { name: 'Approve Plan' });
  const decline = card.getByRole('button', { name: 'Decline Plan' });
  await expect(approve).toBeEnabled();
  await expect(decline).toBeEnabled();
  // Keyboard-operable with the checkbox left unticked.
  await previewConsent.focus();
  await page.keyboard.press('Tab');
  await expect(approve).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(decline).toBeFocused();

  // (5) At 375 × 812 the values wrap; nothing scrolls horizontally.
  await page.setViewportSize({ height: 812, width: 375 });
  // CR1 §4.2 — the assertions above all ran on the desktop column, where the
  // card is the review surface. This resize presents the sheet, and under CR2b
  // the pending plan is showing its staged frame on the canvas, so the sheet
  // collapses to the non-modal peek strip and the review column takes `inert`
  // and `aria-hidden`. The subject here is how the card's values wrap, not the
  // phone form (`tests/e2e/touch-agent-run.browser.spec.ts` owns that
  // contract), so assert the documented peek entry — the strip's caller-supplied
  // primary is the plan's own verb — and then leave through the documented
  // exit. The sheet is still presented at 375 px afterwards, so the wrap and
  // overflow assertions below measure exactly what they measured before CR2b.
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  await expect(peekSheet).toHaveCount(1);
  const peekStrip = page.locator('[data-agent-canvas-reply-controls="true"]');
  await expect(
    peekStrip.locator('[data-agent-canvas-reply-primary="true"]'),
  ).toHaveText('Approve Plan');
  await peekStrip.locator('[data-agent-canvas-reply-back="true"]').click();
  await expect(peekSheet).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(preset).toContainText('0.18');
  const overflow = await workspace.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
  await page.setViewportSize({ height: 1000, width: 1440 });
  await expect(card).toBeVisible();

  // (7) Approval executes the exact preset act once. The plan's baseline read
  // still pauses for its ordinary review (reads never ride the plan's
  // milestone deferral); the one mutating step merges click-free.
  await expect(approve).toBeEnabled();
  await approve.click();
  await approvePendingAgentProposal(page, workspace);
  await expect
    .poll(async () => (await editorMutationState(page)).revision, {
      timeout: 30_000,
    })
    .toBe((before.revision ?? 0) + 1);
  const committed = await editorMutationState(page);
  expect(committed.undo).toBe(before.undo + 1);
  expect(committed.effects).toBe(before.effects + 1);
  // The values that ran are the values the card displayed — the planner
  // authored the preset's NAME, and the repository authored its numbers.
  const applied = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return (
      state.document?.layers.flatMap((layer) =>
        layer.effects.map((effect) => ({
          params: effect.params,
          type: effect.type,
        })),
      ) ?? []
    );
  });
  expect(applied).toContainEqual({
    params: { temperature: 0.18, tint: 0.04 },
    type: 'color-temperature',
  });

  // (8) One native Undo restores the original revision and document.
  const restored = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const state = editor.useEditorStore.getState();
    return {
      effects:
        state.document?.layers.flatMap((layer) => layer.effects).length ?? 0,
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
    };
  });
  expect(restored).toEqual({
    effects: before.effects,
    revision: before.revision,
    undo: before.undo,
  });
  browserErrors.assertClean();
});

/*
 * CR2b — the on-canvas moment CR2 §3.5 asked for and CR2's lane refused.
 *
 * CR2's scenario above proves the card. This one proves the canvas: while the
 * preset plan card is pending, the plan's staged after-state is the compositor
 * input under a Canvas-minted lease, the accessible chip host stands beside the
 * card with the plan's own frame group, and `Approve Plan` ends the lease
 * before the approved plan resumes the run. Nothing is applied until then.
 *
 * It deliberately re-uses CR2's goal and CR1's canvas markers rather than
 * inventing a second vocabulary: one occupant of the one speculative source.
 */
test('shows the staged preset plan on the live canvas before Approve Plan', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'CR2b staged plan canvas proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const canvas = page.locator('#canvas-workspace');
  // Quiet ground first: no lease, no host, nothing staged.
  await expect(canvas).toHaveCount(1);
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await expect(
    workspace.locator('[data-agent-canvas-reply-controls="true"]'),
  ).toHaveCount(0);
  const before = await editorMutationState(page);

  await chooseLocalPlanner(workspace);
  await expect(workspace.locator('[data-agent-run-pace="plan"]')).not.toBeChecked();
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Make it a little warmer.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();

  const card = workspace.getByTestId('agent-run-plan-review');
  await expect.poll(async () => card.count()).toBe(1);
  await expect(card.getByTestId('agent-run-plan-step-preset')).toContainText(
    'Warm slightly',
  );

  // The live canvas is holding the plan's staged after-shape under its lease.
  await expect(canvas).toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  const chipHost = workspace.locator(
    '[data-agent-canvas-reply-controls="true"]',
  );
  await expect(chipHost).toHaveCount(1);
  await expect(chipHost).toHaveAttribute(
    'data-agent-canvas-reply-status',
    'showing',
  );
  // One host, one listbox — with the plan's own frame group inside it.
  const trigger = chipHost.locator('[data-agent-canvas-reply-trigger="true"]');
  await expect(trigger).toHaveText(AGENT_CANVAS_REPLY_TRIGGER_COPY);
  await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
  await trigger.click();
  const frames = page.locator('#agent-canvas-reply-frames');
  await expect(frames).toHaveAttribute('role', 'listbox');
  await expect(
    frames.getByRole('group', {
      name: AGENT_CANVAS_REPLY_PLAN_FRAME_GROUP_LABEL_COPY,
    }),
  ).toHaveCount(1);
  await expect(
    frames.getByRole('option', {
      name: AGENT_CANVAS_REPLY_PLAN_FRAME_STAGED_COPY,
    }),
  ).toHaveCount(1);
  await expect(
    frames.getByRole('option', { name: AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY }),
  ).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  // The polite channel names the shipped preset and the plan's own target.
  await expect(
    canvas.getByText(
      agentCanvasReplyShownSentenceV1('Warm slightly', 'The whole document'),
      { exact: true },
    ),
  ).toHaveCount(1);
  await expect(
    canvas.locator('[data-transient-document-preview-chip="true"]'),
  ).toHaveAttribute('aria-hidden', 'true');

  // Staging is not applying: no store write, no revision, no History entry.
  expect(await editorMutationState(page)).toEqual(before);
  // The desktop column keeps exactly one approval control — the card's own.
  await expect(
    workspace.getByRole('button', { name: 'Approve Plan' }),
  ).toHaveCount(1);

  // Approval ends the exact lease; the plan's baseline read then pauses for
  // its ordinary review, and a read has nothing to stage.
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await expect(chipHost).toHaveCount(0);
  expect(await editorMutationState(page)).toEqual(before);
  browserErrors.assertClean();
});

test('refuses a negated composite goal without a silent partial plan', async ({ page }) => {
  // Regression spec for an IMP47-found defect: the composite matcher used to
  // match "Make a warm vintage look but do not touch the sky." on trigger
  // words alone (its negation guard covered only negated *trigger* words), so
  // the plan card offered whole-document steps and the operator's constraint
  // vanished silently. Fixed: any negation marker disqualifies a composite
  // match, and `planLocalTurn` answers a trigger-complete-but-negated goal by
  // partitioning it when the constraint is its own clause (listed as
  // unserved, ADR 0024) or refusing with the closed
  // `goal-negated-constraint` code. Even clause-separable variants refuse the
  // fixed recipe intact: generic partitioning could otherwise truncate the
  // recognized treatment to one component and hide another. Nothing is
  // proposed and nothing changes.
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'IMP23 negated composite refusal proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const before = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return { history: state.history.undoStack.length, revision: state.document?.revision };
  });
  await chooseLocalPlanner(workspace);
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(
    NEGATED_BACKGROUND_GOAL,
  );
  const prepare = workspace.getByRole('button', { name: 'Prepare Exact Preview' });
  if (await prepare.count()) {
    await expect(prepare).toBeEnabled();
    await prepare.click();
  }
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(consent).toBeVisible();
  await expect(consent).toBeEnabled();
  await consent.check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();
  await expect(workspace.getByTestId('agent-run-plan-review')).toHaveCount(0);
  // IMP24 lane D rewrote this refusal to teach an alternative rather than only
  // list forbidden verbs, so match the property that matters — the goal is
  // declined and the person is pointed somewhere real — not the old wording.
  await expect(workspace.getByTestId('agent-run-local-planner-notice')).toContainText(
    /nothing was proposed|never performs|refuses|outside the local planner/i,
  );
  expect(
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      const state = editor.useEditorStore.getState();
      return { history: state.history.undoStack.length, revision: state.document?.revision };
    }),
  ).toEqual(before);
  browserErrors.assertClean();
});

/**
 * CR3 — the strength handle on the real canvas, in a real WebGL browser.
 *
 * What this proves that jsdom cannot: the rail is drawn into `CanvasView`'s own
 * overlay host over a live compositor, a drag repaints the actual canvas from a
 * derived speculative document, and none of it touches the store, the revision,
 * or History until a release resolves the review.
 *
 * **CR3d / ADR 0069 — this arm's ending changed, and the change is the point.**
 * Until 2026-09-03 a CHANGED value was admitted only where the run loop had
 * captured an approved plan transition for this exact action, and this scenario
 * ended by proving the refusal: the operator dragged, let go, and was told in
 * words that applying a different value needed a decision nobody had made. ADR
 * 0069 made it, keyless-only. The seat this scenario drives — a typed-value
 * keyless proposal review with no plan behind it — is exactly the one the ADR
 * covers, so the release now applies, and what the scenario proves is that it
 * applies EXACTLY once and EXACTLY at the displayed value.
 *
 * The old plan-seat gap it used to describe is closed elsewhere and separately:
 * cr3c's plan-card seat has its own scenario below ("warmer" → drag → release →
 * `Approve Plan`), which is the ADR 0034 second amendment's half. Neither seat
 * borrows the other's proof.
 *
 * What this still proves that jsdom cannot: the drag repaints the real canvas
 * from a derived speculative document while the store, the revision and History
 * stay untouched; the pointerup is a real captured one; and the value that ends
 * up in the document is the one the compositor was displaying, not the one the
 * planner proposed.
 */
test('renders and releases one exact unplanned keyless strength on the displayed canvas', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page
    .getByRole('button', {
      name: 'Create a quick 1600 by 1000 pixel transparent canvas',
    })
    .click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await settleRender(page);

  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(workspace).toBeVisible();
  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await primaryAgentAction(workspace).click();

  // The host is the Canvas's own empty overlay root, and the rail portals into
  // it — there is exactly one of each, and the root never takes the pointer.
  const host = page.locator('[data-canvas-edge-overlay-host="true"]');
  await expect(host).toHaveCount(1);
  await expect(host).toHaveCSS('pointer-events', 'none');
  const rail = page.locator('[data-agent-proposal-strength-rail="true"]');
  await expect(rail).toHaveCount(1);
  const thumb = page.getByRole('slider', { name: 'Proposal strength' });
  await expect(thumb).toBeVisible();
  await expect(thumb).toHaveAttribute('aria-valuemin', '0');
  await expect(thumb).toHaveAttribute('aria-valuemax', '2');
  await expect(thumb).toHaveAttribute('aria-valuenow', '1');
  await expect(thumb).toHaveAttribute('aria-valuetext', /^100% strength\./);
  await expect(thumb).toHaveAttribute('aria-valuetext', /Not applied\.$/);

  // The eligible keyless path retires Preview / Compare Options: the rail is
  // the strength control, not a second one beside a weaker one.
  await expect(
    workspace.getByRole('button', { name: 'Compare Options' }),
  ).toHaveCount(0);

  const before = await editorMutationState(page);
  const lane = page
    .locator('[data-agent-proposal-strength-rail="true"] [style*="touch-action"]')
    .first();
  const box = await lane.boundingBox();
  expect(box, 'the rail has a measured band').not.toBeNull();
  // The interactive lane is at least a 44 px touch target.
  expect(box!.width).toBeGreaterThanOrEqual(44);

  // A drag over ten positions. The canvas follows; the document does not.
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  for (let step = 0; step < 10; step += 1) {
    await page.mouse.move(
      box!.x + box!.width / 2,
      box!.y + box!.height / 2 - step * (box!.height / 40),
    );
  }
  await expect
    .poll(async () => (await thumb.getAttribute('aria-valuenow')) !== '1')
    .toBe(true);
  expect(await editorMutationState(page)).toEqual(before);

  // The displayed value, read from the rail's own readout BEFORE the release,
  // so the assertion afterwards is about the number the operator was looking at
  // and not about whatever the product decided to apply.
  const displayedValueText = await thumb.getAttribute('aria-valuetext');
  expect(displayedValueText, 'the rail states a changed value').not.toMatch(/^100% strength\./);

  // A real captured pointerup, and CR3d's whole subject: ADR 0069 admits this
  // exact release — a keyless proposal review with no plan step behind it — so
  // the gesture resolves the review as an approve and one ordinary checked edit
  // commits. The rail no longer says it is waiting on a decision, because the
  // decision was made.
  await page.mouse.up();
  await expect(
    workspace.getByRole('heading', { name: 'Applied — Review Result' }),
  ).toBeVisible();
  await expect(
    page.getByText(AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY),
  ).toHaveCount(0);

  // Exactly one edit, once: one revision, one undo entry. Not two, and not one
  // for the release plus one for a later ordinary approval.
  const after = await editorMutationState(page);
  expect(after.revision).toBe((before.revision ?? 0) + 1);
  expect(after.undo).toBe(before.undo + 1);

  // …and the value that landed is the displayed one, not the proposed 50%.
  // The goal said 50%; nothing anywhere said what the operator's hand said.
  const opacity = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const document = state.document;
    if (!document) return null;
    const active = document.layers.find((layer) => layer.id === document.activeLayerId);
    return active?.opacity ?? null;
  });
  expect(opacity, 'the released opacity, not the proposed one').not.toBeNull();
  expect(opacity).not.toBeCloseTo(0.5, 3);

  // The review is finished and the rail is gone with it — a released token is
  // one-use, and there is no second handle left over the canvas to spend again.
  await expect(page.locator('[data-agent-proposal-strength-rail="true"]')).toHaveCount(0);
  browserErrors.assertClean();
});

/**
 * CR3 — the provider seat is byte-for-byte the surface it was. The rail is
 * keyed on the run's actual source, so a companion proposal keeps today's
 * Preview / Compare Options block and never sees a handle.
 */
test('keeps the provider seat on Compare Options with no strength handle', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    args: { layer: 'layer-1', opacityBps: 5_000 },
    expectation: EXPECTATION_ALWAYS_PASS,
    intent: 'Halve the layer opacity.',
    kind: 'tool-call',
    tool: 'gimpshop.set_layer_properties',
  }));
  await openAgentRun(page, 'Agent Run provider strength fallback');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await expect(
    workspace
      .getByRole('region', { exact: true, name: 'Agent Run Conversation' })
      .getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
  const previewSection = workspace.getByRole('region', {
    name: 'Local proposal preview',
  });
  await expect(
    previewSection.getByRole('button', { name: 'Compare Options' }),
  ).toBeVisible();
  await expect(
    page.locator('[data-agent-proposal-strength-rail="true"]'),
  ).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Proposal strength' })).toHaveCount(0);
  browserErrors.assertClean();
});

/**
 * CR3c — the program's headline moment, on the seat that actually produces it.
 *
 * "warmer" → the photo warms → drag the handle → release → the card states what
 * will run → `Approve Plan` → one edit, one undo.
 *
 * What this proves that jsdom cannot: the rail draws into `CanvasView`'s own
 * overlay host over a live compositor while the plan card is pending, a drag
 * repaints the canvas from the plan's re-folded staged document, and the
 * released values reach the executor instead of the shipped preset ones —
 * without any of it touching the store, the revision, or History before the
 * labelled `Approve Plan` press.
 *
 * **Why this seat and not cr3b's.** cr2's preset-born step is
 * `defer-to-milestone` under ADR 0021 Decision 4 and merges click-free after
 * approval, so no proposal review ever exists for it (cr3b's blocker 1, closed
 * at both altitudes by the same policy guard). The plan card is therefore the
 * LAST review at which a magnitude can still be authored, and the ADR 0034
 * second amendment is what authorizes authoring one there.
 *
 * **Handed up unrun** — the cr3c lane is forbidden from running Playwright.
 */
test('releases one exact strength on the plan card, and Approve Plan applies it', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'CR3c plan-seat strength proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const canvas = page.locator('#canvas-workspace');
  // Quiet ground first: no lease, no host, no rail, nothing staged.
  await expect(canvas).toHaveCount(1);
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await expect(
    page.locator('[data-agent-proposal-strength-rail="true"]'),
  ).toHaveCount(0);
  const before = await editorMutationState(page);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Make it a little warmer.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();

  // The plan card, with the shipped preset values it has always shown.
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect.poll(async () => card.count()).toBe(1);
  const presetRow = card.getByTestId('agent-run-plan-step-preset');
  await expect(presetRow).toContainText('Warm slightly');
  await expect(presetRow).toHaveAttribute('data-agent-plan-step-released', 'false');
  await expect(presetRow).toContainText('0.18');
  await expect(canvas).toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );

  // The rail mounts on the plan seat, in the Canvas's own overlay host.
  const host = page.locator('[data-canvas-edge-overlay-host="true"]');
  await expect(host).toHaveCount(1);
  await expect(host).toHaveCSS('pointer-events', 'none');
  const thumb = page.getByRole('slider', { name: 'Proposal strength' });
  await expect(thumb).toBeVisible();
  await expect(thumb).toHaveAttribute('aria-valuenow', '1');
  await expect(thumb).toHaveAttribute('aria-valuetext', /^100% strength\./);
  await expect(thumb).toHaveAttribute('aria-valuetext', /Not applied\.$/);

  // Gate the real pointer capture on the live rail before the press, then make
  // one captured move to a changed destination. Interpolation samples do not
  // add coverage: the preview, no-store-write, release, and exact-apply
  // assertions below are the contract.
  const lane = page
    .locator('[data-agent-proposal-strength-rail="true"] [style*="touch-action"]')
    .first();
  await lane.hover();
  const box = await lane.boundingBox();
  expect(box, 'the rail has a measured band').not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box!.x + box!.width / 2,
    box!.y + box!.height / 4,
  );
  await expect
    .poll(async () => (await thumb.getAttribute('aria-valuenow')) !== '1')
    .toBe(true);
  expect(await editorMutationState(page)).toEqual(before);

  // The captured release authors the value — and resolves no decision at all.
  await page.mouse.up();
  await expect(presetRow).toHaveAttribute('data-agent-plan-step-released', 'true');
  await expect(presetRow).toContainText(/released at \d/);
  await expect(
    card.getByTestId('agent-run-plan-step-preset-reference'),
  ).toContainText('temperature 0.18');
  // Nothing applied, and the plan card is still the pending review it was.
  expect(await editorMutationState(page)).toEqual(before);
  await expect(card).toHaveCount(1);
  await expect(workspace.getByRole('button', { name: 'Approve Plan' })).toHaveCount(1);

  // The released number the card is displaying, read from the row itself.
  const releasedTemperature = await presetRow.evaluate((row) => {
    const match = /Temperature\s+([0-9.]+)/u.exec(row.textContent ?? '');
    return match ? Number.parseFloat(match[1]!) : Number.NaN;
  });
  expect(Number.isFinite(releasedTemperature)).toBe(true);
  expect(releasedTemperature).not.toBeCloseTo(0.18, 6);

  // One labelled press approves the plan; its baseline read pauses for the
  // ordinary review, and the preset-born step then merges click-free.
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await approvePendingAgentProposal(page, workspace);

  // One ordinary edit: one revision, one undo entry — and the values that
  // landed are the released ones, not the shipped preset's.
  await expect
    .poll(async () => (await editorMutationState(page)).revision)
    .toBe((before.revision ?? 0) + 1);
  const after = await editorMutationState(page);
  expect(after.undo).toBe(before.undo + 1);
  const applied = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const nodes = (document?.layers ?? []).flatMap((layer) => layer.effects);
    const node = nodes.find((effect) => effect.type === 'color-temperature');
    return (node?.params as Record<string, number> | undefined)?.['temperature'] ?? null;
  });
  expect(applied).not.toBeNull();
  expect(applied).toBeCloseTo(releasedTemperature, 4);
  browserErrors.assertClean();
});

/* ── CR6 Cut A — Look, in a real browser ─────────────────────────────────────
 *
 * ## Status: RUN (2026-09-04)
 * Written unrun by the authoring lane — the owner's no-concurrent-suites rule
 * — and first executed by the e2e lane under
 * `npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run`.
 * Three of the four passed on that first run. The fourth failed on its own
 * filter rather than on the product: see the note over the outbound-request
 * listener below. Confirm collection first — `--list` must name all four —
 * because a run that selects zero tests exits 0 and reads as green
 * (`docs/agents/e2e-discipline.md` § 1a).
 *
 * ## What only a browser can prove
 * Four things no jsdom test can reach: that a real WebGL readback of a real
 * photograph produces findings at all; that the audition is the compositor
 * showing a speculative frame rather than a React state flag; that the pins
 * are laid over the pixels they were measured on after a zoom and a pan; and
 * that the whole flow, up to and including the applied edit, issues no
 * provider request.
 *
 * ## The fixture, and why it is what it is
 * Look refuses any document that is not ONE unlocked, full-canvas raster with
 * no mask, style, transform or live selection, and it refuses a cell measured
 * from fewer than 64 opaque samples. That rules out both shipped fixtures: the
 * layered sample has seven layers, and a quick canvas is fully transparent, so
 * every cell would honestly measure nothing. `openLookEligibleEditor` therefore
 * opens one opaque 96 x 96 PNG through the automation bridge's own
 * `openImageDataUrl`, which yields exactly one raster layer whose nine tiles
 * are 32 x 32 = 1,024 samples each. It is deliberately flat white, so the
 * findings are deterministic: every cell clips highlights (10,000 bp) and every
 * cell has zero tone spread, which ranks Auto Levels first and Auto Contrast
 * second and nothing else at all.
 *
 * That fixture and this exact sequence were driven by hand in Chromium on
 * 2026-09-04 against a dev build of this tree; the two findings, their order,
 * the audition, the single commit and the check sentence below are what it
 * produced. The pin projection was the one part not reachable by hand — the
 * pane reports a zero-size viewport — and the reprojection scenario ran green
 * for the first time under Playwright on the same day.
 *
 * If the fixture ever stops producing one layer, the scenarios below fail on
 * their own explicit postcondition rather than surfacing later as a confusing
 * "Look can suggest a correction when…" sentence.
 */
async function openLookEligibleEditor(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  await page.evaluate(async (fileName) => {
    const api = (window as Window & {
      gimpshopAutomation?: { openImageDataUrl: (request: { dataUrl: string; name: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    const source = document.createElement('canvas');
    source.width = 96;
    source.height = 96;
    const context = source.getContext('2d');
    if (!context) throw new Error('No 2D context for the Look fixture.');
    // Opaque and flat: clipped highlights everywhere, zero tone spread
    // everywhere, and neutral grey-world ratios.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 96, 96);
    await api.openImageDataUrl({ dataUrl: source.toDataURL('image/png'), name: fileName });
  }, `${name}.png`);
  // The fixture's own postcondition, asserted before anything depends on it.
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  await settleRender(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await openLegacyAgentRunWorkspace(page);
  await expect(agentRunWorkspaceRegion(page)).toBeVisible();
}

function agentRunWorkspaceRegion(page: Page) {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

/**
 * Presses Look the way a person does.
 *
 * `hover()` before the press is not politeness. The Agent Run column is taller
 * than the viewport, and a raw press at a `boundingBox()` neither scrolls nor
 * complains — it presses empty viewport and the scenario fails on its first
 * assertion with no locator error. `hover()` scrolls, waits for the box to
 * settle, and waits for the element to be the event target.
 */
async function pressLook(page: Page): Promise<void> {
  const workspace = agentRunWorkspaceRegion(page);
  await chooseLocalPlanner(workspace);
  const door = workspace.getByTestId('agent-look-door');
  // Quiet ground BEFORE the press: the seat proof only settles once the
  // companion probe has answered, and the door is absent until it has.
  await expect(door).toBeVisible();
  await expect(door).toBeEnabled();
  await door.hover();
  await door.click();
}

test('Look measures nothing until it is pressed, then marks the photograph where it measured', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openLookEligibleEditor(page, 'CR6 look findings');
  const workspace = agentRunWorkspaceRegion(page);
  const canvas = page.locator('#canvas-workspace');

  // Quiet ground: opening the document and the workspace measured nothing and
  // drew nothing. This is the claim `agentLookBoundary.contract.test.ts` makes
  // structurally; here it is the running app.
  await expect(canvas.locator('[data-transient-canvas-marks="true"]')).toHaveCount(0);
  await expect(workspace.locator('[data-agent-look-region="true"]')).toHaveCount(0);
  const before = await editorMutationState(page);

  await pressLook(page);

  const region = workspace.locator('[data-agent-look-region="true"]');
  await expect(region).toBeVisible();
  const rows = region.locator('[data-agent-look-finding-id]');
  await expect.poll(async () => rows.count()).toBe(2);
  // Deterministic ranking on this fixture: clipped highlights first, then the
  // zero tone spread.
  await expect(rows.first()).toContainText('Highlights are clipped');
  await expect(rows.nth(1)).toContainText('Local tone spread measures');
  // One pin per finding, on the photograph.
  const pins = canvas.locator('[data-transient-canvas-marks="true"] [data-transient-canvas-mark-id]');
  await expect.poll(async () => pins.count()).toBe(2);
  // Measuring is a reading act: nothing about the document moved.
  expect(await editorMutationState(page)).toEqual(before);
  browserErrors.assertClean();
});

test('focusing a Look finding previews it on the live canvas, and only a second activation applies it', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openLookEligibleEditor(page, 'CR6 look audition');
  const workspace = agentRunWorkspaceRegion(page);
  const canvas = page.locator('#canvas-workspace');
  await pressLook(page);
  const region = workspace.locator('[data-agent-look-region="true"]');
  const row = region.locator('[data-agent-look-finding-id]').first();
  await expect(row).toBeVisible();

  /*
   * The audition sentence is transient by design, so a retrying matcher can
   * sample the DOM after it has been replaced by the kept sentence. Install a
   * MutationObserver on the live region on quiet ground, BEFORE the press, and
   * assert over what it recorded.
   */
  await region.locator('[data-agent-look-status="true"]').evaluate((node) => {
    const seen: string[] = [];
    Reflect.set(window, '__lookAnnouncements', seen);
    new MutationObserver(() => {
      const text = node.textContent ?? '';
      if (text.length > 0 && seen[seen.length - 1] !== text) seen.push(text);
    }).observe(node, { characterData: true, childList: true, subtree: true });
  });

  const before = await editorMutationState(page);
  await row.hover();
  await row.focus();

  // The compositor is showing a speculative frame under a Canvas-minted lease.
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');
  // And the document has not moved a byte.
  expect(await editorMutationState(page)).toEqual(before);

  // The second, separate activation of the SAME finding. Enter on the focused
  // row is the keyboard twin of the second phone tap.
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await editorMutationState(page)).undo)
    .toBe(before.undo + 1);
  const after = await editorMutationState(page);
  expect(after.revision).toBe((before.revision ?? 0) + 1);
  expect(after.effects).toBe(before.effects + 1);
  expect(after.redo).toBe(0);
  const label = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const stack = editor.useEditorStore.getState().history.undoStack;
    return stack[stack.length - 1]?.label ?? null;
  });
  expect(label).toBe('Auto Levels');
  // The canvas released the speculative frame before the real command landed.
  await expect(canvas).not.toHaveAttribute('data-transient-document-preview-active', 'true');
  // The findings described the frame the commit replaced, so they retire with
  // it — the marks too — rather than offering to preview a correction for a
  // photograph that no longer exists.
  await expect.poll(async () => region.locator('[data-agent-look-finding-id]').count()).toBe(0);
  await expect(canvas.locator('[data-transient-canvas-marks="true"]')).toHaveCount(0);

  /*
   * The three sentences the region says, in order, and the third is the point:
   * the Look check's own answer must SURVIVE the post-commit focus fall, and
   * on a flat white photograph Auto Levels cannot widen the tone range, so the
   * honest answer is that it did not match. A fabricated pass here would be
   * the failure §1.6 exists to prevent.
   */
  await expect
    .poll(async () => page.evaluate(() => Reflect.get(window, '__lookAnnouncements') as string[]))
    .toEqual(
      expect.arrayContaining([
        expect.stringContaining('Previewing Auto Levels'),
        expect.stringContaining('Auto Levels kept as one undoable step.'),
        expect.stringContaining('Look check'),
      ]),
    );
  await expect(region.locator('[data-agent-look-status="true"]')).toContainText('kept as one undoable step');
  browserErrors.assertClean();
});

test('Look marks stay on the pixels they were measured on across a zoom and a pan', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openLookEligibleEditor(page, 'CR6 look reprojection');
  const canvas = page.locator('#canvas-workspace');
  await pressLook(page);
  const pins = canvas.locator('[data-transient-canvas-marks="true"] [data-transient-canvas-mark-id]');
  const pin = pins.first();
  await expect(pin).toBeVisible();
  const before = await pin.boundingBox();
  expect(before).not.toBeNull();

  /*
   * North-star §11.28, pinned here because this is where the geometry lives.
   *
   * This fixture is uniformly white, so its worst clipping and its worst tone
   * spread fall in the SAME 3 x 3 cell, and `agentLookFinding.ts` anchors every
   * finding at its cell centre. Before the fan both 44 px pins drew at exactly
   * one point and only the later-painted one could be touched — and once a
   * phone entered peek, where the rows that are their other surface are inert,
   * the covered finding had no target at all. The pins must be two whole
   * targets apart, and must stay that way through a reprojection.
   */
  const pinCentres = async () => {
    const boxes = await pins.evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }),
    );
    return boxes;
  };
  const separation = (centres: readonly { x: number; y: number }[]) => {
    let smallest = Number.POSITIVE_INFINITY;
    for (let left = 0; left < centres.length; left += 1) {
      for (let right = left + 1; right < centres.length; right += 1) {
        const a = centres[left]!;
        const b = centres[right]!;
        smallest = Math.min(smallest, Math.hypot(a.x - b.x, a.y - b.y));
      }
    }
    return smallest;
  };
  await expect.poll(async () => pins.count()).toBe(2);
  expect(separation(await pinCentres())).toBeGreaterThanOrEqual(44);
  for (const box of await pins.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()))) {
    expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
  }

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    state.setViewport({ ...state.viewport, panX: state.viewport.panX + 24, zoom: state.viewport.zoom * 2 });
  });
  await settleRender(page);

  // The mark is in document coordinates, so it reprojects rather than staying
  // where the pixels used to be.
  await expect
    .poll(async () => {
      const box = await pin.boundingBox();
      return box === null ? null : Math.round(box.x) !== Math.round(before!.x);
    })
    .toBe(true);
  const canvasBox = await canvas.boundingBox();
  const moved = await pin.boundingBox();
  expect(moved).not.toBeNull();
  expect(moved!.x).toBeGreaterThanOrEqual(canvasBox!.x - 1);
  expect(moved!.x).toBeLessThanOrEqual(canvasBox!.x + canvasBox!.width + 1);
  // The fan is in SCREEN pixels, so the separation survives the zoom rather
  // than shrinking with the document: a pin is 44 CSS px at every zoom.
  expect(separation(await pinCentres())).toBeGreaterThanOrEqual(44);
  browserErrors.assertClean();
});

/* ---------------------------------------------------------------------------
 * CR6b / ADR 0072 decision 8 — After: where the edit actually landed
 * ------------------------------------------------------------------------- */

/**
 * How long the shipped human-only Pixel Provenance reading may take to appear.
 *
 * `inspectPixelProvenance` is a synchronous walk of up to 64 compositor
 * stages, and the spatial ones re-render the whole document, so on the
 * 1600 x 1000 layered sample it blocks the main thread for about twenty
 * seconds. Measured in Chromium on 2026-09-04 from this scenario's own pin:
 * 19,861 ms WITH CR6b's display-only sidecar and 20,447 ms WITHOUT it — the
 * sidecar is not the cost, the shipped reading is, and `docs-screenshots.spec.ts`
 * has budgeted 30 s for the same dialog on the same document since 2026-08-31.
 * The waits below still ride the dialog itself; only the budget is honest
 * about what the product does. Shrinking it belongs in `inspectPixelProvenance`,
 * not here.
 */
const PIXEL_PROVENANCE_READING_TIMEOUT_MS = 45_000;

/**
 * The post-edit change marks, on the keyless seat only.
 *
 * Cut B rides the checkpoint diff a keyless run already takes: the same two
 * bounded sample buffers that make the heatmap also yield at most three
 * connected components, and those become marks on the photograph. This is the
 * running proof of ADR 0072 decision 8's two halves — a hotspot may explain,
 * and it may not touch the document or the run.
 */
test('a keyless edit marks the photograph where it changed, and a mark opens the reading', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openAgentRun(page, 'CR6b change hotspots', true);
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  const canvas = page.locator('#canvas-workspace');

  // Quiet ground: opening a document and the workspace marks nothing.
  await expect(canvas.locator('[data-transient-canvas-marks="true"]')).toHaveCount(0);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 60%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(
    workspace.getByRole('heading', { name: 'Applied — Review Result' }),
  ).toBeVisible();

  // The marks describe the frame that just committed. At most three, and this
  // whole-layer opacity change is one smooth region rather than three invented
  // zones — the component policy's own claim, on a real readback.
  const host = canvas.locator('[data-transient-canvas-marks="true"]');
  await expect(host).toHaveAttribute('aria-label', 'Change hotspots');
  const pins = host.locator('[data-transient-canvas-mark-id]');
  await expect.poll(async () => pins.count()).toBeGreaterThan(0);
  expect(await pins.count()).toBeLessThanOrEqual(3);
  const first = pins.first();
  await expect(first).toHaveAttribute('aria-label', /^Change hotspot 1 of \d\. .+\. Activate to inspect what contributed\.$/);

  // Activating a pin is an explaining act. `hover()` before the press is not
  // politeness: a raw press at a stale box lands on empty viewport and fails
  // with no locator error.
  const before = await editorMutationState(page);
  await first.hover();
  await first.click();

  const inspector = page.getByRole('dialog', { name: 'Pixel Provenance Inspector' });
  await expect(inspector).toBeVisible({ timeout: PIXEL_PROVENANCE_READING_TIMEOUT_MS });
  // The step that made the change is NAMED inside the ordinary reading, and
  // the real stage it precedes keeps its own value and delta.
  await expect(inspector.locator('[data-pixel-provenance-agent-step]')).toContainText(/Agent step \d+ · checkpoint \d+/);
  // And the reading changed nothing: a mark carries no authority at all.
  expect(await editorMutationState(page)).toEqual(before);
  browserErrors.assertClean();
});

/**
 * The provider seat's post-commit surface is unchanged (ADR 0072 decision 8).
 *
 * Cut B is keyless-only. A companion run reaches the identical checkpoint diff
 * and the identical result review, and must reach no marks: the component pass
 * is not even asked for.
 */
test('a provider-seat edit adds no change marks to the photograph', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  await installReadyCompanion(page, () => ({
    args: { layer: targetHandle, opacityBps: 6_000 },
    intent: 'Soften the active layer slightly.',
    kind: 'tool-call',
    tool: 'gimpshop.set_layer_properties',
  }));
  await openAgentRun(page, 'CR6b provider seat has no marks', 'compact-raster');
  targetHandle = await activeAgentLayerHandle(page);
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  const canvas = page.locator('#canvas-workspace');
  await expect(canvas.locator('[data-transient-canvas-marks="true"]')).toHaveCount(0);

  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Set the active layer opacity to 60%.',
  );

  await expect(
    workspace.getByRole('heading', { name: 'Applied — Review Result' }),
  ).toBeVisible();
  // The pre-CR6 surface, exactly: the diff viewer is there and the photograph
  // is unmarked. A poll, not an instant read, so a late publication would fail
  // this rather than slip through between renders.
  await expect(workspace.getByRole('heading', { name: 'Checkpoint Visual Diff' })).toBeVisible();
  await expect(canvas.locator('[data-transient-canvas-marks="true"]')).toHaveCount(0);
  browserErrors.assertClean();
});

test('a whole Look, up to and including the applied edit, issues no provider request', async ({
  baseURL,
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  /*
   * What counts as a provider request, and why a URL substring does not.
   *
   * Under the dev server every module is fetched over HTTP by its source path,
   * so `/openai|anthropic|googleapis/` matched four of the app's OWN modules
   * (`/src/lib/automation/provider/openaiBrowser.ts` and friends, pulled in by
   * the workspace's stored-provider read) and failed a scenario in which
   * nothing whatsoever had left the device. The two signals that actually mean
   * "a provider was asked something" are: a request to another ORIGIN, and a
   * request to the companion proxy that is not one of its two seat probes —
   * `/__gimpshop/local-ai/status` and `/__gimpshop/local-ai/agent/status` are
   * how the app learns the seat is keyless in the first place, and they carry
   * neither goal nor pixels. A turn, a plan, a region suggestion or an inbox
   * poll on that prefix is a provider request and fails this test.
   */
  if (!baseURL) throw new Error('The Agent Run config always sets baseURL; a missing one means the wrong config is running.');
  const appOrigin = new URL(baseURL).origin;
  const outbound: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    // `data:` and `blob:` never leave the device; everything else is counted.
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (url.origin !== appOrigin) {
      outbound.push(request.url());
      return;
    }
    if (!url.pathname.startsWith('/__gimpshop/')) return;
    if (url.pathname === PLANNING_STATUS_PATH || url.pathname === STATUS_PATH) return;
    outbound.push(request.url());
  });
  await openLookEligibleEditor(page, 'CR6 look is local');
  const workspace = agentRunWorkspaceRegion(page);
  await pressLook(page);
  const row = workspace.locator('[data-agent-look-region="true"] [data-agent-look-finding-id]').first();
  await expect(row).toBeVisible();
  await row.hover();
  await row.focus();
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await editorMutationState(page)).undo)
    .toBeGreaterThan(0);
  expect(outbound).toEqual([]);
  // And no consent surface was involved: Look is not a run.
  await expect(workspace.getByTestId('agent-run-interactive-s-consent')).toHaveCount(0);
  browserErrors.assertClean();
});

/* ---------------------------------------------------------------------------
 * CR7 / ADR 0073 — Circle It: a reviewed region becomes a masked duplicate
 * ------------------------------------------------------------------------- */

/**
 * Drags a real marquee over part of the canvas and waits for the selection.
 *
 * A real drag, not a store write: "the existing selection becomes the reviewed
 * region" is only true if the region a person actually draws is the one the
 * composite masks with, and a synthetic selection would prove nothing about
 * the pointer path, the tool, or the document→source resampling in between.
 * The bounds are gated on quiet ground before the press, because a raw press
 * at a stale box lands on empty viewport and fails silently.
 */
async function drawReviewedRegion(page: Page): Promise<void> {
  // The toolbar button, not the `m` shortcut: focus is inside the Layers
  // treegrid after the row click above, and the editor keymap yields the key
  // to the focused surface rather than switching tools underneath it.
  await page.getByRole('button', { name: 'Marquee tool, shortcut M' }).click();
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('marquee');
  const workspace = page.locator('#canvas-workspace');
  await expect(workspace).toBeVisible();
  const box = await workspace.boundingBox();
  if (!box) throw new Error('Canvas workspace bounds are unavailable.');
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.35);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
}

/** The committed layer graph, as three facts a masked duplicate must satisfy. */
async function reviewedRegionLayerState(page: Page): Promise<{
  layers: number;
  masked: readonly string[];
  effectsByLayer: readonly number[];
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    return {
      layers: document?.layers.length ?? 0,
      masked: (document?.layers ?? []).filter((layer) => layer.hasMask).map((layer) => layer.id),
      effectsByLayer: (document?.layers ?? []).map((layer) => layer.effects.length),
    };
  });
}

test('a keyless local adjustment over an existing selection auditions, approves through the strip, commits one masked duplicate in three History steps, and undoes exactly', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  /*
    The reviewed region needs a target inside CR7's proven envelope: an
    unlocked, visible, ROOT raster at normal blend and full opacity with no
    mask and no clipping relationship. The sample opens on a nested text layer,
    so select the base plate the way a person does — by clicking its row.
  */
  await page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { name: 'Base gradient plate', exact: true })
    .click();
  await expect.poll(async () => (await getStatus(page)).activeLayer?.name).toBe('Base gradient plate');
  await drawReviewedRegion(page);

  const before = await editorMutationState(page);
  const beforeLayers = await reviewedRegionLayerState(page);
  // The sample ships one masked layer of its own; every count below is a delta
  // against this baseline rather than an absolute.
  expect(beforeLayers.masked).toHaveLength(1);

  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  await expect(workspace).toBeVisible();
  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Add an exposure adjustment with exposure 0.4.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await primaryAgentAction(workspace).click();

  /*
    The exposure intent measures before it proposes, so the first turn is the
    planner's own bounded `inspect_image` read and it takes the ordinary
    review. Approve it and the act turn follows; the reviewed-region door is
    only reachable from an `add_adjustment` proposal, which is what the second
    turn produces. Reads never mutate, so the loop continues on its own.
  */
  const strip = page.getByTestId('circle-it-review-strip');
  await approvePendingAgentProposal(page, workspace);

  /*
    The exact preview, with "exact" earned rather than claimed: the attribute
    reads `exact` only when CR1's Document lease was admitted AND CR7's
    transient resource plane installed the duplicate's raster and the approved
    mask bytes under that same lease. A Document-only ghost sets `unavailable`
    and offers Cancel alone, because a duplicate rendered without its mask
    shows the adjustment over the WHOLE layer — the opposite of the region
    under review.
  */
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute('data-circle-it-preview', 'exact');
  await expect(strip).toContainText('3 History steps');

  // The audition mutates nothing: the preview is compositor input only.
  expect(await editorMutationState(page)).toMatchObject({
    revision: before.revision,
    undo: before.undo,
  });
  expect((await reviewedRegionLayerState(page)).layers).toBe(beforeLayers.layers);

  const apply = strip.locator('[data-circle-it-action="apply"]');
  await apply.hover();
  await expect(apply).toBeEnabled();
  await apply.click();

  // Three native commands, counted with no discount.
  await expect.poll(async () => (await editorMutationState(page)).undo).toBe(before.undo + 3);
  const after = await reviewedRegionLayerState(page);
  expect(after.layers).toBe(beforeLayers.layers + 1);
  // One new masked layer — the duplicate — and the original keeps its own
  // graph, unmasked, with the effect count it opened with.
  expect(after.masked).toHaveLength(beforeLayers.masked.length + 1);
  expect(await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const original = document?.layers.find((layer) => layer.name === 'Base gradient plate');
    const duplicate = document?.layers.find((layer) => layer.name === 'Base gradient plate copy');
    const layers = document?.layers ?? [];
    return {
      hasMask: duplicate?.hasMask ?? null,
      maskEnabled: duplicate?.maskEnabled ?? null,
      // The adjustment exists only on the copy.
      addedEffect: duplicate?.effects[duplicate.effects.length - 1]?.type ?? null,
      extraEffects: (duplicate?.effects.length ?? 0) - (original?.effects.length ?? 0),
      originalHasMask: original?.hasMask ?? null,
      // "Immediately above the original", in document order.
      immediatelyAbove:
        layers.findIndex((layer) => layer.id === duplicate?.id) -
        layers.findIndex((layer) => layer.id === original?.id),
      // The selection is the person's and stays live: there is no fourth
      // clear-selection command.
      selectionActive: Boolean(document?.selection?.bounds),
    };
  })).toEqual({
    hasMask: true,
    maskEnabled: true,
    addedEffect: 'exposure',
    extraEffects: 1,
    originalHasMask: false,
    immediatelyAbove: 1,
    selectionActive: true,
  });

  // The review is over, and Undo walks the composite back one stage at a time.
  await expect(strip).toHaveCount(0);
  for (let step = 0; step < 3; step += 1) {
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().undo();
    });
  }
  expect(await editorMutationState(page)).toMatchObject({
    revision: before.revision,
    undo: before.undo,
  });
  expect(await reviewedRegionLayerState(page)).toEqual(beforeLayers);
  browserErrors.assertClean();
});

/* --------------------------------------------------------------------------
 * CR5a — the refusal fan (`.codex/cr5-the-fan.md` §10.15, §10.18)
 * -------------------------------------------------------------------------- */

const FAN_REFUSED_GOAL = 'Make it pop somehow.';

/**
 * Runs the keyless planner against a goal it cannot place, and returns the fan.
 *
 * `hover()` before every press is not politeness. The Agent Run column is
 * taller than the viewport, and a raw press at a `boundingBox()` neither
 * scrolls nor complains — it presses empty viewport and the scenario fails on
 * its first assertion with no locator error.
 */
async function refuseAndOpenFan(page: Page, name: string): Promise<Locator> {
  await openLookEligibleEditor(page, name);
  const workspace = agentRunWorkspaceRegion(page);
  await chooseLocalPlanner(workspace);
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(FAN_REFUSED_GOAL);
  const prepare = workspace.getByRole('button', { name: 'Prepare Exact Preview' });
  await expect(prepare).toBeEnabled();
  await prepare.hover();
  await prepare.click();
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(consent).toBeVisible();
  await expect(consent).toBeEnabled();
  await consent.check();
  await waitForAgentRunQuietGround(workspace);
  const ask = primaryAgentAction(workspace);
  await ask.hover();
  await ask.click();
  // The refusal itself, unchanged, is the precondition for everything below.
  const notice = workspace.getByTestId('agent-run-local-planner-notice');
  await expect(notice).toContainText('closed set of explicit non-destructive commands');
  await expect(workspace.getByTestId('agent-run-refusal-redirect')).toBeVisible();
  return workspace.locator('[data-agent-fan-region="true"]');
}

test('a refused goal keeps its refusal and offers two shipped Looks that change nothing', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const fan = await refuseAndOpenFan(page, 'CR5a fan audition');
  const canvas = page.locator('#canvas-workspace');
  await expect(fan).toBeVisible();

  // The exact `look:` half of the versioned table's `pop` row, in order.
  const optionLocator = fan.locator('[data-agent-fan-candidate-id]');
  await expect.poll(async () => optionLocator.count()).toBe(2);
  await expect(optionLocator.first()).toHaveAttribute('data-agent-fan-candidate-id', 'look:clarity-pop');
  await expect(optionLocator.nth(1)).toHaveAttribute('data-agent-fan-candidate-id', 'look:vivid');
  // Quiet ground: nothing has been shown and nothing has been applied.
  await expect(canvas).not.toHaveAttribute('data-transient-document-preview-active', 'true');
  const before = await editorMutationState(page);

  /*
   * The audition sentence is transient by design, so a retrying matcher can
   * sample the DOM after it has been replaced. Install a MutationObserver on
   * the live region on quiet ground, BEFORE the press, and assert over what it
   * recorded rather than over what happens to be there later.
   */
  await fan.locator('[data-agent-fan-status="true"]').evaluate((node) => {
    const seen: string[] = [];
    Reflect.set(window, '__fanAnnouncements', seen);
    new MutationObserver(() => {
      const text = node.textContent ?? '';
      if (text.length > 0 && seen[seen.length - 1] !== text) seen.push(text);
    }).observe(node, { characterData: true, childList: true, subtree: true });
  });

  await optionLocator.first().hover();
  // The compositor is showing a speculative frame under a Canvas-minted lease.
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');
  // And the document has not moved a byte: no revision, no History, no effect.
  expect(await editorMutationState(page)).toEqual(before);
  // The control's own name now says which act the next press performs.
  await expect(optionLocator.first()).toHaveAttribute('aria-label', /^Approve /u);

  /*
   * Escape is the fan region's own key, and a bare `keyboard.press` is the
   * keyboard half of the press-onto-nothing trap: a mouse hover moves no
   * focus, so Chromium delivers the key to `document.body` and it reaches no
   * handler at all. The fan installs no window listener on purpose — the
   * shipped Look list's Escape is its button's (`PropertiesPanel.tsx:764-779`)
   * and CR1's chip host says in as many words that swallowing Escape would
   * take it away from whatever else owns it
   * (`AgentCanvasReplyControls.tsx:468-476`) — so the unaddressed press must
   * leave the audition exactly where it is.
   */
  expect(await fan.evaluate((element) => element.contains(document.activeElement))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');

  // Addressed to the option, the same key restores the committed photograph
  // and applies nothing. This is also the only proof that the key arrives at
  // all: the fan is dock-mounted inside the workspace's keymap boundary, above
  // a canvas that owns Escape for its own placements.
  await optionLocator.first().press('Escape');
  await expect(canvas).not.toHaveAttribute('data-transient-document-preview-active', 'true');
  expect(await editorMutationState(page)).toEqual(before);

  await expect
    .poll(async () => page.evaluate(() => Reflect.get(window, '__fanAnnouncements') as string[]))
    .toEqual(expect.arrayContaining([
      expect.stringContaining('Previewing “Clarity Pop” on the canvas, 1 of 2, shipped Look.'),
      expect.stringContaining('Nothing has been applied.'),
    ]));
  // Never the shipped look-preset region's ending: canvas Space pans.
  const announced = await page.evaluate(() => Reflect.get(window, '__fanAnnouncements') as string[]);
  expect(announced.join(' ')).not.toContain('Enter or Space');
  browserErrors.assertClean();
});

test('approving the Look that is showing lands exactly one undoable edit and closes the fan', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const fan = await refuseAndOpenFan(page, 'CR5a fan commit');
  const canvas = page.locator('#canvas-workspace');
  const optionLocator = fan.locator('[data-agent-fan-candidate-id]');
  await expect.poll(async () => optionLocator.count()).toBe(2);

  await fan.locator('[data-agent-fan-status="true"]').evaluate((node) => {
    const seen: string[] = [];
    Reflect.set(window, '__fanAnnouncements', seen);
    new MutationObserver(() => {
      const text = node.textContent ?? '';
      if (text.length > 0 && seen[seen.length - 1] !== text) seen.push(text);
    }).observe(node, { characterData: true, childList: true, subtree: true });
  });

  const before = await editorMutationState(page);
  const option = optionLocator.first();
  await option.hover();
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');
  expect(await editorMutationState(page)).toEqual(before);

  // The separate, labelled activation of the option that is already showing.
  await option.click();
  await expect.poll(async () => (await editorMutationState(page)).undo).toBe(before.undo + 1);
  const after = await editorMutationState(page);
  expect(after.revision).toBe((before.revision ?? 0) + 1);
  expect(after.effects).toBeGreaterThan(before.effects);
  expect(after.redo).toBe(0);
  const label = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const stack = editor.useEditorStore.getState().history.undoStack;
    return stack[stack.length - 1]?.label ?? null;
  });
  expect(label).toBe('Apply Clarity Pop');
  // The canvas released the speculative frame before the real command landed.
  await expect(canvas).not.toHaveAttribute('data-transient-document-preview-active', 'true');
  // One session, one commit: the options retire with the frame they described.
  await expect.poll(async () => optionLocator.count()).toBe(0);
  // The refusal and its redirect are exactly where they were.
  await expect(agentRunWorkspaceRegion(page).getByTestId('agent-run-refusal-redirect')).toBeVisible();

  await expect
    .poll(async () => page.evaluate(() => Reflect.get(window, '__fanAnnouncements') as string[]))
    .toEqual(expect.arrayContaining([
      expect.stringContaining('Kept “Clarity Pop” as one undoable edit.'),
    ]));
  // And it survives: the acknowledgement is the region's standing sentence.
  await expect(fan.locator('[data-agent-fan-status="true"]'))
    .toContainText('Kept “Clarity Pop” as one undoable edit.');
  browserErrors.assertClean();
});


/* ── CR8a-feed — the critics speak about the frame on the canvas ─────────────
 *
 * ## What only a browser can prove
 * Everything load-bearing about this feed is a GPU readback of two different
 * documents. jsdom can prove the plumbing (and does, in
 * `AgentRunWorkspace.localPlanner.test.tsx`), but only a real compositor can
 * show that the committed half and the DISPLAYED SPECULATIVE half are actually
 * different pixels: `inspectImage` samples the installed document while the
 * canvas is showing a negative transient revision, and cr3b's displayed-frame
 * readback samples the frame itself. If the feed ever read the same document
 * twice, every reading would be "nothing changed" — and in jsdom, with both
 * ports doubled, that mistake is invisible.
 *
 * ## The fixture, and why it is what it is
 * One flat opaque `#f0f0f0` raster: 240/255 is bright enough that a subtle
 * brighten pushes every pixel past the 253/255 clip threshold, and far enough
 * below it that the committed document clips nothing at all. So the before
 * half measures 0 bp of clipped highlights and the after half measures the
 * whole image, which makes the finding deterministic instead of dependent on
 * the content of a photograph. Any flat colour in that band would do; the
 * point is the asymmetry, not the number.
 *
 * "Make it a little brighter." routes through cr2's word table to the shipped
 * `brighten-subtle` preset, so this lands on the plan seat — the same seat
 * cr3c's rail mounts on, which is what lets one scenario prove the reading is
 * re-derived when the handle moves.
 */
async function openCriticFixtureEditor(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  await page.evaluate(async (fileName) => {
    const api = (window as Window & {
      gimpshopAutomation?: { openImageDataUrl: (request: { dataUrl: string; name: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    const source = document.createElement('canvas');
    source.width = 96;
    source.height = 96;
    const context = source.getContext('2d');
    if (!context) throw new Error('No 2D context for the critic fixture.');
    // Bright, opaque, and deliberately BELOW the clip threshold.
    context.fillStyle = '#f0f0f0';
    context.fillRect(0, 0, 96, 96);
    await api.openImageDataUrl({ dataUrl: source.toDataURL('image/png'), name: fileName });
  }, `${name}.png`);
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  await settleRender(page);
  await openLegacyAgentRunWorkspace(page);
  await expect(agentRunWorkspaceRegion(page)).toBeVisible();
}

test('speaks a measured clipping reading about the displayed frame, and re-derives it with the handle', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openCriticFixtureEditor(page, 'CR8a-feed critic voices');
  const workspace = agentRunWorkspaceRegion(page);
  const canvas = page.locator('#canvas-workspace');
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await expect(
    page.getByRole('region', { name: AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY }),
  ).toHaveCount(0);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Make it a little brighter.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await waitForAgentRunQuietGround(workspace);
  await primaryAgentAction(workspace).click();

  const card = workspace.getByTestId('agent-run-plan-review');
  await expect.poll(async () => card.count()).toBe(1);
  await expect(canvas).toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  const before = await editorMutationState(page);

  // The reading, about the frame the compositor is presenting.
  const suggestions = page.getByRole('region', {
    name: AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  });
  await expect(suggestions).toHaveCount(1);
  const printer = CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'];
  const clipping = suggestions.locator(
    '[data-critic-code="highlight-clipping-introduced"]',
  );
  await expect(clipping).toHaveCount(1);
  await expect(clipping).toContainText(printer.label);
  await expect(clipping).toContainText(printer.stance);
  // A magnitude the evaluator wrote, not a word this surface chose.
  await expect(clipping).toContainText(/\d+\.\d%/u);
  // One measured frame means no honest alternative, so the reading is text.
  await expect(suggestions.getByRole('button')).toHaveCount(0);
  await expect(suggestions).toContainText(AGENT_CRITIC_NO_ALTERNATIVE_COPY);
  // A reading is copy: nothing has been staged, committed, or approved.
  expect(await editorMutationState(page)).toEqual(before);

  // Move the handle to the neutral end. The frame changes, so the reading is
  // re-derived from the new pixels — and those pixels no longer clip.
  const thumb = page.getByRole('slider', { name: 'Proposal strength' });
  await expect(thumb).toBeVisible();
  await expect(thumb).toHaveAttribute('aria-valuetext', /^100% strength\./);
  // `locator.press` addresses the rail's own tab stop. A bare `keyboard.press`
  // here would land on `document.body`, which owns no rail.
  await thumb.press('Home');
  await expect(thumb).toHaveAttribute('aria-valuetext', /^0% strength\./);
  await expect(clipping).toHaveCount(0);
  expect(await editorMutationState(page)).toEqual(before);

  // And back up: the reading returns for the frame that does clip, which is
  // what proves the withdrawal above was a measurement and not a teardown.
  await thumb.press('End');
  await expect(thumb).toHaveAttribute('aria-valuetext', /^200% strength\./);
  await expect(clipping).toHaveCount(1);

  // The voice changed no commit path: `Approve Plan` is still the one press
  // that approves a plan, and it still produces exactly one undoable edit.
  await thumb.press('Escape');
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  await approvePendingAgentProposal(page, workspace);
  await expect
    .poll(async () => (await editorMutationState(page)).revision)
    .toBe((before.revision ?? 0) + 1);
  expect((await editorMutationState(page)).undo).toBe(before.undo + 1);
  browserErrors.assertClean();
});

/**
 * CR8c-wire — the editor Guard, from the choice that makes it reachable to the
 * measured sentence on the canvas (north-star §11.37).
 *
 * WHY THE FIRST PRESS IS THE ONLY PRESS, AND WHAT IT PROVES. This scenario used
 * to select Gemini before selecting the local planner, because
 * `AgentRunSourceSelector` rendered each radio `checked` from the EFFECTIVE
 * source: with `'auto'` and a companion that has not answered, the effective
 * source is already the local planner, its radio was already checked, and a
 * press on a checked radio changes no checkedness and so fires no change event.
 * The detour hid a shipped defect. On the free/offline static artifact the local
 * planner is the ONLY card, there is nothing to select away from and back, and
 * `runSourceChoice` could therefore never leave `'auto'` — the explicit keyless
 * choice CR8 §2.1 constraint 1 binds the Guard to was unreachable, so the Guard
 * shipped reachable on provider builds and dead on the keyless one.
 *
 * The radios now render the RETAINED CHOICE, so the press below is the operator's
 * first and only gesture, made on the source that was already effective — the
 * static artifact's whole interaction, replayed on the seat this project can
 * boot. The two assertions before it (nothing checked; the summary already
 * naming the local planner) are what pin the fix: with `checked` restored to the
 * effective source the first goes red immediately, and the Guard below never
 * appears.
 *
 * WHAT THIS PROJECT CANNOT BOOT. `chromium-agent-run` serves the dev build with
 * `GIMPSHOP_LOCAL_AI=1`, so `__LOCAL_AI_COMPANION__` is true and the picker
 * always offers the companion card; a selector rendering local-planner ALONE
 * belongs to the standalone artifact and its own suite
 * (`agent-run.shipped.browser.spec.ts`). What is identical across the two is the
 * code path under test — `'auto'` + an already-effective local planner + one
 * press — and that is what runs here.
 *
 * WHY THE BASE LAYER IS SELECTED FIRST. The layered sample opens with the small
 * `Editable headline text` layer active, and the Guard's critics read a
 * DOCUMENT-scope inspection. An edit confined to a headline moves almost
 * nothing in that reading, so a scenario driven on the default active layer
 * measures a true "nothing happened" and proves nothing about the wire.
 *
 * WHY THE LAZY ROOTS ARE AWAITED BEFORE THE EDIT. The coach seeds its baseline
 * — one inspection of the exact committed canvas — only after
 * `editor-coach-lazy` and the evaluator have loaded. A command that commits
 * before the baseline exists is dropped rather than queued (§3.4), so the gate
 * is on quiet ground BEFORE the menu press, not a retry after it.
 *
 * `AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1` ships `false` (north-star §11.19 item
 * 4), so the shipped build renders the line and no correction control. That is
 * asserted here as the shipped state, not worked around.
 */
test('measures a keyless hand edit on the canvas and leaves every provider seat unchanged', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await prepareAgentRunEditor(page, 'Guard wire proof', true);
  await page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { exact: true, name: 'Base gradient plate' })
    .click();
  await settleRender(page);
  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(workspace).toBeVisible();
  const guard = page.getByRole('group', { exact: true, name: 'Guard' });

  // Nothing has been chosen: the coach is absent, not empty.
  await expect(guard).toHaveCount(0);

  const source = workspace.getByTestId('agent-run-source-disclosure');
  await source.locator("summary[aria-label='Run source']").click();
  const gemini = workspace.getByTestId('agent-run-source-gemini');
  const localPlanner = workspace.getByTestId('agent-run-source-local-planner');

  // The seat the static artifact is always on: the local planner is already the
  // source a run would use — the summary says so — and nobody has chosen it.
  await expect(workspace.getByTestId('agent-run-source-summary')).toHaveText(
    'Local planner',
  );
  await expect(localPlanner).not.toBeChecked();
  await expect(gemini).not.toBeChecked();
  await expect(localPlanner).toBeEnabled();

  // The gate, armed BEFORE the press that starts the fetches.
  // `performance.getEntriesByType('resource')` cannot answer this — its buffer
  // holds 250 entries and a Vite dev boot spends them long before the coach is
  // asked for, so the timeline reports zero for a fetch that plainly happened.
  const coachFetched = page.waitForRequest(
    (request) => /editor-coach-lazy/u.test(request.url()),
    { timeout: 60_000 },
  );
  const evaluatorFetched = page.waitForRequest(
    (request) => /agent-learn-lazy|agentEditCritic/u.test(request.url()),
    { timeout: 60_000 },
  );
  await localPlanner.check();
  await expect(localPlanner).toBeChecked();
  await coachFetched;
  await evaluatorFetched;
  await settleRender(page);

  // Two hand edits through the real menu, outside any run.
  //
  // The first is deliberately inert: `Exposure` ships 0 stops and a 0 black
  // level, so the command commits and the pixels do not move. A clean report is
  // a MEASUREMENT and has to say so — this is the case that used to render
  // "This edit was not measured." at the exact moment everything had been
  // checked. The second is `Threshold`, whose shipped defaults (low 0.5, high
  // 1) drive every pixel of the base plate to black or white, so the movement
  // the first Guard line speaks about is unambiguous.
  const before = await getStatus(page);
  const status = guard.locator('p').first();
  const openImageMenu = async (item: string): Promise<void> => {
    await page.getByRole('button', { exact: true, name: 'Image' }).click();
    // The Image menu's op tail is grouped one submenu per registry category.
    // Every item this helper is asked for — Exposure, Threshold, Invert — is a
    // Tone op, so the hop is fixed.
    await page.getByRole('menuitem', { exact: true, name: 'Tone' }).click();
    const entry = page.getByRole('menu', { name: 'Tone' }).getByRole('menuitem', { exact: true, name: item });
    await expect(entry).toBeEnabled();
    await entry.click();
  };

  await openImageMenu('Exposure');
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);
  await expect(guard).toHaveCount(1);
  await expect(status).toHaveText(EDITOR_GUARD_COPY_V1.clean);
  // §3.5's authority disclosure rides with every visible Guard output.
  await expect(guard.getByText(EDITOR_GUARD_COPY_V1.authorityDisclosure)).toHaveCount(1);
  // Nothing was found, so there is no condition to hide and no control at all.
  await expect(guard.getByRole('button')).toHaveCount(0);

  await openImageMenu('Threshold');
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 2);
  // The sentence is the bench's, and it carries a number: the measured
  // magnitude of what the committed command did to the pixels.
  await expect(status).toHaveText(/^Guard · .*\d+(?:\.\d+)?%/u);

  // Offers ship disabled, so the only control is the suppression button — and
  // it names the same condition the line just measured, which is what proves
  // the control and the sentence describe one finding rather than two.
  await expect(guard.getByRole('button')).toHaveCount(1);
  await expect(guard.getByRole('button', { name: /^Approve / })).toHaveCount(0);
  await expect(
    guard.getByRole('button', { exact: true, name: EDITOR_GUARD_COPY_V1.backToReview }),
  ).toHaveCount(0);
  const suppressLabel = (await guard.getByRole('button').innerText()).trim();
  const condition = /^Hide (.+) notices for 7 days$/u.exec(suppressLabel);
  expect(condition, suppressLabel).not.toBeNull();
  expect((await status.innerText()).toLowerCase()).toContain(
    (condition as RegExpExecArray)[1],
  );

  // Back to a provider seat. The line goes with the choice.
  await gemini.check();
  await expect(guard).toHaveCount(0);

  // And a further hand edit on that seat measures nothing at all: the coach is
  // not merely hidden, it is not mounted.
  await openImageMenu('Invert');
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 3);
  await expect(guard).toHaveCount(0);

  browserErrors.assertClean();
});

/* ── CR8-evidence — the critics on a Look audition ────────────────────────────
 *
 * cr8a-feed fed the proposal and plan seats and refused Look's, because Look's
 * one speculative frame is admitted, held and revoked inside cr6's controller
 * rather than by the workspace (its fifth deviation, north-star § 11.36). With
 * the controller in scope the audition is measurable by exactly the mechanism
 * that lane built — and this is the browser half of that, because three things
 * only a real browser has must be true at once: a GPU readback of the committed
 * photograph, a second readback of the exact staged frame the compositor is
 * presenting, and the peek strip Look's host renders into.
 *
 * ## Why 375 x 812
 * Look's chip host is peek-only by its own rule: on the desktop column the
 * findings region already IS the accessible twin of the canvas pins, so
 * mounting the host there too would put a second listbox of the same findings
 * on screen. The reading therefore lives where the host does. `test.use`
 * scopes the viewport to this block; every other scenario in this file keeps
 * the project's desktop viewport.
 *
 * ## The fixture, and why it is what it is
 * The shipped Look fixture above is flat WHITE — already clipped everywhere —
 * so a correction cannot INTRODUCE clipping there and the critic would have
 * nothing true to say. This one is an opaque two-tone dark frame: #141414 over
 * #3c3c3c. Every cell then measures a tone spread at or under Look's own
 * threshold, so Look reports exactly one finding and stages Auto Contrast; and
 * stretching a 20..60 range to the full domain puts half the coverage weight at
 * the ceiling, so the staged frame clips highlights the committed one does not.
 * The asymmetry is the point: each half must be read from its own document or
 * the subtraction has no finding in it.
 */
test.describe('CR8-evidence: a Look audition carries the critics’ reading', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 812, width: 375 } });

  async function openLookClippingFixtureEditor(page: Page, name: string): Promise<void> {
    await openFreshEditor(page);
    await expect
      .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
      .toBe(true);
    await page.evaluate(async (fileName) => {
      const api = (window as Window & {
        gimpshopAutomation?: {
          openImageDataUrl: (request: { dataUrl: string; name: string }) => Promise<unknown>;
        };
      }).gimpshopAutomation;
      if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
      const source = document.createElement('canvas');
      source.width = 96;
      source.height = 96;
      const context = source.getContext('2d');
      if (!context) throw new Error('No 2D context for the Look clipping fixture.');
      context.fillStyle = '#141414';
      context.fillRect(0, 0, 96, 96);
      context.fillStyle = '#3c3c3c';
      context.fillRect(0, 48, 96, 48);
      await api.openImageDataUrl({ dataUrl: source.toDataURL('image/png'), name: fileName });
    }, `${name}.png`);
    // The fixture's own postcondition, asserted before anything depends on it.
    await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
    await settleRender(page);
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().setExperienceMode('pro');
    });
    await openLegacyAgentRunWorkspace(page);
    await expect(agentRunWorkspaceRegion(page)).toBeVisible();
  }

  test('speaks about the staged correction, and loses the reading with it', async ({
    page,
  }) => {
    const browserErrors = collectBrowserErrors(page);
    await openLookClippingFixtureEditor(page, 'CR8 look reading');
    const workspace = agentRunWorkspaceRegion(page);
    const canvas = page.locator('#canvas-workspace');
    await pressLook(page);

    const region = workspace.locator('[data-agent-look-region="true"]');
    await expect(region).toBeVisible();
    const row = region.locator('[data-agent-look-finding-id]').first();
    await expect(row).toBeVisible();
    const before = await editorMutationState(page);

    // Quiet ground: measuring drew no reading, because nothing is auditioned.
    await expect(page.locator('[data-critic-frame-voices="true"]')).toHaveCount(0);

    /*
      `hover()` before the press scrolls the row into view and waits for it to
      be the event target — the Agent Run column is taller than 812 px and a
      raw press at a bounding box would land on empty viewport with no locator
      error at all.

      Nothing is addressed to the ROW after this. The audition is what puts
      cr1's sheet into peek, and peek takes the whole review column out of the
      tree, so a second call on the row waits forever on an element the product
      has correctly made unreachable (measured in Chromium, 2026-09-05). From
      here the strip is the surface, which is the point of the strip.
    */
    await row.hover();
    await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');

    const suggestions = page.getByRole('region', {
      name: AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
    });
    await expect(suggestions).toBeVisible({ timeout: 30_000 });
    const printer = CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'];
    const clipping = suggestions.locator(
      '[data-critic-code="highlight-clipping-introduced"]',
    );
    await expect(clipping).toHaveCount(1);
    await expect(clipping).toContainText(printer.label);
    await expect(clipping).toContainText(printer.stance);
    await expect(clipping).toContainText(/\d+\.\d%/u);

    // A reading is copy: the audition applied nothing, and the region that
    // carries it offers nothing to press.
    await expect(suggestions.getByRole('button')).toHaveCount(0);
    expect(await editorMutationState(page)).toEqual(before);

    // The audition ends through the strip's own fixed return control — cr1's
    // `Back to Review`, which for Look means "stop auditioning this finding".
    // The reading goes with the frame it described.
    const strip = page.getByRole('region', { exact: true, name: 'Agent Preview Controls' });
    await strip
      .getByRole('button', { exact: true, name: AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY })
      .click();
    await expect(page.locator('[data-critic-frame-voices="true"]')).toHaveCount(0);
    expect(await editorMutationState(page)).toEqual(before);
    browserErrors.assertClean();
  });
});
