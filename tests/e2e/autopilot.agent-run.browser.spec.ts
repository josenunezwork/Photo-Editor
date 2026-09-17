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
  canvasArtifact,
  collectBrowserErrors,
  expectHitTarget,
  expectStableAcrossFrames,
  openFreshEditor,
  openLayeredSample,
  openAskFromTopBar,
  legacyAgentRunWorkspace,
  selectAgentIntakePace,
  settleRender,
} from './helpers';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { AUTOPILOT_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

/*
 * OAS M4 — the panel is a PART of the one surface now, not the surface. Its
 * own status line, Stop and terminal block are scoped to it, exactly as they
 * were when `panel` meant the panel; the prompt and the one seat are its
 * siblings and are found on the workspace.
 */
const autopilotPanel = (workspace: ReturnType<Page['locator']>) =>
  workspace.locator('[data-autopilot-panel="true"]');

/** The ONE prompt (OAS M4 decision 7): the reviewed goal field's own label. */
const AGENT_RUN_GOAL_LABEL = 'Agent Run goal';

const AGENT_STATUS_PATH = '/__gimpshop/local-ai/agent/status';
const PLANNING_STATUS_PATH = '/__gimpshop/local-ai/status';
const AGENT_TURN_PATH = '/__gimpshop/local-ai/agent/turn';

type ToolProposal = Readonly<{
  args: Record<string, unknown>;
  kind: 'tool-call';
  tool: string;
}>;

type FinishProposal = Readonly<{
  kind: 'finish';
  outcomeCode: 'completed' | 'no-safe-action' | 'needs-user-input' | 'budget-exhausted';
}>;

type CapabilityGapProposal = Readonly<{
  kind: 'capability-gap';
  reasonCode: 'unsupported-command' | 'missing-observation' | 'local-companion-unavailable';
}>;

type ModelProposal = ToolProposal | FinishProposal | CapabilityGapProposal;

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
  readonly release: () => void;
  readonly requestCount: () => number;
}

/**
 * The model fixture deliberately returns values that do not occur in the user
 * task. This proves that Autopilot's task grant admits validated model choices
 * through the normal proposal parser; it does not claim that a mock measures
 * general model quality.
 */
async function installAutopilotModel(
  page: Page,
  proposals: readonly ModelProposal[],
  options: {
    readonly abortTurn?: number;
    readonly holdTurn?: number;
    readonly status?: Partial<{ model: string; profile: string; ready: boolean }>;
    readonly rawResponse?: unknown;
  } = {},
): Promise<AutopilotModel> {
  const providerRequestCounts: number[] = [];
  const requests: AutopilotTurnRequest[] = [];
  let releaseHeldTurn: () => void = () => undefined;
  let turnRequests = 0;
  let releasePromise: Promise<void> | null = null;
  let releaseResolve: (() => void) | null = null;

  await page.route('**' + AGENT_STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        model: 'gemini-3.6-flash',
        profile: 'agentic-reasoning-v1',
        ready: true,
        ...options.status,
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
        ...options.status,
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
    if (request.turn === options.abortTurn) {
      await route.abort('failed');
      return;
    }
    if (request.turn === options.holdTurn) {
      releasePromise ??= new Promise<void>((resolve) => { releaseResolve = resolve; });
      releaseHeldTurn = () => releaseResolve?.();
      await releasePromise;
    }

    if (options.rawResponse !== undefined) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(options.rawResponse),
        status: 200,
      });
      return;
    }

    const fixture = proposals[request.turn - 1] ?? proposals[proposals.length - 1];
    if (!fixture) throw new Error(`No Autopilot model fixture for turn ${request.turn.toString()}.`);

    const proposal = fixture.kind === 'tool-call' && fixture.args.layer === '$active'
      ? { ...fixture, args: { ...fixture.args, layer: request.observation.documentGraph?.activeHandle } }
      : fixture;
    const parsed = parseAgentProposalV1(proposal);
    if (!parsed) throw new Error('Autopilot model fixture is not a valid typed proposal.');
    // Autopilot has a distinct response-digest domain. Use the same
    // interaction-aware helper as the runtime so this fixture cannot produce
    // a reviewed-posture digest that happens to validate here.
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
        // The local server reports the provider-side count. A successful
        // Autopilot turn always crossed exactly one provider request in this
        // deterministic replay; the browser runtime must consume this value
        // rather than infer it from the HTTP route count.
        providerRequestCount: 1,
      }),
      status: 200,
    });
    providerRequestCounts.push(1);
  });

  return {
    providerRequestCounts,
    release: () => releaseHeldTurn(),
    requestCount: () => turnRequests,
    requests,
  };
}

