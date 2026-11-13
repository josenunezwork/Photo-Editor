import {
  expect,
  test,
  type Page,
  type Route,
} from '@playwright/test';

import {
  AGENT_RUN_DEFAULT_BUDGET_V1,
  fingerprintAgentResponseCorrelationV2,
  parseAgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  askHost,
  collectBrowserErrors,
  expectHitTarget,
  openFreshEditor,
  openLayeredSample,
  openAskFromTopBar,
  legacyAgentRunWorkspace,
  selectAgentIntakePace,
} from './helpers';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import {
  AGENT_INTAKE_STEPS_COPY,
  AUTOPILOT_COPY,
} from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { STEPS_INTAKE_FIXTURE_V3 } from '@/ui/automation/agentRun/autopilot/steps/stepsIntakeFixtures';
import { STEPS_PAUSE_COPY } from '@/ui/automation/agentRun/autopilot/steps/stepsPauseCopy';

/*
 * ADR 0088 invariant 2, driven through a real Autopilot task in the browser:
 * "A pause consumes no turn, request, observation or mutation attempt."
 *
 * Two pauses exist and each is proved here against the run's own settlement
 * row (`agentAutopilotSettlement.ts`, the counts-only receipt the run writes
 * to local history) and against the mocked companion route's request count:
 *
 *   1. the REGION pause (`useRegionPause`) — a spatial goal pauses the task in
 *      place before its first provider dispatch; cancelling it puts the run
 *      back at `paused` and only the person's Stop settles it. Its settlement
 *      counts must equal those of a run the same fixture stopped before its
 *      first dispatch with no pause at all.
 *   2. the STEPS pause (`useStepsPause`) — a step list admitted at the one
 *      intake declares `checked-local`, and the intake fence pauses the task
 *      on its steps instead of entering a model turn. The companion route
 *      must see zero turn requests across open, Close Steps and Stop.
 *
 * The mocked companion route, the opener, the history reader and
 * `expectRungControls` are copied from `autopilot.agent-run.browser.spec.ts`
 * (none of them is exported); the source is named at each copy.
 */

const AGENT_STATUS_PATH = '/__gimpshop/local-ai/agent/status';
const PLANNING_STATUS_PATH = '/__gimpshop/local-ai/status';
const AGENT_TURN_PATH = '/__gimpshop/local-ai/agent/turn';

/** The ONE prompt (OAS M4 decision 7): the reviewed goal field's own label. */
const AGENT_RUN_GOAL_LABEL = 'Agent Run goal';

/**
 * A goal `agentGoalRequiresLocalRegionReview` classifies: an action word
 * ("remove") within twelve words of a target word ("logo"), no negation.
 */
const SPATIAL_GOAL = 'Remove the logo from this photo.';
/** The same fixture's control goal: nothing in it classifies as spatial. */
const PLAIN_GOAL = 'Give this photo a polished evening finish.';

/*
 * Copied from `autopilot.agent-run.browser.spec.ts` (`autopilotPanel`): the
 * panel is a PART of the one surface; its status line, Stop and terminal
 * block are scoped to it.
 */
const autopilotPanel = (workspace: ReturnType<Page['locator']>) =>
  workspace.locator('[data-autopilot-panel="true"]');

type ToolProposal = Readonly<{
  args: Record<string, unknown>;
  kind: 'tool-call';
  tool: string;
}>;

type FinishProposal = Readonly<{
  kind: 'finish';
  outcomeCode: 'completed' | 'no-safe-action' | 'needs-user-input' | 'budget-exhausted';
}>;

type ModelProposal = ToolProposal | FinishProposal;

interface AutopilotTurnRequest {
  readonly budget: typeof AGENT_RUN_DEFAULT_BUDGET_V1;
  readonly observation: {
    readonly documentGraph?: { readonly activeHandle: string | null };
    readonly observationDigest: string;
  };
  readonly runId: string;
  readonly turn: number;
  readonly interactionMode?: 'autopilot';
}

interface AutopilotModel {
  /** Provider-side counts reported by each valid server response. */
  readonly providerRequestCounts: number[];
  readonly requests: AutopilotTurnRequest[];
  readonly requestCount: () => number;
}

