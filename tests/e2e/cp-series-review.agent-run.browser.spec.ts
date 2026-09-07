import { expect, test, type Locator, type Page } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { SERIES_COPY, seriesKeepCopy, seriesTargetLabel } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import { ccSourceFixture, expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

const COPY = SERIES_COPY;
const EXAMPLE_REF = 'series-example';
const TARGET_REFS = ['series-target-1', 'series-target-2', 'series-target-3'] as const;

interface SeededSeriesProject {
  readonly projectId: string;
  readonly projectName: string;
  readonly exampleTitle: string;
  readonly targetTitles: readonly string[];
}

/**
 * Real Library writes only: the reviewed project, its saved example and its local
 * snapshot targets are created through the production Library APIs, exactly as the
 * Library UI creates them. Nothing here touches the series runtime, Jobs storage or
 * any grant — the journey below is driven entirely through displayed controls.
 */
async function seedSeriesProject(page: Page): Promise<SeededSeriesProject> {
  const fixture = ccSourceFixture();
  return page.evaluate(async ({ width, height, exampleRef, targetRefs, exampleBytes }) => {
    const { createBlankDocument } = await import('/src/model/Document.ts');
    const { saveProjectDocumentSnapshot } = await import('/src/lib/library/projectDocuments.ts');
    const { saveProject } = await import('/src/lib/library/libraryDb.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { rememberProjectDocumentLink } = await import('/src/ui/projects/projectDocumentLinkage.ts');
    const live = useEditorStore.getState().document;
    if (!live) throw new Error('The imported photo must be live before seeding its project.');
    const composite = (value: number) => {
      const data = new Uint8Array(width * height * 4);
      for (let index = 0; index < data.length; index += 4) {
        // A warm, non-neutral field: the reviewed neutral area has real work to do.
        data[index] = value + 14; data[index + 1] = value; data[index + 2] = value - 14; data[index + 3] = 255;
      }
      return { width, height, data };
    };
    const documents: unknown[] = [];
    // The saved example carries the imported photo's own pixels, so the kept assignment's
    // source digest and this Library head describe the same photo.
    const exampleComposite = { width, height, data: Uint8Array.from(exampleBytes) };
    const exampleTile = await saveProjectDocumentSnapshot({ document: live, composite: exampleComposite,
      readLayerPixels: () => exampleComposite, readMaskPixels: () => null });
    documents.push({ id: exampleRef, title: 'Saved example', width, height, layerCount: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: exampleTile }, addedAt: 1, revisionAtAdd: live.revision });
    for (const [ordinal, refId] of targetRefs.entries()) {
      const document = createBlankDocument(width, height, `Series target ${ordinal + 1}`);
      const pixels = composite(150 + ordinal * 10);
      const tile = await saveProjectDocumentSnapshot({ document, composite: pixels, readLayerPixels: () => pixels, readMaskPixels: () => null });
      documents.push({ id: refId, title: `Series target ${ordinal + 1}`, width, height, layerCount: 1, thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: tile }, addedAt: 2 + ordinal, revisionAtAdd: 1 });
    }
    const projectId = 'cp-series-review-project';
    await saveProject({ id: projectId, name: 'Reviewed Series', createdAt: 1, updatedAt: 10, documents } as never);
    // The live photo is the saved example; the runtime protects every linked open head.
    rememberProjectDocumentLink(live.id, { projectId, refId: exampleRef });
    return { projectId, projectName: 'Reviewed Series', exampleTitle: 'Saved example',
      targetTitles: targetRefs.map((_value, ordinal) => `Series target ${ordinal + 1}`) };
  }, { width: fixture.width, height: fixture.height, exampleRef: EXAMPLE_REF, targetRefs: [...TARGET_REFS],
    exampleBytes: Array.from(fixture.data) });
}

/** Factual Library observation only; reading versions grants nothing and starts no work. */
async function readProjectVersions(page: Page, projectId: string): Promise<Record<string, number>> {
  return page.evaluate(async id => {
    const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
    const project = await loadProjectStrict(id);
    return Object.fromEntries((project?.documents ?? []).map(ref => [ref.id, ref.versions?.length ?? 0]));
  }, projectId);
}

