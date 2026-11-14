import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { ACTIVITY_COPY } from '@/ui/automation/agentRun/creative/partner/activity/activityCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY as HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { SERIES_COPY, seriesKeepCopy, seriesTargetLabel } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { RECOVERY_REVIEW_COPY, RECOVERY_SELECTED_DELETE_COPY, RECOVERY_STARTUP_NOTICE_COPY } from '@/ui/canvas/recoverySessionCopy';
import { ccSourceFixture, expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, libraryApi, openFreshEditor, revealAskOptions } from './helpers';

const COPY = SERIES_COPY;
const PROJECT_NAME = 'Reviewed Series';
const EXAMPLE_TITLE = 'Saved example';
/**
 * The kept example treatment is “Make it warmer” — the local grammar's +180‰ temperature,
 * an sRGB gain of (1 + 0.3t, 1, 1 − 0.3t). Target 1's reviewed area is deliberately cool
 * enough that the kept treatment alone leaves it measurably off-neutral (mean chroma ≈ 4.0,
 * above the ≤ 3 criterion), while several offsets inside CP15's bounded ±100‰ search reach
 * it with room to spare. A neutral-area correction is therefore genuinely required here,
 * and no single-code-value rounding difference can decide the outcome.
 */
type Field = readonly [number, number, number];
const NEUTRAL_TARGET_FIELD: Field = [137, 150, 165];
/** Three photos are enough to prove scope, an exclusion, an exact subset and a stopped set. */
const TARGET_FIELDS: readonly Field[] = [NEUTRAL_TARGET_FIELD, [174, 160, 146], [150, 150, 150]];

interface SeededSeriesProject {
  readonly projectId: string;
  readonly projectName: string;
  readonly exampleRefId: string;
  readonly exampleTitle: string;
  readonly targetRefIds: readonly string[];
  readonly targetTitles: readonly string[];
}

/**
 * Real Library writes only, and only after the example has actually been kept: the saved
 * example head is captured from the live kept document through the editor's own resource
 * bridge and the production snapshot writer, exactly as the Library's own “Save version”
 * capture does. This matters — CP14 refuses to prepare a series whose saved example does
 * not digest to the kept assignment's current source (`SERIES_COPY.savedExampleConsequence`
 * tells a person the same thing). Nothing here touches the series runtime, Jobs storage or
 * any grant: the journey below is driven entirely through displayed controls.
 */
