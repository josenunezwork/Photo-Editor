import { expect, test, type Page } from '@playwright/test';

import { collectBrowserErrors, expectHomeDashboard, getStatus, mainCanvas } from './helpers';

// Accessible name shared with ux-intuitiveness.spec.ts; kept as a literal so the
// two specs stay independent (no cross-spec imports).
const QUICK_CANVAS_LABEL = 'Create a quick 1600 by 1000 pixel transparent canvas';
const EXPERIENCE_MODE_STORAGE_KEY = 'gimpshop:experienceMode';

// The additive, document-agnostic library surface the automation bridge exposes.
// Declared locally so the spec does not have to import app source into the test
// build; the shapes mirror src/ui/automation/AutomationBridge.tsx.
interface LibraryProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  documents: unknown[];
}

interface LibraryAutomationApi {
  createProject: (name: string) => Promise<LibraryProjectSummary>;
  listProjects: () => Promise<LibraryProjectSummary[]>;
  runEditorCommand: (request: { id: string }) => Promise<{ outcome: string }>;
}

interface LibraryAutomationWindow extends Window {
  gimpshopAutomation?: LibraryAutomationApi;
}

test.use({ viewport: { height: 1000, width: 1440 } });

async function bootEssentialsHome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => Boolean((window as LibraryAutomationWindow).gimpshopAutomation)))
    .toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
}

// Pro tests need experienceMode='pro' seeded before boot AND kept across reloads.
// addInitScript re-runs on every navigation (including reload), so it clears
// localStorage and re-seeds the mode each time; IndexedDB (the library store) is
// untouched, which is exactly what lets a created project survive the reload.
async function bootProHome(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    window.localStorage.clear();
    window.localStorage.setItem(key, 'pro');
  }, EXPERIENCE_MODE_STORAGE_KEY);
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => Boolean((window as LibraryAutomationWindow).gimpshopAutomation)))
    .toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
}

// Every accessor re-derives the bridge from `window` INSIDE page.evaluate: the
// callback is serialized and run in the browser, so it cannot close over any
// Node-scope helper. The throw makes a missing bridge a clear failure.
function libraryApi(page: Page) {
  return {
    createProject: (name: string) =>
      page.evaluate((projectName) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.createProject(projectName);
      }, name),
    listProjects: () =>
      page.evaluate(() => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.listProjects();
      }),
    runEditorCommand: (id: string) =>
      page.evaluate((commandId) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.runEditorCommand({ id: commandId });
      }, id),
  };
}

test('Home dashboard renders with zero documents and yields to the canvas on Quick canvas', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootEssentialsHome(page);

  // Boot with no document → Home is visible inside the always-mounted workspace.
  // The pixel-canary canvas stays mounted in both states (that is the whole point
  // of keeping #canvas-workspace unconditional), so document presence — not the
  // canvas count — is what separates Home from the editor.
  await expectHomeDashboard(page);
  expect((await getStatus(page)).document).toBeNull();

  // Creating a document flips the `!document` branch off: Home disappears, the
  // effect-comparison canary canvas is the visible surface.
  await page.getByRole('button', { name: QUICK_CANVAS_LABEL }).click();
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(1600);
  await expect(page.locator('#home-dashboard')).toBeHidden();
  await expect(mainCanvas(page)).toBeVisible();
  await expect(page.locator('#canvas-workspace')).toBeVisible();

  // Closing the last tab returns to zero documents → Home comes back. A fresh
  // Quick canvas is dirty, so the themed Radix close-confirm dialog gates the
  // close. The destructive button is activated by keyboard: Radix swallows the
  // first synthetic pointer event that lands while the dialog is still animating
  // in, so focus + Enter is the deterministic way to confirm.
  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const closeDialog = page.getByRole('alertdialog', { name: 'Close document' });
  await expect(closeDialog).toBeVisible();
  const discardButton = closeDialog.getByRole('button', { name: 'Close without saving' });
  await discardButton.focus();
  await page.keyboard.press('Enter');
  await expect(closeDialog).toBeHidden();

  await expect.poll(async () => (await getStatus(page)).document).toBeNull();
  await expectHomeDashboard(page);
  browserErrors.assertClean();
});

test('a Pro Library project renders in the Project panel and survives a reload', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootProHome(page);

  const api = libraryApi(page);
  const projectName = 'Launch Campaign';

  // Expand the Pro-only Project panel (default-collapsed), then persist a project
  // through the document-agnostic bridge. Both drive the same store the panel reads.
  await api.runEditorCommand('editor.window.toggle-project-panel');
  const created = await api.createProject(projectName);
  expect(created.name).toBe(projectName);

  const panel = page.locator('#project-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator(`[data-project-row="${created.id}"]`)).toBeVisible();
  await expect(panel.locator('[data-project-name]')).toHaveText(projectName);

  // Reload: localStorage is re-cleared/re-seeded (mode stays Pro), IndexedDB is
  // not, so the durable project must reappear once the panel is expanded again.
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation))).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');

  await expect
    .poll(async () => (await api.listProjects()).map((project) => project.name))
    .toContain(projectName);

  await api.runEditorCommand('editor.window.toggle-project-panel');
  const reloadedPanel = page.locator('#project-panel');
  await expect(reloadedPanel).toBeVisible();
  await expect(reloadedPanel.locator(`[data-project-row="${created.id}"]`)).toBeVisible();
  await expect(reloadedPanel.locator('[data-project-name]')).toHaveText(projectName);
  browserErrors.assertClean();
});
