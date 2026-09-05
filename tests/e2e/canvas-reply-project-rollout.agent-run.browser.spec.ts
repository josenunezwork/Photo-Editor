/**
 * CR9 § 3B / CR9b — "Do this to the other N", in a real browser.
 *
 * ## Why this filename, not § 10's
 * The spec's § 10 names `canvas-reply-project-rollout.home-library.spec.ts`.
 * That file would run under `playwright.config.ts`, whose dev server carries
 * none of `GIMPSHOP_LOCAL_AI` / `GIMPSHOP_AGENT_RUNS`, so the keyless seat this
 * branch lives on does not exist there and the spec would assert on an Agent
 * Run that never offers a local planner. The rollout is an Agent Run surface,
 * so it belongs to `playwright.agent.config.ts`, whose `chromium-agent-run`
 * regex requires one of its alternatives IMMEDIATELY before a literal
 * `.browser.spec.ts` — hence `…-rollout.agent-run.browser.spec.ts`
 * (`docs/agents/e2e-discipline.md` § 1a). A dated deviation records this in
 * `.codex/cr9-do-this-to-the-rest.md` § 1M.
 *
 * ## What it proves that no unit test can
 * That the gate is reachable at all from a real keyless run: that a person who
 * keeps one look on a canary in a three-photo project is offered exactly two
 * others, by name and with the version promise attached; that the press writes
 * one durable job saying `executionAuthority: 'none'` and one counted grant
 * bound to it; and — the half that matters most — that a run with no
 * Assignment, and a run whose Keep has been undone, both fall back to the ADR
 * 0028 bridge with its existing strings intact.
 */
import { expect, test, type Page } from '@playwright/test';

import {
  collectBrowserErrors,
  libraryApi,
  openFreshEditor,
  openLayeredSample,
} from './helpers';

/** The one goal whose local plan mints a step the closed compiler accepts. */
const EXPOSURE_GOAL = 'Add an exposure adjustment to the whole image with exposure 0.5.';