/**
 * Lane A1 owns the Ask host's explicit Series entry and its copy constant, which is not
 * published at the time this spec was written. The stable contract this spec depends on is
 * the mount itself: the entry must reveal `[data-series-launch="true"]` inside the Ask host
 * with empty Project/Saved Example choices. Once A1 exports its copy key, replace the
 * discovery locator below with that constant.
 */
async function openSeriesLauncher(page: Page): Promise<Locator> {
  const host = page.locator('[data-creative-partner-host="true"]');
  const launcher = host.locator('[data-series-launch="true"]');
  if (await launcher.count() === 0) {
    const entry = host.getByRole('button', { name: /series/i });
    await expect(entry, 'Lane A1 Ask host must expose one explicit Series entry').toHaveCount(1);
    await expectCcHitTarget(entry);
    await entry.click();
  }
  await expect(launcher).toBeVisible();
  // The mount never prepares on arrival: both explicit choices start empty.
  await expect(launcher.getByRole('button', { name: COPY.openSeriesReview })).toBeDisabled();
  return launcher;
}

async function openSeriesReview(page: Page, seeded: SeededSeriesProject): Promise<Locator> {
  const launcher = await openSeriesLauncher(page);
  await launcher.getByLabel(COPY.project).selectOption({ label: seeded.projectName });
  await launcher.getByLabel(COPY.example).selectOption({ label: seeded.exampleTitle });
  const open = launcher.getByRole('button', { name: COPY.openSeriesReview });
  await expectCcHitTarget(open);
  await open.click();
  const workspace = page.locator('[data-creative-partner-host="true"]');
  await expect(workspace.getByText(COPY.draftConsequence)).toBeVisible();
  return workspace;
}

/** Real pointer drag across the displayed source, in the picker's own coordinate space. */
async function drawNeutralArea(page: Page, workspace: Locator) {
  const area = workspace.getByRole('img', { name: COPY.neutralArea });
  await expect(area).toBeVisible();
  const box = await area.boundingBox();
  if (!box) throw new Error('The inspected source must be displayed before an area is drawn.');
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, { steps: 8 });
  await page.mouse.up();
  await expect(workspace.getByText(COPY.neutralInsufficient)).toHaveCount(0);
  const confirm = workspace.getByRole('checkbox', { name: COPY.neutralConfirm });
  await expectCcHitTarget(confirm);
  await confirm.check();
  const accept = workspace.getByRole('button', { name: COPY.neutralAccept });
  await expectCcHitTarget(accept);
  await accept.click();
  await expect(workspace.getByRole('img', { name: COPY.neutralArea })).toHaveCount(0);
}

async function keepAnExample(page: Page) {
  await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  const before = await readCcDocument(page);
  await keepPublicAsk(page, (before?.undo ?? 0) + 1);
}