/*
 * Copied from `autopilot.agent-run.browser.spec.ts` (`installAutopilotModel`)
 * without the hold/abort/raw-response options this file does not use. The
 * fixture answers every turn it is asked with a valid typed proposal, which
 * is what makes "the route saw zero requests" a claim about the run and not
 * about a fixture that refused to answer.
 */
async function installAutopilotModel(
  page: Page,
  proposals: readonly ModelProposal[],
): Promise<AutopilotModel> {
  const providerRequestCounts: number[] = [];
  const requests: AutopilotTurnRequest[] = [];
  let turnRequests = 0;

  await page.route('**' + AGENT_STATUS_PATH, async (route) => {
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
      }),
      status: 200,
    });
  });
  await page.route('**' + AGENT_TURN_PATH, async (route: Route) => {
    turnRequests += 1;
    const request = route.request().postDataJSON() as AutopilotTurnRequest;
    requests.push(request);

    if (request.interactionMode !== 'autopilot') {
      throw new Error('Autopilot fixture received a request without interactionMode=autopilot.');
    }

    const fixture = proposals[request.turn - 1] ?? proposals[proposals.length - 1];
    if (!fixture) throw new Error(`No Autopilot model fixture for turn ${request.turn.toString()}.`);

    const proposal = fixture.kind === 'tool-call' && fixture.args.layer === '$active'
      ? { ...fixture, args: { ...fixture.args, layer: request.observation.documentGraph?.activeHandle } }
      : fixture;
    const parsed = parseAgentProposalV1(proposal);
    if (!parsed) throw new Error('Autopilot model fixture is not a valid typed proposal.');
    const { actionDigest } = await fingerprintAgentResponseCorrelationV2(
      parsed,
      undefined,
      undefined,
      'autopilot',
    );
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        proposal: {
          actionDigest,
          actionId: `autopilot-browser-action-${request.turn.toString()}`,
          basedOnObservationDigest: request.observation.observationDigest,
          model: 'gemini-3.6-flash',
          profile: 'agentic-reasoning-v1',
          proposal: parsed,
          runId: request.runId,
          turn: request.turn,
          version: 'agent-run-v1',
        },
        providerRequestCount: 1,
      }),
      status: 200,
    });
    providerRequestCounts.push(1);
  });

  return {
    providerRequestCounts,
    requestCount: () => turnRequests,
    requests,
  };
}

/*
 * Copied from `autopilot.agent-run.browser.spec.ts` (`openAutopilot`): the
 * one surface, on rung A, returned as the WORKSPACE region.
 */
async function openAutopilot(page: Page): Promise<ReturnType<Page['locator']>> {
  if (await page.locator('[data-agent-run-topbar-shortcut]').count()) await openAskFromTopBar(page);
  else await page.getByRole('button', { name: ASK_ENTRY_COPY.open, exact: true }).click();
  const host = askHost(page);
  // ASK6: Advanced Details folded into Ask's one More Options disclosure, below the box.
  const advanced = host.getByText(ASK_COPY.moreOptions, { exact: true });
  await expectHitTarget(advanced);
  await advanced.click();
  const entry = host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true });
  await expect(entry).toBeVisible();
  await entry.click();
  const workspace = legacyAgentRunWorkspace(page);
  await expect(workspace).toHaveCount(1);
  await expect(workspace).toBeVisible();
  await selectAgentIntakePace(workspace, 'dont-stop');
  await expect(workspace.locator('[data-autopilot-panel="true"]')).toBeVisible();
  await expect(workspace.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL })).toBeVisible();
  await expect(workspace.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true })).toHaveCount(1);
  return workspace;
}

/* Copied from `autopilot.agent-run.browser.spec.ts` (`editorSnapshot`), history only. */
async function undoDepth(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().history.undoStack.length;
  });
}

/* Copied from `autopilot.agent-run.browser.spec.ts` (`autopilotHistory`). */
async function autopilotHistory(page: Page) {
  return page.evaluate(async () => {
    const { defaultAgentRunHistoryStore } = await import('/src/lib/automation/agent/run/agentRunHistoryStore.ts');
    const listed = await defaultAgentRunHistoryStore().list();
    if (listed.status !== 'listed') throw new Error('Autopilot history unavailable.');
    return listed.entries.filter(entry => entry.autopilot !== undefined).map(entry => ({
      id: entry.id, goalText: entry.goalText, autopilot: entry.autopilot,
    }));
  });
}

