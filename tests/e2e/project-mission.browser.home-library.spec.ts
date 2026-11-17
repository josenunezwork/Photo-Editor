import { PROJECT_AUTOMATION_LOCAL_COPY } from '@/ui/automation/projectMission/projectAutomationWorkspaceCopy';
import { expect, test, type Page } from '@playwright/test';

import {
  openProjectPhotoDetails,
  assertNoViewportOverflow,
  collectBrowserErrors,
  dropImagePngsOnto,
  libraryApi,
  openFreshEditor,
} from './helpers';

interface NetworkRequestInitiator {
  readonly stack?: {
    readonly callFrames?: ReadonlyArray<{
      readonly functionName: string;
      readonly lineNumber: number;
      readonly url: string;
    }>;
  };
  readonly type?: string;
}

interface NetworkRequestWillBeSent {
  readonly initiator: NetworkRequestInitiator;
  readonly request: { readonly url: string };
}

// This name intentionally ends with `home-library.spec.ts`, so it runs in the
// existing standalone Chromium project on the isolated port 4179. See
// playwright.config.ts: a generic `project-mission.browser.spec.ts` would not
// be selected by any configured browser project.

async function openProjectDetail(page: Page, projectId: string): Promise<void> {
  await page.locator('[data-hub-nav="projects"]').click();
  await page.locator(`[data-project-card="${projectId}"]`).click();
  await expect(
    page.locator(`[data-project-detail="${projectId}"]`),
  ).toBeVisible();
}

async function seedMixedProjectMetadata(
  page: Page,
  projectId: string,
): Promise<void> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  await dropImagePngsOnto(page, detail, [
    'alpha.png',
    'bravo.png',
    'charlie.png',
  ]);
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(3);

  const tile = (title: string) =>
    page.locator('[data-project-doc-tile]').filter({ hasText: title });
  // Two picks qualify; the reject is deliberately rated highly as a regression
  // guard that local rules, not rating alone, determine the frozen match set.
  await (await openProjectPhotoDetails(page, tile('alpha'))).locator('[data-project-doc-rating-star="4"]').click();
  await (await openProjectPhotoDetails(page, tile('alpha'))).locator('[data-project-doc-flag-toggle]').click();
  await expect(tile('alpha')).toHaveAttribute('data-project-doc-flag', 'pick');
  await (await openProjectPhotoDetails(page, tile('bravo'))).locator('[data-project-doc-rating-star="5"]').click();
  await (await openProjectPhotoDetails(page, tile('bravo'))).locator('[data-project-doc-flag-toggle]').click();
  await expect(tile('bravo')).toHaveAttribute('data-project-doc-flag', 'pick');
  await (await openProjectPhotoDetails(page, tile('charlie'))).locator('[data-project-doc-rating-star="5"]').click();
  await (await openProjectPhotoDetails(page, tile('charlie'))).locator('[data-project-doc-flag-toggle]').click();
  await (await openProjectPhotoDetails(page, tile('charlie'))).locator('[data-project-doc-flag-toggle]').click();
  await expect(tile('charlie')).toHaveAttribute(
    'data-project-doc-flag',
    'reject',
  );
}

/** Deliberately bypasses the public bridge to inject an untrusted thumbnail into
 * the already-mounted local fixture. The browser product must reject this URL
 * as both an image source and test-photo preview authority. */
async function injectUntrustedThumbnail(
  page: Page,
  projectId: string,
): Promise<void> {
  await page.evaluate(
    async ({ projectId: id }) => {
      const module =
        (await import('/src/state/libraryStore.ts')) as unknown as {
          useLibraryStore: {
            setState: (
              updater: (state: {
                projects: Array<{
                  id: string;
                  documents: Array<{ title: string; thumbnail: string | null }>;
                }>;
              }) => {
                projects: Array<{
                  id: string;
                  documents: Array<{ title: string; thumbnail: string | null }>;
                }>;
              },
            ) => void;
          };
        };
      module.useLibraryStore.setState((state) => ({
        projects: state.projects.map((project) =>
          project.id === id
            ? {
                ...project,
                documents: project.documents.map((document) =>
                  document.title === 'charlie'
                    ? {
                        ...document,
                        thumbnail: 'https://untrusted.example/thumbnail.png',
                      }
                    : document,
                ),
              }
            : project,
        ),
      }));
    },
    { projectId },
  );
}