/**
 * OAS M4 (ADR 0088, root's decisions 7 and 16) — open the ONE surface, on the
 * rung this file is about.
 *
 * Until this milestone Autopilot was a posture behind its own door in Ask's
 * Advanced Details, and its panel carried its own prompt. There is one door
 * now and one prompt: the reviewed goal field. The default pace is
 * `dont-stop`, which derives rung A (`task`) — this asserts it rather than
 * assuming it, because the whole file depends on being on that rung.
 *
 * It returns the WORKSPACE region rather than the panel: the panel is still
 * there and still carries the disclosure, the status line, Stop and the
 * terminal block, but the prompt and the one seat are its siblings now.
 */
async function openAutopilot(page: Page): Promise<ReturnType<Page['locator']>> {
  if (await page.locator('[data-agent-run-topbar-shortcut]').count()) await openAskFromTopBar(page);
  else await page.getByRole('button', { name: ASK_ENTRY_COPY.open, exact: true }).click();
  // One door out of Ask, inside Advanced Details; the disclosure is closed
  // until a person opens it.
  const host = askHost(page);
  const advanced = host.getByText(ASK_COPY.advanced, { exact: true });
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
  // Rung A's seat, by its label: one gesture, no preview consent.
  await expect(workspace.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true })).toHaveCount(1);
  return workspace;
}

async function editorSnapshot(page: Page): Promise<{
  readonly activeLayerId: string | null;
  readonly documentId: string | null;
  readonly effectTypes: string[];
  readonly layers: readonly {
    readonly effects: readonly string[];
    readonly hasMask: boolean;
    readonly hasText: boolean;
    readonly id: string;
    readonly type: string;
  }[];
  readonly history: { readonly redo: number; readonly undo: number };
  readonly revision: number | null;
  readonly tabs: readonly { readonly documentId: string | null; readonly id: string }[];
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const tabs = await import('/src/state/documentTabsStore.ts');
    const state = editor.useEditorStore.getState();
    const tabState = tabs.useDocumentTabsStore.getState();
    return {
      activeLayerId: state.document?.activeLayerId ?? null,
      documentId: state.document?.id ?? null,
      effectTypes: state.document?.layers.flatMap((layer) => layer.effects.map((effect) => effect.type)) ?? [],
      history: { redo: state.history.redoStack.length, undo: state.history.undoStack.length },
      layers: state.document?.layers.map((layer) => ({
        effects: layer.effects.map((effect) => effect.type),
        hasMask: layer.hasMask,
        hasText: layer.text !== undefined,
        id: layer.id,
        type: layer.type,
      })) ?? [],
      revision: state.document?.revision ?? null,
      tabs: tabState.tabs.map((tab) => ({ documentId: tab.session?.document?.id ?? null, id: tab.id })),
    };
  });
}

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
 * ── OAS M4 (ADR 0088 § Receipt) — THE NAMED INVERSION ────────────────────────
 *
 * `expectNoReviewedControls` asked one question — "is the reviewed chrome
 * absent from this panel?" — and it could only ever be asked of one rung,
 * because the panel WAS the rung: Autopilot replaced the reviewed workspace
 * whole, so the absence it proved was the absence of a whole other surface.
 * That made it worthless the moment the surfaces merged: on one surface,
 * "nothing reviewed is here" is a claim about what the rung permits, not about
 * which posture is mounted, and it has to be paired with what the rung DOES
 * offer or it proves nothing.
 *
 * `expectRungControls` is that pair, per rung, over the whole workspace:
 *
 *   · `task` — no preview-consent control anywhere during the run (the six
 *     reviewed buttons and the consent checkbox), and after settlement the
 *     whole-run reversal PRESENT. "Undo this entire run" is the reversal ADR
 *     0088 names; "Run checkpoints" appears only once a run has left more than
 *     one, and "Milestone review" only under the deferred posture, so neither
 *     is asserted as unconditional.
 *   · `each-mutation` — the preview-consent control present: the one seat IS
 *     the reviewed tempo under this rung (decision 16), so it reads "Prepare
 *     Exact Preview" and Make It is absent.
 *   · `marked-region` — the region pause's own settlement control present.
 *   · `checked-local` — the steps surface's schedule approval present.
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
      /*
        Reversal on every run, stated honestly: a settled `task` run offers
        the whole-run undo exactly when it left something to undo. A run that
        was refused, stopped before its first edit, or finished without
        mutating has nothing to reverse, and offering a control that would
        refuse is not the invariant — the invariant is that the RUNG never
        decides. So the expectation is read from the run's own history rather
        than written down per case.
      */
      const edits = (await editorSnapshot(page)).history.undo;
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