async function seedSeriesProject(page: Page, projectId: string, targetFields: readonly Field[]): Promise<SeededSeriesProject> {
  const fixture = ccSourceFixture();
  return page.evaluate(async ({ width, height, projectId, exampleTitle, fields }) => {
    const { createBlankDocument } = await import('/src/model/Document.ts');
    const { saveProjectDocumentSnapshot } = await import('/src/lib/library/projectDocuments.ts');
    const { createId } = await import('/src/model/Layer.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { useLibraryStore } = await import('/src/state/libraryStore.ts');
    const { rememberProjectDocumentLink } = await import('/src/ui/projects/projectDocumentLinkage.ts');
    const live = useEditorStore.getState().document;
    const bridge = useEditorStore.getState().resourceBridge;
    const readLayerPixels = bridge?.readLayerPixels;
    if (!live || !readLayerPixels) throw new Error('The kept photo must be live before its project is seeded.');
    const base = live.layers[0];
    if (!base || live.layers.length !== 1) throw new Error('The kept example must be one raster layer.');
    const basePixels = readLayerPixels(base);
    if (!basePixels) throw new Error('The kept example’s layer resource must be readable.');
    // Editable fidelity: the example's kept treatment lives in the saved document's own effects
    // over these exact layer resources, and the series host re-renders them. The stored
    // flattened face is the base raster — nothing in this journey reads it, and rendering one
    // here would open a second WebGL context beside the editor's live one.
    const exampleTile = await saveProjectDocumentSnapshot({ document: live, fidelity: 'editable', composite: basePixels,
      readLayerPixels: layer => readLayerPixels(layer), readMaskPixels: () => null });
    const exampleRefId = createId('library-doc-ref');
    const library = useLibraryStore.getState();
    await library.addDocumentToProject(projectId, { id: exampleRefId, title: exampleTitle, width: live.width,
      height: live.height, layerCount: live.layers.length, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: exampleTile, fidelity: 'editable' }, addedAt: 1, revisionAtAdd: live.revision });
    const targetRefIds: string[] = []; const targetTitles: string[] = [];
    for (const [ordinal, field] of fields.entries()) {
      const title = `Series target ${ordinal + 1}`;
      const document = createBlankDocument(width, height, title);
      const data = new Uint8Array(width * height * 4);
      for (let index = 0; index < data.length; index += 4) {
        data[index] = field[0]!; data[index + 1] = field[1]!; data[index + 2] = field[2]!; data[index + 3] = 255;
      }
      const pixels = { width, height, data };
      const tile = await saveProjectDocumentSnapshot({ document, fidelity: 'editable', composite: pixels,
        readLayerPixels: () => pixels, readMaskPixels: () => null });
      const refId = createId('library-doc-ref');
      await useLibraryStore.getState().addDocumentToProject(projectId, { id: refId, title, width, height, layerCount: 1,
        thumbnail: null, source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' }, addedAt: 2 + ordinal, revisionAtAdd: document.revision });
      targetRefIds.push(refId); targetTitles.push(title);
    }
    // The live photo is the saved example; the runtime protects every linked open head.
    rememberProjectDocumentLink(live.id, { projectId, refId: exampleRefId });
    const projectName = useLibraryStore.getState().projects.find(project => project.id === projectId)?.name ?? '';
    return { projectId, projectName, exampleRefId, exampleTitle, targetRefIds, targetTitles };
  }, { width: fixture.width, height: fixture.height, projectId, exampleTitle: EXAMPLE_TITLE, fields: targetFields.map(field => [...field]) });
}

interface LibraryHead { readonly tile: string | null; readonly versions: number }

/** Factual Library observation only; reading heads grants nothing and starts no work. */
async function readProjectHeads(page: Page, projectId: string): Promise<Record<string, LibraryHead>> {
  return page.evaluate(async id => {
    const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
    const project = await loadProjectStrict(id);
    return Object.fromEntries((project?.documents ?? []).map(ref => [ref.id,
      { tile: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null, versions: ref.versions?.length ?? 0 }]));
  }, projectId);
}

function versionCounts(heads: Record<string, LibraryHead>): Record<string, number> {
  return Object.fromEntries(Object.entries(heads).map(([id, head]) => [id, head.versions]));
}

/** Reads the actual Jobs series-draft store; a saved record is metadata, never runnable work. */
async function readSeriesRecordCount(page: Page, projectId: string): Promise<number> {
  return page.evaluate(async id => {
    const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
    const result = await automationJobsDatabase.listSeriesDraftRecordsV1(id);
    return result.status === 'ready' ? result.records.length : -1;
  }, projectId);
}

function askHost(page: Page): Locator {
  return page.locator('[data-creative-partner-host="true"]');
}

/** Whatever the entry, the mount must arrive unprepared with both explicit choices empty. */
async function expectEmptyLauncher(host: Locator): Promise<Locator> {
  const launcher = host.locator('[data-series-launch="true"]');
  await expect(launcher).toBeVisible();
  await expect(launcher.getByRole('combobox', { name: COPY.project, exact: true })).toHaveValue('');
  await expect(launcher.getByRole('combobox', { name: COPY.example, exact: true })).toHaveValue('');
  await expect(launcher.getByRole('button', { name: COPY.openSeriesReview, exact: true })).toBeDisabled();
  await expect(host.getByRole('button', { name: COPY.prepare, exact: true })).toHaveCount(0);
  return launcher;
}

/** The general public route: the Ask header's Activity body owns the explicit Series entry. */
async function openSeriesLauncherFromActivity(page: Page): Promise<Locator> {
  const host = askHost(page);
  await revealAskOptions(host);
  const activity = host.getByRole('button', { name: ASK_COPY.activity, exact: true });
  await expectCcHitTarget(activity);
  await activity.click();
  const entry = host.getByRole('button', { name: HOST_COPY.reviewSeries, exact: true });
  await expect(entry, 'the Activity body must expose one explicit Series entry').toHaveCount(1);
  await expectCcHitTarget(entry);
  await entry.click();
  return expectEmptyLauncher(host);
}

/** The second public route: a kept result offers the same unprepared mount. */
async function openSeriesLauncherFromKeptResult(page: Page): Promise<Locator> {
  const host = askHost(page);
  // UX10 A2: the kept result's Series entry is one of Ask's options, inside More Options.
  await revealAskOptions(host);
  const entry = host.getByRole('button', { name: HOST_COPY.seriesFromKept, exact: true });
  await expect(entry, 'a kept result must offer the Series entry').toHaveCount(1);
  await expect(host.getByText(HOST_COPY.seriesFromKeptMeaning, { exact: true })).toBeVisible();
  await expectCcHitTarget(entry);
  await entry.click();
  return expectEmptyLauncher(host);
}

async function openSeriesReview(page: Page, launcher: Locator, seeded: SeededSeriesProject): Promise<Locator> {
  await launcher.getByRole('combobox', { name: COPY.project, exact: true }).selectOption({ label: seeded.projectName });
  await launcher.getByRole('combobox', { name: COPY.example, exact: true }).selectOption({ label: seeded.exampleTitle });
  const open = launcher.getByRole('button', { name: COPY.openSeriesReview, exact: true });
  await expectCcHitTarget(open);
  await open.click();
  const workspace = askHost(page);
  await expect(workspace.getByText(COPY.draftConsequence).first()).toBeVisible();
  return workspace;
}

/** Real pointer drag plus a real arrow key, in the picker's own coordinate space. */
async function drawNeutralArea(page: Page, workspace: Locator) {
  const area = workspace.getByRole('img', { name: COPY.neutralArea, exact: true });
  await expect(area).toBeVisible();
  await area.scrollIntoViewIfNeeded();
  const box = await area.boundingBox();
  if (!box) throw new Error('The inspected source must be displayed before an area is drawn.');
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, { steps: 8 });
  await page.mouse.up();
  // The same rectangle is also movable from the keyboard; nudging clears any confirmation.
  await area.press('ArrowRight');
  await expect(workspace.getByText(COPY.neutralInsufficient)).toHaveCount(0);
  const confirm = workspace.getByRole('checkbox', { name: COPY.neutralConfirm, exact: true });
  await expectCcHitTarget(confirm);
  await confirm.check();
  const accept = workspace.getByRole('button', { name: COPY.neutralAccept, exact: true });
  await expectCcHitTarget(accept);
  await accept.click();
  await expect(workspace.getByRole('img', { name: COPY.neutralArea, exact: true })).toHaveCount(0);
}

/** Displayed settlement: the Stop control is offered only while the runtime is actually busy. */
function stopControl(workspace: Locator): Locator {
  return workspace.getByRole('button', { name: COPY.stopPreparing, exact: true });
}

async function keepAnExample(page: Page) {
  await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  const before = await readCcDocument(page);
  await keepPublicAsk(page, (before?.undo ?? 0) + 1);
}

/** Keeps the displayed series body with every red run, so a refusal is readable from the log. */
async function attachSeriesBody(workspace: Locator, testInfo: TestInfo, name: string) {
  const text = await workspace.locator('[data-ask-series-body="true"]').innerText().catch(() => '(series body unavailable)');
  await attachCpEvidence(testInfo, name, text, 'text/plain');
  return text;
}

test('CP14/CP15 public series: Prepare writes no Library version and the exact selected subset does', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 1000 });
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const project = await libraryApi(page).createProject(PROJECT_NAME);
  await importCcFixture(page, 'series-example');
  await keepAnExample(page);
  const seeded = await seedSeriesProject(page, project.id, TARGET_FIELDS);
  const [firstRef, secondRef, thirdRef] = seeded.targetRefIds;
  const [firstTitle, secondTitle, thirdTitle] = seeded.targetTitles;

  // Entry: the Activity body's explicit Series action, and nothing is prepared or saved by it.
  const launcher = await openSeriesLauncherFromActivity(page);
  const beforeEntry = await readProjectHeads(page, project.id);
  expect(versionCounts(beforeEntry)).toEqual(Object.fromEntries(Object.keys(beforeEntry).map(id => [id, 0])));
  expect(await readSeriesRecordCount(page, project.id)).toBe(0);

  const workspace = await openSeriesReview(page, launcher, seeded);
  // Scope: consider all three photos, then exclude the third from its own review card.
  for (const title of seeded.targetTitles) {
    const include = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, title), exact: true });
    await expectCcHitTarget(include);
    await include.check();
    await expect(include).toBeChecked();
  }
  const excluded = workspace.getByRole('group', { name: thirdTitle! });
  const exclude = excluded.getByRole('button', { name: COPY.exclude, exact: true });
  await expectCcHitTarget(exclude);
  await exclude.click();
  await expect(excluded.getByRole('button', { name: COPY.include, exact: true })).toBeVisible();

  // The first target gets an explicitly reviewed neutral area on its exact inspected source.
  const chooseNeutral = workspace.getByRole('group', { name: firstTitle! }).getByRole('button', { name: COPY.neutral, exact: true });
  await expectCcHitTarget(chooseNeutral);
  await chooseNeutral.click();
  await drawNeutralArea(page, workspace);
  await expect(workspace.getByRole('group', { name: firstTitle! }).getByText(COPY.neutralReady, { exact: true })).toBeVisible();
  // Accepting an area withdraws the confirmed lighting group, so confirm it last.
  const groupConfirm = workspace.getByRole('checkbox', { name: COPY.groupConfirm, exact: true });
  await expect(groupConfirm).toHaveCount(1);
  await groupConfirm.check();

  const beforePrepare = await readProjectHeads(page, project.id);
  const prepare = workspace.getByRole('button', { name: COPY.prepare, exact: true });
  await expectCcHitTarget(prepare);
  await prepare.click();
  const selectFirst = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.select, firstTitle!), exact: true });
  const selectSecond = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.select, secondTitle!), exact: true });
  await expect(selectFirst).toBeVisible({ timeout: 180_000 });
  await expect(selectSecond).toBeVisible({ timeout: 180_000 });
  // Settled, not merely started: the Stop control is offered only while work is running.
  await expect(stopControl(workspace)).toBeDisabled({ timeout: 180_000 });
  // The excluded photo produced no draft at all.
  await expect(workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.select, thirdTitle!), exact: true })).toHaveCount(0);
  await attachSeriesBody(workspace, testInfo, 'series-prepared-body.txt');
  // Prepare is not publication: every saved photo keeps exactly the versions and head it had.
  const afterPrepare = await readProjectHeads(page, project.id);
  expect(afterPrepare).toEqual(beforePrepare);
  await attachCpEvidence(testInfo, 'series-prepare-versions.json',
    JSON.stringify({ beforePrepare, afterPrepare }, null, 2), 'application/json');

  // Exactly one of the two checked drafts is selected for Keep.
  await expectCcHitTarget(selectFirst);
  await selectFirst.check();
  const review = workspace.getByRole('button', { name: COPY.reviewSelected, exact: true });
  await expectCcHitTarget(review);
  await review.click();
  const keep = workspace.getByRole('button', { name: seriesKeepCopy(1), exact: true });
  await expectCcHitTarget(keep);
  await keep.click();
  await expect(workspace.getByText(COPY.subsetSettled, { exact: true })).toBeVisible({ timeout: 180_000 });
  const afterKeep = await readProjectHeads(page, project.id);
  await attachCpEvidence(testInfo, 'series-keep-heads.json', JSON.stringify({ beforePrepare, afterKeep }, null, 2), 'application/json');
  expect(afterKeep[firstRef!]!.versions).toBe(beforePrepare[firstRef!]!.versions + 1);
  expect(afterKeep[firstRef!]!.tile).not.toBe(beforePrepare[firstRef!]!.tile);
  expect(afterKeep[secondRef!]).toEqual(beforePrepare[secondRef!]);
  expect(afterKeep[thirdRef!]).toEqual(beforePrepare[thirdRef!]);
  expect(afterKeep[seeded.exampleRefId]).toEqual(beforePrepare[seeded.exampleRefId]);

  // Put Back restores only the exact reviewed head of that one target.
  const reviewPutBack = workspace.getByRole('button', { name: seriesTargetLabel(COPY.reviewPutBack, firstTitle!), exact: true });
  await expectCcHitTarget(reviewPutBack);
  await reviewPutBack.click();
  const putBack = workspace.getByRole('button', { name: COPY.putBack, exact: true });
  await expectCcHitTarget(putBack);
  await putBack.click();
  await expect(workspace.getByRole('article', { name: firstTitle!, exact: true })
    .getByText(COPY['put-back'], { exact: true })).toBeVisible({ timeout: 180_000 });
  const afterPutBack = await readProjectHeads(page, project.id);
  await attachCpEvidence(testInfo, 'series-put-back-heads.json', JSON.stringify({ afterKeep, afterPutBack }, null, 2), 'application/json');
  // The exact reviewed head is back, the saved version stays in history, and nothing else moved.
  expect(afterPutBack[firstRef!]!.tile).toBe(beforePrepare[firstRef!]!.tile);
  expect(afterPutBack[firstRef!]!.versions).toBeGreaterThanOrEqual(1);
  expect(afterPutBack[secondRef!]).toEqual(beforePrepare[secondRef!]);
  expect(afterPutBack[thirdRef!]).toEqual(beforePrepare[thirdRef!]);
  expect(afterPutBack[seeded.exampleRefId]).toEqual(beforePrepare[seeded.exampleRefId]);

  // The fresh remaining review considers the unselected checked draft, never the saved one.
  const remaining = workspace.getByRole('button', { name: COPY.reviewRemaining, exact: true });
  await expectCcHitTarget(remaining);
  await remaining.click();
  const leftover = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, secondTitle!), exact: true });
  await expect(leftover).toBeChecked();
  await expect(leftover).toBeEnabled();
  for (const title of [firstTitle!, thirdTitle!]) {
    const settled = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, title), exact: true });
    await expect(settled).not.toBeChecked();
    await expect(settled).toBeDisabled();
  }
  const seriesRecords = await readSeriesRecordCount(page, project.id);
  expect(seriesRecords).toBeGreaterThan(0);

  // Collapsing Ask and returning keeps this review: the series runtime outlives the panel.
  await workspace.getByRole('button', { name: ASK_COPY.showEditorPanels, exact: true }).click();
  await expect(workspace.locator('[data-ask-series-body="true"]')).toBeHidden();
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  await expect(leftover).toBeChecked();
  expect(await readProjectHeads(page, project.id)).toEqual(afterPutBack);

  // A saved series review returns as inert Activity metadata after a reload.
  // The open photo carries an unsaved kept edit, so it has a recovery checkpoint; wait for it so
  // the reload always meets the same state.
  const recoveryCount = () => page.evaluate(async () => {
    const { loadRecoverySessions } = await import('/src/lib/platform/sessionRecovery.ts');
    return (await loadRecoverySessions()).length;
  });
  await expect.poll(recoveryCount, { message: 'the dirty photo has checkpointed', timeout: 30_000 }).toBe(1);
  await page.reload();
  await expect(page.locator('#project-hub')).toBeVisible();
  // After the reload no tab is open, so that checkpoint is told: as the Hub's startup notice, or
  // as the hub's button when the startup read still saw the previous page holding it. Startup never
  // opens the review. The review is unrelated to the series, and the saved review must return
  // without restoring any tab, so the person dismisses the notice (its Restore would restore the one
  // checkpoint), opens the review from the hub, deletes the checkpoint there and closes it.
  const checkpointReview = page.getByRole('dialog', { name: RECOVERY_REVIEW_COPY.label });
  const reviewRecovery = page.getByRole('button', { name: RECOVERY_REVIEW_COPY.label, exact: true });
  const startupNotice = page.getByRole('region', { name: RECOVERY_STARTUP_NOTICE_COPY.region });
  await expect(async () => {
    if (await startupNotice.isVisible()) await startupNotice.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.dismiss, exact: true }).click({ timeout: 2_000 });
    if (!await checkpointReview.isVisible()) await reviewRecovery.click({ timeout: 2_000 });
    await expect(checkpointReview).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(checkpointReview.getByRole('list', { name: RECOVERY_REVIEW_COPY.identities }).getByRole('listitem')).toHaveCount(1);
  await checkpointReview.getByRole('button', { name: RECOVERY_SELECTED_DELETE_COPY.openAll, exact: true }).click();
  const deletionReview = page.getByRole('dialog', { name: RECOVERY_SELECTED_DELETE_COPY.title });
  await expect(deletionReview).toBeVisible();
  await deletionReview.getByRole('button', { name: RECOVERY_SELECTED_DELETE_COPY.confirm, exact: true }).click();
  await expect(deletionReview.getByRole('status')).toHaveText(RECOVERY_SELECTED_DELETE_COPY.settled(1, 1));
  await deletionReview.getByRole('button', { name: RECOVERY_SELECTED_DELETE_COPY.back, exact: true }).click();
  await expect.poll(recoveryCount, { message: 'the reviewed checkpoint has been deleted' }).toBe(0);
  await checkpointReview.getByRole('button', { name: dialogCloseMeta(RECOVERY_REVIEW_COPY.label).ariaLabel, exact: true }).click();
  await expect(checkpointReview).toBeHidden();
  const reopened = await openPublicAsk(page, 'hub');
  await revealAskOptions(reopened);
  await reopened.getByRole('button', { name: ASK_COPY.activity, exact: true }).click();
  const card = reopened
    .getByRole('article')
    .filter({ hasText: ACTIVITY_COPY.savedSeries('') })
    .filter({ hasText: seeded.projectName });
  await expect(card.first()).toBeVisible({ timeout: 60_000 });
  const savedTitle = await card.first().getByRole('heading', { level: 4 }).innerText();
  const openReview = card.first().getByRole('button', { name: `${ACTIVITY_COPY.openReview} ${savedTitle}`, exact: true });
  await expectCcHitTarget(openReview);
  await openReview.click();
  const recovery = reopened.locator('[data-ask-saved-series-review="true"]');
  await expect(recovery).toBeVisible();
  await expect(recovery.getByText(COPY.recoveryScope, { exact: true })).toBeVisible();
  await expect(reopened.getByRole('button', { name: COPY.prepare, exact: true })).toHaveCount(0);
  await expect(reopened.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  expect(versionCounts(await readProjectHeads(page, project.id))).toEqual(versionCounts(afterPutBack));
  await attachCpEvidence(testInfo, 'series-saved-review.png', await page.screenshot(), 'image/png');
  errors.assertClean();
});