test('keeps Batch Treatment scope matching local, freezes its exact set, and requires an explicit refreeze after editing', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const api = libraryApi(page);
  const project = await api.createProject('Mission metadata mix');
  await openProjectDetail(page, project.id);
  await seedMixedProjectMetadata(page, project.id);

  await page
    .getByRole('button', { name: 'Open AI and automation for this project' })
    .click();
  const workspace = page.getByRole('dialog', { name: 'Automate Project' });
  await expect(workspace).toBeVisible();
  await page.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning }).click();
  await page.getByRole('button', { name: 'Start Batch Treatment' }).click();

  const mission = page.locator('[data-project-mission-workspace]');
  await expect(mission).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const untrustedThumbnailInitiators: NetworkRequestInitiator[] = [];
  cdp.on('Network.requestWillBeSent', (event: NetworkRequestWillBeSent) => {
    if (event.request.url === 'https://untrusted.example/thumbnail.png')
      untrustedThumbnailInitiators.push(event.initiator);
  });
  await injectUntrustedThumbnail(page, project.id);
  await expect(mission).toContainText(
    'currently in this Library project, not a watched folder',
  );
  await expect(mission).toContainText('zero provider requests');
  await expect(
    mission.getByRole('heading', { name: 'Batch Treatment Scope' }),
  ).toBeFocused();
  await expect(
    mission.getByRole('heading', { name: 'Selected Match Review' }),
  ).toBeVisible();
  await expect(
    mission.locator('img[src="https://untrusted.example/thumbnail.png"]'),
  ).toHaveCount(0);
  await expect(
    mission
      .getByRole('list', { name: 'Matched project images' })
      .locator('li')
      .filter({ hasText: 'charlie' }),
  ).toContainText('Missing preview');
  await page.waitForTimeout(250);
  const untrustedThumbnailElements = await page
    .locator('img[src="https://untrusted.example/thumbnail.png"]')
    .evaluateAll((elements) =>
      elements.map((element) => ({
        html: element.outerHTML,
        parent: element.parentElement?.outerHTML.slice(0, 600) ?? null,
      })),
    );
  expect({
    elements: untrustedThumbnailElements,
    initiators: untrustedThumbnailInitiators,
  }).toEqual({ elements: [], initiators: [] });

  // Reflow must remain usable at a 320px CSS viewport. Page scale is the
  // Chromium-level equivalent of a 200% zoom check; reset it before the rest of
  // the interaction assertions so the journey remains readable on failure.
  await page.setViewportSize({ width: 320, height: 720 });
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await expect
    .poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1))
    .toBe(2);
  await assertNoViewportOverflow(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Start observing only after the mission screen is mounted. The opening
  // screen may perform a local companion-health check in development; changing
  // app-owned criteria itself must not issue a companion or provider request.
  const unexpectedRequests: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (/(?:gemini|googleapis|ai-companion|planning)/i.test(url))
      unexpectedRequests.push(url);
  });

  const treatmentGoal = mission.getByLabel(
    'What should this bounded treatment do?',
  );
  for (const character of 'Warm the selected portraits consistently.') {
    await treatmentGoal.pressSequentially(character);
    await expect(treatmentGoal).toBeFocused();
  }
  await mission.getByLabel('Flag rule').selectOption('pick');
  await mission.getByLabel('At least rating rule').selectOption('4');
  await mission.getByLabel('Match priority').selectOption('rating-desc');
  await mission.getByLabel('Maximum matches (blank for all)').fill('2');

  // Invalid drafts are surfaced locally and never coerce the active criteria.
  await mission
    .getByLabel('Title literal rule')
    .fill('https://untrusted.example/path');
  await expect(mission.getByRole('alert')).toContainText(
    'Use local title text, not a path or URL.',
  );
  await expect(mission.getByLabel('Local match count')).toHaveText(
    /2 matched · 2 selected/,
  );
  await mission.getByLabel('Title literal rule').fill('');
  await mission.getByLabel('Maximum matches (blank for all)').fill('1.5');
  await expect(mission.getByRole('alert')).toContainText(
    'Enter a whole number from 1 through 1000, or leave this blank.',
  );
  await expect(mission.getByLabel('Local match count')).toHaveText(
    /2 matched · 2 selected/,
  );
  await expect(
    mission.getByRole('button', { name: 'Freeze 2 Targets' }),
  ).toBeDisabled();
  await mission.getByLabel('Maximum matches (blank for all)').fill('2');

  await expect(mission.getByLabel('Local match count')).toHaveText(
    /Match result: 2 matched · 2 selected · 0 overflow.*Project-wide availability: 0 unavailable · 1 missing preview/,
  );
  const matches = mission.getByRole('list', { name: 'Matched project images' });
  await expect(matches.locator('li')).toHaveCount(2);
  await expect(matches.locator('li')).toHaveText([
    /1\. bravo[\s\S]*Local snapshot/,
    /2\. alpha[\s\S]*Local snapshot/,
  ]);
  expect(unexpectedRequests).toEqual([]);

  await mission.getByLabel('Use bravo as test photo').check();
  await expect(
    mission.getByRole('button', { name: 'Freeze 2 Targets' }),
  ).toBeEnabled();
  await mission.getByRole('button', { name: 'Freeze 2 Targets' }).click();

  await expect(mission).toBeHidden();
  const matchSetHeading = workspace.getByRole('heading', {
    name: 'Batch Treatment Frozen Scope',
  });
  await expect(matchSetHeading).toBeVisible();
  await expect(matchSetHeading).toBeFocused();
  await expect(workspace).toContainText('2 selected photos');
  await expect(workspace).toContainText(
    'Current Library project only—not a watched folder',
  );
  const processPhotos = workspace.getByRole('group', {
    name: 'Photos to Process',
  });
  await expect(
    processPhotos.getByRole('checkbox', { name: /alpha/ }),
  ).toBeChecked();
  await expect(
    processPhotos.getByRole('checkbox', { name: /bravo/ }),
  ).toBeChecked();
  await expect(
    processPhotos.getByRole('checkbox', { name: /alpha/ }),
  ).toBeDisabled();
  await expect(
    processPhotos.getByRole('checkbox', { name: /bravo/ }),
  ).toBeDisabled();
  await expect(workspace.getByRole('radio', { name: /bravo/ })).toBeChecked();
  await expect(workspace.getByRole('radio', { name: /bravo/ })).toBeDisabled();

  // Editing a frozen scope reopens its retained local draft. Its controls are
  // only mutable here; returning to the treatment workspace requires a new
  // explicit freeze before the scope becomes active again.
  const editScope = workspace.getByRole('button', { name: 'Edit Scope' });
  await editScope.click();
  await expect(mission).toBeVisible();
  await expect(
    mission.getByLabel('What should this bounded treatment do?'),
  ).toHaveValue('Warm the selected portraits consistently.');
  await expect(mission.getByLabel('Match priority')).toHaveValue('rating-desc');
  await expect(
    mission.getByLabel('Maximum matches (blank for all)'),
  ).toHaveValue('2');
  await expect(mission.getByLabel('Use bravo as test photo')).toBeChecked();
  await expect(mission.getByLabel('Use alpha as test photo')).toBeEnabled();
  await mission.getByRole('button', { name: 'Freeze 2 Targets' }).click();
  await expect(workspace).toBeVisible();
  await expect(matchSetHeading).toBeFocused();
  await expect(
    processPhotos.getByRole('checkbox', { name: /alpha/ }),
  ).toBeChecked();
  await expect(
    processPhotos.getByRole('checkbox', { name: /bravo/ }),
  ).toBeChecked();
  await expect(
    processPhotos.getByRole('checkbox', { name: /alpha/ }),
  ).toBeDisabled();
  await expect(workspace.getByRole('radio', { name: /bravo/ })).toBeDisabled();

  // The dialog switches from full-screen to a bounded modal at the `sm`
  // breakpoint. A narrow viewport must not introduce horizontal page overflow.
  await page.setViewportSize({ width: 720, height: 900 });
  await assertNoViewportOverflow(page);
  const close = workspace.getByRole('button', { name: 'Close', exact: true });
  await close.focus();
  await expect(close).toBeFocused();
  browserErrors.assertClean();
});