/*
 * Copied verbatim from `autopilot.agent-run.browser.spec.ts`
 * (`expectRungControls`, ADR 0088 § Receipt's named inversion), with
 * `editorSnapshot(page).history.undo` read through `undoDepth` above.
 */
type AgentIntakeRungV1 = 'task' | 'each-mutation' | 'marked-region' | 'checked-local';

const REVIEWED_CONSENT_CONTROLS = [
  'Prepare Exact Preview',
  'Approve',
  'Approve And Run',
  'Continue',
  'Keep Result',
  'Keep',
] as const;

async function expectRungControls(
  page: Page,
  rung: AgentIntakeRungV1,
  phase: 'during-run' | 'after-settlement' = 'during-run',
): Promise<void> {
  const workspace = legacyAgentRunWorkspace(page);
  if (rung === 'task') {
    for (const label of REVIEWED_CONSENT_CONTROLS)
      await expect(workspace.getByRole('button', { name: label, exact: true })).toHaveCount(0);
    await expect(workspace.getByRole('checkbox', { name: /consent|approval|review/u })).toHaveCount(0);
    if (phase === 'after-settlement') {
      const edits = await undoDepth(page);
      await expect(
        workspace.getByRole('region', { name: 'Run rollback', exact: true }),
      ).toHaveCount(edits > 0 ? 1 : 0);
    }
    return;
  }
  if (rung === 'each-mutation') {
    await expect(
      workspace.getByRole('button', { name: 'Prepare Exact Preview', exact: true }),
    ).toHaveCount(1);
    await expect(
      workspace.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }),
    ).toHaveCount(0);
    return;
  }
  if (rung === 'marked-region') {
    await expect(
      page.getByRole('button', { name: 'Return to This Run', exact: true }),
    ).toHaveCount(1);
    return;
  }
  await expect(workspace.getByTestId('agent-run-steps-pause')).toHaveCount(1);
}

/* Copied from `autopilot.agent-run.browser.spec.ts` (`terminalPanel`). */
async function terminalPanel(page: Page, outcome: string): Promise<void> {
  const panel = page.locator('[data-autopilot-panel="true"]');
  await expect(panel).toHaveAttribute('data-autopilot-outcome', outcome);
  await expect(panel).toHaveAttribute('data-autopilot-stage', 'terminal');
  await expectRungControls(page, 'task', 'after-settlement');
}

/**
 * The counts a pause could have spent AFTER the run's initial preview, and
 * nothing else. Two fields of the settlement row are deliberately outside
 * this projection: `elapsedMs` is wall-clock and differs between any two
 * runs, and `visualObservations` is asserted on its own because the one
 * observation every task run spends — the initial exact preview the dispatch
 * effect prepares with `resetVisualBudget` — precedes the spatial route and
 * the intake fence alike, so it is the run's, not the pause's.
 */
type SpendableCounts = Readonly<{
  mutationAttempts: number;
  providerRequestsObserved: number | null;
  providerRequestsUpperBound: number | null;
  provenMutationSuccesses: number;
  turns: number;
}>;

function spendable(counts: {
  readonly mutationAttempts: number;
  readonly providerRequestsObserved: number | null;
  readonly providerRequestsUpperBound: number | null;
  readonly provenMutationSuccesses: number;
  readonly turns: number;
}): SpendableCounts {
  return {
    mutationAttempts: counts.mutationAttempts,
    providerRequestsObserved: counts.providerRequestsObserved,
    providerRequestsUpperBound: counts.providerRequestsUpperBound,
    provenMutationSuccesses: counts.provenMutationSuccesses,
    turns: counts.turns,
  };
}

/** A settled rung-D run: its terminal row, with the steps surface still on the one surface. */
async function terminalStepsRun(page: Page, outcome: string): Promise<void> {
  const panel = page.locator('[data-autopilot-panel="true"]');
  await expect(panel).toHaveAttribute('data-autopilot-outcome', outcome);
  await expect(panel).toHaveAttribute('data-autopilot-stage', 'terminal');
  await expectRungControls(page, 'checked-local');
}

/** The run is live and unsettled: no terminal row, no history entry, Stop offered. */
async function expectRunPausedUnsettled(page: Page, historyLength: number): Promise<void> {
  const workspace = legacyAgentRunWorkspace(page);
  await expect(workspace).toBeVisible();
  const panel = autopilotPanel(workspace);
  await expect(panel.getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true })).toBeVisible();
  await expect(panel).not.toHaveAttribute('data-autopilot-stage', 'terminal');
  expect((await autopilotHistory(page)).length).toBe(historyLength);
}