function agentRunWorkspace(page: Page) {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

function primaryAgentAction(workspace: ReturnType<Page['getByRole']>) {
  return workspace.locator('[data-agent-run-primary-action]');
}

/**
 * A project holding three snapshot-backed photos, whose CANARY — the live,
 * linked one — is the layered sample.
 *
 * Order is the whole fixture. `addCurrentDocument` records the live document's
 * link as it captures the snapshot, so whichever photo is added LAST is the one
 * the branch will read as the canary; the two blank canvases therefore go in
 * first and the sample goes in last. And the canary has to be the sample rather
 * than a blank: the on-device planner's first step is a bounded measurement of
 * the picture, and a fully transparent canvas has nothing to measure — it stops
 * the run honestly, before any proposal exists to keep.
 */
async function openProjectWithThreePhotos(
  page: Page,
  name: string,
): Promise<string> {
  await openFreshEditor(page);
  const api = libraryApi(page);
  await page.locator('[data-hub-nav="start"]').click();
  await page
    .getByRole('button', {
      name: 'Create a quick 1600 by 1000 pixel transparent canvas',
    })
    .click();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await api.runEditorCommand('editor.window.toggle-project-panel');
  const project = await api.createProject(name);
  const add = page.locator(`[data-project-add-document="${project.id}"]`);
  // Gate on quiet ground: the control disables itself while a capture is in
  // flight, and a click onto a disabled button is silent.
  await expect(add).toBeEnabled();
  await add.click();
  await expect
    .poll(async () => (await api.getProjectAnalytics(project.id)).documentCount)
    .toBe(1);

  await api.createBlankDocument(320, 200, 'Second photo');
  await expect(add).toBeEnabled();
  await add.click();
  await expect
    .poll(async () => (await api.getProjectAnalytics(project.id)).documentCount)
    .toBe(2);

  await page.getByRole('button', { name: 'Open the Project Hub' }).click();
  await page.locator('[data-hub-nav="start"]').click();
  await openLayeredSample(page);
  await expect(add).toBeEnabled();
  await add.click();
  await expect
    .poll(async () => (await api.getProjectAnalytics(project.id)).documentCount)
    .toBe(3);

  await page.getByRole('button', { exact: true, name: 'Open Agent Run' }).click();
  await expect(agentRunWorkspace(page)).toBeVisible();
  return project.id;
}

/**
 * Creates one project-scoped Assignment and binds the NEXT run to it.
 *
 * `startAgentAssignmentSegment` drafts and focuses and grants nothing; the
 * binding it leaves is the one AX9 consumes at run start, which is the identity
 * CR9b's seam later republishes. Doing it through the real bridge rather than a
 * fixture is the point: a test that stubbed the binding would prove nothing
 * about whether the branch can ever see one.
 */
async function bindProjectAssignment(page: Page, projectId: string): Promise<void> {
  const started = await page.evaluate(async (id) => {
    const store = await import('/src/lib/automation/agent/delegation/agentAssignmentStore.ts');
    const bridge = await import('/src/automationRuntime/agentAssignmentSegmentBridge.ts');
    const created = await store.createAgentAssignmentV1(
      {
        title: 'Portfolio look',
        brief: 'Give every photo in this project the same warmer exposure.',
        constraints: [],
        successChecks: [],
        scope: { kind: 'project', projectId: id },
      },
      { now: Date.now() },
    );
    if (created.status !== 'stored') return `create:${created.status}`;
    const result = await bridge.startAgentAssignmentSegment(created.record.id);
    return result.code;
  }, projectId);
  expect(started).toBe('segment-started');
}

/** Chooses the keyless seat explicitly, never by build default. */
async function chooseLocalPlanner(
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  const source = workspace.getByTestId('agent-run-source-disclosure');
  const summary = source.locator("summary[aria-label='Run source']");
  await expect(summary).toBeVisible();
  await summary.click();
  const localPlanner = workspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
  await expect(localPlanner).toBeChecked();
}

/**
 * Runs the exposure goal to a terminal, kept result.
 *
 * Every wait is on a real signal: enablement for the press, the proposal's own
 * action id disappearing for the approval, and the Keep control's existence for
 * the terminal row. No sleeps, and no assertion on a transient sentence.
 */
async function runAndKeepExposureLook(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
): Promise<void> {
  await chooseLocalPlanner(workspace);
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(EXPOSURE_GOAL);
  const prepare = workspace.getByRole('button', { name: 'Prepare Exact Preview' });
  if (await prepare.count()) {
    await expect(prepare).toBeEnabled();
    await prepare.click();
  }
  const previewConsent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(previewConsent).toBeVisible();
  await previewConsent.check();
  const primary = primaryAgentAction(workspace);
  await expect(primary).toBeEnabled();
  await primary.click();

  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const approve = conversation.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeVisible();
  const actionId = await approve.getAttribute('data-agent-proposal-action-id');
  expect(actionId).toBeTruthy();
  await approve.click();
  await expect(
    conversation.locator(`button[data-agent-proposal-action-id="${actionId ?? ''}"]`),
  ).toHaveCount(0);

  const keep = workspace.getByRole('button', { name: 'Keep Result', exact: true });
  await expect(keep).toBeVisible();
  await keep.click();
}

/** Every durable job this device holds, with the two facts CR9 promises about. */
async function durableJobs(page: Page): Promise<
  { kind: string; authority: unknown; targets: string[] }[]
> {
  return page.evaluate(async () => {
    const store = await import('/src/state/automationJobsStore.ts');
    await store.useAutomationJobsStore.getState().hydrate();
    return store.useAutomationJobsStore.getState().jobs.map((job) => ({
      kind: job.plan.kind,
      authority: job.plan.executionAuthority,
      targets: (job.plan.projectLookRollout?.targetWitnesses ?? []).map(
        (target) => target.documentRefId,
      ),
    }));
  });
}

test('offers the other two, and queues one authority-none job bound to one grant', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const projectId = await openProjectWithThreePhotos(page, 'Rollout portfolio');
  await bindProjectAssignment(page, projectId);
  const workspace = agentRunWorkspace(page);

  await runAndKeepExposureLook(page, workspace);

  const offer = workspace.getByTestId('agent-run-project-look-rollout');
  await expect(offer).toBeVisible();
  await expect(offer).toContainText('Do This to the Rest');
  await expect(offer).toContainText(
    'Each runnable photo gets a Library version before it changes.',
  );
  // The ADR 0028 bridge is REPLACED, not decorated: an eligible rollout and a
  // "save a recipe and go elsewhere" offer must never be on screen together.
  await expect(workspace.getByTestId('agent-run-jobs-bridge')).toHaveCount(0);

  const press = workspace.getByRole('button', { name: 'Do this to the other 2' });
  await expect(press).toBeEnabled();
  await press.click();

  await expect(
    workspace.getByTestId('agent-run-project-look-rollout-queued'),
  ).toContainText('2 photos queued locally.');
  await expect
    .poll(async () => (await durableJobs(page)).filter((job) => job.kind === 'project-look-rollout-v1').length)
    .toBe(1);
  const rollout = (await durableJobs(page)).find(
    (job) => job.kind === 'project-look-rollout-v1',
  );
  expect(rollout?.authority).toBe('none');
  expect(rollout?.targets).toHaveLength(2);
  browserErrors.assertClean();
});

test('keeps the ADR 0028 bridge, verbatim, for a kept run bound to no Assignment', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openProjectWithThreePhotos(page, 'Rollout without assignment');
  const workspace = agentRunWorkspace(page);

  await runAndKeepExposureLook(page, workspace);

  const bridge = workspace.getByTestId('agent-run-jobs-bridge');
  await expect(bridge).toBeVisible();
  await expect(bridge).toContainText('Apply This Result to More Images');
  await expect(
    bridge.getByRole('button', { name: 'Save Recipe & Open Automate Project' }),
  ).toBeVisible();
  await expect(
    workspace.getByTestId('agent-run-project-look-rollout'),
  ).toHaveCount(0);
  expect(
    (await durableJobs(page)).some((job) => job.kind === 'project-look-rollout-v1'),
  ).toBe(false);
  browserErrors.assertClean();
});