test('reviews one consented Gemini Rule Helper proposal locally before replacing Batch Treatment scope rules', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestPath = '/__gimpshop/local-ai/project-target-criteria-plan';
  const requests: Array<{ body: unknown; headers: Record<string, string> }> =
    [];
  let releaseMock: (() => void) | null = null;

  // The normal isolated Vite server is deliberately companion-free. Supply
  // only the same-origin nonce that the browser contract requires; the route
  // below remains fully intercepted and no external provider is reachable.
  await page.addInitScript(() => {
    const addNonce = () => {
      if (document.querySelector('meta[name="gimpshop-local-ai-nonce"]'))
        return;
      const nonce = document.createElement('meta');
      nonce.name = 'gimpshop-local-ai-nonce';
      nonce.content = 'playwright-mocked-companion-nonce';
      document.head.append(nonce);
    };
    if (document.head) addNonce();
    else
      document.addEventListener('DOMContentLoaded', addNonce, { once: true });
  });

  await page.route(`**${requestPath}`, async (route) => {
    requests.push({
      body: route.request().postDataJSON(),
      headers: route.request().headers(),
    });
    await new Promise<void>((resolve) => {
      releaseMock = resolve;
    });
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        result: {
          kind: 'criteria',
          criteria: {
            match: 'all',
            order: 'rating-desc',
            predicates: [
              { field: 'rating', operator: 'gte', value: 5 },
              { field: 'width', operator: 'gte', value: 16 },
            ],
            take: null,
          },
        },
      }),
    });
  });

  await openFreshEditor(page);
  const api = libraryApi(page);
  const project = await api.createProject('Mission rule helper');
  await openProjectDetail(page, project.id);
  await seedMixedProjectMetadata(page, project.id);
  await page
    .getByRole('button', { name: 'Open AI and automation for this project' })
    .click();
  await page.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning }).click();
  await page.getByRole('button', { name: 'Start Batch Treatment' }).click();

  const mission = page.locator('[data-project-mission-workspace]');
  const helper = mission.locator('[data-project-target-criteria-planner]');
  await expect(
    helper.getByRole('heading', { name: 'Gemini Rule Helper' }),
  ).toBeVisible();
  const treatmentGoal = mission.getByLabel(
    'What should this bounded treatment do?',
  );
  for (const character of 'Warm the selected portraits consistently.') {
    await treatmentGoal.pressSequentially(character);
    await expect(treatmentGoal).toBeFocused();
  }
  await mission.getByLabel('Use alpha as test photo').check();
  await expect(mission.getByLabel('Local match count')).toHaveText(
    /3 matched · 3 selected/,
  );

  const sentence = 'Only five-star landscape snapshots';
  await helper.getByLabel('Describe local match rules').fill(sentence);
  await expect.poll(() => requests).toHaveLength(0);
  await helper
    .getByRole('checkbox', { name: /I approve this interpretation attempt/ })
    .check();
  await expect.poll(() => requests).toHaveLength(0);

  await helper.getByRole('button', { name: 'Interpret Local Rule' }).click();
  await expect.poll(() => requests).toHaveLength(1);
  expect(requests[0]).toEqual({
    body: { allowRemoteContent: true, criteriaText: sentence },
    headers: expect.objectContaining({
      'x-gimpshop-local-ai-nonce': expect.any(String),
    }),
  });
  expect(requests[0]?.headers['x-gimpshop-local-ai-nonce']).not.toHaveLength(0);

  // One request consumes consent and locks all mission exits while the detached
  // helper call is in flight; it has not modified any app-owned match state.
  await expect(
    mission.getByRole('button', { name: 'Back to AI Treatment' }),
  ).toBeDisabled();
  await expect(
    mission.getByRole('button', { name: 'Freeze 3 Targets' }),
  ).toBeDisabled();
  await expect(mission.getByLabel('Local match count')).toHaveText(
    /3 matched · 3 selected/,
  );
  (releaseMock as (() => void) | null)?.();

  const proposal = helper.getByRole('heading', {
    name: 'Review Proposed Local Rules',
  });
  await expect(proposal).toBeVisible();
  await expect(proposal).toBeFocused();
  await expect(helper).toContainText('Predicate 1: Rating is at least 5');
  await expect(helper).toContainText('Predicate 2: Width is at least 16');
  await expect(mission.getByLabel('Local match count')).toHaveText(
    /3 matched · 3 selected/,
  );

  await helper
    .getByRole('button', { name: 'Replace Local Match Rules' })
    .click();
  expect(requests).toHaveLength(1);
  await expect(mission.getByLabel('Local match count')).toHaveText(
    /2 matched · 2 selected/,
  );
  await expect(mission.getByLabel('Match priority')).toHaveValue('rating-desc');
  await expect(
    mission.getByRole('heading', { name: 'Selected Match Review' }),
  ).toBeFocused();
  await expect(mission.getByLabel('Use bravo as test photo')).not.toBeChecked();
  await expect(
    mission.getByRole('button', { name: 'Freeze 2 Targets' }),
  ).toBeDisabled();

  await page.setViewportSize({ width: 320, height: 720 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await expect
    .poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1))
    .toBe(2);
  await assertNoViewportOverflow(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  browserErrors.assertClean();
});