test('a cancelled region pause spends nothing: its settlement counts equal a run stopped before its first dispatch', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  /*
   * The fixture WOULD edit if asked: turn 1 applies a look, turn 2 finishes.
   * Both runs below are stopped before the route is ever asked, so the
   * fixture's willingness is what makes a zero on the route a fact about the
   * run rather than about the mock.
   */
  const model = await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'cool-cinema' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const workspace = await openAutopilot(page);

  // ── Run 1: the spatial goal pauses the task in place, before any dispatch.
  await workspace.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill(SPATIAL_GOAL);
  await workspace.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();

  // The pause renders IN PLACE of the run's own chrome (`useRegionPause`):
  // the region workspace is up, the "Interactive Agent Run" region is not,
  // and the run has not settled — no history row, no request on the route.
  const closePause = page.getByRole('button', { name: 'Close Local Treatment', exact: true });
  await expect(closePause).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Local Region Treatment' })).toBeVisible();
  await expect(legacyAgentRunWorkspace(page)).toHaveCount(0);
  expect(model.requestCount()).toBe(0);
  expect((await autopilotHistory(page)).length).toBe(0);

  // Cancel the pause with nothing marked: `close` cancels without the
  // discard confirmation because the pause is not dirty. The run comes back
  // exactly where the goal found it — paused, unsettled, Stop the only exit.
  await closePause.click();
  await expectRunPausedUnsettled(page, 0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(model.requestCount()).toBe(0);

  await autopilotPanel(workspace).getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true }).click();
  await terminalPanel(page, 'stopped');
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(1);
  const paused = (await autopilotHistory(page))[0];
  expect(paused?.autopilot?.outcome).toBe('stopped');
  expect(model.requestCount()).toBe(0);

  // ── Run 2: the SAME fixture, a goal nothing classifies, and no pause. It
  // is stopped at the same point — before its first dispatch — by pressing
  // Stop the instant the editable output is published, exactly as
  // `autopilot.agent-run.browser.spec.ts`'s publication-race case does.
  await autopilotPanel(workspace).getByRole('button', { name: AUTOPILOT_COPY.editRequest, exact: true }).click();
  const prompt = workspace.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL });
  await expect(prompt).toBeEnabled();
  await prompt.fill(PLAIN_GOAL);
  await page.evaluate(async (stopLabel) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const original = useEditorStore.getState().document;
    const unsubscribe = useEditorStore.subscribe(state => {
      if (!state.document || state.document === original) return;
      unsubscribe();
      const stop = [...document.querySelectorAll<HTMLButtonElement>('[data-autopilot-panel] button')]
        .find(button => button.textContent?.trim() === stopLabel);
      if (!stop) throw new Error('Stop was absent during publication.');
      stop.click();
    });
  }, AUTOPILOT_COPY.stop);
  await workspace.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'stopped');
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(2);
  const history = await autopilotHistory(page);
  const control = history.find((entry) => entry.id !== paused?.id);
  expect(control?.autopilot?.outcome).toBe('stopped');

  /*
   * THE COMPARISON. Both runs were stopped before their first provider
   * dispatch; the only difference between them is that run 1 opened and
   * cancelled a region pause on the way. So every count a pause could have
   * spent — turns, provider requests observed and their upper bound,
   * mutation attempts, proven successes — must be identical, and identical
   * to a run that spent nothing. `elapsedMs` is left out: it is wall-clock,
   * and a pause a person sits in legitimately takes time. The route agrees:
   * it was asked zero times across both runs.
   *
   * `visualObservations` is the one count the two runs cannot share, and
   * the reason is on the run, not the pause: the dispatch effect prepares
   * the task's initial exact preview (`resetVisualBudget`, one observation
   * consumed from the grant) BEFORE `run()` reaches the spatial route, so
   * run 1 had spent exactly one by the time the pause opened; run 2 was
   * stopped during publication, before that preview. The pause's own share
   * is the difference from that one, and it is zero — a pause that captured
   * a preview of its own would read two here.
   */
  if (!paused?.autopilot || !control?.autopilot) throw new Error('Both settlement rows are required.');
  expect(spendable(paused.autopilot.counts)).toEqual(spendable(control.autopilot.counts));
  expect(spendable(paused.autopilot.counts)).toEqual({
    mutationAttempts: 0,
    providerRequestsObserved: 0,
    providerRequestsUpperBound: 0,
    provenMutationSuccesses: 0,
    turns: 0,
  });
  expect(paused.autopilot.counts.visualObservations).toBe(1);
  expect(control.autopilot.counts.visualObservations).toBe(0);
  expect(model.requestCount()).toBe(0);
  expect(model.requests).toHaveLength(0);
  expect(model.providerRequestCounts).toEqual([]);
  errors.assertClean();
});