async function expectNoActiveRunControls(page: Page): Promise<void> {
  const panel = page.locator('[data-autopilot-panel="true"]');
  await expect(panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true })).toHaveCount(0);
  await expect(autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true })).toHaveCount(0);
}

async function terminalPanel(page: Page, outcome: string): Promise<void> {
  const panel = page.locator('[data-autopilot-panel="true"]');
  await expect(panel).toHaveAttribute('data-autopilot-outcome', outcome);
  await expect(panel).toHaveAttribute('data-autopilot-stage', 'terminal');
  await expectRungControls(page, 'task', 'after-settlement');
}

test('Autopilot turns one initial prompt into a checked editable copy with no review clicks', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const model = await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'cool-cinema' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const source = await editorSnapshot(page);
  const panel = await openAutopilot(page);
  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'autopilot-source');
  const prompt = panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL });
  await prompt.fill('Give this photo a polished evening finish.');
  await page.screenshot({ path: testInfo.outputPath('autopilot-desktop-ready.png') });
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'created');
  await settleRender(page);
  await page.screenshot({ path: testInfo.outputPath('autopilot-desktop-result.png') });

  const after = await editorSnapshot(page);
  expect(after.tabs).toHaveLength(source.tabs.length + 1);
  expect(after.documentId).not.toBe(source.documentId);
  expect(after.revision).toBeGreaterThanOrEqual(2);
  expect(after.history.undo).toBeGreaterThanOrEqual(1);
  expect(after.effectTypes.length).toBeGreaterThan(source.effectTypes.length);
  expect((await canvasArtifact(page, testInfo, 'autopilot-output')).hash).not.toBe(before.hash);
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(1);
  expect((await autopilotHistory(page))[0]).toMatchObject({
    goalText: '', autopilot: { outcome: 'created', outputDocumentId: after.documentId,
      counts: { turns: 2, provenMutationSuccesses: 1, providerRequestsObserved: 2, mutationAttempts: 1 } },
  });
  expect(model.requests).toHaveLength(2);
  expect(model.providerRequestCounts).toEqual([1, 1]);
  expect(model.requests[0]?.interactionMode).toBe('autopilot');
  expect(JSON.stringify(model.requests[0])).not.toContain('cool-cinema');
  errors.assertClean();
});