test('keeps Batch Treatment Scope open during a stalled Rule Helper request and restores exits on cancellation', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestPath = '/__gimpshop/local-ai/project-target-criteria-plan';
  let requestCount = 0;

  await page.addInitScript(() => {
    const addNonce = () => {
      if (document.querySelector('meta[name="gimpshop-local-ai-nonce"]'))
        return;
      const nonce = document.createElement('meta');
      nonce.name = 'gimpshop-local-ai-nonce';
      nonce.content = 'playwright-mocked-companion-nonce';
      document.head.append(nonce);
    };
    if (document.head) addNonce();
    else
      document.addEventListener('DOMContentLoaded', addNonce, { once: true });
  });
  await page.route(`**${requestPath}`, async (route) => {
    requestCount += 1;
    // Keep the real request pending long enough to exercise the busy boundary,
    // then settle the intercepted route without retaining a worker forever.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5_000);
    });
    // The browser-side Cancel already aborted this request. Abort the held
    // route rather than attempting to fulfill a response with no consumer.
    await route.abort('failed');
  });

  await openFreshEditor(page);
  const project = await libraryApi(page).createProject(
    'Mission rule cancellation',
  );
  await openProjectDetail(page, project.id);
  await seedMixedProjectMetadata(page, project.id);
  await page
    .getByRole('button', { name: 'Open AI and automation for this project' })
    .click();
  const workspace = page.getByRole('dialog', { name: 'Automate Project' });
  await page.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning }).click();
  await page.getByRole('button', { name: 'Start Batch Treatment' }).click();

  const mission = page.locator('[data-project-mission-workspace]');
  const helper = mission.locator('[data-project-target-criteria-planner]');
  await helper
    .getByLabel('Describe local match rules')
    .fill('Only five-star landscape snapshots');
  await helper
    .getByRole('checkbox', { name: /I approve this interpretation attempt/ })
    .check();
  await helper.getByRole('button', { name: 'Interpret Local Rule' }).click();
  await expect.poll(() => requestCount).toBe(1);

  const headerClose = workspace.getByRole('button', {
    name: 'Close project automation',
  });
  const footerClose = workspace.getByRole('button', {
    name: 'Close',
    exact: true,
  });
  await expect(headerClose).toBeDisabled();
  await expect(footerClose).toBeDisabled();
  await expect(headerClose).toHaveAttribute(
    'aria-describedby',
    'project-automation-close-blocked-status',
  );
  await expect(footerClose).toHaveAttribute(
    'aria-describedby',
    'project-automation-close-blocked-status',
  );
  await page.keyboard.press('Escape');
  await expect(workspace).toBeVisible();
  await expect(mission).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(workspace).toBeVisible();

  await helper.getByRole('button', { name: 'Cancel Rule Request' }).click();
  await expect(helper).toContainText(
    'The interpretation attempt was canceled locally. Sent content cannot be retracted.',
  );
  await expect(helper).toContainText('fresh consent is required');
  await expect(headerClose).toBeEnabled();
  await expect(footerClose).toBeEnabled();
  await expect(
    mission.getByRole('button', { name: 'Back to AI Treatment' }),
  ).toBeEnabled();
  await expect(
    mission.getByRole('button', { name: 'Freeze 3 Targets' }),
  ).toBeDisabled();
  expect(requestCount).toBe(1);
  await helper
    .getByRole('button', { name: 'Acknowledge and Edit Rule' })
    .click();
  await expect(helper.getByLabel('Describe local match rules')).toBeFocused();
  await expect(
    helper.getByRole('checkbox', {
      name: /I approve this interpretation attempt/,
    }),
  ).not.toBeChecked();
  browserErrors.assertClean();
});
