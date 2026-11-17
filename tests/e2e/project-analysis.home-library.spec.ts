import { PROJECT_AUTOMATION_LOCAL_COPY } from '@/ui/automation/projectMission/projectAutomationWorkspaceCopy';
import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  assertNoViewportOverflow,
  collectBrowserErrors,
  dropImagePngsOnto,
  libraryApi,
  openFreshEditor,
} from './helpers';

async function openProjectDetail(
  page: Page,
  projectName: string,
): Promise<Locator> {
  const project = await libraryApi(page).createProject(projectName);
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const section = page.locator('[data-hub-section="projects"]');
  await expect(section).toBeVisible();
  await section.locator(`[data-project-card="${project.id}"]`).click();
  const detail = page.locator(`[data-project-detail="${project.id}"]`);
  await expect(detail).toBeVisible();
  return detail;
}

async function openProjectRequest(
  page: Page,
  detail: Locator,
): Promise<Locator> {
  await detail.locator('[data-project-automation-open="true"]').click();
  const dialog = page.getByRole('dialog', { name: 'Automate Project' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning }).click();
  await dialog.getByRole('button', { name: 'Full Project Request' }).click();
  await expect(
    dialog.getByRole('heading', { name: 'Full Project Request' }),
  ).toBeVisible();
  return dialog;
}

function installCompanionNonce(page: Page): ReturnType<Page['addInitScript']> {
  return page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-project-analysis' : null,
        } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
}

