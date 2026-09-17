// Shared constants, request shapes and helpers of the Agent Run browser suite. They were the
// preamble of `agent-run.browser.spec.ts` until FIX1 split that five-minute file into three so
// Playwright can spread it across workers; the bodies are unchanged, only exported.
// Not a spec: the name carries no `.browser.spec.ts`, so no project collects it.
import { openCompactAgentDocument, type CompactAgentFixture } from './compact-agent-fixtures';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import {
  AGENT_RUN_DEFAULT_BUDGET_V1,
  fingerprintAgentProposalV1,
  parseAgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { fingerprintAgentResponseCorrelationV2 } from '@/lib/automation/provider/agentCompanion';
import type { AgentSelectRectProposalV2 } from '@/lib/automation/agent/agentObservationContractV2';
import {
  CHECKPOINT_STATUS_COPY,
  agentRunDirectProviderConsentSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';
import {
  askEntryButton,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
} from './helpers';

export const STATUS_PATH = '/__gimpshop/local-ai/agent/status';
export const PLANNING_STATUS_PATH = '/__gimpshop/local-ai/status';
export const TURN_PATH = '/__gimpshop/local-ai/agent/turn';
export const companionProposalActionIdByPage = new WeakMap<Page, string>();
export interface AgentRequest {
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

export interface AgentAutomationWindow {
  gimpshopAutomation?: {
    createBlankDocument: (payload: {
      height: number;
      name: string;
      width: number;
    }) => Promise<unknown>;
  };
}

export async function installReadyCompanion(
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

export function expectedCompanionProposalActionId(page: Page): string {
  const actionId = companionProposalActionIdByPage.get(page);
  if (!actionId) throw new Error('No companion proposal action id was published for this page.');
  return actionId;
}

export async function prepareAgentRunEditor(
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

export async function openAgentRun(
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
export async function openAgentRunLedger(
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
export async function closeAgentRunLedger(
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

export function primaryAgentAction(workspace: ReturnType<Page['getByRole']>) {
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
export async function openSteps(
  workspace: ReturnType<Page['getByRole']>,
): Promise<ReturnType<Page['getByRole']>> {
  await workspace.locator('[data-agent-intake-affordance="steps"]').click();
  const host = workspace.getByTestId('agent-run-steps-pause');
  await expect(host).toBeVisible();
  return host;
}

export async function expectFreshPreviewRecapture(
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
export const AGENT_CONSENT = agentRunDirectProviderConsentSentenceV1(
  'Google Gemini',
  AGENT_RUN_DEFAULT_BUDGET_V1,
);
export const ACTIVE_DOCUMENT_SWITCHED_PREFIX =
  CHECKPOINT_STATUS_COPY['active-document-switched'].split('.', 1)[0] ??
  CHECKPOINT_STATUS_COPY['active-document-switched'];

/**
 * A provider response is only a proposed local action.  This helper keeps the
 * browser suite honest about the separate, human-owned approval boundary: no
 * document revision or history entry may appear between receiving the proposal
 * and clicking its one-use Approve control.
 */
export async function approvePendingAgentProposal(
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
export async function prepareAndRunProviderGoal(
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

export async function reviewAndApproveAgentProposal(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  await workspace.getByRole('button', { name: 'Review & Continue' }).click();
  await approvePendingAgentProposal(page, workspace);
}

export async function activeAgentLayerHandle(page: Page): Promise<string> {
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

export async function agentRunDocumentFacts(page: Page): Promise<{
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

export type AgentRunLayerStoreFacts = {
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

export async function agentRunLayerStoreFacts(page: Page): Promise<AgentRunLayerStoreFacts> {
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

export async function closeAgentWorkspaceAndAssertAdjustmentLayer(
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

export function reviewedProcedureJson(
  steps: readonly Record<string, unknown>[],
): string {
  return JSON.stringify({
    version: 'agent-procedure-v1',
    title: 'Two checked layer edits',
    steps,
  });
}

export async function editorMutationState(page: Page): Promise<{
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