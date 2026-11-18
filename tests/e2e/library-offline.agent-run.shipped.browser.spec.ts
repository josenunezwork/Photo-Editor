import { openProjectPhotoDetails } from './helpers';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { PROJECT_VERSION_SAVE_COPY } from '@/ui/projects/projectVersionSaveCopy';
import { ASK_WORKSPACE_LOAD_COPY } from '@/ui/layout/askWorkspaceLoadCopy';

test.use({ actionTimeout: 15_000 });

/**
 * Built-standalone Library qualification for the optional document boundary.
 *
 * This file intentionally ends in `agent-run.shipped.browser.spec.ts`, which
 * routes it to the one Playwright project that builds and serves `dist/`.
 * The page uses only public Hub controls, real file/drop input, the shipped
 * automation bridge, and DOM/request observations. It never evaluates `/src/`
 * in the served page.
 */

const ASYMMETRIC_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAYAAAC09K7GAAAAOUlEQVR4AWP4z8Dwn+E/w38Ghv9AwPCfkeE/EDAyMAgpmTAYGxszMJdzSjUIzlRi2HjgPEOf6V0GADEtE8D4yfRcAAAAAElFTkSuQmCC';
const ASYMMETRIC_RGBA = Uint8Array.from([
  255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255, 0, 255, 255,
  255, 255, 0, 255, 255, 17, 34, 51, 255, 68, 85, 102, 255, 119, 136, 153, 255,
  204, 221, 238, 255, 31, 63, 95, 255, 191, 127, 63, 255,
]);
const FLIPPED_ASYMMETRIC_RGBA = Uint8Array.from([
  255, 255, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255,
  68, 85, 102, 255, 17, 34, 51, 255, 255, 0, 255, 255, 0, 255, 255,
  255, 191, 127, 63, 255, 31, 63, 95, 255, 204, 221, 238, 255,
  119, 136, 153, 255,
]);

interface ShippedDocumentSummary {
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  sourceKind: 'handle' | 'snapshot' | 'placeholder';
}

interface ShippedProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  documents: ShippedDocumentSummary[];
}

interface ShippedStatus {
  document: { name: string; revision: number } | null;
  experienceMode: 'essentials' | 'pro';
  history: { redoCount: number; undoCount: number };
}

interface ShippedEditorCommandResult {
  command: { id: string };
  outcome: 'completed' | 'invoked' | 'opened-ui';
}

interface ShippedApi {
  createProject: (name: string) => Promise<ShippedProjectSummary>;
  getStatus: () => Promise<ShippedStatus>;
  listProjects: () => Promise<ShippedProjectSummary[]>;
  openImageDataUrl: (payload: {
    dataUrl: string;
    mode?: 'open' | 'place';
    name?: string;
  }) => Promise<ShippedStatus>;
  runEditorCommand: (
    request: { id: string },
  ) => Promise<ShippedEditorCommandResult>;
}

interface ShippedWindow {
  gimpshopAutomation?: ShippedApi;
}

function collectBrowserErrors(page: Page): { assertClean: () => void } {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  return { assertClean: () => expect(errors).toEqual([]) };
}

async function watchUncachedScriptRequests(page: Page): Promise<string[]> {
  const cached = new Set(await page.evaluate(async () => {
    const names = await caches.keys();
    const requests = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
    return requests.flat().map((request) => request.url);
  }));
  const uncached: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script' && !cached.has(request.url())) uncached.push(request.url());
  });
  return uncached;
}

function watchForeignTraffic(page: Page): () => readonly string[] {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const foreign: string[] = [];
  page.on('request', (request) => {
    if (!/^https?:/u.test(request.url())) return;
    if (new URL(request.url()).origin !== origin) foreign.push(request.url());
  });
  return () => foreign;
}

async function awaitBridge(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          Boolean((window as ShippedWindow).gimpshopAutomation),
        ),
      {
        timeout: 30_000,
        message: 'The shipped automation bridge never appeared.',
      },
    )
    .toBe(true);
}

