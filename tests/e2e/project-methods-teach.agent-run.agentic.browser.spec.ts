import { basename } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PROJECT_CAPABILITY_AUTHORING, type ProjectCapabilityAuthoringTurnRequest } from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { ENGINE_CONNECTION_COPY as ENGINE } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { PROJECT_METHODS_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH } from '@/ui/projects/project-methods-lazy/projectMethodTeachStepCopy';
import { collectBrowserErrors, expectProjectHub, libraryApi } from './helpers';
import { catalogueDocuments, catalogueOriginals, dropMethodPhotos, saveCatalogueLook, useOnDeviceMethodFixture } from './project-methods-fixtures';

const worker = 'http://127.0.0.1:48732';
const author = `/v1/${PROJECT_CAPABILITY_AUTHORING.path}`;
const stepName = 'Hold narrow catalogue photos';
const sentence = 'Hold photos less than 700 pixels wide for review.';
const verdict = `function run(photo, std) {
  const out = std.u8(2);
  if (photo.width < 700) { out[0] = 0; out[1] = 2; }
  else { out[0] = 1; out[1] = 0; }
  return out;
}`;

type SavedStep = { name: string; enabled?: boolean };
function savedLookVersions(page: Page, projectId: string) {
  type Row = { projectId: string; version: { version: number; definition: { artifact: { capabilities?: SavedStep[] } } } };
  return page.evaluate(id => new Promise<{ version: number; steps: SavedStep[] }[]>((resolve, reject) => {
    const open = indexedDB.open('gimpshop-library');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('imageMethods', 'readonly').objectStore('imageMethods').getAll();
      read.onerror = () => { db.close(); reject(read.error); };
      read.onsuccess = () => {
        db.close();
        resolve((read.result as Row[]).filter(row => row.projectId === id).map(({ version }) => ({
          version: version.version,
          steps: (version.definition.artifact.capabilities ?? []).map(step => ({ name: step.name, enabled: step.enabled !== false })),
        })).sort((left, right) => left.version - right.version));
      };
    };
  }), projectId);
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Teach a Step replaces a sample and sends only consented metadata at ${viewport.width} × ${viewport.height}`, async ({ page, baseURL }, testInfo) => {
    test.setTimeout(12 * 60_000);
    test.skip(catalogueOriginals.length !== 42, 'Needs the local locker and mailbox catalogue.');
    if (!baseURL) throw new Error('The agentic suite must supply a base URL.');
    const appOrigin = new URL(baseURL).origin;
    const errors = collectBrowserErrors(page);
    const requests: { body: ProjectCapabilityAuthoringTurnRequest; raw: string; consented: boolean }[] = [];
    let setupAvailable = false;
    let consented = false;
    await page.route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      return origin === appOrigin ? route.continue() : route.abort();
    });
    await useOnDeviceMethodFixture(page);
    await page.route(`${worker}/**`, route => {
      if (!setupAvailable) return route.abort();
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const headers = {
        'Access-Control-Allow-Origin': appOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
        'Access-Control-Allow-Private-Network': 'true',
      };
      const json = (body: unknown) => route.fulfill({ headers, json: body });
      if (request.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
      if (path === '/v1/discover') return json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64) });
      if (path === '/v1/connect') return json({ version: 'engine-connect-v1', token: 'c'.repeat(64) });
      if (path === '/v1/status') return json(candidateFixtureStatus);
      const spend = { calls: requests.length, actualMicros: 0, unsettledMicros: 0 };
      if (path.startsWith(`${author}/receipt/`)) return json({ active: false, spend });
      if (path === author && request.method() === 'GET') {
        return json({ version: PROJECT_CAPABILITY_AUTHORING.version, ready: true, recipient: 'openai', model: 'fixture-aspect-check' });
      }
      if (path === author && request.method() === 'POST') {
        const body = request.postDataJSON() as ProjectCapabilityAuthoringTurnRequest;
        requests.push({ body, raw: request.postData() ?? '', consented });
        return json({ status: 'proposed', model: 'fixture-aspect-check', spend: { ...spend, calls: requests.length }, source: verdict });
      }
      return route.fulfill({ headers, status: 404, json: { code: 'unavailable' } });
    });

    await page.setViewportSize(viewport);
    await page.goto('/');
    await expectProjectHub(page);
    await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
    const project = await libraryApi(page).createProject('Teach catalogue');
    await page.locator('[data-hub-nav="projects"]').click();
    await page.locator(`[data-project-card="${project.id}"]`).click();
    const detail = page.locator(`[data-project-detail="${project.id}"]`);
    const firstPrefixes = ['01-custom-door-engraving', '06-66016TN', '65-18-43361RO', '03-63362BL'];
    const early = firstPrefixes.map(prefix => catalogueOriginals.find(path => basename(path).startsWith(prefix))!);
    await dropMethodPhotos(page, detail, [...early, ...catalogueOriginals.filter(path => !early.includes(path))]);
    const docs = await catalogueDocuments(page, project.id, 42);
    const byId = new Map(docs.map(doc => [doc.id, doc]));
    const dialog = page.getByRole('dialog', { name: COPY.title, exact: true });
    const review = dialog.locator('[data-project-method-review="ready"]');
    const teach = dialog.locator('[data-project-method-teach-step]');
    const button = (name: string) => dialog.getByRole('button', { name, exact: true });
    const card = (id: string) => teach.locator(`[data-teach-step-example="${id}"]`);
    const examples = () => teach.locator('[data-teach-step-example]').evaluateAll(rows => rows.map(row => ({
      id: row.getAttribute('data-teach-step-example')!,
      split: row.getAttribute('data-teach-step-split')!,
      label: row.querySelector('button[aria-pressed="true"]')?.textContent,
      reason: row.querySelector('select')?.value,
    })));
    await detail.locator('[data-project-methods-open]').click();
    await saveCatalogueLook(dialog, 'White catalogue', 7.5);
    await button(COPY.run).click();
    await expect(review).toBeVisible({ timeout: 300_000 });
    expect(await savedLookVersions(page, project.id)).toEqual([{ version: 1, steps: [] }]);

    const entry = review.locator('[data-project-method-teach-entry-engine]');
    await expect(entry).toContainText(TEACH.engineRequired);
    await expect(entry.locator('[data-engine-connection="absent"]')).toBeVisible();
    await entry.getByRole('button', { name: ENGINE.showSetup, exact: true }).click();
    await expect(entry.locator('[data-engine-setup]')).toBeVisible();
    await entry.getByRole('button', { name: ENGINE.hideSetup, exact: true }).click();
    const group = review.locator('[data-project-method-check-group="would-enlarge"]');
    await group.getByRole('button', { name: TEACH.teachStepAction, exact: true }).click();
    await expect(teach.getByRole('heading', { name: TEACH.title, exact: true })).toBeFocused();
    const setup = teach.locator('[data-project-method-teach-engine]');
    await expect(setup).toBeInViewport();
    await expect(setup).toContainText(TEACH.engineRequired);
    const share = teach.locator('[data-teach-step-share-checkbox]');
    const previews = teach.locator('[data-teach-step-previews-checkbox]');
    await expect(share).toHaveCount(0);
    await teach.getByLabel(TEACH.stepNameLabel, { exact: true }).fill(stepName);
    await teach.getByLabel(TEACH.sentenceLabel, { exact: true }).fill(sentence);

    await expect(teach.locator('[data-teach-step-example]').first()).toBeVisible();
    const seeded = await examples();
    const narrow = (id: string) => byId.get(id)!.width < 700;
    const replace = seeded.find(row => byId.get(row.id)?.title === '55-24_22_Gear_Metal_blue') ?? seeded.find(row => narrow(row.id))!;
    const wide = seeded.find(row => !narrow(row.id))!;
    const otherNarrow = seeded.find(row => row.id !== replace.id && narrow(row.id))!;
    expect(replace).toBeDefined();
    expect(wide).toBeDefined();
    expect(otherNarrow).toBeDefined();
    const sampleIds = new Set([replace.id, wide.id]);
    for (const row of seeded) {
      const sample = sampleIds.has(row.id);
      if (sample !== (row.split === 'sample')) {
        await card(row.id).getByRole('button', { name: sample ? TEACH.swapToSample : TEACH.swapToHeldOut, exact: true }).click();
      }
      const hold = row.id === otherNarrow.id;
      await card(row.id).getByRole('button', { name: hold ? TEACH.labelHold : TEACH.labelPass, exact: true }).click();
      if (hold) await card(row.id).getByLabel(TEACH.verdictReasonLabel).selectOption('2');
    }
    await expect(teach.locator('[data-teach-step-blocker="missing-sample-polarity"]')).toBeVisible();
    const before = (await examples()).filter(row => row.id !== replace.id);
    const replacement = docs.find(doc => doc.title === '31-47361ST-BE_ff')!;
    expect(seeded.some(row => row.id === replacement.id)).toBe(false);
    const replacing = card(replace.id);
    await replacing.getByRole('button', { name: TEACH.replacePhotoLabel(byId.get(replace.id)!.title), exact: true }).press('Enter');
    const picker = replacing.getByRole('group', { name: TEACH.replacementPhotoLabel, exact: true });
    await expect(picker.getByRole('radio').first()).toBeFocused();
    await expect(picker).toBeInViewport({ ratio: 1 });
    const replaceInSamples = replacing.getByRole('button', { name: TEACH.replaceInSplit('sample'), exact: true });
    await expect(replaceInSamples).toBeInViewport({ ratio: 1 });
    await expect(picker.getByRole('radio', { name: byId.get(otherNarrow.id)!.title, exact: true })).toHaveCount(0);
    const replacementChoice = page.getByRole('radio', { name: replacement.title, exact: true });
    const replacementTile = picker.locator('label').filter({ has: replacementChoice });
    await replacementTile.scrollIntoViewIfNeeded();
    await expect(replacementTile.locator('img')).toBeVisible();
    await replacementTile.click();
    await expect(replacementChoice).toBeChecked();
    await replaceInSamples.click();
    await expect(card(replacement.id)).toHaveAttribute('data-teach-step-split', 'sample');
    await expect(replacing).toHaveCount(0);
    expect((await examples()).filter(row => row.id !== replacement.id)).toEqual(before);

    for (const row of await examples()) {
      const hold = narrow(row.id);
      await card(row.id).getByRole('button', { name: hold ? TEACH.labelHold : TEACH.labelPass, exact: true }).click();
      if (hold) await card(row.id).getByLabel(TEACH.verdictReasonLabel).selectOption('2');
    }
    await expect(teach.locator('[data-teach-step-readiness="ready"]')).toBeVisible();
    const beforeConnection = await examples();
    setupAvailable = true;
    await setup.getByRole('button', { name: ENGINE.showSetup, exact: true }).press('Enter');
    await setup.getByRole('button', { name: ENGINE.checkAgain, exact: true }).click();
    await setup.getByRole('button', { name: ENGINE.connect, exact: true }).click();
    await expect(setup).toContainText(TEACH.engineReady);
    await expect(teach.getByText(TEACH.recipientDisclosure('OpenAI'), { exact: true })).toBeVisible();
    expect(await examples()).toEqual(beforeConnection);
    await expect(teach.getByLabel(TEACH.stepNameLabel, { exact: true })).toHaveValue(stepName);
    await expect(share).not.toBeChecked();
    await expect(previews).not.toBeChecked();
    const write = button(TEACH.teachStepConfirm);
    await expect(write).toBeDisabled();
    expect(requests).toHaveLength(0);
    await share.check();
    consented = true;
    await write.click();
    await expect(teach.locator('[data-project-method-teach-step-proven]')).toBeVisible({ timeout: 90_000 });
    consented = false;
    const expectedSampleMetadata = beforeConnection.filter(row => row.split === 'sample').map(row => {
      const doc = byId.get(row.id)!;
      const pass = !narrow(row.id);
      return { photoId: row.id, width: doc.width, height: doc.height, expected: { kind: 'verdict', pass, allowedReasonCodes: pass ? [] : [2] } };
    });
    expect(requests).toHaveLength(1);
    const [{ body, raw, consented: didConsent }] = requests;
    expect(didConsent).toBe(true);
    expect(body).toMatchObject({
      version: PROJECT_CAPABILITY_AUTHORING.version, attempt: 1, maxAttempts: PROJECT_CAPABILITY_AUTHORING.calls,
      recipient: 'openai', capMicros: PROJECT_CAPABILITY_AUTHORING.capMicros, confirmed: true, shareThumbnails: false,
      task: { kind: 'verdict', outputKind: 'verdict', sentence, useSetSummary: false }, previousAttempt: null,
    });
    expect(body.samples).toEqual(expectedSampleMetadata);
    expect(body).not.toHaveProperty('sampleThumbnails');
    expect(raw).not.toContain('data:image/');
    const sentIds = new Set(expectedSampleMetadata.map(sample => sample.photoId));
    for (const doc of docs.filter(doc => !sentIds.has(doc.id))) expect(raw).not.toContain(doc.id);
    expect(await savedLookVersions(page, project.id)).toEqual([{ version: 1, steps: [] }]);
    await expect(teach.getByText(TEACH.saveVersionEffect(2))).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('teach-proven.png') });
    await button(TEACH.teachStepSaveToLook).click();
    await expect(review.locator('[data-project-method-stale-banner="steps-changed"]')).toBeVisible({ timeout: 90_000 });
    await expect(button(COPY.back)).toBeEnabled();
    const close = button(dialogCloseMeta(COPY.title).ariaLabel);
    await expect(close).toBeEnabled();
    const versions = await savedLookVersions(page, project.id);
    expect(versions.filter(version => version.version === 2)).toEqual([{ version: 2, steps: [{ name: stepName, enabled: true }] }]);
    expect(versions.every(version => version.version <= 2)).toBe(true);
    await close.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(detail).toBeVisible();
    errors.assertClean();
  });
}