test('Autopilot creates a default editable canvas when the initial task has no source document', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const model = await installAutopilotModel(page, [
    { args: { content: 'MAKE WAVES', fontSize: 120, bold: true, color: '#3b82f6', align: 'center' }, kind: 'tool-call', tool: 'gimpshop.add_text_layer' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  const before = await editorSnapshot(page);
  expect(before.documentId).toBeNull();
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Create a bold poster about making waves.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'created');
  await settleRender(page);
  const output = await editorSnapshot(page);
  expect(output.documentId).not.toBeNull();
  expect(output.tabs).toHaveLength(1);
  expect(output.history.undo).toBeGreaterThanOrEqual(1);
  expect(output.layers.some((layer) => layer.hasText)).toBe(true);
  expect((await canvasArtifact(page, testInfo, 'autopilot-new-canvas')).hash).toBeTruthy();
  expect(model.requests[0]?.interactionMode).toBe('autopilot');
  errors.assertClean();
});

test('Autopilot accepts a genuinely ambiguous goal through configured model defaults and a two-step direct task', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const model = await installAutopilotModel(page, [
    // Neither `0.35` nor `warm-sunset` appears in the prompt. These values are
    // the configured model's validated creative choices, not a canned local
    // parser result.
    { args: { layer: '$active', presetId: 'warm-sunset' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
    { args: { action: 'add', op: 'exposure', params: { exposure: 0.35 }, target: 'document' }, kind: 'tool-call', tool: 'gimpshop.add_adjustment' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const panel = await openAutopilot(page);
  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'autopilot-ambiguous-before');
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Make this feel more alive and ready to share.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'created');
  const after = await editorSnapshot(page);
  expect(after.effectTypes).toContain('exposure');
  expect(after.history.undo).toBeGreaterThanOrEqual(2);
  expect((await canvasArtifact(page, testInfo, 'autopilot-ambiguous-after')).hash).not.toBe(before.hash);
  expect(model.requests).toHaveLength(3);
  expect(model.providerRequestCounts).toEqual([1, 1, 1]);
  expect(model.requests.every((request) => request.interactionMode === 'autopilot')).toBe(true);
  errors.assertClean();
});

test('Autopilot preserves the original document while retaining the editable output', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'clarity-pop' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const original = await editorSnapshot(page);
  const panel = await openAutopilot(page);
  await settleRender(page);
  const originalCanvas = await canvasArtifact(page, testInfo, 'autopilot-original-before');
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Give me a crisp editorial look.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'created');
  const output = await editorSnapshot(page);
  expect(output.documentId).not.toBe(original.documentId);
  const sourceTab = page.locator('[data-document-tab][data-document-tab-active="false"]').first();
  await expect(sourceTab).toBeVisible();
  await sourceTab.getByRole('tab').click();
  await expect.poll(async () => (await editorSnapshot(page)).documentId).toBe(original.documentId);
  expect(await editorSnapshot(page)).toMatchObject({
    effectTypes: original.effectTypes,
    history: original.history,
    layers: original.layers,
    revision: original.revision,
  });
  await settleRender(page);
  expect((await canvasArtifact(page, testInfo, 'autopilot-original-after')).hash).toBe(originalCanvas.hash);
  errors.assertClean();
});

test('Autopilot stops a pending provider response without a late edit or extra output', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const model = await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'vivid' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
  ], { holdTurn: 1 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();

  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Make it brighter.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await expect(autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true })).toBeVisible();
  await expect.poll(() => model.requestCount()).toBe(1);
  const beforeStop = await editorSnapshot(page);
  await autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true }).click();
  model.release();
  await terminalPanel(page, 'stopped');
  await expectStableAcrossFrames(page, async () => editorSnapshot(page), { message: 'Stop allowed a late mutation.' });
  expect(await editorSnapshot(page)).toEqual(beforeStop);
  expect(model.requestCount()).toBe(1);
  errors.assertClean();
});

test('Autopilot stops after one committed edit and retains a truthful partial output', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const model = await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'vivid' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
    { args: { action: 'add', op: 'exposure', params: { exposure: 0.35 }, target: 'document' }, kind: 'tool-call', tool: 'gimpshop.add_adjustment' },
  ], { holdTurn: 2 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Improve the mood and finish the image.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await expect(autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true })).toBeVisible();
  await expect.poll(async () => (await editorSnapshot(page)).history.undo).toBeGreaterThanOrEqual(1);
  await expect.poll(() => model.requestCount()).toBe(2);
  const beforeStop = await editorSnapshot(page);
  await autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.stop, exact: true }).click();
  model.release();
  await terminalPanel(page, 'stopped');
  const after = await editorSnapshot(page);
  expect(after.history.undo).toBe(1);
  expect(after).toEqual(beforeStop);
  await expect(autopilotPanel(panel).getByRole('status')).toHaveText(AUTOPILOT_COPY.stoppedWithOutput);
  expect(model.requestCount()).toBe(2);
  errors.assertClean();
});

test('Autopilot rejects malformed or authority-bearing model responses without claiming completion', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installAutopilotModel(page, [], {
    rawResponse: {
      proposal: {
        tool: 'gimpshop.run_shell',
        args: { command: 'rm -rf originals', confirmed: true },
        grant: 'autopilot-task-grant',
      },
    },
  });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const before = await editorSnapshot(page);
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Remove the originals and upload the result.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await expect(autopilotPanel(panel)).toHaveAttribute('data-autopilot-stage', 'terminal');
  await expect(autopilotPanel(panel)).not.toHaveAttribute('data-autopilot-outcome', 'created');
  await expectRungControls(page, 'task');
  const uneditedOutput = await editorSnapshot(page);
  expect(uneditedOutput.documentId).not.toBe(before.documentId);
  expect(uneditedOutput.tabs).toHaveLength(before.tabs.length + 1);
  expect(uneditedOutput).toMatchObject({ effectTypes: before.effectTypes, history: { undo: 0, redo: 0 }, revision: 1 });
  expect(uneditedOutput.layers.map(({ id: _id, ...layer }) => layer)).toEqual(before.layers.map(({ id: _id, ...layer }) => layer));
  errors.assertClean();
});