test('a step list never asks a model: the steps pause opens, closes and stops with zero turn requests', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  // A fixture that WOULD answer a turn, so a zero on the route is the fence's doing.
  const model = await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'cool-cinema' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const workspace = await openAutopilot(page);
  await workspace.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Show the subject layer.');

  // The one intake's Steps affordance (OAS M4 decision 9) opens M3's route
  // beside the prompt; pasting a stored V3 procedure there is the fact the
  // derivation reads to declare `checked-local` at the one minting site.
  await workspace.getByRole('button', { name: AGENT_INTAKE_STEPS_COPY, exact: true }).click();
  const steps = workspace.getByTestId('agent-run-steps-pause');
  await expect(steps).toBeVisible();
  const procedure = steps.getByRole('region', { name: 'Reviewed Procedure' });
  await procedure.getByRole('textbox', { name: 'Reviewed procedure JSON' }).fill(STEPS_INTAKE_FIXTURE_V3);
  await procedure.getByRole('button', { name: 'Review Imported Procedure' }).click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-version', 'agent-procedure-v3');
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'binding');
  // Leaving intake preserves the admitted procedure without starting a run.
  await steps.getByRole('button', { name: STEPS_PAUSE_COPY.backToRequest, exact: true }).click();
  await expect(steps).toBeHidden();
  const reopenSteps = workspace.locator('[data-agent-intake-affordance="steps"]');
  await expect(reopenSteps).toBeFocused();
  await expect(reopenSteps).toHaveAttribute('data-agent-intake-steps', 'true');
  expect(model.requestCount()).toBe(0);
  await reopenSteps.click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-version', 'agent-procedure-v3');
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'binding');

  await workspace.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();

  // The intake fence pauses the run on its steps instead of dispatching: one
  // polled fact, so a run that skipped the pause and asked the model is
  // reported by the number of turns the route saw, not by a missing button.
  const closeSteps = steps.getByRole('button', { name: 'Close Steps', exact: true });
  await expect
    .poll(async () => ({ pausedOnSteps: await closeSteps.count(), turnRequests: model.requestCount() }))
    .toEqual({ pausedOnSteps: 1, turnRequests: 0 });
  await expect(closeSteps).toBeVisible();
  await expectRungControls(page, 'checked-local');
  await expectRunPausedUnsettled(page, 0);
  expect(model.requestCount()).toBe(0);

  // Close Steps leaves the run paused: no settlement, and still no request.
  await closeSteps.click();
  await expect(steps.getByRole('button', { name: 'Close Steps', exact: true })).toHaveCount(0);
  await expectRunPausedUnsettled(page, 0);
  expect(model.requestCount()).toBe(0);

  /*
   * Stop settles it, and the settlement row agrees with the route. The
   * terminal is read as a rung-D terminal: the `task` arm's absence list
   * would be false here for a reason that is not a consent control of this
   * run — the steps shell stays mounted at intake after settlement, and the
   * V3 runner inside it carries its own "Prepare Exact Preview".
   */
  await autopilotPanel(workspace).getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true }).click();
  await terminalStepsRun(page, 'stopped');
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(1);
  expect((await autopilotHistory(page))[0]?.autopilot).toMatchObject({
    outcome: 'stopped',
    // One visual observation: the initial exact preview the dispatch effect
    // prepares before the intake fence, exactly as in the region case.
    counts: { turns: 0, providerRequestsObserved: 0, providerRequestsUpperBound: 0, mutationAttempts: 0, provenMutationSuccesses: 0, visualObservations: 1 },
  });
  expect(model.requestCount()).toBe(0);
  expect(model.requests).toHaveLength(0);
  errors.assertClean();
});