function api(page: Page): ShippedApi {
  return {
    createProject: (name) =>
      page.evaluate((projectName) => {
        const bridge = (window as ShippedWindow).gimpshopAutomation;
        if (!bridge)
          throw new Error('The shipped automation bridge is not ready.');
        return bridge.createProject(projectName);
      }, name),
    getStatus: () =>
      page.evaluate(() => {
        const bridge = (window as ShippedWindow).gimpshopAutomation;
        if (!bridge)
          throw new Error('The shipped automation bridge is not ready.');
        return bridge.getStatus();
      }),
    listProjects: () =>
      page.evaluate(() => {
        const bridge = (window as ShippedWindow).gimpshopAutomation;
        if (!bridge)
          throw new Error('The shipped automation bridge is not ready.');
        return bridge.listProjects();
      }),
    openImageDataUrl: (payload) =>
      page.evaluate((value) => {
        const bridge = (window as ShippedWindow).gimpshopAutomation;
        if (!bridge)
          throw new Error('The shipped automation bridge is not ready.');
        return bridge.openImageDataUrl(value);
      }, payload),
    runEditorCommand: (request) =>
      page.evaluate((command) => {
        const bridge = (window as ShippedWindow).gimpshopAutomation;
        if (!bridge)
          throw new Error('The shipped automation bridge is not ready.');
        return bridge.runEditorCommand(command);
      }, request),
  };
}

async function bootShippedHub(page: Page): Promise<void> {
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await awaitBridge(page);
  await expect(page.locator('#project-hub')).toBeVisible();
  await expect(page.locator('.app-chrome')).toHaveAttribute(
    'data-hub-open',
    'true',
  );
}

async function gotoProjects(page: Page): Promise<void> {
  await page.locator('[data-hub-nav="projects"]').click();
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();
}

async function openProjectDetail(
  page: Page,
  projectId: string,
): Promise<Locator> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  if (!(await detail.isVisible())) {
    const card = page.locator(`[data-project-card="${projectId}"]`);
    if (!(await card.isVisible())) {
      const backToProjects = page.locator('[data-project-detail-back]');
      await expect(backToProjects).toBeVisible();
      await backToProjects.click();
    }
    await card.click();
  }
  await expect(detail).toBeVisible();
  return detail;
}

async function expectServiceWorkerControlled(page: Page): Promise<void> {
  await expect
    .poll(
      () => page.evaluate(() => navigator.serviceWorker.controller !== null),
      {
        timeout: 30_000,
        message: 'The built page never became service-worker controlled.',
      },
    )
    .toBe(true);
}

async function expectLibraryOptionalChunkCached(page: Page): Promise<void> {
  const outDir = resolve(process.env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist');
  const manifest = JSON.parse(
    await readFile(resolve(outDir, 'precache-manifest.json'), 'utf8'),
  ) as string[];
  const optionalChunk = manifest.find((entry) =>
    entry.includes('AutomationRoot-'),
  );
  expect(
    optionalChunk,
    'version and project-document implementation must stay install-precached',
  ).toBeDefined();
  if (!optionalChunk) return;
  const mapSource = await readFile(
    resolve(outDir, optionalChunk.replace(/^\.\//u, '') + '.map'),
    'utf8',
  );
  expect(mapSource).toContain('libraryVersionActions.ts');
  expect(mapSource).toContain('projectDocuments.ts');

  const cached = await page.evaluate(async (entry) => {
    const url = new URL(entry, `${window.location.origin}/`).toString();
    const names = await window.caches.keys();
    for (const name of names) {
      if (await window.caches.open(name).then((cache) => cache.match(url)))
        return true;
    }
    return false;
  }, optionalChunk);
  expect(
    cached,
    `precached Library asset was not present in Cache Storage: ${optionalChunk}`,
  ).toBe(true);
}

function projectById(
  projects: readonly ShippedProjectSummary[],
  id: string,
): ShippedProjectSummary {
  const project = projects.find((candidate) => candidate.id === id);
  if (!project)
    throw new Error(`Project ${id} is absent from the shipped Library.`);
  return project;
}

async function exportProjectArchive(
  page: Page,
  detail: Locator,
  path: string,
): Promise<void> {
  // Export project… is an item of the page's Project options menu, which renders in a portal.
  await detail.getByRole('button', { name: 'Project options' }).click();
  const exportButton = page.locator('[data-project-export-archive]');
  await expect(exportButton).not.toHaveAttribute('aria-disabled', 'true');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ]);
  expect(download.suggestedFilename()).toContain('.gimpshoproj');
  await download.saveAs(path);
}

async function exportDocumentPng(
  page: Page,
  detail: Locator,
  documentId: string,
  path: string,
): Promise<void> {
  await openProjectPhotoDetails(page, detail.locator(`[data-project-doc-tile="${documentId}"]`));
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    detail.locator(`[data-project-doc-export="${documentId}"]`).click(),
  ]);
  await download.saveAs(path);
}