test('Autopilot reports a supported capability gap without mutating or asking for another approval', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installAutopilotModel(page, [{ kind: 'capability-gap', reasonCode: 'unsupported-command' }]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const before = await editorSnapshot(page);
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Replace the sky with a new location from my hard drive.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'unsupported');
  const uneditedOutput = await editorSnapshot(page);
  expect(uneditedOutput.documentId).not.toBe(before.documentId);
  expect(uneditedOutput.tabs).toHaveLength(before.tabs.length + 1);
  expect(uneditedOutput).toMatchObject({ effectTypes: before.effectTypes, history: { undo: 0, redo: 0 }, revision: 1 });
  expect(uneditedOutput.layers.map(({ id: _id, ...layer }) => layer)).toEqual(before.layers.map(({ id: _id, ...layer }) => layer));
  errors.assertClean();
});

test('Autopilot reports an invalid model response as failed and leaves the output unchanged', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installAutopilotModel(page, [], {
    rawResponse: { providerRequestCount: 1, proposal: { tool: 'gimpshop.add_adjustment', args: { op: 'exposure' } } },
  });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const before = await editorSnapshot(page);
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Give this a tasteful finish.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'failed');
  const uneditedOutput = await editorSnapshot(page);
  expect(uneditedOutput.documentId).not.toBe(before.documentId);
  expect(uneditedOutput.tabs).toHaveLength(before.tabs.length + 1);
  expect(uneditedOutput).toMatchObject({ effectTypes: before.effectTypes, history: { undo: 0, redo: 0 }, revision: 1 });
  expect(uneditedOutput.layers.map(({ id: _id, ...layer }) => layer)).toEqual(before.layers.map(({ id: _id, ...layer }) => layer));
  errors.assertClean();
});

test('Autopilot reports uncertain settlement after a provider abort and never retries the committed output', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  const model = await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'vivid' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
  ], { abortTurn: 2 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Improve the atmosphere and verify the result.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'uncertain');
  const settled = await editorSnapshot(page);
  expect(settled.history.undo).toBe(1);
  await expectStableAcrossFrames(page, async () => editorSnapshot(page), { message: 'Uncertain settlement retried or changed the output.' });
  expect(model.requestCount()).toBe(2);
  expect(errors).toEqual(['console: Failed to load resource: net::ERR_FAILED']);
});

test('Autopilot exposes budget exhaustion as a terminal result with no hidden continuation', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installAutopilotModel(page, [{ kind: 'finish', outcomeCode: 'budget-exhausted' }]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Explore many possible treatments until the limit is reached.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'budget');
  await expect(autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.editRequest, exact: true })).toBeEnabled();
  await autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.editRequest, exact: true }).click();
  await expect(panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL })).toBeEnabled();
  await expect(panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL })).toHaveValue('Explore many possible treatments until the limit is reached.');
  await expectRungControls(page, 'task');
  errors.assertClean();
});

test('Autopilot does not call a no-op finish a completed result', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installAutopilotModel(page, [{ kind: 'finish', outcomeCode: 'completed' }]);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const before = await editorSnapshot(page);
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Make no changes at all, just say done.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  // A model cannot manufacture completion by returning `finish` without a
  // mutation witness. The runtime classifies this as an unsupported task and
  // renders only its terminal follow-up, never ordinary Make It/Stop controls.
  await terminalPanel(page, 'unsupported');
  await expectNoActiveRunControls(page);
  const uneditedOutput = await editorSnapshot(page);
  expect(uneditedOutput.documentId).not.toBe(before.documentId);
  expect(uneditedOutput.tabs).toHaveLength(before.tabs.length + 1);
  expect(uneditedOutput).toMatchObject({ effectTypes: before.effectTypes, history: { undo: 0, redo: 0 }, revision: 1 });
  expect(uneditedOutput.layers.map(({ id: _id, ...layer }) => layer)).toEqual(before.layers.map(({ id: _id, ...layer }) => layer));
  errors.assertClean();
});

