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
  openLegacyAgentRunWorkspace,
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

  await openLegacyAgentRunWorkspace(page);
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
  const summary = source.locator("summary[aria-label^='Run source — ']");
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

for (const story of ['three', 'six', 'stop', 'changed-anchor'] as const) {
const sixPhotoStory = story !== 'three';
const stopRemaining = story === 'stop' || story === 'changed-anchor';
test(story === 'changed-anchor' ? 'refuses fresh remaining acceptance when the explicitly saved example changes' : stopRemaining ? 'stops an accepted six-photo series and preserves every uncommitted source' : sixPhotoStory ? 'reviews six mixed-light photos with sunset and monochrome exceptions then restores the real selected result' : 'saves the kept example and executes only the explicitly selected per-photo plan', async ({ page }) => {
  const otherCount = sixPhotoStory ? 5 : 2;
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const imageBytes = await page.evaluate(async () => {
    const { encodeRgba8Png } = await import('/src/lib/export/pngWriter.ts');
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < data.length; i += 4) { data[i] = 90; data[i + 1] = 90; data[i + 2] = 90; data[i + 3] = 255; }
    return Array.from(encodeRgba8Png({ width: 64, height: 64, data }));
  });
  // Use the mounted import input because Chromium's native File System Access picker is outside Playwright.
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: 'Kept Example.png', mimeType: 'image/png', buffer: Buffer.from(imageBytes) });
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  const api = libraryApi(page);
  const created = await api.createProject('Per-photo series');
  const before = await page.evaluate(async ({ projectId, sixPhotoStory, stopRemaining }) => {
    const { createBlankDocument } = await import('/src/model/Document.ts');
    const { saveProjectDocumentSnapshot } = await import('/src/lib/library/projectDocuments.ts');
    const { loadProjectStrict, saveProject } = await import('/src/lib/library/libraryDb.ts');
    const { useLibraryStore } = await import('/src/state/libraryStore.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const project = await loadProjectStrict(projectId); if (!project) throw new Error('Project missing.');
    for (const value of [100, 110, ...(sixPhotoStory ? [30, 160, 95] : [])]) {
      const title = value === 30 ? 'Dim Room' : value === 160 ? 'Sunset Mood' : value === 95 ? 'Monochrome Porch' : `Photo ${value}`;
      const size = stopRemaining ? 1024 : 64;
      const document = createBlankDocument(size, size, title), data = new Uint8Array(size * size * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = value; data[i + 1] = value === 160 ? 90 : value; data[i + 2] = value === 160 ? 55 : value; data[i + 3] = 255; }
      const pixels = { width: size, height: size, data };
      const tileDocumentId = await saveProjectDocumentSnapshot({ document, composite: pixels, readLayerPixels: () => pixels, readMaskPixels: () => null });
      project.documents.push({ id: `target-${value}`, title: document.name, width: size, height: size, layerCount: 1, thumbnail: null, addedAt: Date.now(), revisionAtAdd: document.revision, source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' } });
    }
    project.updatedAt = Date.now(); await saveProject(project);
    useLibraryStore.setState((state) => ({ projects: state.projects.map((entry) => entry.id === project.id ? project : entry) }));
    useEditorStore.getState().setExperienceMode('pro');
    return project.documents.map((ref) => ({ id: ref.id, source: ref.source }));
  }, { projectId: created.id, sixPhotoStory, stopRemaining });
  await api.runEditorCommand('editor.window.toggle-project-panel');
  const add = page.locator(`[data-project-add-document="${created.id}"]`); await expect(add).toBeEnabled(); await add.click();
  await expect.poll(async () => (await projectSummary(page, created.id)).documents.length).toBe(otherCount + 1);
  const canary = (await projectSummary(page, created.id)).documents[otherCount];
  const oldCanaryHead = await page.evaluate(async (id) => {
    const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
    return (await loadProjectStrict(id))?.documents.at(-1)?.source;
  }, created.id);
  await openLegacyAgentRunWorkspace(page);
  await bindProjectAssignment(page, created.id);
  const workspace = agentRunWorkspace(page); await runAndKeepExposureLook(page, workspace);
  const { PROJECT_SERIES_INTENT_COPY: INTENT, PROJECT_SERIES_MANIFEST_COPY: MANIFEST } = await import('@/ui/automation/agentRun/project/projectSeriesManifestCopy');
  await workspace.getByRole('button', { name: INTENT.choose, exact: true }).click();
  await expect(workspace.getByRole('button', { name: INTENT.saveAndPrepare, exact: true })).toBeDisabled();
  await workspace.getByRole('button', { name: INTENT.back, exact: true }).click();
  await expect(workspace.getByTestId('agent-run-project-look-rollout-offer')).toBeEnabled();
  await workspace.getByRole('button', { name: INTENT.choose, exact: true }).click();
  await workspace.getByRole('checkbox', { name: INTENT.group(canary.title), exact: true }).check();
  if (sixPhotoStory) {
    await workspace.getByRole('checkbox', { name: INTENT.mood('Sunset Mood'), exact: true }).check();
    await workspace.getByRole('checkbox', { name: INTENT.exclude('Sunset Mood'), exact: true }).check();
    const monochrome = workspace.locator('fieldset').getByRole('listitem').filter({ has: page.getByText('Monochrome Porch', { exact: true }) });
    await monochrome.getByText(INTENT.patch, { exact: true }).click();
    await monochrome.getByRole('checkbox', { name: INTENT.neutral('Monochrome Porch'), exact: true }).check();
  }
  await workspace.getByRole('button', { name: INTENT.saveAndPrepare, exact: true }).click();
  const manifest = workspace.getByTestId('project-series-manifest'); await expect(manifest).toBeVisible();
  await expect(manifest.getByRole('checkbox')).toHaveCount(sixPhotoStory ? 3 : 2);
  await expect(manifest.getByRole('listitem')).toHaveCount(otherCount + 1);
  if (sixPhotoStory) {
    for (const title of ['Photo 100', 'Photo 110', 'Dim Room', 'Sunset Mood', 'Monochrome Porch', canary.title]) {
      await manifest.getByRole('button', { name: MANIFEST.inspect(title), exact: true }).click();
      await expect(manifest.getByRole('img')).toBeVisible();
    }
    expect(await manifest.getByRole('checkbox', { name: MANIFEST.choose('Dim Room'), exact: true }).count()).toBe(0);
    expect(await manifest.getByRole('checkbox', { name: MANIFEST.choose('Sunset Mood'), exact: true }).count()).toBe(0);
  }
  await expect(manifest.getByRole('button', { name: MANIFEST.accept(sixPhotoStory ? 3 : 2), exact: true })).toBeEnabled();
  const saved = await page.evaluate(async (id) => {
    const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
    return { project: await loadProjectStrict(id), revision: useEditorStore.getState().document?.revision,
      jobs: (await automationJobsDatabase.list()).jobs.filter((job) => job.plan.kind === 'creative-series-adaptation-v1').length };
  }, created.id);
  expect(saved.project?.documents[otherCount].source).not.toEqual(oldCanaryHead);
  expect(saved.project?.documents[otherCount].revisionAtAdd).toBe(saved.revision);
  expect(saved.project?.documents[otherCount].versions?.[0].tileDocumentId).toBe(oldCanaryHead?.kind === 'snapshot' ? oldCanaryHead.tileDocumentId : null);
  expect(saved.project?.documents.slice(0, otherCount).map((ref) => ({ id: ref.id, source: ref.source }))).toEqual(before);
  expect(saved.jobs).toBe(0);
  await manifest.getByRole('button', { name: MANIFEST.inspect(canary.title), exact: true }).click();
  if (!stopRemaining) {
    await manifest.getByRole('checkbox', { name: MANIFEST.choose('Photo 110'), exact: true }).uncheck();
    if (sixPhotoStory) await manifest.getByRole('checkbox', { name: MANIFEST.choose('Monochrome Porch'), exact: true }).uncheck();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const marks = page.getByRole('region', { name: 'Agent Preview Controls' });
  // Resizing resolves before React publishes the narrow preview seat. An
  // immediate isVisible() can miss Keep and leave the workspace hidden.
  await expect(page.locator('[data-agent-workspace-sheet="peek"]')).toBeVisible();
  await marks.getByRole('button', { name: AGENT_CANVAS_REPLY_VERB_KEEP_COPY, exact: true }).click();
  await expect(workspace).toBeVisible();
  /*
   * R93 — Stop races a runner that is already committing targets, and on a
   * loaded machine it lost: all three accepted targets committed before the
   * click landed, so the job truthfully read `succeeded` and the case proved
   * nothing about Stop. The repair is a thing a person does, not a hook into
   * the product, and it softens no assertion: bring the Stop control into
   * view and prove it live BEFORE the acceptance press, so that afterwards
   * the gesture is one locator resolution and one dispatch.
   *
   * Measured on this machine: warmed, the press lands 36 ms after the
   * submission is displayed; unwarmed it took 292 ms, because a cold press
   * must also scroll, wait for enablement and wait for a stable box. The
   * three 1024×1024 targets take ~1.09 s to commit (~350 ms each, the first
   * at ~0.38 s), so the warmed press has a ~30× margin — and, decisively, it
   * lands before the runner saturates the page's main thread, which is the
   * thread Playwright's own actionability polling needs. Every attempt to
   * delay the press until a target had committed re-entered that contention
   * and lost the race again on a loaded machine (`diag-timeline.log`,
   * `r93-both-cases-1.log`).
   *
   * How many targets have committed by then is still the machine's business,
   * and the assertions below deliberately do not fix it: what is now
   * deterministic is that the press lands while accepted work remains, so the
   * job parks as `interrupted` and every uncommitted source is preserved.
   */
  const stopControl = stopRemaining
    ? workspace.getByRole('button', { name: INTENT.change, exact: true })
    : null;
  if (stopControl) {
    await stopControl.scrollIntoViewIfNeeded();
    await expect(stopControl).toBeEnabled();
  }
  /*
   * R113 — the warmed press narrowed the window and did not close it: the race
   * returned about one run in three even alone, because the runner saturates
   * the same main thread Playwright's actionability polling needs. So take the
   * development-only bridge hold BEFORE the acceptance press. The runner then
   * reaches its first target's admission and suspends there, having committed
   * nothing; Stop lands against work that certainly remains; the release lets
   * it read the revoked grant and park. The release stays in page scope
   * because a function cannot cross `page.evaluate`.
   *
   * Measured: 24/24 runs (20 quiet, 4 under 24 CPU spinners) parked with all
   * three accepted targets uncommitted. Releasing before Stop instead put a
   * committed target back in 5 of 6 runs — the race, exactly.
   */
  if (stopRemaining) {
    await page.waitForFunction(() => typeof window.__gimpshopSeriesRunnerHold === 'function');
    await page.evaluate(() => {
      window.__gimpshopSeriesRunnerReleaseHold = window.__gimpshopSeriesRunnerHold!();
    });
  }
  await manifest.getByRole('button', { name: MANIFEST.accept(stopRemaining ? 3 : 1), exact: true }).click();
  await expect(manifest.getByText(MANIFEST.submitted)).toBeVisible();
  if (stopRemaining) {
    await workspace.getByRole('button', { name: INTENT.stopRemaining, exact: true }).click();
    await expect(workspace.getByText(INTENT.stoppedSubmitted, { exact: true })).toBeVisible();
    await page.evaluate(() => {
      window.__gimpshopSeriesRunnerReleaseHold?.();
      delete window.__gimpshopSeriesRunnerReleaseHold;
    });
    await expect.poll(async () => page.evaluate(async () => {
      const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
      return (await automationJobsDatabase.list()).jobs.find((job) => job.plan.kind === 'creative-series-adaptation-v1')?.status;
    })).toBe('interrupted');
    const stopped = await page.evaluate(async (id) => {
      const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
      const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
      const job = (await automationJobsDatabase.list()).jobs.find((entry) => entry.plan.kind === 'creative-series-adaptation-v1');
      return { project: await loadProjectStrict(id), job, items: job ? (await automationJobsDatabase.listItems(job.id)).items : [] };
    }, created.id);
    await test.info().attach('stopped-series-items', { body: JSON.stringify(stopped.items), contentType: 'application/json' });
    expect(stopped.items).toHaveLength(3);
    const unfinished = stopped.items.filter((item) => item.libraryVersion?.state !== 'committed');
    expect(unfinished.length).toBeGreaterThan(0);
    for (const item of unfinished) expect(stopped.project?.documents.find((ref) => ref.id === item.documentRefId)?.source).toEqual(before.find((ref) => ref.id === item.documentRefId)?.source);
    for (const id of ['target-30', 'target-160']) expect(stopped.project?.documents.find((ref) => ref.id === id)?.source).toEqual(before.find((ref) => ref.id === id)?.source);
    const { AUTOMATION_JOB_SERIES_COPY } = await import('@/ui/automation/jobs/automationJobSeriesCopy');
    const { PROJECT_SERIES_REVIEW_COPY: REVIEW } = await import('@/ui/automation/agentRun/project/projectSeriesCopy');
    await page.getByRole('button', { name: 'Close the Agent workspace', exact: true }).click();
    await page.getByRole('button', { name: /Open automation jobs/ }).click();
    await page.getByRole('button', { name: AUTOMATION_JOB_SERIES_COPY.review, exact: true }).click();
    const remainingReview = page.getByTestId('project-series-review');
    await expect(remainingReview.getByRole('listitem')).toHaveCount(3);
    for (const item of unfinished) {
      const title = stopped.project!.documents.find((ref) => ref.id === item.documentRefId)!.title;
      await remainingReview.getByRole('button', { name: REVIEW.inspect(title), exact: true }).click();
      await expect(remainingReview.getByText(item.status === 'pending' ? REVIEW.pending : item.status === 'skipped' ? REVIEW.skipped : REVIEW.unconfirmed, { exact: true })).toBeVisible();
      await expect(remainingReview.getByRole('button', { name: REVIEW.putBack, exact: true })).toHaveCount(0);
      await expect(remainingReview.getByRole('group', { name: REVIEW.comparison, exact: true })).toHaveCount(0);
      await expect(remainingReview.getByText(REVIEW.laterWork, { exact: true })).toHaveCount(0);
    }
    const { PROJECT_SERIES_CONTINUATION_COPY: CONTINUE } = await import('@/ui/automation/agentRun/project/projectSeriesContinuationCopy');
    const continuation = page.getByTestId('project-series-continuation');
    await continuation.getByRole('button', { name: CONTINUE.prepare, exact: true }).click();
    const freshManifest = continuation.getByTestId('project-series-manifest');
    await expect(freshManifest).toBeVisible();
    await expect(freshManifest.getByRole('listitem')).toHaveCount(unfinished.length + 1);
    await expect(freshManifest.getByRole('checkbox')).toHaveCount(unfinished.length);
    for (const id of [canary.id, ...unfinished.map((item) => item.documentRefId)]) {
      const title = stopped.project!.documents.find((ref) => ref.id === id)!.title;
      await freshManifest.getByRole('button', { name: MANIFEST.inspect(title), exact: true }).click();
      await expect(freshManifest.getByRole('img')).toBeVisible();
    }
    expect(await page.evaluate(async () => {
      const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
      return (await automationJobsDatabase.list()).jobs.filter((job) => job.plan.kind === 'creative-series-adaptation-v1').length;
    })).toBe(1);
    if (story === 'changed-anchor') {
      const manualHead = await page.evaluate(async ({ projectId, canaryId }) => {
        const { createBlankDocument } = await import('/src/model/Document.ts');
        const { saveProjectDocumentSnapshot } = await import('/src/lib/library/projectDocuments.ts');
        const { pushProjectDocumentVersion } = await import('/src/lib/library/libraryDb.ts');
        const document = createBlankDocument(64, 64, 'Later Saved Example'), data = new Uint8Array(64 * 64 * 4);
        for (let index = 0; index < data.length; index += 4) { data[index] = 70; data[index + 1] = 70; data[index + 2] = 70; data[index + 3] = 255; }
        const pixels = { width: 64, height: 64, data };
        const tileDocumentId = await saveProjectDocumentSnapshot({ document, composite: pixels, readLayerPixels: () => pixels, readMaskPixels: () => null });
        await pushProjectDocumentVersion(projectId, canaryId, { tileDocumentId, estimatedBytes: data.byteLength, revision: document.revision }, 'later-example-version', Date.now());
        return tileDocumentId;
      }, { projectId: created.id, canaryId: canary.id });
      await freshManifest.getByRole('button', { name: MANIFEST.accept(unfinished.length), exact: true }).click();
      await expect(freshManifest.getByText(MANIFEST.refused, { exact: true })).toBeVisible();
      const refused = await page.evaluate(async (projectId) => {
        const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
        const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
        return { project: await loadProjectStrict(projectId), jobs: (await automationJobsDatabase.list()).jobs.filter((job) => job.plan.kind === 'creative-series-adaptation-v1') };
      }, created.id);
      expect(refused.jobs).toHaveLength(1);
      expect(refused.project?.documents.find((ref) => ref.id === canary.id)?.source).toEqual({ kind: 'snapshot', tileDocumentId: manualHead, fidelity: 'editable' });
      for (const ref of stopped.project!.documents.filter((ref) => ref.id !== canary.id)) expect(refused.project?.documents.find((candidate) => candidate.id === ref.id)?.source).toEqual(ref.source);
      errors.assertClean();
      return;
    }
    const chosenId = unfinished[0].documentRefId;
    for (const item of unfinished.slice(1)) {
      const title = stopped.project!.documents.find((ref) => ref.id === item.documentRefId)!.title;
      await freshManifest.getByRole('checkbox', { name: MANIFEST.choose(title), exact: true }).uncheck();
    }
    await freshManifest.getByRole('button', { name: MANIFEST.accept(1), exact: true }).click();
    await expect(freshManifest.getByText(MANIFEST.submitted, { exact: true })).toBeVisible();
    await expect.poll(async () => page.evaluate(async (oldId) => {
      const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
      return (await automationJobsDatabase.list()).jobs.find((job) => job.plan.kind === 'creative-series-adaptation-v1' && job.id !== oldId)?.status;
    }, stopped.job!.id)).toBe('succeeded');
    const continued = await page.evaluate(async ({ projectId, oldId }) => {
      const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
      const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
      const jobs = (await automationJobsDatabase.list()).jobs.filter((job) => job.plan.kind === 'creative-series-adaptation-v1');
      const next = jobs.find((job) => job.id !== oldId)!;
      return { project: await loadProjectStrict(projectId), next, old: jobs.find((job) => job.id === oldId), items: (await automationJobsDatabase.listItems(next.id)).items };
    }, { projectId: created.id, oldId: stopped.job!.id });
    expect(continued.old?.status).toBe('interrupted');
    expect(continued.items).toHaveLength(1); expect(continued.items[0]).toMatchObject({ documentRefId: chosenId, status: 'succeeded' });
    const originalManifest = JSON.parse(stopped.job!.plan.creativeSeries!.manifestJson) as { id: string; intentDigest: string };
    const nextManifest = JSON.parse(continued.next.plan.creativeSeries!.manifestJson) as { id: string; intentDigest: string; targets: { documentRefId: string }[] };
    expect(nextManifest.id).not.toBe(originalManifest.id); expect(nextManifest.intentDigest).not.toBe(originalManifest.intentDigest);
    expect(nextManifest.targets.map((target) => target.documentRefId).sort()).toEqual([canary.id, ...unfinished.map((item) => item.documentRefId)].sort());
    for (const ref of stopped.project!.documents) {
      const nextSource = continued.project!.documents.find((next) => next.id === ref.id)!.source;
      if (ref.id === chosenId) expect(nextSource).not.toEqual(ref.source); else expect(nextSource).toEqual(ref.source);
    }
    errors.assertClean();
    return;
  }
  await expect.poll(async () => page.evaluate(async () => {
    const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
    return (await automationJobsDatabase.list()).jobs.find((job) => job.plan.kind === 'creative-series-adaptation-v1')?.status;
  })).toBe('succeeded');
  const final = await page.evaluate(async (id) => {
    const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
    const { loadProjectDocumentComposite } = await import('/src/lib/library/projectDocuments.ts');
    const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
    const project = await loadProjectStrict(id);
    const job = (await automationJobsDatabase.list()).jobs.find((entry) => entry.plan.kind === 'creative-series-adaptation-v1');
    const changed = project?.documents[0];
    const pixels = changed?.source.kind === 'snapshot' ? await loadProjectDocumentComposite(changed.source.tileDocumentId) : null;
    return { project, job, items: job ? (await automationJobsDatabase.listItems(job.id)).items : [], pixel: pixels ? Array.from(pixels.data.slice(0, 4)) : null };
  }, created.id);
  expect(final.project?.documents[0].source).not.toEqual(before[0].source);
  expect(final.project?.documents[1].source).toEqual(before[1].source);
  expect(final.items).toHaveLength(1); expect(final.items[0].status).toBe('succeeded');
  expect(final.job?.plan.executionAuthority).toBe('none');
  const evidence = JSON.parse(final.job!.plan.creativeSeries!.manifestJson) as { targets: { documentRefId: string; disposition: string; reason?: string; exposureMilliEv?: number; temperatureOffsetPermille?: number }[] };
  const ev = evidence.targets.find((target) => target.documentRefId === 'target-100')!.exposureMilliEv! / 1000;
  const original = 100 / 255, linear = ((original + 0.055) / 1.055) ** 2.4 * 2 ** ev;
  const expected = Math.round((1.055 * linear ** (1 / 2.4) - 0.055) * 255);
  for (const channel of final.pixel!.slice(0, 3)) expect(Math.abs(channel - expected)).toBeLessThanOrEqual(1);
  expect(final.pixel![3]).toBe(255);
  if (sixPhotoStory) {
    expect(evidence.targets).toHaveLength(6);
    expect(new Set(evidence.targets.filter((target) => target.disposition === 'candidate').map((target) => target.exposureMilliEv)).size).toBe(3);
    expect(evidence.targets.find((target) => target.documentRefId === 'target-30')).toMatchObject({ disposition: 'exception', reason: 'exposure-out-of-range' });
    expect(evidence.targets.find((target) => target.documentRefId === 'target-160')).toMatchObject({ disposition: 'excluded' });
    expect(evidence.targets.find((target) => target.documentRefId === 'target-95')).toMatchObject({ disposition: 'candidate', temperatureOffsetPermille: 0 });
    expect(final.project?.documents.slice(1, otherCount).map((ref) => ({ id: ref.id, source: ref.source }))).toEqual(before.slice(1));
    const { AUTOMATION_JOB_SERIES_COPY } = await import('@/ui/automation/jobs/automationJobSeriesCopy');
    const { PROJECT_SERIES_REVIEW_COPY: REVIEW } = await import('@/ui/automation/agentRun/project/projectSeriesCopy');
    await page.getByRole('button', { name: 'Close the Agent workspace', exact: true }).click();
    await page.getByRole('button', { name: /Open automation jobs/ }).click();
    await page.getByRole('button', { name: AUTOMATION_JOB_SERIES_COPY.review, exact: true }).click();
    const review = page.getByTestId('project-series-review');
    await expect(review.getByRole('button', { name: REVIEW.putBack, exact: true })).toBeEnabled();
    await review.getByRole('button', { name: REVIEW.putBack, exact: true }).click();
    await expect(review.getByText(REVIEW.putBackAlready)).toBeVisible();
    const restored = await page.evaluate(async ({ projectId, jobId }) => {
      const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
      const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
      return { project: await loadProjectStrict(projectId), item: (await automationJobsDatabase.listItems(jobId)).items[0] };
    }, { projectId: created.id, jobId: final.job!.id });
    expect(restored.project?.documents[0].source).toEqual(before[0].source);
    expect(restored.project?.documents[0].versions?.some((version) => final.project?.documents[0].source.kind === 'snapshot' && version.tileDocumentId === final.project.documents[0].source.tileDocumentId)).toBe(true);
    expect(restored.item.reviewDecision).toBe('put-back');
    expect(restored.item.libraryReviewJournal?.state).toBe('settled');
  }
  errors.assertClean();
});
}