async function assertDecodedAsymmetricPng(
  path: string,
  label: string,
): Promise<void> {
  // This is deliberately the decoded output, rather than a screenshot of a
  // scaled WebGL canvas. It catches straight-alpha quantization and snapshot
  // identity loss while keeping the source fixture asymmetric.
  const bytes = await readFile(path);
  const decoded = PNG.sync.read(bytes);
  expect(decoded.width, `${label}: width`).toBe(4);
  expect(decoded.height, `${label}: height`).toBe(3);
  expect(Buffer.from(decoded.data), `${label}: RGBA pixels`).toEqual(
    Buffer.from(ASYMMETRIC_RGBA),
  );
}

async function assertDecodedFlippedAsymmetricPng(
  path: string,
  label: string,
): Promise<void> {
  const bytes = await readFile(path);
  const decoded = PNG.sync.read(bytes);
  expect(decoded.width, `${label}: width`).toBe(4);
  expect(decoded.height, `${label}: height`).toBe(3);
  expect(Buffer.from(decoded.data), `${label}: exact horizontally flipped RGBA pixels`).toEqual(
    Buffer.from(FLIPPED_ASYMMETRIC_RGBA),
  );
}

test('opens Library snapshots, imports an archive, saves/restores a version, and deletes locally while offline', async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const browserErrors = collectBrowserErrors(page);
  const foreignRequests = watchForeignTraffic(page);
  const instance = testInfo.workerIndex.toString();
  const archivePath = join(tmpdir(), `library-offline-${instance}.gimpshoproj`);
  const onlineExportPath = join(
    tmpdir(),
    `library-offline-${instance}-online.png`,
  );
  const restoredExportPath = join(
    tmpdir(),
    `library-offline-${instance}-restored.png`,
  );
  const changedExportPath = join(
    tmpdir(),
    `library-offline-${instance}-changed.png`,
  );
  const importedExportPath = join(
    tmpdir(),
    `library-offline-${instance}-imported.png`,
  );

  await bootShippedHub(page);
  const library = api(page);
  const project = await library.createProject('Offline Library Roundtrip');

  // Establish one real snapshot through the shipped bridge and the product's
  // public “Add current document” Hub control. The source is a deterministic,
  // asymmetric PNG so the later decoded export is a pixel identity oracle.
  const admitted = await library.openImageDataUrl({
    dataUrl: `data:image/png;base64,${ASYMMETRIC_PNG_BASE64}`,
    mode: 'open',
    name: 'asymmetric-source.png',
  });
  const admittedDocumentName = admitted.document?.name;
  expect(admittedDocumentName).toBe('asymmetric-source');
  if (!admittedDocumentName)
    throw new Error('The admitted source image did not expose a document name.');
  if (!(await page.locator('#project-hub').isVisible())) {
    await library.runEditorCommand({ id: 'editor.window.project-hub' });
  }
  await expect(page.locator('#project-hub')).toBeVisible();
  await gotoProjects(page);
  let detail = await openProjectDetail(page, project.id);
  await detail.getByRole('button', { name: 'Project options' }).click();
  const addCurrent = page.locator('[data-project-add-current]');
  await expect(addCurrent).not.toHaveAttribute('aria-disabled', 'true');
  await addCurrent.click();
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);
  const seeded = projectById(await library.listProjects(), project.id);
  expect(seeded.documents).toHaveLength(1);
  expect(seeded.documents[0]?.sourceKind).toBe('snapshot');
  expect(seeded.documents[0]).toMatchObject({
    height: 3,
    layerCount: 1,
    width: 4,
  });
  const seededDocument = seeded.documents[0];
  if (!seededDocument)
    throw new Error('The seeded snapshot did not expose a document summary.');
  const documentId = seededDocument.id;
  if (!documentId)
    throw new Error('The seeded snapshot did not expose a document id.');
  const seededIdentity = {
    height: seededDocument.height,
    layerCount: seededDocument.layerCount,
    sourceKind: seededDocument.sourceKind,
    title: seededDocument.title,
    width: seededDocument.width,
  };

  // Save an archive while online so the exact portable bytes can be imported
  // during the offline half. The document export also establishes the byte
  // oracle before the page is taken offline.
  await exportProjectArchive(page, detail, archivePath);
  await exportDocumentPng(page, detail, documentId, onlineExportPath);
  await assertDecodedAsymmetricPng(onlineExportPath, 'online snapshot export');
  await expectServiceWorkerControlled(page);
  await expectLibraryOptionalChunkCached(page);
  const uncachedOfflineScripts = await watchUncachedScriptRequests(page);

  // Reload the same app with the service worker already installed, then cut the
  // network. Every Library action below therefore exercises the built artifact
  // and its install-time cache, rather than a warmed HTTP module response.
  await page.context().setOffline(true);
  await page.reload();
  await awaitBridge(page);
  await expectServiceWorkerControlled(page);
  await expect(page.locator('#project-hub')).toBeVisible();
  await gotoProjects(page);

  // Snapshot reopen: the real tile button must materialize the saved document
  // offline and preserve the decoded dimensions/identity exposed by the app.
  detail = await openProjectDetail(page, project.id);
  await openProjectPhotoDetails(page, detail.locator(`[data-project-doc-tile="${documentId}"]`));
  await expect(
    detail.locator(`[data-project-doc-open="${documentId}"]`),
  ).toBeEnabled();
  await detail.locator(`[data-project-doc-open="${documentId}"]`).click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect
    .poll(
      async () =>
        (await library.listProjects()).find(
          (candidate) => candidate.id === project.id,
        )?.documents[0]?.sourceKind,
    )
    .toBe('snapshot');
  expect((await library.getStatus()).document).toMatchObject({
    name: admittedDocumentName,
  });

  // Return to the Hub and prove the exact source pixels can still be exported
  // from the materialized snapshot without a network fetch.
  await library.runEditorCommand({ id: 'editor.window.project-hub' });
  await expect(page.locator('#project-hub')).toBeVisible();
  await gotoProjects(page);
  detail = await openProjectDetail(page, project.id);
  await exportDocumentPng(page, detail, documentId, restoredExportPath);
  await assertDecodedAsymmetricPng(
    restoredExportPath,
    'offline snapshot export',
  );

  // Portable archive import is the same public hidden file input used by the
  // editor. The imported project must appear offline with its document intact.
  await page
    .locator('input[accept*=".gimpshoproj"]')
    .setInputFiles(archivePath);
  await expect
    .poll(
      async () =>
        (await library.listProjects()).filter((candidate) =>
          candidate.name.startsWith('Offline Library Roundtrip'),
        ).length,
    )
    .toBe(2);
  const imported = (await library.listProjects()).find(
    (candidate) =>
      candidate.id !== project.id &&
      candidate.name.startsWith('Offline Library Roundtrip'),
  );
  if (!imported)
    throw new Error(
      'The offline archive import did not create a deduped project.',
    );
  expect(imported.name).toBe('Offline Library Roundtrip (2)');
  expect(imported.documents).toHaveLength(1);
  expect(imported.id).not.toBe(project.id);
  const importedDocument = imported.documents[0];
  if (!importedDocument)
    throw new Error('The imported project did not expose a document summary.');
  expect(importedDocument.id).not.toBe(documentId);
  expect(importedDocument).toMatchObject(seededIdentity);
  const importResultDialog = page.getByRole('alertdialog', {
    name: 'Import Complete',
  });
  await expect(importResultDialog).toBeVisible();
  await importResultDialog
    .getByRole('button', { name: 'Open Local Project' })
    .click();
  await expect(importResultDialog).toBeHidden();
  await gotoProjects(page);
  const importedDetail = await openProjectDetail(page, imported.id);
  await expect(importedDetail.locator('[data-project-doc-tile]')).toHaveCount(
    1,
  );
  await openProjectPhotoDetails(page, importedDetail.locator(`[data-project-doc-tile="${importedDocument.id}"]`));
  await importedDetail.locator(`[data-project-doc-open="${importedDocument.id}"]`).click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await library.runEditorCommand({ id: 'editor.window.project-hub' });
  await expect(page.locator('#project-hub')).toBeVisible();
  await gotoProjects(page);
  const importedReopenedDetail = await openProjectDetail(page, imported.id);
  await exportDocumentPng(page, importedReopenedDetail, importedDocument.id, importedExportPath);
  await assertDecodedAsymmetricPng(importedExportPath, 'offline imported snapshot export');

  // Reopen the original A snapshot, apply the supported whole-document
  // horizontal flip through the shipped command bridge, and save B through the
  // Pro Project panel. Library archives A as the version and installs B as the
  // new head, giving restore a real pixel difference to reverse.
  await gotoProjects(page);
  detail = await openProjectDetail(page, project.id);
  await openProjectPhotoDetails(page, detail.locator(`[data-project-doc-tile="${documentId}"]`));
  await detail.locator(`[data-project-doc-open="${documentId}"]`).click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await library.runEditorCommand({ id: 'editor.view.use-pro-workspace' });
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  const expandProject = page.getByRole('button', {
    name: /Expand Project panel/u,
  });
  if (await expandProject.count()) await expandProject.click();
  const saveVersion = page.locator(
    `[data-project-save-version="${project.id}"]`,
  );
  await expect(saveVersion).toBeVisible();
  await expect(saveVersion).toBeEnabled();
  const beforeFlip = await library.getStatus();
  const flipResult = await library.runEditorCommand({
    id: 'editor.image.flip-horizontal',
  });
  expect(flipResult).toMatchObject({
    command: { id: 'editor.image.flip-horizontal' },
  });
  expect(['completed', 'unverified']).toContain(flipResult.outcome);
  await expect
    .poll(async () => (await library.getStatus()).history.undoCount)
    .toBe(beforeFlip.history.undoCount + 1);
  await saveVersion.click();
  const versionNotice = page.getByRole('region', {
    name: PROJECT_VERSION_SAVE_COPY.title,
    exact: true,
  });
  await expect(versionNotice.getByRole('status')).toHaveText(
    PROJECT_VERSION_SAVE_COPY.saved(1),
  );

  await library.runEditorCommand({ id: 'editor.window.project-hub' });
  await expect(page.locator('#project-hub')).toBeVisible();
  await gotoProjects(page);
  detail = await openProjectDetail(page, project.id);
  await exportDocumentPng(page, detail, documentId, changedExportPath);
  await assertDecodedFlippedAsymmetricPng(
    changedExportPath,
    'offline changed head export',
  );
  expect(Buffer.from(FLIPPED_ASYMMETRIC_RGBA)).not.toEqual(
    Buffer.from(ASYMMETRIC_RGBA),
  );
  const changedHead = projectById(await library.listProjects(), project.id);
  expect(changedHead.documents[0]).toMatchObject(seededIdentity);
  await openProjectPhotoDetails(page, detail.locator(`[data-project-doc-tile="${documentId}"]`));
  const versions = detail.locator(`[data-doc-versions="${documentId}"]`);
  await expect(versions).toHaveAttribute('aria-label', /\(1\)/u);
  await versions.click();
  await expect(page.locator('[data-doc-versions-popover]')).toBeVisible();
  await page.locator('[data-doc-version-restore]').first().click();
  const restoreDialog = page.getByRole('alertdialog', {
    name: 'Restore Version',
  });
  await expect(restoreDialog).toBeVisible();
  await restoreDialog.getByRole('button', { name: 'Restore Version' }).click();
  await expect(restoreDialog).toBeHidden();
  const changedProjectUpdatedAt = changedHead.updatedAt;
  await expect
    .poll(async () => projectById(await library.listProjects(), project.id).updatedAt)
    .toBeGreaterThan(changedProjectUpdatedAt);

  // Reopen the restored A head and decode its export. The metadata identity
  // must remain the original document while the pixels return byte-for-byte.
  detail = await openProjectDetail(page, project.id);
  await openProjectPhotoDetails(page, detail.locator(`[data-project-doc-tile="${documentId}"]`));
  await detail.locator(`[data-project-doc-open="${documentId}"]`).click();
  await expect(page.locator('#project-hub')).toBeHidden();
  expect((await library.getStatus()).document).toMatchObject({
    name: admittedDocumentName,
  });
  await library.runEditorCommand({ id: 'editor.window.project-hub' });
  await expect(page.locator('#project-hub')).toBeVisible();
  await gotoProjects(page);
  detail = await openProjectDetail(page, project.id);
  await exportDocumentPng(page, detail, documentId, restoredExportPath);
  await assertDecodedAsymmetricPng(
    restoredExportPath,
    'offline restored version export',
  );
  const restored = projectById(await library.listProjects(), project.id);
  expect(restored.documents[0]).toMatchObject(seededIdentity);

  // Delete retains the local project until an explicit permanent removal.
  // Confirm by keyboard, then restore through the immediate Undo action.
  await detail.getByRole('button', { name: 'Project options' }).click();
  await page.locator('[data-project-detail-delete]').click();
  const deleteDialog = page.getByRole('alertdialog', {
    name: 'Delete Project',
  });
  await expect(deleteDialog).toBeVisible();
  const deleteButton = deleteDialog.getByRole('button', {
    name: 'Delete Project',
  });
  await deleteButton.focus();
  await page.keyboard.press('Enter');
  await expect(deleteDialog).toBeHidden();
  const deletedNotice = page.locator('[data-project-deleted-notice]');
  await expect(deletedNotice).toBeVisible();
  await expect(deletedNotice.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  // Recently deleted retains the durable project and every saved version.
  expect(projectById(await library.listProjects(), project.id).documents[0]).toMatchObject(seededIdentity);
  await deletedNotice.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator(`[data-project-card="${project.id}"]`)).toBeVisible();
  await expect
    .poll(async () =>
      (await library.listProjects()).some(
        (candidate) => candidate.id === imported.id,
      ),
    )
    .toBe(true);

  expect(
    foreignRequests(),
    'offline standalone Library flow made foreign HTTP requests',
  ).toEqual([]);
  expect(uncachedOfflineScripts, 'offline work must not request unavailable JavaScript').toEqual([]);
  browserErrors.assertClean();
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`cold offline Ask preserves the editor without fetching unavailable code at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await bootShippedHub(page);
    const library = api(page);
    await page.getByRole('button', { name: 'Open the layered sample document' }).click();
    await expect(page.locator('#project-hub')).toBeHidden();
    await library.runEditorCommand({ id: 'editor.view.use-pro-workspace' });
    await expectServiceWorkerControlled(page);
    const before = await library.getStatus();
    const resourceErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('Failed to load resource')) resourceErrors.push(message.text());
    });
    await page.context().setOffline(true);
    const uncached = await watchUncachedScriptRequests(page);
    await page.locator('[data-agent-run-topbar-shortcut]').click();
    await expect(page.getByText(ASK_WORKSPACE_LOAD_COPY.title, { exact: true })).toBeVisible();
    const back = page.getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.returnToEditor, exact: true });
    await expect(page.getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.retry, exact: true })).toBeFocused();
    await back.click();
    await expect(page.getByText(ASK_WORKSPACE_LOAD_COPY.title, { exact: true })).toBeHidden();
    await expect(page.locator('#canvas-workspace')).toBeVisible();
    expect(await library.getStatus()).toEqual(before);
    expect(uncached).toEqual([]);
    expect(resourceErrors).toEqual([]);
  });
}