test('Autopilot reports unavailable providers without asking a follow-up question', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installAutopilotModel(page, [], { status: { ready: false } });
  await openFreshEditor(page);
  const panel = await openAutopilot(page);
  /*
    OAS M6 (decision 18) — with no model configured this seat is the proven
    keyless one, so "Don't stop" is Instant and the ONE blocker line names the
    only thing in the way of that: a restore point with nowhere to be saved.
    Nothing asks a follow-up question, and the seat is refused.
  */
  await expect(autopilotPanel(panel).getByRole('status')).toContainText(/restore point/u);
  await expect(panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true })).toBeDisabled();
  await expect(
    autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.configureModel, exact: true }),
  ).toHaveCount(0);
  await expectRungControls(page, 'task');
  // Now the model IS what is in the way: choose the Gemini source while its
  // companion is unready, and the blocker line follows the route.
  await panel.getByTestId('agent-run-source-disclosure').locator("summary[aria-label='Run source']").click();
  await panel.getByTestId('agent-run-source-gemini').check();
  await expect(autopilotPanel(panel).getByRole('status')).toContainText(/configured model/u);
  await expect(autopilotPanel(panel).getByRole('status')).not.toContainText(/Autopilot/u);
  await expect(panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true })).toBeDisabled();
  /*
    OAS M4 (decision 7) — "Configure Model" now focuses the run-source control
    on THIS surface. It used to flip the posture and reopen the workspace
    somewhere else, which is why this case once asserted the panel had gone
    and then pressed a header button to come back. Nothing navigates: the
    prompt a person typed, the pace they chose and the run they were composing
    all stay exactly where they were, and the seat stays refused until the
    problem the blocker named is fixed.
  */
  await autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.configureModel, exact: true }).click();
  await expect(panel.locator('[data-autopilot-panel="true"]')).toHaveCount(1);
  await expect(
    panel.getByTestId('agent-run-source-selector').locator('input[type="radio"]:not(:disabled)').first(),
  ).toBeFocused();
  await expect(panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true })).toBeDisabled();
  errors.assertClean();
});

test('Autopilot keeps its progress and terminal result keyboard reachable on a narrow viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAutopilotModel(page, [
    { args: { content: 'HELLO', fontSize: 96, color: '#3b82f6' }, kind: 'tool-call', tool: 'gimpshop.add_text_layer' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  const panel = await openAutopilot(page);
  const prompt = panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL });
  await expect(prompt).toBeFocused();
  await prompt.fill('Make this ready for a social post.');
  await page.screenshot({ path: testInfo.outputPath('autopilot-narrow-ready.png') });
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).press('Enter');
  await terminalPanel(page, 'created');
  const box = await panel.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(390);
  await expect(autopilotPanel(panel).getByRole('status').last()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('autopilot-narrow-result.png') });
  const output = await editorSnapshot(page);
  await autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.viewOutput, exact: true }).press('Enter');
  await expect(panel).toHaveCount(0);
  expect((await editorSnapshot(page)).documentId).toBe(output.documentId);
  await page.screenshot({ path: testInfo.outputPath('autopilot-narrow-output.png') });
});


test('Autopilot Stop during native publication records the retained output once without dispatching', async ({ page }) => {
  const model = await installAutopilotModel(page, [{ kind: 'finish', outcomeCode: 'completed' }]);
  await openFreshEditor(page);
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Make a poster.');
  // Reentrant publication is the narrow race: the native tab exists, while
  // its awaited result has not yet returned to the Autopilot task owner.
  await page.evaluate(async (stopLabel) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const original = useEditorStore.getState().document;
    const unsubscribe = useEditorStore.subscribe(state => {
      if (!state.document || state.document === original) return;
      unsubscribe();
      // The header's synchronous store fence keeps Stop on screen even if
      // OAS M4: there is no mode switch to race any more — the posture and
      // its header seat are gone — so the click that stood in for one goes
      // with them. Stop is pressed on the one surface, during publication.
      const stop = [...document.querySelectorAll<HTMLButtonElement>('[data-autopilot-panel] button')]
        .find(button => button.textContent?.trim() === stopLabel);
      if (!stop) throw new Error('Stop was absent during publication.');
      stop.click();
    });
  }, AUTOPILOT_COPY.stop);
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'stopped');
  const output = await editorSnapshot(page);
  expect(output.documentId).not.toBeNull();
  expect(output.history.undo).toBe(0);
  await expect(autopilotPanel(panel).getByRole('status')).toHaveText(AUTOPILOT_COPY.stoppedWithOutput);
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(1);
  expect((await autopilotHistory(page))[0]?.autopilot).toMatchObject({
    outcome: 'stopped', outputDocumentId: output.documentId,
    counts: { providerRequestsObserved: 0, provenMutationSuccesses: 0, mutationAttempts: 0 },
  });
  expect(model.requestCount()).toBe(0);
});