test('CP14/CP15 public series: Prepare writes no Library version and the exact selected subset does', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await importCcFixture(page, 'series-example');
  const seeded = await seedSeriesProject(page);
  await keepAnExample(page);

  const workspace = await openSeriesReview(page, seeded);
  // Scope: consider all three photos, then exclude the third from its own review card.
  for (const title of seeded.targetTitles) {
    const include = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, title) });
    await expectCcHitTarget(include);
    await include.check();
  }
  const excluded = workspace.getByRole('group', { name: seeded.targetTitles[2]! });
  const exclude = excluded.getByRole('button', { name: COPY.exclude });
  await expectCcHitTarget(exclude);
  await exclude.click();

  // The first target gets an explicitly reviewed neutral area on its exact inspected source.
  const chooseNeutral = workspace.getByRole('group', { name: seeded.targetTitles[0]! }).getByRole('button', { name: COPY.neutral });
  await expectCcHitTarget(chooseNeutral);
  await chooseNeutral.click();
  await drawNeutralArea(page, workspace);
  // Accepting an area withdraws the confirmed lighting group, so confirm it last.
  await workspace.getByRole('checkbox', { name: COPY.groupConfirm }).first().check();

  const beforePrepare = await readProjectVersions(page, seeded.projectId);
  const prepare = workspace.getByRole('button', { name: COPY.prepare });
  await expectCcHitTarget(prepare);
  await prepare.click();
  await expect(workspace.getByRole('button', { name: COPY.reviewSelected })).toBeVisible({ timeout: 120_000 });
  // Prepare is not publication: every saved photo keeps exactly the versions it had.
  expect(await readProjectVersions(page, seeded.projectId)).toEqual(beforePrepare);
  await attachCpEvidence(testInfo, 'series-prepare-versions.json',
    JSON.stringify({ beforePrepare, afterPrepare: await readProjectVersions(page, seeded.projectId) }, null, 2), 'application/json');

  // Exactly one of the two checked drafts is selected for Keep.
  const kept = seeded.targetTitles[0]!;
  const select = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.select, kept) });
  await expectCcHitTarget(select);
  await select.check();
  await workspace.getByRole('button', { name: COPY.reviewSelected }).click();
  const keep = workspace.getByRole('button', { name: seriesKeepCopy(1) });
  await expectCcHitTarget(keep);
  await keep.click();
  await expect(workspace.getByText(COPY.subsetSettled)).toBeVisible({ timeout: 120_000 });
  const afterKeep = await readProjectVersions(page, seeded.projectId);
  expect(afterKeep[TARGET_REFS[0]]).toBe((beforePrepare[TARGET_REFS[0]] ?? 0) + 1);
  expect(afterKeep[TARGET_REFS[1]]).toBe(beforePrepare[TARGET_REFS[1]]);
  expect(afterKeep[TARGET_REFS[2]]).toBe(beforePrepare[TARGET_REFS[2]]);
  expect(afterKeep[EXAMPLE_REF]).toBe(beforePrepare[EXAMPLE_REF]);

  // Put Back restores only the exact reviewed head of that one target.
  const reviewPutBack = workspace.getByRole('button', { name: seriesTargetLabel(COPY.reviewPutBack, kept) });
  await expectCcHitTarget(reviewPutBack);
  await reviewPutBack.click();
  const putBack = workspace.getByRole('button', { name: COPY.putBack });
  await expectCcHitTarget(putBack);
  await putBack.click();
  await expect(workspace.getByText(COPY['put-back'])).toBeVisible({ timeout: 120_000 });

  // The fresh remaining review offers the unselected checked draft, never the saved one.
  const remaining = workspace.getByRole('button', { name: COPY.reviewRemaining });
  await expectCcHitTarget(remaining);
  await remaining.click();
  const leftover = seeded.targetTitles[1]!;
  await expect(workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, leftover) })).toBeVisible();
  await expect(workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, kept) })).toHaveCount(0);
  expect(errors.messages).toEqual([]);
});

test('CP14/CP15 public series: Stop mid-preparation leaves a truthful partition and no version', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await importCcFixture(page, 'series-example');
  const seeded = await seedSeriesProject(page);
  await keepAnExample(page);

  const workspace = await openSeriesReview(page, seeded);
  for (const title of seeded.targetTitles) {
    const include = workspace.getByRole('checkbox', { name: seriesTargetLabel(COPY.includeInSet, title) });
    await expectCcHitTarget(include);
    await include.check();
  }
  await workspace.getByRole('checkbox', { name: COPY.groupConfirm }).first().check();
  const before = await readProjectVersions(page, seeded.projectId);
  await workspace.getByRole('button', { name: COPY.prepare }).click();
  const stop = workspace.getByRole('button', { name: COPY.stopPreparing });
  await expect(stop).toBeEnabled();
  await expectCcHitTarget(stop);
  await stop.click();
  await expect(workspace.getByText(COPY.stopConsequence)).toBeVisible({ timeout: 120_000 });
  // Stopping is not rollback and not publication: the partition is factual and nothing was saved.
  const partition = await workspace.getByRole('article').allInnerTexts();
  await attachCpEvidence(testInfo, 'series-stop-partition.txt', partition.join('\n---\n'), 'text/plain');
  expect(partition.length).toBe(seeded.targetTitles.length);
  expect(partition.some(text => text.includes(COPY['not-started']))).toBe(true);
  expect(await readProjectVersions(page, seeded.projectId)).toEqual(before);
  await expect(workspace.getByRole('button', { name: ASK_COPY.keep })).toHaveCount(0);
  expect(errors.messages).toEqual([]);
});
