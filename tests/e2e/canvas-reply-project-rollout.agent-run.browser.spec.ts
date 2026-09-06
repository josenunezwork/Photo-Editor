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
 * keeps one look on a canary is offered the rest of that project's photos with
 * the version promise attached, that a photo open in another tab is named and
 * refused rather than counted, that the press writes one durable job saying
 * `executionAuthority: 'none'`; and — the half that matters most — that a kept
 * run with no Assignment falls back to the ADR 0028 bridge with its existing
 * strings intact.
 */
import { expect, test, type Page } from '@playwright/test';
import { AGENT_CANVAS_REPLY_VERB_KEEP_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { rehearsalBeforeControlLabelV1, rehearsalExcludeLabelV1, rehearsalIncludeLabelV1 } from '@/ui/automation/agentRun/project/RehearsalSheet';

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

async function projectSummary(page: Page, projectId: string) {
  const project = (await libraryApi(page).listProjects()).find((candidate) => candidate.id === projectId);
  if (!project) throw new Error('The project summary is unavailable.');
  return project;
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
  await expect.poll(async () => (await projectSummary(page, project.id)).documents).toHaveLength(1);
  const first = (await projectSummary(page, project.id)).documents[0];
  if (!first) throw new Error('The first project document summary is unavailable.');

  await api.createBlankDocument(320, 200, 'Second photo');
  await expect(add).toBeEnabled();
  await add.click();
  await expect.poll(async () => (await projectSummary(page, project.id)).documents).toHaveLength(2);
  const secondSummary = await projectSummary(page, project.id);
  expect(secondSummary.documents[0]?.id).toBe(first.id);
  const second = secondSummary.documents[1];
  if (!second) throw new Error('The second project document summary is unavailable.');

  await page.getByRole('button', { name: 'Open the Project Hub' }).click();
  await page.locator('[data-hub-nav="start"]').click();
  await openLayeredSample(page);
  await expect(add).toBeEnabled();
  await add.click();
  await expect.poll(async () => (await projectSummary(page, project.id)).documents).toHaveLength(3);
  const finalSummary = await projectSummary(page, project.id);
  const third = finalSummary.documents[2];
  if (!third) throw new Error('The canary project document summary is unavailable.');
  expect(finalSummary.documents.map((document) => document.id)).toEqual([
    first.id,
    second.id,
    third.id,
  ]);
  expect(finalSummary.documents.map((document) => document.sourceKind)).toEqual([
    'snapshot',
    'snapshot',
    'snapshot',
  ]);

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

  // The exposure goal is a two-turn local plan: one bounded inspection, then
  // the adjustment itself, and each comes back for its own approval. So the
  // loop is the honest shape — approving once and waiting for Keep would hang
  // on the second proposal. It is bounded, and the bound is what fails loudly
  // if the planner ever needs more turns than a reviewed run should take.
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const keep = workspace.getByRole('button', { name: 'Keep Result', exact: true });
  const approve = conversation.getByRole('button', { name: 'Approve' });
  for (let turn = 0; turn < 4; turn += 1) {
    // Gate on quiet ground before every press: whichever control appears next
    // is the run's own signal that the previous turn settled.
    await expect
      .poll(async () => (await keep.count()) + (await approve.count()))
      .toBeGreaterThan(0);
    if (await keep.count()) break;
    const actionId = await approve.getAttribute('data-agent-proposal-action-id');
    expect(actionId).toBeTruthy();
    await approve.click();
    await expect(
      conversation.locator(`button[data-agent-proposal-action-id="${actionId ?? ''}"]`),
    ).toHaveCount(0);
  }

  await expect(keep).toBeVisible();
  await keep.click();
}

/** Read every durable rollout record so cardinality stays part of the proof. */
async function durableProjectLookRollouts(page: Page): Promise<
  { authority: unknown; targets: string[]; rehearsalDigest: string | undefined }[]
> {
  return page.evaluate(async () => {
    const database = await import('/src/lib/automation/project/jobs/database.ts');
    const { jobs } = await database.automationJobsDatabase.list();
    return jobs
      .filter((job) => job.plan.kind === 'project-look-rollout-v1')
      .map((job) => ({
        authority: job.plan.executionAuthority,
        rehearsalDigest: job.plan.projectLookRollout?.rehearsalDigest,
        targets: (job.plan.projectLookRollout?.targetWitnesses ?? []).map(
          (target) => target.documentRefId,
        ),
      }));
  });
}

test('counts only the photo that can actually run, and queues one authority-none job bound to one grant', async ({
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
  /*
   * ONE, not two, and the browser is why this scenario says so.
   *
   * The fixture leaves `Second photo` open in its own editor tab — creating a
   * document opens one — and a photo open in a tab is refused by name rather
   * than changed underneath the person editing it. Written against the source
   * this scenario expected two, and the run corrected it; asserting the skip
   * line beside the count is what keeps that correction meaningful, because a
   * count that silently dropped a photo would look identical.
   */
  await expect(offer).toContainText(
    'This kept look can run on the other 1 photo in “Rollout portfolio”. '
      + 'Each runnable photo gets a Library version before it changes.',
  );
  await expect(
    workspace.getByTestId('agent-run-project-look-rollout-skipped'),
  ).toContainText('Close “Second photo” in every editor tab before including it.');
  // The ADR 0028 bridge is REPLACED, not decorated: an eligible rollout and a
  // "save a recipe and go elsewhere" offer must never be on screen together.
  await expect(workspace.getByTestId('agent-run-jobs-bridge')).toHaveCount(0);

  const first = (await projectSummary(page, projectId)).documents[0];
  if (!first) throw new Error('Rehearsal target missing.');
  const sheet = workspace.getByTestId('agent-run-rehearsal-sheet');
  await expect(sheet).toBeVisible();
  const tile = sheet.getByTestId(`agent-run-rehearsal-tile-${first.id}`);
  await expect(tile).toHaveAttribute('data-tile-status', 'ready');
  const afterUrl = await tile.locator('img').getAttribute('src');
  await sheet.getByRole('button', { name: rehearsalBeforeControlLabelV1(first.title) }).press('Enter');
  await expect(tile.locator('img')).not.toHaveAttribute('src', afterUrl ?? '');
  await sheet.getByRole('button', { name: rehearsalBeforeControlLabelV1(first.title) }).press('Enter');
  await expect(tile.locator('img')).toHaveAttribute('src', afterUrl ?? '');
  await page.setViewportSize({ width: 390, height: 844 });
  // Resizing moves the still-visible post-edit marks into the phone peek seat.
  // Its existing Keep control settles that seat before the review sheet is actionable.
  await page.getByRole('region', { name: 'Agent Preview Controls' }).getByRole('button', { name: AGENT_CANVAS_REPLY_VERB_KEEP_COPY, exact: true }).click();
  await sheet.getByRole('button', { name: rehearsalExcludeLabelV1(first.title) }).click();
  await expect(tile).toHaveAttribute('data-tile-status', 'excluded');
  await expect(workspace.getByRole('button', { name: 'Do this to the other 0' })).toBeDisabled();
  expect(await durableProjectLookRollouts(page)).toHaveLength(0);
  await sheet.getByRole('button', { name: rehearsalIncludeLabelV1(first.title) }).click();
  await expect(tile).toHaveAttribute('data-tile-status', 'ready');
  const press = workspace.getByRole('button', { name: 'Do this to the other 1' });
  await expect(press).toBeEnabled();
  await press.click();

  await expect(
    workspace.getByTestId('agent-run-project-look-rollout-queued'),
  ).toContainText('1 photo queued locally.');
  const rollouts = await durableProjectLookRollouts(page);
  expect(rollouts).toHaveLength(1);
  expect(rollouts[0]?.authority).toBe('none');
  expect(rollouts[0]?.rehearsalDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(rollouts[0]?.targets).toHaveLength(1);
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
  expect(await durableProjectLookRollouts(page)).toHaveLength(0);
  browserErrors.assertClean();
});