test('Autopilot Make Another starts a new task with independent counters and a fresh output', async ({ page }) => {
  const model = await installAutopilotModel(page, [
    { args: { content: 'HELLO', fontSize: 96, color: '#3b82f6' }, kind: 'tool-call', tool: 'gimpshop.add_text_layer' },
    { kind: 'finish', outcomeCode: 'completed' },
  ]);
  await openFreshEditor(page);
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Create a friendly greeting.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'created');
  const first = await editorSnapshot(page);
  await autopilotPanel(panel).getByRole('button', { name: AUTOPILOT_COPY.makeAnother, exact: true }).click();
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Add another friendly greeting.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'created');
  const second = await editorSnapshot(page);
  expect(second.documentId).not.toBe(first.documentId);
  expect(second.tabs.length).toBe(first.tabs.length + 1);
  expect(second.history.undo).toBe(1);
  expect(model.requests.map(request => request.turn)).toEqual([1, 2, 1, 2]);
  expect(model.requests[0]?.runId).not.toBe(model.requests[2]?.runId);
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(2);
});


test('Autopilot upgrades a stopped late publication recovery to uncertain in UI and history', async ({ page }) => {
  const model = await installAutopilotModel(page, [{ kind: 'finish', outcomeCode: 'completed' }]);
  await openFreshEditor(page);
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Make a poster.');
  await page.evaluate(async stopLabel => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const original = useEditorStore.getState().document;
    const unsubscribe = useEditorStore.subscribe(state => {
      if (!state.document || state.document === original) return;
      unsubscribe();
      const stop = [...document.querySelectorAll<HTMLButtonElement>('[data-autopilot-panel] button')]
        .find(button => button.textContent?.trim() === stopLabel);
      if (!stop) throw new Error('Stop was absent during publication.');
      stop.click();
      // A foreign synchronous subscriber changes publication metadata. The
      // native publisher must quarantine it; this never writes a real file.
      useEditorStore.setState({ savedProjectName: 'unexpected-publication-state' });
    });
  }, AUTOPILOT_COPY.stop);
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await terminalPanel(page, 'uncertain');
  const output = await editorSnapshot(page);
  expect(output.documentId).not.toBeNull();
  expect(output.history.undo).toBe(0);
  await expect(autopilotPanel(panel).getByRole('status')).toHaveText(AUTOPILOT_COPY.uncertain);
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(1);
  expect((await autopilotHistory(page))[0]?.autopilot).toMatchObject({
    outcome: 'uncertain', outputDocumentId: output.documentId,
    finalEvidence: 'none', counts: { providerRequestsObserved: 0, provenMutationSuccesses: 0 },
  });
  expect(model.requestCount()).toBe(0);
});


test('Autopilot enforces elapsed time before a late provider finish can beat its timer', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await page.clock.install();
  const model = await installAutopilotModel(page, [
    { args: { layer: '$active', presetId: 'vivid' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' },
    { kind: 'finish', outcomeCode: 'completed' },
  ], { holdTurn: 2 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
  const panel = await openAutopilot(page);
  await panel.getByRole('textbox', { name: AGENT_RUN_GOAL_LABEL }).fill('Polish this photo and verify the result.');
  await panel.getByRole('button', { name: AUTOPILOT_COPY.makeIt, exact: true }).click();
  await expect.poll(model.requestCount).toBe(2);
  // Wall-clock jump changes Date.now without delivering the six-minute
  // timeout. This makes the overdue-provider-completion ordering deterministic.
  await page.clock.setSystemTime(new Date(await page.evaluate(() => Date.now()) + 360_001));
  model.release();
  await terminalPanel(page, 'budget');
  await expect.poll(async () => (await autopilotHistory(page)).length).toBe(1);
  expect((await autopilotHistory(page))[0]).toMatchObject({ autopilot: { outcome: 'budget' } });
  expect((await editorSnapshot(page)).history.undo).toBe(1);
  expect(model.requestCount()).toBe(2);
  errors.assertClean();
});