test('CP14/CP15 public series: Stop mid-preparation leaves a truthful partition and no version', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const project = await libraryApi(page).createProject(PROJECT_NAME);
  await importCcFixture(page, 'series-example');
  await keepAnExample(page);
  const seeded = await seedSeriesProject(page, project.id, TARGET_FIELDS);

  // Entry: the kept result's own Series action, which prepares nothing on arrival.
  const launcher = await openSeriesLauncherFromKeptResult(page);
  expect(await readSeriesRecordCount(page, project.id)).toBe(0);
  const workspace = await openSeriesReview(page, launcher, seeded);
  for (const title of seeded.targetTitles) {
    const include = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, title), exact: true });
    await expectCcHitTarget(include);
    await include.check();
    await expect(include).toBeChecked();
  }
  await workspace.getByRole('checkbox', { name: COPY.groupConfirm, exact: true }).check();
  const before = await readProjectHeads(page, project.id);
  await workspace.getByRole('button', { name: COPY.prepare, exact: true }).click();
  // Stop is offered only while the set is actually being prepared, so a real click on it —
  // Playwright waits for a visible, enabled, hit-testable control and nothing else — lands
  // mid-preparation. Extra assertions before the click would spend that window.
  const stop = stopControl(workspace);
  await stop.click({ timeout: 60_000 });
  await expect(stop).toBeDisabled({ timeout: 180_000 });
  // Stopping is not rollback and not publication: the partition is factual and nothing was saved.
  const partition = await workspace.getByRole('article').allInnerTexts();
  await attachCpEvidence(testInfo, 'series-stop-partition.txt', partition.join('\n---\n'), 'text/plain');
  await attachSeriesBody(workspace, testInfo, 'series-stop-body.txt');
  // One card per considered photo, in scope order, each beginning with its own photo's name.
  expect(partition.length).toBe(seeded.targetTitles.length);
  expect(seeded.targetTitles.map((title, index) => partition[index]?.startsWith(title) ?? false))
    .toEqual(seeded.targetTitles.map(() => true));
  expect(partition.some(text => text.includes(COPY['not-started']))).toBe(true);
  expect(await readProjectHeads(page, project.id)).toEqual(before);
  // Stopping offers no publication of its own: the series body carries no assignment Keep, and
  // its own selection review names zero drafts. (The Ask assignment's disabled Keep for the
  // kept example lives outside this body and is not the series' control.)
  const seriesBody = workspace.locator('[data-ask-series-body="true"]');
  await expect(seriesBody.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  await expect(seriesBody.getByRole('button', { name: seriesKeepCopy(0), exact: true })).toBeDisabled();

  // Remaining work is truthful too: a target that never started stays available for a fresh set.
  // Each card names its lighting group's example too, so the partition is read by position.
  const notStarted = seeded.targetTitles.filter((_title, index) => partition[index]!.includes(COPY['not-started']));
  expect(notStarted.length).toBeGreaterThan(0);
  const remaining = workspace.getByRole('button', { name: COPY.reviewRemaining, exact: true });
  await expectCcHitTarget(remaining);
  await remaining.click();
  for (const title of notStarted) {
    const include = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, title), exact: true });
    await expect(include).toBeChecked();
    await expect(include).toBeEnabled();
  }
  expect(await readProjectHeads(page, project.id)).toEqual(before);
  errors.assertClean();
});