test('Adaptive Project Analysis uses a sampled overview, then requires a new consented detail request', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installCompanionNonce(page);
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        model: 'Gemini project-analysis test route',
        planningProfiles: {
          fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
          reasoning: { model: 'gemini-3.6-flash', thinkingLevel: 'medium' },
        },
        provider: 'Gemini',
        ready: true,
      }),
      contentType: 'application/json',
    });
  });

  let analysisPosts = 0;
  const outbound: Array<Record<string, unknown>> = [];
  await page.route(
    '**/__gimpshop/local-ai/project-analysis-plan',
    async (route) => {
      analysisPosts += 1;
      const request = route.request().postDataJSON() as Record<string, unknown>;
      outbound.push(request);
      if (analysisPosts === 1) {
        await route.fulfill({
          body: JSON.stringify({
            detailTokens: ['S1-A1', 'S1-A2'],
            type: 'detail-review-required',
          }),
          contentType: 'application/json',
        });
        return;
      }
      const plan = await page.evaluate(
        async (input) => {
          const planning =
            await import('/src/lib/automation/project/projectIntentPlanningContract.ts');
          const result = planning.compileProjectIntentPlanningDto(
            {
              batchRecipe: {
                description:
                  'Apply a restrained cleanup and export a new PNG copy.',
                id: 'e2e-project-analysis-batch',
                loop: 'product-cleanup',
                name: 'Reviewed Cleanup Batch',
                steps: [
                  { action: 'denoise', type: 'apply-photo-action' },
                  {
                    export: { fileSuffix: 'ai-treatment', format: 'png' },
                    type: 'export',
                  },
                ],
                tags: ['e2e', 'project-intent'],
              },
              capabilityGaps: [
                {
                  capability:
                    'Subject replacement needs a separate manual review.',
                },
              ],
              oneOffActions: [
                {
                  arguments: {
                    height: 600,
                    name: 'Manual Review Canvas',
                    width: 800,
                  },
                  toolName: 'gimpshop.create_blank_document',
                },
                { arguments: {}, toolName: 'gimpshop.get_status' },
              ],
            },
            {
              project: {
                id: input.project.id,
                version: input.project.updatedAt,
              },
              representativeTargetId: input.representativeTargetId,
              targets: input.targets,
            },
          );
          if (!result.plan) throw new Error(result.errors.join(' '));
          return result.plan;
        },
        request as {
          project: { id: string; updatedAt: number };
          representativeTargetId: string;
          targets: Array<{ id: string; version: number | null }>;
        },
      );
      await route.fulfill({
        body: JSON.stringify({ type: 'plan', plan }),
        contentType: 'application/json',
      });
    },
  );

  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Adaptive visual analysis');
  const fileNames = Array.from(
    { length: 13 },
    (_, index) => `analysis-${(index + 1).toString()}.png`,
  );
  await dropImagePngsOnto(page, detail, fileNames);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(13);
  const projectBefore = (await libraryApi(page).listProjects()).find(
    (candidate) => candidate.name === 'Adaptive visual analysis',
  );
  expect(projectBefore).toBeDefined();
  if (!projectBefore) return;
  const documentsBefore = projectBefore.documents.map(({ id, title }) => ({
    id,
    title,
  }));
  const jobsBefore = await page.evaluate(async () => {
    const { useAutomationJobsStore } =
      await import('/src/state/automationJobsStore.ts');
    return useAutomationJobsStore.getState().jobs.length;
  });

  const dialog = await openProjectRequest(page, detail);
  await dialog
    .getByLabel('What do you want across this project?')
    .fill('Make this catalog coherent while preserving natural texture.');
  await dialog.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await expect(dialog).toContainText('13 included of 13 selected; 0 omitted.');
  const sheets = dialog.getByRole('img', {
    name: /Project analysis contact sheet .* exact provider preview/,
  });
  await expect(sheets).toHaveCount(1);
  await expect(
    dialog.getByText('Sheet 1 · 13 sampled positions.'),
  ).toBeVisible();
  await expect(dialog).toContainText(
    'This is one current local selection, not a watched folder or an all-project scan.',
  );
  await dialog.getByText('Show Local Sample Roster', { exact: true }).click();
  await expect(dialog).toContainText('S1-A1 · analysis-1');

  const consent = dialog
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini planning attempt.' })
    .locator('input[type="checkbox"]');
  await consent.check();
  await dialog
    .getByRole('button', { name: 'Create Planning-Only Plan' })
    .click();
  await expect(
    dialog.getByText('Detail Review Required', { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('img', { name: 'Requested detail S1-A1' }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('img', { name: 'Requested detail S1-A2' }),
  ).toBeVisible();
  expect(analysisPosts).toBe(1);
  await page.waitForTimeout(250);
  expect(analysisPosts).toBe(1);
  const reviewedDetailsConsent = dialog
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini reviewed-details attempt.' })
    .locator('input[type="checkbox"]');
  await expect(reviewedDetailsConsent).not.toBeChecked();
  await expect(dialog).toContainText(
    'fresh consent before a separate reviewed-details request',
  );
  await expect(
    dialog.getByRole('button', { name: /Run|Queue|Canary|Approve/ }),
  ).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await reviewedDetailsConsent.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await reviewedDetailsConsent.focus();
  await expect(reviewedDetailsConsent).toBeFocused();
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });

  await reviewedDetailsConsent.check();
  await dialog
    .getByRole('button', { name: 'Create Planning-Only Plan' })
    .click();
  await expect(
    dialog.getByText('Planning-only review', { exact: true }),
  ).toBeVisible();
  expect(analysisPosts).toBe(2);
  expect(outbound).toHaveLength(2);
  expect(outbound[0]?.phase).toBe('overview');
  expect(outbound[1]?.phase).toBe('reviewed-details');
  expect(
    (outbound[0]?.bundle as { sheets: unknown[]; details: unknown[] }).sheets,
  ).toHaveLength(1);
  expect(
    (outbound[0]?.bundle as { sheets: unknown[]; details: unknown[] }).details,
  ).toHaveLength(0);
  expect(
    (outbound[1]?.bundle as { sheets: unknown[]; details: unknown[] }).details,
  ).toHaveLength(2);
  for (const request of outbound) {
    const text = JSON.stringify(request.bundle);
    expect(text).not.toContain(projectBefore.id);
    expect(text).not.toContain('analysis-1');
  }
  expect(
    (await libraryApi(page).listProjects())
      .find((candidate) => candidate.id === projectBefore.id)
      ?.documents.map(({ id, title }) => ({ id, title })),
  ).toEqual(documentsBefore);
  expect(
    await page.evaluate(async () => {
      const { useAutomationJobsStore } =
        await import('/src/state/automationJobsStore.ts');
      return useAutomationJobsStore.getState().jobs.length;
    }),
  ).toBe(jobsBefore);
  browserErrors.assertClean();
});
