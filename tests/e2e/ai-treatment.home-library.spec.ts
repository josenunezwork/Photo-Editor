import { PROJECT_AUTOMATION_LOCAL_COPY } from '@/ui/automation/projectMission/projectAutomationWorkspaceCopy';
import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { GEMINI_PLANNING_PROFILE_ROUTES } from '@/lib/automation/provider/providerDefaults';
import type { ProjectIntentCompanionPlanRequest } from '@/lib/automation/provider/projectIntentCompanion';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { automationJobsBatchOutcomeSummary } from '@/ui/automation/jobs/automationJobsCopy';
import { automationJobStatusLabel } from '@/ui/automation/jobs/automationJobsViewModel';
import { projectAutomationDiscardLocalWorkCopy } from '@/ui/automation/projectMission/projectAutomationWorkspaceCopy';
import {
  openProjectPhotoDetails,
  assertNoViewportOverflow,
  collectBrowserErrors,
  dropImagePngsOnto,
  libraryApi,
  openFreshEditor,
} from './helpers';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const OVERSIZED_PNG_HEADER = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200004e2000000001',
  'hex',
);
// Consent copy names the live route budgets (Fast 3 rounds / Detailed 6 since
// the ADR 0025 cost-budget raise). Derived from the shipped route table so a
// future budget change fails here loudly instead of leaving stale literals.
const FAST_ROUTE = GEMINI_PLANNING_PROFILE_ROUTES.fast;
const DETAILED_ROUTE = GEMINI_PLANNING_PROFILE_ROUTES.reasoning;
const AI_TREATMENT_CONSENT_LABEL = `Start one Fast planning attempt with up to ${FAST_ROUTE.maxRounds.toString()} Google provider requests.`;
const DETAILED_AI_TREATMENT_CONSENT_LABEL = `Start one Detailed planning attempt with up to ${DETAILED_ROUTE.maxRounds.toString()} Google provider requests.`;

async function openProjectDetail(
  page: Page,
  projectName: string,
): Promise<Locator> {
  const project = await libraryApi(page).createProject(projectName);
  const projectsButton = page.getByRole('button', {
    name: 'Projects',
    exact: true,
  });
  await projectsButton.click();
  const section = page.locator('[data-hub-section="projects"]');
  await expect(section).toBeVisible();
  await section.locator(`[data-project-card="${project.id}"]`).click();
  const detail = page.locator(`[data-project-detail="${project.id}"]`);
  await expect(detail).toBeVisible();
  return detail;
}

async function openAutomation(page: Page, detail: Locator): Promise<Locator> {
  const trigger = detail.locator('[data-project-automation-open="true"]');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const planner = page.getByRole('dialog', { name: 'Automate Project' });
  await expect(planner).toBeVisible();
  await planner.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning }).click();
  return planner;
}

async function expectViewportReachableControl(
  page: Page,
  control: Locator,
): Promise<void> {
  await control.focus();
  await expect(control).toBeFocused();
  const box = await control.boundingBox();
  const viewport = await page.evaluate(() => ({
    height: window.innerHeight,
    width: window.innerWidth,
  }));
  expect(box, 'focused control should have a rendered box').not.toBeNull();
  if (!box) return;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

async function expectDomOrder(first: Locator, second: Locator): Promise<void> {
  const secondHandle = await second.elementHandle();
  expect(secondHandle, 'ordered target should render').not.toBeNull();
  if (!secondHandle) return;
  const follows = await first.evaluate(
    (firstElement, secondElement) =>
      Boolean(
        firstElement.compareDocumentPosition(secondElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    secondHandle,
  );
  expect(follows).toBe(true);
}

function expectTextInOrder(value: string, labels: readonly string[]): void {
  let previous = -1;
  for (const label of labels) {
    const next = value.indexOf(label);
    expect(
      next,
      `expected “${label}” in ordered recipe review`,
    ).toBeGreaterThan(previous);
    previous = next;
  }
}

test('AI Treatment leads with intent, preserves provider boundaries, and restores focus', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'AI Treatment intent journey');
  await dropImagePngsOnto(page, detail, ['target-one.png', 'target-two.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(2);
  let providerPlanPosts = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/__gimpshop/local-ai/plan'))
      providerPlanPosts += 1;
  });
  const initialLibraryDocumentCount = (
    await libraryApi(page).listProjects()
  ).find((candidate) => candidate.name === 'AI Treatment intent journey')
    ?.documents.length;

  const trigger = detail.locator('[data-project-automation-open="true"]');
  await expect(trigger).toHaveAccessibleName(
    'Open AI and automation for this project',
  );
  await expect(trigger).toContainText('AI & Automation');
  const planner = await openAutomation(page, detail);
  await expect(planner).toHaveAccessibleDescription(
    new RegExp(PROJECT_AUTOMATION_LOCAL_COPY.providerDescription.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('radio', { name: 'Match a Before & After' }),
  ).not.toBeChecked();
  await expect(
    planner.getByRole('radio', { name: 'Describe the Outcome' }),
  ).toBeChecked();
  const approachGroup = planner.getByRole('radiogroup', {
    name: 'AI treatment approach',
  });
  await expect(approachGroup.getByRole('radio')).toHaveCount(2);
  await expect(
    approachGroup.getByRole('button', { name: 'Full Project Request' }),
  ).toHaveCount(0);
  await expect(planner).toContainText('Start with the outcome you want.');
  await expect(
    approachGroup
      .getByRole('radio', {
        name: 'Describe the Outcome',
      })
      .locator('..'),
  ).toContainText('No Before/After images are required.');
  const localOnlyCard = planner
    .getByRole('heading', {
      name: 'Need exact local cleanup?',
    })
    .locator('..');
  await expect(localOnlyCard).toContainText(
    'No Before/After examples or Gemini upload are required.',
  );
  const localOnlyAction = localOnlyCard.getByRole('button', {
    name: 'Mark Regions Locally',
  });
  await localOnlyAction.focus();
  await expect(localOnlyAction).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    planner.getByRole('heading', { name: 'Local Region Treatment' }),
  ).toBeVisible();
  await expect(planner).toContainText('No Provider Upload');
  await planner.getByRole('button', { name: 'Close Local Treatment' }).click();
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();
  await expect(localOnlyAction).toBeFocused();
  expect(providerPlanPosts).toBe(0);
  const firstScreenImport = planner.getByRole('region', {
    name: 'Have a local plan already?',
  });
  await expect(firstScreenImport).toBeVisible();
  await expect(
    firstScreenImport.getByText('Import Gemini Plan JSON', { exact: true }),
  ).toBeVisible();
  const firstScreenStatus = planner.getByRole('status', {
    name: 'Local Gemini companion status',
  });
  await expect(firstScreenStatus).toContainText('Setup needed');
  await expect(firstScreenStatus).toContainText(
    'Importing a validated plan remains available and does not contact a provider.',
  );
  const firstScreenSteps = planner.getByRole('list', {
    name: 'AI treatment steps',
  });
  await expect(firstScreenSteps.locator('li')).toHaveCount(4);
  await expect(firstScreenSteps).toContainText('1. Describe or teach');
  await expect(firstScreenSteps).toContainText(
    'Choose the change for 2 photos.',
  );
  await expect(firstScreenSteps).toContainText('2. Review the plan');
  await expect(firstScreenSteps).toContainText(
    'Gemini proposes bounded steps; nothing runs yet.',
  );
  await expect(firstScreenSteps).toContainText('3. Test one photo locally');
  await expect(firstScreenSteps).toContainText(
    'You explicitly start one disposable test; the canary is the audit record for it.',
  );
  await expect(firstScreenSteps).toContainText('4. Approve new copies');
  await expect(firstScreenSteps).toContainText(
    'Approval queues local PNG exports; originals remain unchanged.',
  );
  await expectDomOrder(approachGroup, firstScreenImport);
  const initialConnectionCheck = planner.getByRole('button', {
    name: 'Check Connection for Local Gemini companion',
  });
  await initialConnectionCheck.focus();
  await expect(initialConnectionCheck).toBeFocused();
  const firstScreenPlanImport = firstScreenImport.locator('input[type="file"]');
  await firstScreenPlanImport.setInputFiles({
    buffer: Buffer.from('not a plan'),
    mimeType: 'application/json',
    name: 'invalid-first-screen-plan.json',
  });
  const firstScreenImportRecovery = planner
    .getByRole('heading', { name: 'Plan Import Needs Your Review' })
    .locator('..');
  await expect(firstScreenImportRecovery).toBeFocused();
  await expect(firstScreenImportRecovery).toContainText(
    'Importing a local plan file does not contact Gemini or retry planning.',
  );
  await firstScreenImportRecovery
    .getByRole('button', { name: 'Choose Another Plan' })
    .click();
  await expect(firstScreenPlanImport).toBeFocused();
  await expect(planner).toContainText('Show the result you want.');
  await expect(planner).toContainText('No Before/After images are required.');
  await expect(
    planner.getByRole('button', { name: 'Use a Recipe Instead' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('button', { name: 'Full Project Request' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Need a broader plan?' }),
  ).toBeVisible();
  const fullProjectRequest = planner.getByRole('button', {
    name: 'Full Project Request',
  });
  await fullProjectRequest.focus();
  await expect(fullProjectRequest).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    planner.getByRole('heading', { name: 'Full Project Request' }),
  ).toBeVisible();
  await expect(planner).toContainText('Nothing was edited.');
  await expect(planner).toContainText('Setup or import required.');
  await expect(
    planner.getByRole('button', { name: 'Create Planning-Only Plan' }),
  ).toBeDisabled();
  await expect(
    planner.getByRole('button', { name: /Run|Approve|Queue|Jobs/ }),
  ).toHaveCount(0);
  await planner.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();

  // Choosing a route is stable: it never navigates on click or arrow keys.
  // Continue owns the only transition into the composer.
  await planner.getByText('Describe the Outcome', { exact: true }).click();
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();
  await planner.getByRole('button', { name: 'Continue' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Describe the Outcome' }),
  ).toBeVisible();
  await planner.getByRole('button', { name: 'Change Approach' }).click();

  // Native radio arrow navigation changes the selected route only.
  const goalRadio = planner.getByRole('radio', {
    name: 'Describe the Outcome',
  });
  await goalRadio.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('radio', { name: 'Match a Before & After' }),
  ).toBeChecked();
  await planner.getByRole('button', { name: 'Continue' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Match a Before & After' }),
  ).toBeVisible();

  const originalInput = planner.getByLabel('Upload Original');
  const desiredInput = planner.getByLabel('Upload Desired Result');
  await expect(
    planner.getByText('Choose both an Original and a Desired Result image.'),
  ).toHaveCount(0);
  await originalInput.setInputFiles({
    name: 'unsafe-example.png',
    mimeType: 'image/png',
    buffer: OVERSIZED_PNG_HEADER,
  });
  await expect(planner).toContainText(
    'The example image header is invalid or exceeds the safe limit of 16,384 px per side and 64 million pixels.',
  );
  await expect(
    planner.getByRole('img', { name: 'Original example: unsafe-example.png' }),
  ).toHaveCount(0);
  const duplicateExampleBytes = Array.from(ONE_PIXEL_PNG);
  for (const input of [originalInput, desiredInput]) {
    await input.evaluate((element, bytes) => {
      const fileInput = element as HTMLInputElement;
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(bytes)], 'same.png', {
          lastModified: 1,
          type: 'image/png',
        }),
      );
      fileInput.files = transfer.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    }, duplicateExampleBytes);
  }
  await expect(planner).toContainText(
    'Original and Desired Result must be different images.',
  );
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeDisabled();
  // The earlier failed local-plan import remains the primary recovery item.
  // Lower-priority compose guidance must not create a competing "Next Step".
  await expect(planner.getByRole('heading', { name: 'Next Step' })).toHaveCount(
    0,
  );
  await expect(firstScreenImportRecovery).toBeVisible();
  await desiredInput.focus();
  await expect(desiredInput).toBeFocused();
  await originalInput.setInputFiles({
    name: 'before.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG,
  });
  await desiredInput.setInputFiles({
    name: 'after.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG,
  });
  await expect(
    planner.getByRole('img', { name: 'Original example: before.png' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', { name: 'Desired-result example: after.png' }),
  ).toBeVisible();
  await planner
    .locator('#ai-treatment-goal')
    .fill('Match this treatment while preserving natural texture.');
  await expect(planner).toContainText('2 photos selected.');
  await planner.getByRole('button', { name: 'Clear' }).click();
  await expect(planner).toContainText('0 photos selected.');
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeDisabled();
  await planner.getByRole('button', { name: 'All Eligible' }).click();
  await expect(planner).toContainText('2 photos selected.');
  await expect(planner).toContainText(
    'through your local Gemini API key.',
  );
  await expect(planner).toContainText('Provider charges may apply.');
  await expect(planner).toContainText(
    'Original project files and Library history remain on this device; the key is not exposed to browser code.',
  );
  await expect(planner).toContainText(
    'the displayed goal, bounded planning instructions/tool schema',
  );
  await expect(
    planner.getByRole('region', { name: 'Selected planning targets' }),
  ).toBeVisible();
  await expect(planner).toContainText(
    'Subject or composition replacement and selections are not supported.',
  );
  await expect(planner).toContainText('originals remain unchanged');
  await expect(planner).toContainText('Setup or import required');
  await expect(planner).toContainText(
    'This browser build never contains a provider key.',
  );
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeDisabled();

  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  const remoteDataDisclosure = planner.locator(
    '#ai-treatment-remote-data-disclosure',
  );
  await expect(remoteDataDisclosure).toBeVisible();
  await expectDomOrder(remoteDataDisclosure, consent);
  await expect(consent).toHaveAttribute(
    'aria-describedby',
    'ai-treatment-remote-data-disclosure ai-treatment-consent-policy',
  );
  await expect(consent).toHaveAccessibleDescription(
    /unpaid quota.*Google products.*sensitive imagery/i,
  );
  await expect(remoteDataDisclosure).toContainText(
    'On unpaid quota, content may be used to improve Google products',
  );
  await expect(remoteDataDisclosure).toContainText(
    'do not send sensitive imagery',
  );
  await expect(consent).toBeDisabled();
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await expect(
    planner.getByRole('img', {
      name: 'Original example: exact gridded provider preview',
    }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', {
      name: 'Desired result example: exact gridded provider preview',
    }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toBeVisible();
  await expect(planner).toContainText('Displayed goal');
  await expect(planner).toContainText(
    'Match this treatment while preserving natural texture.',
  );
  await expect(planner).toContainText(
    'Provider role: Original example (before)',
  );
  await expect(planner).toContainText(
    'Provider role: Desired result example (desired-after)',
  );
  await expect(planner).toContainText(
    'Provider role: Planning target (target)',
  );
  await expect(planner).toContainText(
    'Reviewing them has not started a new provider request.',
  );
  await expect(planner).toContainText('Sent after consent');
  await expect(planner).toContainText('Not Sent');
  await expect(planner).toContainText('Every other project image.');
  expect(providerPlanPosts).toBe(0);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.name === 'AI Treatment intent journey',
    )?.documents.length,
  ).toBe(initialLibraryDocumentCount);
  await expect(consent).toBeDisabled();
  await originalInput.setInputFiles({
    name: 'before-updated.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG,
  });
  await expect(consent).toBeDisabled();

  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await expect(
    planner.getByRole('img', {
      name: 'Original example: exact gridded provider preview',
    }),
  ).toBeVisible();
  const secondTarget = planner.getByRole('checkbox', {
    name: 'target-two Ready',
  });
  await secondTarget.uncheck();
  await expect(consent).toBeDisabled();
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toBeVisible();
  // This static E2E intentionally has no local companion, so its advertised
  // profile choices are absent. Profile-change consent is unit-covered.

  // Recipe automation remains a deliberate tertiary escape hatch and does not
  // silently grant the AI companion access.
  await planner.getByRole('button', { name: 'Change Approach' }).click();
  await planner.getByRole('button', { name: 'Use a Recipe Instead' }).click();
  await expect(
    planner.getByRole('heading', { name: '1. Sources' }),
  ).toBeVisible();
  await expect(planner.locator('#project-automation-recipe')).toBeVisible();

  await planner.locator('[aria-label="Close project automation"]').click();
  await expect(planner).toBeHidden();
  await expect(trigger).toBeFocused();
  browserErrors.assertClean();
});

test('AI Treatment shows local companion readiness before choosing an approach', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]')
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-first-screen-companion' : null,
        } as unknown as E;
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status'))
        return new Response(
          JSON.stringify({
            model: 'Gemini test route',
            planningProfiles: {
              fast: {
                model: 'gemini-3.5-flash-lite',
                thinkingLevel: 'minimal',
              },
              reasoning: {
                model: 'gemini-3.6-flash',
                thinkingLevel: 'medium',
              },
            },
            provider: 'Gemini',
            ready: true,
          }),
          { headers: { 'Content-Type': 'application/json' }, status: 200 },
        );
      return nativeFetch(input, init);
    };
  });
  await openFreshEditor(page);
  const detail = await openProjectDetail(
    page,
    'AI Treatment first-screen status',
  );
  await dropImagePngsOnto(page, detail, ['first-screen-target.png']);
  const planner = await openAutomation(page, detail);
  const status = planner.getByRole('status', {
    name: 'Local Gemini companion status',
  });
  await expect(status).toContainText('Local Gemini companion ready');
  await expect(status).toContainText(
    'Fast Plan and Detailed Plan are available.',
  );
  await expect(status).toContainText(
    'Planning still waits for exact preview review and one-attempt consent.',
  );
  const recheck = planner.getByRole('button', {
    name: 'Recheck Connection for Local Gemini companion',
  });
  await recheck.focus();
  await expect(recheck).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(status).toContainText('Local Gemini companion ready');
  await expect(
    planner
      .getByRole('region', { name: 'Have a local plan already?' })
      .getByText('Import Gemini Plan JSON', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();
  let planningPosts = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/__gimpshop/local-ai/plan')) planningPosts += 1;
  });
  await planner.getByRole('button', { name: 'Continue' }).click();
  await expect(
    planner.getByRole('group', { name: 'Photos to Process' }),
  ).toBeVisible();
  const nextStep = planner
    .getByRole('heading', { name: 'Next Step' })
    .locator('..');
  await expect(nextStep).toContainText('Describe the outcome you want.');
  await nextStep.getByRole('button', { name: 'Describe Outcome' }).click();
  await expect(planner.locator('#ai-treatment-goal')).toBeFocused();
  expect(planningPosts).toBe(0);
  await planner.locator('#ai-treatment-goal').fill('Reduce haze.');
  await expect(nextStep).toContainText(
    'Review the exact low-resolution preview before consent.',
  );
  await nextStep.getByRole('button', { name: 'Review Exact Preview' }).click();
  await expect(planner.locator('#ai-treatment-exact-preview')).toBeFocused();
  expect(planningPosts).toBe(0);
  await expect(
    planner.getByRole('group', { name: 'Test Photo' }),
  ).toContainText(
    'Its exact saved low-resolution preview can be separately reviewed and consented to for Gemini planning; you can test its full source locally later.',
  );
  const planningQuality = planner.locator('details').first();
  await expect(planningQuality).not.toHaveAttribute('open', '');
  const planningQualitySummary = planningQuality.locator('summary');
  await planningQualitySummary.focus();
  await expect(planningQualitySummary).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(planningQuality).toHaveAttribute('open', '');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  await expect(planner.locator('#ai-treatment-consent-policy')).toContainText(
    `One Fast planning attempt can make up to ${FAST_ROUTE.maxRounds.toString()} provider requests.`,
  );
  await consent.check();
  await expect(consent).toBeChecked();
  await planner.getByRole('radio', { name: /Detailed Plan/ }).check();
  const detailedConsent = planner.getByRole('checkbox', {
    name: DETAILED_AI_TREATMENT_CONSENT_LABEL,
  });
  await expect(detailedConsent).not.toBeChecked();
  await expect(planner.locator('#ai-treatment-consent-policy')).toContainText(
    `One Detailed planning attempt can make up to ${DETAILED_ROUTE.maxRounds.toString()} provider requests.`,
  );
  await expect(planningQualitySummary).toHaveText(
    'Planning Quality · Detailed · Better for Subtle Matching',
  );
  expect(planningPosts).toBe(0);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  browserErrors.assertClean();
});

test('AI Treatment names a reachable companion with no usable planning route', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]')
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-malformed-route' : null,
        } as unknown as E;
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status'))
        return new Response(
          JSON.stringify({
            model: 'Gemini test route',
            planningProfiles: {},
            provider: 'Gemini',
            ready: true,
          }),
          { headers: { 'Content-Type': 'application/json' }, status: 200 },
        );
      return nativeFetch(input, init);
    };
  });
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'AI Treatment malformed route');
  await dropImagePngsOnto(page, detail, ['route-target.png']);
  const planner = await openAutomation(page, detail);
  const status = planner.getByRole('status', {
    name: 'Local Gemini companion status',
  });
  await expect(status).toContainText('Planning Routes Unavailable');
  await expect(status).toContainText(
    'The local companion is reachable, but it did not provide a usable Planning Quality.',
  );
  await expect(status).not.toContainText('Local Gemini companion ready');
});

test('AI Treatment uses project teaching roles without rolling those images into the canary or batch', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]')
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-local-companion' : null,
        } as unknown as E;
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status'))
        return new Response(
          JSON.stringify({
            model: 'Gemini test route',
            planningProfiles: {
              fast: {
                model: 'gemini-3.5-flash-lite',
                thinkingLevel: 'minimal',
              },
            },
            provider: 'Gemini',
            ready: true,
          }),
          { headers: { 'Content-Type': 'application/json' }, status: 200 },
        );
      return nativeFetch(input, init);
    };
  });
  await openFreshEditor(page);
  const detail = await openProjectDetail(
    page,
    'AI Treatment project teaching roles',
  );
  await dropImagePngsOnto(page, detail, [
    'teach-original.png',
    'teach-desired.png',
    'rollout-one.png',
    'rollout-two.png',
  ]);
  const planner = await openAutomation(page, detail);
  await planner.getByText('Match a Before & After', { exact: true }).click();
  await planner.getByRole('button', { name: 'Continue' }).click();

  const originalProject = planner.getByRole('combobox', {
    name: 'Choose Original from This Project',
  });
  const desiredProject = planner.getByRole('combobox', {
    name: 'Choose Desired Result from This Project',
  });
  await originalProject.focus();
  await expect(originalProject).toBeFocused();
  await originalProject.selectOption({ index: 1 });
  await expect(originalProject).toHaveValue(/.+/);
  await desiredProject.focus();
  await expect(desiredProject).toBeFocused();
  await desiredProject.selectOption({ index: 2 });
  await expect(desiredProject).toHaveValue(/.+/);
  await expect(planner).toContainText(
    '2 project teaching images · 2 photos to process · Teaching images will not be changed.',
  );
  await expect(
    planner.getByRole('img', {
      name: 'Original project teaching image: teach-original',
    }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', {
      name: 'Desired result project teaching image: teach-desired',
    }),
  ).toBeVisible();
  await expect(
    planner.getByRole('radio', { name: /teach-original/ }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('radio', { name: /teach-desired/ }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('radio', { name: /rollout-one/ }),
  ).toBeVisible();
  await expect(
    planner.getByRole('radio', { name: /rollout-two/ }),
  ).toBeVisible();

  const preflight = planner.getByRole('region', {
    name: 'Gemini Request Preflight',
  });
  await expect(preflight).toContainText(
    `Fast route · ${FAST_ROUTE.model} · ${FAST_ROUTE.thinkingLevel} thinking · up to ${FAST_ROUTE.maxRounds.toString()} provider rounds · ${FAST_ROUTE.maxOutputTokens.toLocaleString('en-US')} output-token cap per round.`,
  );
  await expect(preflight).toContainText(
    'Review needed: 0 of 3 exact preview roles ready.',
  );
  await expect(preflight).toContainText(
    'Planning Preview: “rollout-one” (local title not sent). Google receives its reviewed gridded preview only as target. 2 local render/export attempts after approval.',
  );
  await expect(preflight).toContainText(
    'A disposable local canary is available only after plan review and an explicit local action; it makes no provider request.',
  );
  await expect(preflight).toContainText(
    'Preview consent required. Exact previews remain local until a consented provider request starts. Local Gemini companion ready.',
  );
  await expect(preflight).toContainText(
    'After consent, Google receives the displayed goal, reviewed gridded previews, and bounded planning instructions/tool schema only—never other rollout images or per-target Gemini calls.',
  );
  await preflight
    .getByRole('button', { name: 'Review Exact Previews' })
    .click();
  await expect(planner.locator('#ai-treatment-exact-preview')).toBeFocused();

  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await expect(
    planner.getByRole('img', {
      name: 'Original example: exact gridded provider preview',
    }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', {
      name: 'Desired result example: exact gridded provider preview',
    }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toBeVisible();
  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  await consent.check();
  await expect(consent).toBeChecked();
  await expect(preflight).toContainText(
    '3 of 3 exact preview roles ready: Original example (before), Desired result example (desired-after), Planning target (target).',
  );
  await expect(preflight).toContainText(
    'Preview consent confirmed. Exact previews remain local until a consented provider request starts. Local Gemini companion ready.',
  );
  await originalProject.selectOption({ index: 3 });
  await expect(consent).not.toBeChecked();
  await expect(planner).toContainText(
    'Review and confirm the updated provider consent.',
  );
  await expect(planner).toContainText(
    '2 project teaching images · 2 photos to process · Teaching images will not be changed.',
  );
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await expect(
    planner.getByRole('img', { name: /exact gridded provider preview/ }),
  ).toHaveCount(3);
  await consent.check();
  // The route below intentionally returns HTTP 422 to exercise the capability-gap
  // response. Assert the page was clean before that expected browser network error.
  browserErrors.assertClean();
  let outbound: { selectedProjectRefIds?: unknown } | null = null;
  await page.route('**/__gimpshop/local-ai/plan', async (route) => {
    outbound = route.request().postDataJSON() as {
      selectedProjectRefIds?: unknown;
    };
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ code: 'capability-gap', ready: true }),
      status: 422,
    });
  });
  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();
  const capabilityGap = planner
    .getByRole('heading', { name: 'Use a Compatible Treatment' })
    .locator('..');
  await expect(capabilityGap).toBeVisible();
  await expect(
    capabilityGap.getByRole('button', { name: 'Revise Goal' }),
  ).toHaveClass(/bg-primary/);
  await expect(
    capabilityGap.getByRole('button', { name: 'Mark Regions Locally' }),
  ).toHaveCount(0);
  await expect(
    capabilityGap.getByRole('button', {
      name: 'Use a Whole-Image Recipe Instead',
    }),
  ).toBeVisible();
  await expect(
    capabilityGap.getByRole('button', { name: 'Try Detailed Plan' }),
  ).toHaveCount(0);
  expect((outbound as { selectedProjectRefIds?: unknown } | null)?.selectedProjectRefIds).toHaveLength(2);
  expect((outbound as { selectedProjectRefIds?: unknown } | null)?.selectedProjectRefIds).not.toContain(
    await originalProject.inputValue(),
  );
  expect((outbound as { selectedProjectRefIds?: unknown } | null)?.selectedProjectRefIds).not.toContain(
    await desiredProject.inputValue(),
  );
});

test('AI Treatment routes a strict regional goal to local marking after a provider capability gap', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]')
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-regional-gap' : null,
        } as unknown as E;
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status'))
        return new Response(
          JSON.stringify({
            model: 'Gemini test route',
            planningProfiles: {
              fast: {
                model: 'gemini-3.5-flash-lite',
                thinkingLevel: 'minimal',
              },
            },
            provider: 'Gemini',
            ready: true,
          }),
          { headers: { 'Content-Type': 'application/json' }, status: 200 },
        );
      return nativeFetch(input, init);
    };
  });
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'AI Treatment regional gap');
  await dropImagePngsOnto(page, detail, ['regional-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Continue' }).click();
  await planner.locator('#ai-treatment-goal').fill('Blur faces.');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  await consent.check();
  browserErrors.assertClean();
  await page.route('**/__gimpshop/local-ai/plan', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ code: 'capability-gap', ready: true }),
      status: 422,
    });
  });
  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();

  const regionalGap = planner
    .getByRole('heading', { name: 'Choose a Regional Treatment' })
    .locator('..');
  await expect(regionalGap).toBeVisible();
  await expect(
    regionalGap.getByRole('button', { name: 'Mark Regions Locally' }),
  ).toHaveClass(/bg-primary/);
  await expect(
    regionalGap.getByRole('button', { name: 'Revise Goal' }),
  ).not.toHaveClass(/bg-primary/);
  await expect(
    regionalGap.getByRole('button', { name: 'Try Detailed Plan' }),
  ).toHaveCount(0);
  await expect(regionalGap).toContainText(
    'Low-resolution planning-grid coordinates are planning-only, not authoritative for a local region.',
  );
});

test('AI Treatment labels a selected legacy ref without a thumbnail and lets a previewable target replace it', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  // Seed the valid pre-thumbnail Library shape. These metadata-only snapshot
  // refs deliberately have no tile bytes: the workspace must not materialize
  // them to recover a planning preview.
  const projectId = 'e2e-ai-treatment-legacy-preview';
  await page.evaluate(
    async ({ id, now }) => {
      // This helper SEEDS rows, so unlike the read-only counters it cannot just
      // open version-less and hope the store exists: a version-less open on a
      // fresh origin creates an empty v1 database with no stores at all. Open
      // whatever version is current, and if `projects` is missing, step the
      // version once and create it. That keeps the fixture correct across
      // schema bumps without pinning a number (ADR 0046 added a third store and
      // broke the pinned form).
      const openLibrary = () => new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('gimpshop-library');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      let database = await openLibrary();
      if (!database.objectStoreNames.contains('projects')) {
        const nextVersion = database.version + 1;
        database.close();
        database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('gimpshop-library', nextVersion);
          request.onerror = () => reject(request.error);
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains('projects')) {
              request.result.createObjectStore('projects', { keyPath: 'id' });
            }
          };
          request.onsuccess = () => resolve(request.result);
        });
      }
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction('projects', 'readwrite');
          const store = transaction.objectStore('projects');
          store.put({
            id,
            name: 'AI Treatment legacy preview state',
            createdAt: now,
            updatedAt: now,
            documents: [
              {
                id: 'legacy-target',
                title: 'legacy-target.png',
                width: 16,
                height: 16,
                layerCount: 1,
                thumbnail: null,
                source: {
                  kind: 'snapshot',
                  tileDocumentId: 'e2e-legacy-preview-tile',
                },
                addedAt: now,
              },
              {
                id: 'previewable-target',
                title: 'previewable-target.png',
                width: 16,
                height: 16,
                layerCount: 1,
                thumbnail:
                  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                source: {
                  kind: 'snapshot',
                  tileDocumentId: 'e2e-previewable-preview-tile',
                },
                addedAt: now + 1,
              },
            ],
          });
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });
      } finally {
        database.close();
      }
    },
    { id: projectId, now: Date.now() },
  );
  await page.reload();

  await page.locator('[data-hub-nav="projects"]').click();
  const reopenedDetail = page.locator(`[data-project-detail="${projectId}"]`);
  await page.locator(`[data-project-card="${projectId}"]`).click();
  await expect(reopenedDetail).toBeVisible();
  const planner = await openAutomation(page, reopenedDetail);
  await planner.getByRole('button', { name: 'Continue' }).click();

  await expect(planner).toContainText('2 photos selected.');
  await expect(
    planner.getByRole('radio', { name: /legacy-target\.png/ }),
  ).toBeChecked();
  await planner
    .getByRole('checkbox', { name: /previewable-target\.png Ready/ })
    .uncheck();
  await expect(planner).toContainText('Preview unavailable');
  await expect(planner).toContainText(
    'This selected target has no local planning preview. Choose another planning target, or open and re-add this document to create one locally. Nothing has been sent to Gemini.',
  );
  const returnToProject = planner.getByRole('button', {
    name: 'Return to Project',
  });
  await expect(returnToProject).toBeVisible();
  await planner.locator('#ai-treatment-goal').fill('Reduce haze.');
  const noPreviewNextStep = planner
    .getByRole('heading', { name: 'Next Step' })
    .locator('..');
  await noPreviewNextStep
    .getByRole('button', { name: 'Review Photos' })
    .click();
  await expect(returnToProject).toBeFocused();
  await planner
    .getByRole('checkbox', { name: /previewable-target\.png Ready/ })
    .check();
  const showPreview = planner.getByRole('button', {
    name: 'Show What Gemini Sees',
  });
  await expect(showPreview).toBeDisabled();

  await planner.getByRole('radio', { name: /previewable-target\.png/ }).check();
  await expect(
    planner.getByRole('radio', { name: /previewable-target\.png/ }),
  ).toBeChecked();
  await expect(showPreview).toBeEnabled();
  await showPreview.click();
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toBeVisible();
  await planner
    .getByRole('checkbox', { name: /previewable-target\.png Ready/ })
    .uncheck();
  const returnToProjectAction = planner.getByRole('button', {
    name: 'Return to Project',
  });
  await expect(returnToProjectAction).toBeVisible();
  await returnToProjectAction.click();
  await expect(planner).toBeHidden();
  await expect(reopenedDetail).toBeVisible();
  browserErrors.assertClean();
});

test('AI Treatment renders a local-only receipt for a confirmed pre-dispatch rejection', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-local-companion' : null,
        } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status')) {
        return new Response(
          JSON.stringify({
            model: 'Gemini test route',
            planningProfiles: {
              fast: {
                model: 'gemini-3.5-flash-lite',
                thinkingLevel: 'minimal',
              },
              reasoning: { model: 'gemini-3.6-flash', thinkingLevel: 'medium' },
            },
            provider: 'Gemini',
            ready: true,
          }),
          { headers: { 'Content-Type': 'application/json' }, status: 200 },
        );
      }
      if (url.endsWith('/__gimpshop/local-ai/plan')) {
        return new Response(
          JSON.stringify({
            code: 'busy',
            providerDispatch: 'not-started',
            ready: true,
          }),
          {
            headers: { 'Content-Type': 'application/json' },
            status: 422,
          },
        );
      }
      return nativeFetch(input, init);
    };
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'AI Treatment transfer receipt');
  await dropImagePngsOnto(page, detail, ['transfer-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Continue' }).click();
  await planner
    .locator('#ai-treatment-goal')
    .fill('Replace the subject with a different object.');
  await expect(planner).toContainText('Ready: Gemini');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  await consent.check();
  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();

  await expect(
    planner.getByRole('heading', { name: 'Describe the Outcome' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(planner).toContainText(
    'These exact bytes are prepared only in memory. Reviewing them has not started a new provider request.',
  );
  await expect(planner).toContainText('This attempt did not contact Gemini.');
  await expect(
    planner.getByRole('heading', { name: 'Planning Needs Your Review' }),
  ).toBeVisible();
  browserErrors.assertClean();
});

test('AI Treatment blocks consent and provider dispatch while a companion recheck is pending', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    let companionReady = false;
    let deferStatus = false;
    let planCalls = 0;
    let releaseStatus: (() => void) | null = null;

    Object.defineProperties(window, {
      __aiTreatmentDeferCompanionStatus: {
        configurable: true,
        get: () => deferStatus,
        set: (value: unknown) => {
          deferStatus = value === true;
        },
      },
      __aiTreatmentCompanionReady: {
        configurable: true,
        get: () => companionReady,
        set: (value: unknown) => {
          companionReady = value === true;
        },
      },
      __aiTreatmentPlanCalls: { configurable: true, get: () => planCalls },
      __releaseAiTreatmentCompanionStatus: {
        configurable: true,
        get: () => releaseStatus,
      },
    });
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-local-companion' : null,
        } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status')) {
        if (!companionReady) {
          return new Response(JSON.stringify({ ready: false }), {
            headers: { 'Content-Type': 'application/json' },
            status: 200,
          });
        }
        const connected = () =>
          new Response(
            JSON.stringify({
              model: 'Gemini test route',
              planningProfiles: {
                fast: {
                  model: 'gemini-3.5-flash-lite',
                  thinkingLevel: 'minimal',
                },
              },
              provider: 'Gemini',
              ready: true,
            }),
            { headers: { 'Content-Type': 'application/json' }, status: 200 },
          );
        if (deferStatus) {
          return await new Promise<Response>((resolve) => {
            releaseStatus = () => resolve(connected());
          });
        }
        return connected();
      }
      if (url.endsWith('/__gimpshop/local-ai/plan')) {
        planCalls += 1;
        return new Response(JSON.stringify({ ready: false }), {
          headers: { 'Content-Type': 'application/json' },
          status: 409,
        });
      }
      return nativeFetch(input, init);
    };
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(
    page,
    'AI Treatment pending connection check',
  );
  await dropImagePngsOnto(page, detail, ['pending-check-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Continue' }).click();
  await planner
    .locator('#ai-treatment-goal')
    .fill('Keep the product texture while reducing haze.');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  await page.evaluate(() => {
    (
      window as Window & { __aiTreatmentCompanionReady?: boolean }
    ).__aiTreatmentCompanionReady = true;
  });
  await planner
    .getByRole('button', { name: 'Check Connection', exact: true })
    .click();
  await expect(planner).toContainText('Ready: Gemini');
  await expect(consent).toBeEnabled();
  await consent.check();

  await page.evaluate(() => {
    (
      window as Window & { __aiTreatmentDeferCompanionStatus?: boolean }
    ).__aiTreatmentDeferCompanionStatus = true;
  });
  await planner.getByRole('button', { name: 'Recheck Connection' }).click();

  const send = planner.getByRole('button', {
    name: 'Send to Gemini & Review Plan',
  });
  await expect(planner).toContainText('Checking connection');
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();

  // A caller can alter the disabled DOM property, but cannot bypass the
  // handler's independent current-state guard while this check is pending.
  await page.evaluate(() => {
    const sendButton = [...document.querySelectorAll('button')].find(
      (candidate) =>
        candidate.textContent?.includes('Send to Gemini & Review Plan'),
    );
    if (!(sendButton instanceof HTMLButtonElement))
      throw new Error('Expected the provider-send button.');
    if (!sendButton.disabled)
      throw new Error('Expected provider send to be disabled.');
    sendButton.disabled = false;
    sendButton.click();
    sendButton.disabled = true;
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __aiTreatmentPlanCalls?: number })
            .__aiTreatmentPlanCalls,
      ),
    )
    .toBe(0);

  await page.evaluate(() => {
    (
      window as Window & {
        __releaseAiTreatmentCompanionStatus?: (() => void) | null;
      }
    ).__releaseAiTreatmentCompanionStatus?.();
  });
  await expect(planner).toContainText('Connected');
  await expect(consent).toBeEnabled();
  browserErrors.assertClean();
});

test('AI Treatment rechecks a recovered companion without losing reviewed inputs, and shows bounded planning activity', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    let companionReady = false;
    let planCalls = 0;
    const releaseLatePlans: (() => void)[] = [];
    Object.defineProperties(window, {
      __aiTreatmentCompanionReady: {
        configurable: true,
        get: () => companionReady,
        set: (value: unknown) => {
          companionReady = value === true;
        },
      },
      __aiTreatmentPlanCalls: { configurable: true, get: () => planCalls },
      __releaseLateAiTreatmentPlans: {
        configurable: true,
        get: () => () => {
          const pending = releaseLatePlans.splice(0);
          pending.forEach((release) => release());
        },
      },
    });
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-local-companion' : null,
        } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status')) {
        return new Response(
          JSON.stringify(
            companionReady
              ? {
                  model: 'Gemini test route',
                  planningProfiles: {
                    fast: {
                      model: 'gemini-3.5-flash-lite',
                      thinkingLevel: 'minimal',
                    },
                  },
                  provider: 'Gemini',
                  ready: true,
                }
              : { ready: false },
          ),
          { headers: { 'Content-Type': 'application/json' }, status: 200 },
        );
      }
      if (url.endsWith('/__gimpshop/local-ai/plan')) {
        planCalls += 1;
        return await new Promise<Response>((resolve) => {
          releaseLatePlans.push(() =>
            resolve(
              new Response(
                JSON.stringify({ code: 'cancelled', ready: false }),
                {
                  headers: { 'Content-Type': 'application/json' },
                  status: 409,
                },
              ),
            ),
          );
        });
      }
      return nativeFetch(input, init);
    };
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(
    page,
    'AI Treatment connection recovery',
  );
  await dropImagePngsOnto(page, detail, ['recover-one.png', 'recover-two.png']);
  const recoveryProject = (await libraryApi(page).listProjects()).find(
    (project) => project.name === 'AI Treatment connection recovery',
  );
  expect(recoveryProject).toBeDefined();
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Continue' }).click();
  const goal = planner.locator('#ai-treatment-goal');
  await goal.fill('Keep the product texture while reducing haze.');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toBeVisible();
  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  await expect(consent).toBeDisabled();
  await expect(planner).toContainText('Connection unavailable');
  await page.evaluate(() => {
    (
      window as Window & { __aiTreatmentCompanionReady?: boolean }
    ).__aiTreatmentCompanionReady = true;
  });
  await planner
    .getByRole('button', { name: 'Check Connection', exact: true })
    .click();
  await expect(planner).toContainText('Connected');
  await expect(planner).toContainText('Ready: Gemini');
  await expect(consent).toBeEnabled();
  await consent.check();
  await expect(goal).toHaveValue(
    'Keep the product texture while reducing haze.',
  );
  await expect(planner).toContainText('2 photos selected.');
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toBeVisible();
  await expect(consent).toBeChecked();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __aiTreatmentPlanCalls?: number })
            .__aiTreatmentPlanCalls,
      ),
    )
    .toBe(0);

  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();
  await expect(
    planner.getByText(
      'Gemini planning · Starting · Preparing reviewed previews',
      { exact: false },
    ),
  ).toBeVisible();
  const activity = planner
    .locator('details')
    .filter({ hasText: 'Model Activity' });
  await expect(activity).toHaveAttribute('open', '');
  await expect(planner).not.toContainText('provider-private-response');
  await activity.locator('summary').click();
  await expect(activity).not.toHaveAttribute('open', '');
  await page.waitForTimeout(50);
  await expect(activity).not.toHaveAttribute('open', '');
  const headerClose = planner.locator(
    '[aria-label="Close project automation"]',
  );
  const footerClose = planner.getByRole('button', {
    exact: true,
    name: 'Close',
  });
  await expect(headerClose).toBeDisabled();
  await expect(footerClose).toBeDisabled();
  await expect(planner).toContainText(
    'Planning is active. Use the visible cancel action before leaving; content already sent cannot be retracted.',
  );
  await page.keyboard.press('Escape');
  await expect(planner).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(planner).toBeVisible();
  await libraryApi(page).updateProjectMetadata(recoveryProject!.id, {
    notes: 'Metadata-only planning supersession.',
  });
  await expect(
    planner.getByRole('heading', { name: 'Planning Canceled' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('button', { name: 'Cancel Planning' }),
  ).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(planner).toContainText(
    'The prior request was sent or may have been sent. Confirm again before another provider attempt.',
  );
  await expect(planner).toContainText(
    'These exact bytes were sent or may have been sent during the prior planning attempt.',
  );
  await consent.check();
  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();
  await expect(
    planner.getByRole('button', { name: 'Cancel Planning' }),
  ).toBeVisible();
  await planner.getByRole('button', { name: 'Cancel Planning' }).click();
  await expect(activity).toHaveAttribute('open', '');
  await expect(headerClose).toBeEnabled();
  await expect(footerClose).toBeEnabled();
  await expect(consent).not.toBeChecked();
  const recovery = planner
    .getByRole('heading', { name: 'Planning Canceled' })
    .locator('..');
  await expect(recovery).toBeFocused();
  await expect(recovery).toContainText('Planning Canceled');
  await expect(planner).toContainText('Local AI planning was canceled.');
  await expect(planner).toContainText(
    'The request was sent or may have been sent and cannot be retracted.',
  );
  await expect(planner).toContainText('No automatic retry will run.');
  await expect(planner).toContainText(
    'These exact bytes were sent or may have been sent during the prior planning attempt.',
  );
  await expect(recovery).toContainText(
    'None contacts Gemini or automatically retries planning.',
  );
  await expect(
    planner.getByRole('button', { name: 'Recheck Connection' }),
  ).toHaveCount(1);
  await expect(
    planner.getByText('Import Gemini Plan JSON', { exact: true }),
  ).toHaveCount(1);
  const activitySummary = activity.locator('summary');
  await activitySummary.click();
  await expect(activity).not.toHaveAttribute('open', '');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __aiTreatmentPlanCalls?: number })
            .__aiTreatmentPlanCalls,
      ),
    )
    .toBe(2);
  await page.evaluate(() => {
    (
      window as Window & { __releaseLateAiTreatmentPlans?: (() => void) | null }
    ).__releaseLateAiTreatmentPlans?.();
  });
  await page.waitForTimeout(100);
  await expect(activity).not.toHaveAttribute('open', '');
  await expect(activitySummary).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __aiTreatmentPlanCalls?: number })
            .__aiTreatmentPlanCalls,
      ),
    )
    .toBe(2);
  await expect(
    planner.getByRole('button', { name: 'Cancel Planning' }),
  ).toHaveCount(0);
  await expect(planner).toContainText('Local AI planning was canceled.');
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeDisabled();
  await consent.check();
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeEnabled();
  const planImportInput = planner
    .locator('label')
    .filter({ hasText: 'Import Gemini Plan JSON' })
    .locator('input[type="file"]');
  await planImportInput.setInputFiles({
    buffer: Buffer.from('not a plan'),
    mimeType: 'application/json',
    name: 'invalid-plan.json',
  });
  const importRecovery = planner
    .getByRole('heading', { name: 'Plan Import Needs Your Review' })
    .locator('..');
  await expect(importRecovery).toBeFocused();
  await expect(importRecovery).toContainText(
    'The Gemini plan could not be imported for this project.',
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __aiTreatmentPlanCalls?: number })
            .__aiTreatmentPlanCalls,
      ),
    )
    .toBe(2);
  browserErrors.assertClean();
});

test('AI Treatment consumes provider consent after one successful planning attempt', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    type ReceiptWindow = Window & {
      __holdPlanningReceiptCopy?: boolean;
      __planningReceiptClipboard?: string;
      __releasePlanningReceiptCopy?: () => void;
    };
    const receiptWindow = window as ReceiptWindow;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: async () => receiptWindow.__planningReceiptClipboard ?? '',
        writeText: async (text: string) => {
          if (receiptWindow.__holdPlanningReceiptCopy) {
            await new Promise<void>((resolve) => {
              receiptWindow.__releasePlanningReceiptCopy = resolve;
            });
          }
          receiptWindow.__planningReceiptClipboard = text;
        },
      },
    });
    const nativeFetch = window.fetch.bind(window);
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-local-companion' : null,
        } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/__gimpshop/local-ai/status')) {
        return new Response(
          JSON.stringify({
            model: 'Gemini test route',
            planningProfiles: {
              fast: {
                model: 'gemini-3.5-flash-lite',
                thinkingLevel: 'minimal',
              },
              reasoning: { model: 'gemini-3.6-flash', thinkingLevel: 'medium' },
            },
            provider: 'Gemini',
            ready: true,
          }),
          { headers: { 'Content-Type': 'application/json' }, status: 200 },
        );
      }
      return nativeFetch(input, init);
    };
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'AI Treatment one-shot consent');
  await dropImagePngsOnto(page, detail, ['one-shot-target.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);
  const projects = await libraryApi(page).listProjects();
  const project = projects.find(
    (candidate) => candidate.name === 'AI Treatment one-shot consent',
  );
  const target = project?.documents[0];
  expect(project).not.toBeUndefined();
  expect(target).not.toBeUndefined();
  if (!project || !target) return;
  const { canaryPlanJson, planJson } = await page.evaluate(
    async ({ documentRefId, projectId, projectUpdatedAt }) => {
      const planModule = await import('/src/lib/automation/project/aiTreatmentPlan.ts');
      const recipe = {
        description: 'Apply a safe whole-image cleanup and export a new PNG.',
        id: 'e2e-successful-companion-plan',
        loop: 'product-cleanup' as const,
        name: 'Successful Companion Plan',
        steps: [
          { type: 'resize-canvas' as const, width: 1200, height: 900 },
          { type: 'apply-photo-action' as const, action: 'denoise' as const },
          {
            type: 'export' as const,
            export: { fileSuffix: 'ai-treatment', format: 'png' as const },
          },
        ],
        tags: ['ai-treatment', 'e2e'],
      };
      const canaryRecipe = {
        ...recipe,
        id: 'e2e-successful-companion-canary-plan',
        name: 'Successful Companion Canary Plan',
        steps: [...recipe.steps],
      };
      const planJson = planModule.serializeAiTreatmentPlanArtifact(
        planModule.createAiTreatmentPlanArtifact({
          goal: 'Apply a natural whole-image cleanup.',
          modelLabel: 'gemini-3.5-flash-lite',
          projectId,
          projectUpdatedAt,
          providerLabel: 'Gemini',
          recipeSnapshot: recipe,
          selectedProjectRefIds: [documentRefId],
          toolCallSummaries: [
            {
              command: 'run-recipe-json',
              stepCount: recipe.steps.length,
              tool: 'gimpshop.apply_recipe',
            },
          ],
        }),
      );
      const canaryPlanJson = planModule.serializeAiTreatmentPlanArtifact(
        planModule.createAiTreatmentPlanArtifact({
          goal: 'Apply a natural whole-image cleanup.',
          modelLabel: 'gemini-3.5-flash-lite',
          projectId,
          projectUpdatedAt,
          providerLabel: 'Gemini',
          recipeSnapshot: canaryRecipe,
          selectedProjectRefIds: [documentRefId],
          toolCallSummaries: [
            {
              command: 'run-recipe-json',
              stepCount: canaryRecipe.steps.length,
              tool: 'gimpshop.apply_recipe',
            },
          ],
        }),
      );
      return { canaryPlanJson, planJson };
    },
    {
      documentRefId: target.id,
      projectId: project.id,
      projectUpdatedAt: project.updatedAt,
    },
  );
  let planningPosts = 0;
  let downloadCount = 0;
  page.on('download', () => {
    downloadCount += 1;
  });
  await page.route('**/__gimpshop/local-ai/plan', async (route) => {
    planningPosts += 1;
    const responsePlanJson = planningPosts === 1 ? planJson : canaryPlanJson;
    await route.fulfill({
      contentType: 'application/x-ndjson',
      body: `${JSON.stringify({ type: 'activity', activity: { stage: 'plan-validated', round: 1, maxRounds: 3 } })}\n${JSON.stringify({ type: 'plan', plan: JSON.parse(responsePlanJson) })}\n`,
      status: 200,
    });
  });
  await openProjectPhotoDetails(page, detail.locator('[data-project-doc-tile]').first());
  await detail.locator('[data-project-doc-open]').first().click();
  await page.getByRole('button', { name: 'Open the Project Hub' }).click();
  const reopenedDetail = detail;
  await expect(reopenedDetail).toBeVisible();
  const planner = await openAutomation(page, reopenedDetail);
  await planner.getByRole('button', { name: 'Continue' }).click();
  await planner
    .locator('#ai-treatment-goal')
    .fill('Apply a natural whole-image cleanup.');
  await expect(planner).toContainText('Ready: Gemini');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const goal = planner.locator('#ai-treatment-goal');
  const originalGoal = await goal.inputValue();
  const representativeTarget = planner.locator(
    'input[name="ai-treatment-representative-target"]:checked',
  );
  const originalRepresentativeTarget = await representativeTarget.inputValue();
  const exactPreviewImages = planner.locator(
    '#ai-treatment-exact-preview img[alt$=": exact gridded provider preview"]',
  );
  // The gridded preview is painted asynchronously after "Show What Gemini Sees";
  // `evaluateAll` does not wait, so gate on the first image before reading the set.
  await expect(exactPreviewImages.first()).toBeVisible();
  const originalPreviewImages = await exactPreviewImages.evaluateAll((images) =>
    images.map((image) => ({
      alt: image.getAttribute('alt'),
      src: image.getAttribute('src'),
    })),
  );
  expect(originalPreviewImages.length).toBeGreaterThan(0);
  const consent = planner.getByRole('checkbox', {
    name: AI_TREATMENT_CONSENT_LABEL,
  });
  await consent.check();
  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible({ timeout: 45_000 });
  const firstPlanReadyHeading = planner.getByRole('heading', {
    name: 'Treatment Plan Ready',
  });
  await expect(firstPlanReadyHeading).toBeFocused();
  await expect(planner).toContainText(
    'Review the complete treatment steps above. Running one disposable canary is a separate local action; it does not contact Gemini, approve the plan, or queue the rollout.',
  );
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(1);
  const firstGenerateCanary = planner.getByRole('button', {
    name: 'Run 1 Disposable Local Canary',
  });
  const completeTreatmentSteps = planner.getByRole('heading', {
    name: 'Complete Treatment Steps',
    exact: true,
  });
  const reviewDecision = planner.getByRole('heading', {
    name: 'Review Decision',
    exact: true,
  });
  await expect(completeTreatmentSteps).toBeVisible();
  await expect(reviewDecision).toBeVisible();
  await expectDomOrder(completeTreatmentSteps, reviewDecision);
  await expectDomOrder(reviewDecision, firstGenerateCanary);
  const reviseRequest = planner.getByRole('button', {
    name: 'Revise Request',
    exact: true,
  });
  await expect(reviewDecision).toBeVisible();
  await expect(reviseRequest).toBeVisible();
  await expect(reviseRequest).toHaveCSS('min-height', '44px');
  await expect(firstGenerateCanary).toHaveCSS('min-height', '44px');
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await reviseRequest.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expectViewportReachableControl(page, reviseRequest);
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });

  expect(planningPosts).toBe(1);

  await reviseRequest.click();
  await expect(
    planner.getByRole('heading', { name: 'Describe the Outcome' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Describe the Outcome' }),
  ).not.toBeFocused();
  await expect(goal).toBeFocused();
  await expect
    .poll(() =>
      goal.evaluate((element) => ({
        end: (element as HTMLTextAreaElement).selectionEnd,
        start: (element as HTMLTextAreaElement).selectionStart,
        valueLength: (element as HTMLTextAreaElement).value.length,
      })),
    )
    .toEqual({
      end: originalGoal.length,
      start: originalGoal.length,
      valueLength: originalGoal.length,
    });
  await expect(goal).toHaveValue(originalGoal);
  await expect(representativeTarget).toHaveValue(originalRepresentativeTarget);
  await expect(
    planner.getByRole('heading', { name: 'Review Decision' }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeDisabled();
  await expect(consent).not.toBeChecked();
  await expect(
    planner.getByRole('status').filter({
      hasText:
        'Draft restored. Update the request, then review the exact previews and confirm fresh consent before sending again.',
    }),
  ).toBeVisible();
  await expect(planner).toContainText(
    'Revise Request stayed local. It sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs.',
  );
  const previousAttemptActivity = planner.getByText(
    'Previous Attempt Activity',
    { exact: true },
  );
  await expect(previousAttemptActivity).toBeVisible();
  const previousAttemptDetails = previousAttemptActivity.locator(
    'xpath=ancestor::details[1]',
  );
  await expect(previousAttemptDetails).not.toHaveAttribute('open', '');
  await expect(previousAttemptDetails).toContainText(
    'This plan was discarded. Nothing ran locally.',
  );
  await expect(exactPreviewImages).toHaveCount(originalPreviewImages.length);
  const revisedPreviewImages = await exactPreviewImages.evaluateAll((images) =>
    images.map((image) => ({
      alt: image.getAttribute('alt'),
      src: image.getAttribute('src'),
    })),
  );
  expect(revisedPreviewImages).toEqual(originalPreviewImages);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(1);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(planningPosts).toBe(1);

  await consent.check();
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeEnabled();
  const requestBuildingBlocks = planner
    .getByRole('heading', {
      name: 'Cleanup Request Starters',
      exact: true,
    })
    .locator('xpath=ancestor::section[1]');
  await expect(requestBuildingBlocks).toContainText(
    'Review the exact editable sentence before adding it. Nothing is sent.',
  );
  await expect(requestBuildingBlocks).toContainText('Result');
  await expect(requestBuildingBlocks).toContainText(
    'Apply the supported Dehaze and Denoise actions for a cleaner whole-image result.',
  );
  await expect(requestBuildingBlocks).toContainText('Constraints');
  await expect(requestBuildingBlocks).toContainText(
    'Use only supported whole-image photo actions; do not add a look, resize, or text layer.',
  );
  await expect(requestBuildingBlocks).toContainText('Order');
  await expect(requestBuildingBlocks).toContainText(
    'First apply Dehaze, then Denoise, then export the PNG copy.',
  );
  const addResult = requestBuildingBlocks.getByRole('button', {
    name: 'Add This Result',
    exact: true,
  });
  const addConstraints = requestBuildingBlocks.getByRole('button', {
    name: 'Add These Constraints',
    exact: true,
  });
  const addOrder = requestBuildingBlocks.getByRole('button', {
    name: 'Add This Order',
    exact: true,
  });
  await expect(addResult).toHaveAccessibleDescription(
    'Apply the supported Dehaze and Denoise actions for a cleaner whole-image result.',
  );
  await expect(addConstraints).toHaveAccessibleDescription(
    'Use only supported whole-image photo actions; do not add a look, resize, or text layer.',
  );
  await expect(addOrder).toHaveAccessibleDescription(
    'First apply Dehaze, then Denoise, then export the PNG copy.',
  );
  for (const blockButton of [addResult, addConstraints, addOrder])
    await expect(blockButton).toHaveCSS('min-height', '44px');
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  for (const blockButton of [addResult, addConstraints, addOrder]) {
    await blockButton.scrollIntoViewIfNeeded();
    await assertNoViewportOverflow(page);
    await expectViewportReachableControl(page, blockButton);
  }
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const buildingBlockBaseline = {
    clipboard: await page.evaluate(
      () =>
        (window as Window & { __planningReceiptClipboard?: string })
          .__planningReceiptClipboard ?? '',
    ),
    documents: (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
    downloads: downloadCount,
    planningPosts,
  };
  await addOrder.click();
  await expect(goal).toBeFocused();
  await expect
    .poll(() =>
      goal.evaluate((element) => ({
        end: (element as HTMLTextAreaElement).selectionEnd,
        start: (element as HTMLTextAreaElement).selectionStart,
        valueLength: (element as HTMLTextAreaElement).value.length,
      })),
    )
    .toEqual({
      end: `${originalGoal}\nFirst apply Dehaze, then Denoise, then export the PNG copy.`
        .length,
      start:
        `${originalGoal}\nFirst apply Dehaze, then Denoise, then export the PNG copy.`
          .length,
      valueLength:
        `${originalGoal}\nFirst apply Dehaze, then Denoise, then export the PNG copy.`
          .length,
    });
  await expect(goal).toHaveValue(
    `${originalGoal}\nFirst apply Dehaze, then Denoise, then export the PNG copy.`,
  );
  await expect(requestBuildingBlocks.getByRole('status')).toContainText(
    'Added a local starting point.',
  );
  await expect(consent).not.toBeChecked();
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeDisabled();
  await expect(exactPreviewImages).toHaveCount(originalPreviewImages.length);
  const buildingBlockPreviewImages = await exactPreviewImages.evaluateAll(
    (images) =>
      images.map((image) => ({
        alt: image.getAttribute('alt'),
        src: image.getAttribute('src'),
      })),
  );
  expect(buildingBlockPreviewImages).toEqual(originalPreviewImages);
  expect(
    await page.evaluate(
      () =>
        (window as Window & { __planningReceiptClipboard?: string })
          .__planningReceiptClipboard ?? '',
    ),
  ).toBe(buildingBlockBaseline.clipboard);
  expect(downloadCount).toBe(buildingBlockBaseline.downloads);
  expect(planningPosts).toBe(buildingBlockBaseline.planningPosts);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
  ).toBe(buildingBlockBaseline.documents);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);

  await goal.fill('Apply a softer natural whole-image cleanup.');
  await expect(exactPreviewImages).toHaveCount(originalPreviewImages.length);
  await expect(consent).not.toBeChecked();
  await consent.check();
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeEnabled();
  const revisedSend = planner.getByRole('button', {
    name: 'Send to Gemini & Review Plan',
  });
  await revisedSend.focus();
  await expect(revisedSend).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(
    planner.getByText('Model Activity', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText('Previous Attempt Activity', { exact: true }),
  ).toHaveCount(0);
  expect(planningPosts).toBe(2);
  const retainedPlanChanges = planner
    .getByRole('heading', { name: 'Plan Changes', exact: true })
    .locator('xpath=ancestor::section[1]');
  await expect(retainedPlanChanges).toBeFocused();
  await expect(retainedPlanChanges).toContainText('Local Only');
  await expect(retainedPlanChanges).toContainText('Advisory');
  await expect(retainedPlanChanges).toContainText('Unverified');
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toHaveCount(0);
  const revisedCanary = planner.getByRole('button', {
    name: 'Run 1 Disposable Local Canary',
  });
  await expect(revisedCanary).toBeEnabled();
  await revisedCanary.click();
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toBeVisible({ timeout: 45_000 });
  expect(planningPosts).toBe(2);

  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await retainedPlanChanges.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expectViewportReachableControl(page, retainedPlanChanges);
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const receipt = planner.getByRole('region', { name: 'Planning Receipt' });
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText('Unverified Reported Planner');
  await expect(receipt).toContainText('Local Only');
  await expect(receipt).toContainText(
    'Actual token and billing usage are unavailable.',
  );
  const beforeCopy = await page.evaluate(() => navigator.clipboard.readText());
  await page.evaluate(() => {
    (
      window as Window & { __holdPlanningReceiptCopy?: boolean }
    ).__holdPlanningReceiptCopy = true;
  });
  const firstCopy = receipt.getByRole('button', {
    name: /Copy(?:ing)? Planning Receipt/,
  });
  await firstCopy.click();
  await expect(firstCopy).toBeDisabled();
  await expect(
    receipt.getByRole('button', { name: 'Download Planning Receipt' }),
  ).toBeDisabled();
  await page.evaluate(() => {
    const receiptWindow = window as Window & {
      __holdPlanningReceiptCopy?: boolean;
      __releasePlanningReceiptCopy?: () => void;
    };
    receiptWindow.__holdPlanningReceiptCopy = false;
    receiptWindow.__releasePlanningReceiptCopy?.();
  });
  await expect(receipt.getByRole('status')).toContainText(
    'Planning receipt copied.',
  );
  const firstStatus = await receipt.getByRole('status').elementHandle();
  await firstCopy.click();
  await expect(receipt.getByRole('status')).toContainText(
    'Planning receipt copied.',
  );
  expect(await receipt.getByRole('status').elementHandle()).not.toBe(
    firstStatus,
  );
  const copiedReceipt = await page.evaluate(() =>
    navigator.clipboard.readText(),
  );
  expect(copiedReceipt).not.toBe(beforeCopy);
  expect(copiedReceipt).toContain('"kind":"gimpshop-planning-receipt"');
  expect(copiedReceipt).not.toContain('Apply a natural whole-image cleanup.');
  expect(copiedReceipt).not.toContain(target.id);
  const receiptDownload = page.waitForEvent('download');
  await receipt
    .getByRole('button', { name: 'Download Planning Receipt' })
    .click();
  const downloadedReceipt = await receiptDownload;
  expect(downloadedReceipt.suggestedFilename()).toBe(
    'gimpshop-planning-receipt.json',
  );
  const receiptStream = await downloadedReceipt.createReadStream();
  let downloadedReceiptText = '';
  for await (const chunk of receiptStream ?? [])
    downloadedReceiptText += chunk.toString();
  expect(downloadedReceiptText).toBe(copiedReceipt);
  expect(planningPosts).toBe(2);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(1);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  const zoomedMain = planner.getByRole('main');
  await zoomedMain.evaluate((element) => {
    element.scrollTop = 0;
  });
  const zoomedMainCanScroll = await zoomedMain.evaluate(
    (element) => element.scrollHeight > element.clientHeight,
  );
  if (zoomedMainCanScroll) {
    await zoomedMain.hover();
    await page.mouse.wheel(0, 500);
    await expect
      .poll(() => zoomedMain.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
  }
  await receipt.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expect(
    receipt.getByRole('button', { name: 'Copy Planning Receipt' }),
  ).toHaveCSS('min-height', '44px');
  await expect(
    receipt.getByRole('button', { name: 'Download Planning Receipt' }),
  ).toHaveCSS('min-height', '44px');
  await expectViewportReachableControl(page, firstCopy);
  const zoomedDownloadReceipt = receipt.getByRole('button', {
    name: 'Download Planning Receipt',
  });
  await expectViewportReachableControl(page, zoomedDownloadReceipt);
  await expectViewportReachableControl(
    page,
    planner.getByRole('button', { exact: true, name: 'Close' }),
  );
  // The first deterministic recipe proves plan-ready stops before the local
  // canary. Request a second, visibly changing recipe at normal scale, then
  // review it after its explicit local canary action.
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1';
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await planner.getByRole('button', { name: 'Change Approach' }).click();
  await planner.getByRole('button', { name: 'Continue' }).click();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(planner).toContainText(
    'Review the complete treatment steps above. Running one disposable canary is a separate local action; it does not contact Gemini, approve the plan, or queue the rollout.',
  );
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toHaveCount(0);
  const secondGenerateCanary = planner.getByRole('button', {
    name: 'Run 1 Disposable Local Canary',
  });
  await expect(secondGenerateCanary).toBeEnabled();
  expect(planningPosts).toBe(3);
  await secondGenerateCanary.click();
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toBeVisible({ timeout: 45_000 });
  expect(planningPosts).toBe(3);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const reviewReceipt = planner.getByRole('region', {
    name: 'Planning Receipt',
  });
  await expect(reviewReceipt).toBeVisible();
  const reviewCopy = reviewReceipt.getByRole('button', {
    name: /Copy(?:ing)? Planning Receipt/,
  });
  const reviewDownload = reviewReceipt.getByRole('button', {
    name: 'Download Planning Receipt',
  });
  await expectViewportReachableControl(page, reviewCopy);
  await expectViewportReachableControl(page, reviewDownload);
  await expectViewportReachableControl(
    page,
    planner.getByRole('button', { exact: true, name: 'Close' }),
  );
  const reviewReceiptDownload = page.waitForEvent('download');
  await reviewDownload.click();
  expect((await reviewReceiptDownload).suggestedFilename()).toBe(
    'gimpshop-planning-receipt.json',
  );
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.evaluate(() => {
    (
      window as Window & { __holdPlanningReceiptCopy?: boolean }
    ).__holdPlanningReceiptCopy = true;
  });
  await reviewCopy.click();
  await expect(reviewCopy).toBeDisabled();
  await planner.getByRole('button', { name: 'Discard Treatment' }).click();
  await page.evaluate(() => {
    const receiptWindow = window as Window & {
      __holdPlanningReceiptCopy?: boolean;
      __releasePlanningReceiptCopy?: () => void;
    };
    receiptWindow.__holdPlanningReceiptCopy = false;
    receiptWindow.__releasePlanningReceiptCopy?.();
  });
  await planner.getByRole('button', { name: 'Continue' }).click();
  await expect(consent).not.toBeChecked();
  await expect(planner).toContainText(
    'This consent covered one provider attempt. Confirm again before another provider attempt.',
  );
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeDisabled();
  await consent.check();
  await expect(
    planner.getByRole('button', { name: 'Send to Gemini & Review Plan' }),
  ).toBeEnabled();
  await planner
    .getByRole('button', { name: 'Send to Gemini & Review Plan' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(planner).toContainText(
    'Review the complete treatment steps above. Running one disposable canary is a separate local action; it does not contact Gemini, approve the plan, or queue the rollout.',
  );
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toHaveCount(0);
  const thirdGenerateCanary = planner.getByRole('button', {
    name: 'Run 1 Disposable Local Canary',
  });
  await expect(thirdGenerateCanary).toBeEnabled();
  expect(planningPosts).toBe(4);
  await thirdGenerateCanary.click();
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toBeVisible();
  await expect(
    planner
      .getByRole('region', { name: 'Planning Receipt' })
      .getByRole('status'),
  ).toHaveCount(0);
  expect(planningPosts).toBe(4);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(1);
  browserErrors.assertClean();
});

test('AI Treatment stays keyboard-reachable at a phone width and 200% zoom', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 375, height: 900 });
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'AI Treatment narrow journey');
  await dropImagePngsOnto(page, detail, ['phone-target.png']);
  const planner = await openAutomation(page, detail);
  await assertNoViewportOverflow(page);
  const firstScreenStatus = planner.getByRole('status', {
    name: 'Local Gemini companion status',
  });
  const firstScreenImport = planner.getByRole('region', {
    name: 'Have a local plan already?',
  });
  const connectionCheck = planner.getByRole('button', {
    name: 'Check Connection for Local Gemini companion',
  });
  await connectionCheck.focus();
  await expect(connectionCheck).toBeFocused();
  await expect(
    firstScreenImport.getByText('Import Gemini Plan JSON', { exact: true }),
  ).toBeVisible();

  // A CSS zoom of 2 is deterministic in headless Chromium and exercises the
  // same keyboard/reachability constraints as a browser's 200% zoom setting.
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await firstScreenImport.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  const firstScreenImportBox = await firstScreenImport.boundingBox();
  await firstScreenStatus.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  const firstScreenStatusBox = await firstScreenStatus.boundingBox();

  // The default Goal radio is already selected; move through Example and back
  // to Goal so the intent composer is opened through native change events.
  const exampleRadio = planner.getByRole('radio', {
    name: 'Match a Before & After',
  });
  await exampleRadio.focus();
  await page.keyboard.press('Space');
  await planner.getByRole('button', { name: 'Continue' }).click();
  await planner.getByRole('button', { name: 'Change Approach' }).click();
  const goalRadio = planner.getByRole('radio', {
    name: 'Describe the Outcome',
  });
  await goalRadio.focus();
  await page.keyboard.press('Space');
  await planner.getByRole('button', { name: 'Continue' }).click();

  const goal = planner.locator('#ai-treatment-goal');
  await goal.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  await goal.focus();
  await goal.fill('Preserve detail and reduce haze.');
  await expect(goal).toBeFocused();
  const goalBox = await goal.boundingBox();
  await expect(planner).toContainText('1 photo selected.');
  await expect(planner).toContainText('Setup or import required');

  const safety = planner
    .getByRole('checkbox', { name: AI_TREATMENT_CONSENT_LABEL })
    .locator('..');
  await safety.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  const safetyBox = await safety.boundingBox();
  const action = planner.getByRole('button', {
    name: 'Send to Gemini & Review Plan',
  });
  await action.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  const actionBox = await action.boundingBox();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  expect(goalBox, 'goal input remains rendered at 200% zoom').not.toBeNull();
  expect(
    safetyBox,
    'safety consent remains rendered at 200% zoom',
  ).not.toBeNull();
  expect(
    actionBox,
    'canary action remains rendered at 200% zoom',
  ).not.toBeNull();
  if (
    viewport &&
    goalBox &&
    safetyBox &&
    actionBox &&
    firstScreenStatusBox &&
    firstScreenImportBox
  ) {
    expect(firstScreenImportBox.x).toBeGreaterThanOrEqual(-1);
    expect(
      firstScreenImportBox.x + firstScreenImportBox.width,
    ).toBeLessThanOrEqual(viewport.width + 1);
    expect(firstScreenStatusBox.x).toBeGreaterThanOrEqual(-1);
    expect(
      firstScreenStatusBox.x + firstScreenStatusBox.width,
    ).toBeLessThanOrEqual(viewport.width + 1);
    expect(goalBox.x).toBeGreaterThanOrEqual(-1);
    expect(goalBox.x + goalBox.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(safetyBox.x).toBeGreaterThanOrEqual(-1);
    expect(safetyBox.x + safetyBox.width).toBeLessThanOrEqual(
      viewport.width + 1,
    );
    expect(actionBox.x).toBeGreaterThanOrEqual(-1);
    expect(actionBox.x + actionBox.width).toBeLessThanOrEqual(
      viewport.width + 1,
    );
  }

  // Follow the teaching path at the same phone width and zoom. These native
  // controls keep separate accessible names and 44px touch targets.
  await planner.getByRole('button', { name: 'Change Approach' }).click();
  const teachingMode = planner.getByRole('radio', {
    name: 'Match a Before & After',
  });
  await teachingMode.focus();
  await page.keyboard.press('Space');
  await planner.getByRole('button', { name: 'Continue' }).click();
  const uploadOriginal = planner.getByLabel('Upload Original');
  const chooseOriginal = planner.getByRole('combobox', {
    name: 'Choose Original from This Project',
  });
  const uploadDesired = planner.getByLabel('Upload Desired Result');
  const chooseDesired = planner.getByRole('combobox', {
    name: 'Choose Desired Result from This Project',
  });
  await uploadOriginal.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  await uploadOriginal.focus();
  await expect(uploadOriginal).toBeFocused();
  await chooseOriginal.focus();
  await expect(chooseOriginal).toBeFocused();
  await expect(uploadOriginal).toHaveCSS('min-height', '44px');
  await expect(uploadDesired).toHaveCSS('min-height', '44px');
  await expect(chooseOriginal).toHaveCSS('min-height', '44px');
  await expect(chooseDesired).toHaveCSS('min-height', '44px');
  const teachingBoxes = await Promise.all([
    uploadOriginal.boundingBox(),
    chooseOriginal.boundingBox(),
    uploadDesired.boundingBox(),
    chooseDesired.boundingBox(),
  ]);
  const visibleTeachingBoxes = teachingBoxes.filter(
    (box): box is NonNullable<typeof box> => box !== null,
  );
  expect(
    visibleTeachingBoxes,
    'teaching controls remain rendered at 200% zoom',
  ).toHaveLength(4);
  if (viewport && visibleTeachingBoxes.length === 4) {
    for (const box of visibleTeachingBoxes) {
      expect(box.x).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    }
  }
  await assertNoViewportOverflow(page);

  const close = planner.locator('[aria-label="Close project automation"]');
  await close.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(planner).toBeHidden();
  browserErrors.assertClean();
});

test('Full Project Request sends one consented planning preview, reviews every lane, and downloads without execution controls', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    type ProjectReviewWindow = Window & {
      __projectClipboardWrites?: string[];
      __holdProjectReviewCopy?: boolean;
      __releaseProjectReviewCopy?: () => void;
    };
    const projectReviewWindow = window as ProjectReviewWindow;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (projectReviewWindow.__holdProjectReviewCopy) {
            await new Promise<void>((resolve) => {
              projectReviewWindow.__releaseProjectReviewCopy = resolve;
            });
          }
          projectReviewWindow.__projectClipboardWrites ??= [];
          projectReviewWindow.__projectClipboardWrites.push(text);
        },
      },
    });
  });
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-project-intent-companion' : null,
        } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        model: 'Gemini planning test route',
        planningProfiles: {
          fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
          reasoning: { model: 'gemini-3.6-flash', thinkingLevel: 'medium' },
        },
        provider: 'Gemini',
        ready: true,
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await openFreshEditor(page);
  const detail = await openProjectDetail(
    page,
    'Full Project Request reviewed plan',
  );
  await dropImagePngsOnto(page, detail, ['intent-one.png', 'intent-two.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(2);
  const project = (await libraryApi(page).listProjects()).find(
    (candidate) => candidate.name === 'Full Project Request reviewed plan',
  );
  expect(
    project,
    'the project fixture should remain available in the local Library',
  ).toBeDefined();
  if (!project) return;
  const representative = project.documents[0];
  expect(
    representative,
    'dropped PNG fixtures should produce a project document reference',
  ).toBeDefined();
  if (!representative) return;
  const libraryDocumentsBeforeConsent = project.documents.map((document) => ({
    id: document.id,
    version: document.version,
  }));
  const jobsBeforeConsent = await page.evaluate(async () => {
    const { useAutomationJobsStore } =
      await import('/src/state/automationJobsStore.ts');
    return useAutomationJobsStore.getState().jobs.length;
  });

  let outbound: ProjectIntentCompanionPlanRequest | null = null;
  let planningPosts = 0;
  let downloadCount = 0;
  page.on('download', () => {
    downloadCount += 1;
  });
  await page.route(
    '**/__gimpshop/local-ai/project-intent-plan',
    async (route) => {
      planningPosts += 1;
      outbound = route.request().postDataJSON() as ProjectIntentCompanionPlanRequest;
      // Compile the returned artifact through the browser's current local
      // contract and the exact identity/version bindings which crossed the
      // loopback boundary. This catches stale fixtures without mirroring plan
      // fingerprints in the test.
      const plan = await page.evaluate(
        async (request) => {
          const planning =
            await import('/src/lib/automation/project/projectIntentPlanningContract.ts');
          const result = planning.compileProjectIntentPlanningDto(
            {
              batchRecipe: {
                description:
                  'Apply a restrained cleanup and export a new PNG copy.',
                id: 'e2e-project-intent-batch',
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
                id: request.project.id,
                version: request.project.updatedAt,
              },
              representativeTargetId: request.representativeTargetId,
              targets: request.targets,
            },
          );
          if (!result.plan) throw new Error(result.errors.join(' '));
          return result.plan;
        },
        outbound,
      );
      await route.fulfill({
        body: [
          JSON.stringify({
            activity: { maxRounds: 3, round: 0, stage: 'request-sent' },
            type: 'activity',
          }),
          JSON.stringify({
            activity: { maxRounds: 3, round: 1, stage: 'plan-validated' },
            type: 'activity',
          }),
          JSON.stringify({ plan, type: 'plan' }),
        ].join('\n'),
        headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
        status: 200,
      });
    },
  );

  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Full Project Request' }),
  ).toBeVisible();
  const goal = planner.getByLabel('What do you want across this project?');
  await goal.fill(
    '  Make the catalog consistent while retaining natural texture.  ',
  );
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const planningPreview = planner.getByRole('img', {
    name: 'Planning target: exact gridded provider preview',
  });
  await expect(planningPreview).toBeVisible();
  await expect(planner.getByRole('radio', { name: /Fast/ })).toBeChecked();
  await expect(planner.getByRole('radio', { name: /Detailed/ })).toBeVisible();
  await expect(
    planner.getByText('Project Request Preflight', { exact: true }),
  ).toBeVisible();
  await expect(planner).toContainText(
    `${FAST_ROUTE.maxOutputTokens.toLocaleString('en-US')} output tokens per round`,
  );
  const planningPreviewDimensions = await planningPreview.evaluate((image) => ({
    height: (image as HTMLImageElement).naturalHeight,
    width: (image as HTMLImageElement).naturalWidth,
  }));
  expect(
    Math.min(planningPreviewDimensions.width, planningPreviewDimensions.height),
  ).toBeGreaterThanOrEqual(288);
  await expect(planner).toContainText('Preparing it does not contact Gemini.');
  await expect(planner).not.toContainText('before renewing consent');
  await expect(planner).toContainText(
    'project and document titles and IDs, versions, filenames, paths, and every other thumbnail or image.',
  );
  await planner.getByText('Technical Details', { exact: true }).click();
  const exactInstruction = planner
    .locator('pre')
    .filter({ hasText: 'toolName chooses the tool' });
  await expect(
    planner
      .locator('pre')
      .filter({ hasText: 'Use only the published Project Intent tools.' }),
  ).toContainText('Do not return prose with a tool call.');
  await expect(exactInstruction).toContainText('"required":["action"]');
  await expect(exactInstruction).toContainText(
    '"apply-photo-action":["action"]',
  );
  await expect(exactInstruction).toContainText('"cool-cinema"');
  await expect(exactInstruction).toContainText('"parameterTokens":false');
  await expect(exactInstruction).toContainText('"extract-palette"');
  await expect(exactInstruction).toContainText(
    'without echoing provider prose',
  );
  await expect(exactInstruction).toContainText(
    'User goal:\nMake the catalog consistent while retaining natural texture.',
  );
  expect(await exactInstruction.textContent()).not.toMatch(
    /projectId|targetId|idempotencyKey|confirmed|allowUi/,
  );
  const consent = planner
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini planning attempt.' })
    .locator('input[type="checkbox"]');
  const remoteDataDisclosure = planner.locator(
    '#full-project-remote-data-disclosure',
  );
  await expect(remoteDataDisclosure).toBeVisible();
  await expectDomOrder(remoteDataDisclosure, consent);
  await expect(consent).toHaveAttribute(
    'aria-describedby',
    'full-project-remote-data-disclosure',
  );
  await expect(consent).toHaveAccessibleDescription(
    /unpaid quota.*Google products.*sensitive imagery/i,
  );
  await expect(remoteDataDisclosure).toContainText(
    'On unpaid quota, content may be used to improve Google products',
  );
  await expect(remoteDataDisclosure).toContainText(
    'do not send sensitive imagery',
  );
  expect(planningPosts).toBe(0);
  expect(
    await page.evaluate(async () => {
      const { useAutomationJobsStore } =
        await import('/src/state/automationJobsStore.ts');
      return useAutomationJobsStore.getState().jobs.length;
    }),
  ).toBe(jobsBeforeConsent);
  expect(
    (await libraryApi(page).listProjects())
      .find((candidate) => candidate.id === project.id)
      ?.documents.map((document) => ({
        id: document.id,
        version: document.version,
      })),
  ).toEqual(libraryDocumentsBeforeConsent);
  await expect(consent).toBeEnabled();
  await consent.check();
  await planner
    .getByRole('button', { name: 'Create Planning-Only Plan' })
    .click();
  await expect(
    planner.getByText('Planning-only review', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Replayable Batch' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'One-Time Review' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Planning-Only Capabilities' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Capability Gaps' }),
  ).toBeVisible();
  await expect(
    planner.getByText('Model Activity', { exact: true }),
  ).toBeVisible();
  await expect(planner).toContainText('Request sent');
  await expect(planner).toContainText('Plan validated');
  await expect(planner).toContainText('2 targets');
  await expect(planner).toContainText('Apply photo action: Denoise');
  await expect(planner).toContainText('1 editable or mutation step');
  await expect(planner).toContainText(
    'Subject replacement needs a separate manual review.',
  );
  await expect(
    planner.getByRole('button', { name: /^(Run|Queue|Canary|Approve)/ }),
  ).toHaveCount(0);
  expect((outbound as ProjectIntentCompanionPlanRequest | null)?.goal).toBe(
    'Make the catalog consistent while retaining natural texture.',
  );
  expect((outbound as ProjectIntentCompanionPlanRequest | null)?.representativeTargetId).toBe(representative.id);
  expect(
    (outbound as ProjectIntentCompanionPlanRequest | null)?.targets?.map(
      (target) => target.id,
    ),
  ).toEqual(project.documents.map((document) => document.id));
  const changedCandidateText = await page.evaluate(
    async (request) => {
      const planning =
        await import('/src/lib/automation/project/projectIntentPlanningContract.ts');
      const result = planning.compileProjectIntentPlanningDto(
        {
          batchRecipe: {
            description:
              'Apply a restrained cleanup and export a new PNG copy.',
            id: 'e2e-project-intent-candidate-batch',
            loop: 'product-cleanup',
            name: 'Changed Cleanup Batch',
            steps: [
              { action: 'denoise', type: 'apply-photo-action' },
              { action: 'dehaze', type: 'apply-photo-action' },
              {
                export: { fileSuffix: 'ai-treatment', format: 'png' },
                type: 'export',
              },
            ],
            tags: ['e2e', 'candidate'],
          },
          capabilityGaps: [
            {
              capability: 'Subject replacement needs a separate manual review.',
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
            id: request.project.id,
            version: request.project.updatedAt,
          },
          representativeTargetId: request.representativeTargetId,
          targets: request.targets,
        },
      );
      if (!result.plan) throw new Error(result.errors.join(' '));
      const planModule =
        await import('/src/lib/automation/project/projectIntentPlan.ts');
      return planModule.serializeProjectIntentPlanV1(result.plan);
    },
    (outbound as ProjectIntentCompanionPlanRequest | null)!,
  );

  const downloadPromise = page.waitForEvent('download');
  await planner.getByRole('button', { name: 'Download Plan JSON' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(
    'gimpshop-project-intent-full-project-request-reviewed-plan.json',
  );
  const planStream = await download.createReadStream();
  let downloadedPlanText = '';
  for await (const chunk of planStream ?? [])
    downloadedPlanText += chunk.toString();
  const downloadedPlan = JSON.parse(downloadedPlanText) as Record<
    string,
    unknown
  >;
  const representativeOnlyCandidateText = await page.evaluate(
    async ({ text, representativeTargetId }) => {
      const plans = await import('/src/lib/automation/project/projectIntentPlan.ts');
      const source = JSON.parse(text) as Record<string, unknown>;
      const {
        kind: _kind,
        planFingerprint: _fingerprint,
        version: _version,
        ...input
      } = source;
      return plans.serializeProjectIntentPlanV1(
        plans.createProjectIntentPlanV1({
          ...input,
          representativeTargetId,
        } as never),
      );
    },
    {
      representativeTargetId: project.documents[1]!.id,
      text: downloadedPlanText,
    },
  );
  const annotations = planner
    .getByRole('heading', { name: 'Reviewer Annotations' })
    .locator('xpath=ancestor::section[1]');
  await expect(annotations).toContainText('Local Only');
  await expect(annotations).toContainText('Advisory');
  await expect(annotations).toContainText('0 of 5 items assessed');
  const replayableAnnotation = annotations
    .getByRole('radiogroup', { name: /Replayable Batch Step 1:/ })
    .locator('xpath=ancestor::fieldset[1]');
  const oneTimeAnnotation = annotations
    .getByRole('radiogroup', { name: /One-Time Proposal 1:/ })
    .locator('xpath=ancestor::fieldset[1]');
  const planningOnlyAnnotation = annotations
    .getByRole('radiogroup', { name: /Planning-Only Proposal 1:/ })
    .locator('xpath=ancestor::fieldset[1]');
  const gapAnnotation = annotations
    .getByRole('radiogroup', { name: /Capability Gap 1:/ })
    .locator('xpath=ancestor::fieldset[1]');
  const replayableAnnotationTwo = annotations
    .getByRole('radiogroup', { name: /Replayable Batch Step 2:/ })
    .locator('xpath=ancestor::fieldset[1]');
  const reviewerNavigator = annotations.getByRole('button', {
    name: 'Review Next Unreviewed',
    exact: true,
  });
  await expect(annotations).toContainText('0 of 5 items assessed');
  await expect(reviewerNavigator).toBeEnabled();
  await expect(reviewerNavigator).toHaveCSS('min-height', '44px');
  await expect(annotations.locator('fieldset')).toHaveCount(5);
  const navigationBaseline = {
    clipboardWrites: await page.evaluate(
      () =>
        (window as Window & { __projectClipboardWrites?: string[] })
          .__projectClipboardWrites?.length ?? 0,
    ),
    documents: (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
    downloads: downloadCount,
    planningPosts,
  };
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await reviewerNavigator.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expectViewportReachableControl(page, reviewerNavigator);
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => {
    type ReviewerNavigationWindow = Window & {
      __reviewerOriginalMatchMedia?: (query: string) => MediaQueryList;
      __reviewerOriginalScrollIntoView?: (
        this: HTMLElement,
        arg?: boolean | ScrollIntoViewOptions,
      ) => void;
      __reviewerScrollIntoViewCalls?: Array<
        boolean | ScrollIntoViewOptions | undefined
      >;
    };
    const navigationWindow = window as ReviewerNavigationWindow;
    navigationWindow.__reviewerOriginalMatchMedia =
      window.matchMedia.bind(window);
    navigationWindow.__reviewerOriginalScrollIntoView =
      HTMLElement.prototype.scrollIntoView;
    navigationWindow.__reviewerScrollIntoViewCalls = [];
    window.matchMedia = (query: string) => {
      const result = navigationWindow.__reviewerOriginalMatchMedia!(query);
      if (query !== '(prefers-reduced-motion: reduce)') return result;
      return Object.create(result, {
        matches: { configurable: true, value: true },
        media: { configurable: true, value: query },
      }) as MediaQueryList;
    };
    HTMLElement.prototype.scrollIntoView = function scrollIntoView(options) {
      navigationWindow.__reviewerScrollIntoViewCalls?.push(options);
      navigationWindow.__reviewerOriginalScrollIntoView!.call(this, options);
    };
  });
  await reviewerNavigator.click();
  await expect(replayableAnnotation).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const navigationWindow = window as Window & {
          __reviewerScrollIntoViewCalls?: Array<
            boolean | ScrollIntoViewOptions | undefined
          >;
        };
        return navigationWindow.__reviewerScrollIntoViewCalls?.some(
          (options) =>
            typeof options === 'object' && options?.behavior === 'auto',
        );
      }),
    )
    .toBe(true);
  await page.evaluate(() => {
    const navigationWindow = window as Window & {
      __reviewerOriginalMatchMedia?: (query: string) => MediaQueryList;
      __reviewerOriginalScrollIntoView?: (
        this: HTMLElement,
        arg?: boolean | ScrollIntoViewOptions,
      ) => void;
    };
    if (navigationWindow.__reviewerOriginalMatchMedia)
      window.matchMedia = navigationWindow.__reviewerOriginalMatchMedia;
    if (navigationWindow.__reviewerOriginalScrollIntoView)
      HTMLElement.prototype.scrollIntoView =
        navigationWindow.__reviewerOriginalScrollIntoView;
  });
  const replayAgree = replayableAnnotation.getByRole('radio', {
    name: 'Agree',
    exact: true,
  });
  await replayAgree.focus();
  await page.keyboard.press('Space');
  await expect(annotations).toContainText('1 of 5 items assessed');
  await reviewerNavigator.click();
  await expect(replayableAnnotationTwo).toBeFocused();
  await oneTimeAnnotation.getByRole('radio', { name: 'Disagree' }).click();
  await expect(annotations).toContainText('2 of 5 items assessed');
  await planningOnlyAnnotation.getByRole('radio', { name: 'Defer' }).click();
  await expect(annotations).toContainText('3 of 5 items assessed');
  await gapAnnotation
    .getByRole('radio', { name: 'Agree', exact: true })
    .click();
  await expect(annotations).toContainText('4 of 5 items assessed');
  await reviewerNavigator.click();
  await expect(replayableAnnotationTwo).toBeFocused();
  await replayableAnnotationTwo
    .getByRole('radio', { name: 'Agree', exact: true })
    .click();
  await expect(reviewerNavigator).toBeDisabled();
  await expect(annotations).toContainText(
    'All items are assessed. Annotations remain advisory.',
  );
  await expect(
    annotations.locator('input[type="radio"][value="unreviewed"]:checked'),
  ).toHaveCount(0);
  await expect(annotations.locator('fieldset')).toHaveCount(5);
  await expect(
    planner.getByRole('button', { name: /^(Run|Queue|Approve|Canary)/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(planningPosts).toBe(navigationBaseline.planningPosts);
  expect(downloadCount).toBe(navigationBaseline.downloads);
  expect(
    await page.evaluate(
      () =>
        (window as Window & { __projectClipboardWrites?: string[] })
          .__projectClipboardWrites?.length ?? 0,
    ),
  ).toBe(navigationBaseline.clipboardWrites);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
  ).toBe(navigationBaseline.documents);
  // Reviewing re-renders the annotation cards. Reacquire this semantic target
  // instead of retaining the earlier fieldset locator across that render.
  const replayableAnnotationTwoUnreviewed = annotations
    .getByRole('radiogroup', { name: /Replayable Batch Step 2:/ })
    .locator('xpath=ancestor::fieldset[1]')
    .getByRole('radio', { name: 'Unreviewed', exact: true });
  await expect(replayableAnnotationTwoUnreviewed).toBeVisible();
  await expect(replayableAnnotationTwoUnreviewed).toBeEnabled();
  await replayableAnnotationTwoUnreviewed.click();
  const safeNote = 'Keep natural *texture*';
  const replayNote = replayableAnnotation.getByLabel('Local Reviewer Note');
  await replayNote.fill(safeNote);
  await expect(replayableAnnotation).toContainText('22 / 256 bytes');
  await expect(annotations).toContainText('4 of 5 items assessed');

  const unsafeNote = 'api key = do-not-export-this-local-value';
  const unsafeNoteInput = oneTimeAnnotation.getByLabel('Local Reviewer Note');
  await unsafeNoteInput.fill(unsafeNote);
  await expect(unsafeNoteInput).toHaveValue(unsafeNote);
  const unsafeNoteAlert = oneTimeAnnotation.getByRole('alert');
  await expect(unsafeNoteAlert).toContainText(
    'Note was not saved because it did not meet the local safety policy.',
  );
  await expect(unsafeNoteAlert).toContainText(
    'Use no more than 256 UTF-8 bytes and remove credentials, opaque encoded payloads, or unsafe control formatting.',
  );
  await expect(unsafeNoteAlert).not.toContainText(unsafeNote);
  const blockedCopySummary = planner.getByRole('button', {
    name: 'Copy Review Summary',
  });
  const blockedDownloadSummary = planner.getByRole('button', {
    name: 'Download Review Summary',
  });
  await expect(blockedCopySummary).toBeDisabled();
  await expect(blockedDownloadSummary).toBeDisabled();
  await expect(blockedCopySummary).toHaveAttribute(
    'aria-describedby',
    'reviewer-note-summary-blocker',
  );
  const noteBlocker = planner.locator('#reviewer-note-summary-blocker');
  await expect(noteBlocker).toContainText(
    'Fix the local reviewer note before copying or downloading the review summary.',
  );
  await expect(noteBlocker).not.toContainText(unsafeNote);
  await unsafeNoteInput.fill('Needs a later local review');
  await expect(oneTimeAnnotation.getByRole('alert')).toHaveCount(0);
  await expect(blockedCopySummary).toBeEnabled();
  await expect(blockedDownloadSummary).toBeEnabled();

  const afterAnnotationsPlanDownload = page.waitForEvent('download');
  await planner.getByRole('button', { name: 'Download Plan JSON' }).click();
  const afterAnnotationsPlan = await afterAnnotationsPlanDownload;
  const afterAnnotationsPlanStream =
    await afterAnnotationsPlan.createReadStream();
  let afterAnnotationsPlanText = '';
  for await (const chunk of afterAnnotationsPlanStream ?? [])
    afterAnnotationsPlanText += chunk.toString();
  expect(afterAnnotationsPlanText).toBe(downloadedPlanText);

  await page.evaluate(() => {
    (
      window as Window & { __holdProjectReviewCopy?: boolean }
    ).__holdProjectReviewCopy = true;
  });
  await planner.getByRole('button', { name: 'Copy Review Summary' }).click();
  await expect(
    planner.getByRole('button', { name: 'Copying Review Summary…' }),
  ).toBeDisabled();
  await expect(replayAgree).toBeDisabled();
  await expect(replayNote).toBeDisabled();
  await expect(planner.getByRole('status')).toContainText(
    'Copying the local review summary…',
  );
  await page.evaluate(() => {
    const projectReviewWindow = window as Window & {
      __holdProjectReviewCopy?: boolean;
      __releaseProjectReviewCopy?: () => void;
    };
    projectReviewWindow.__holdProjectReviewCopy = false;
    projectReviewWindow.__releaseProjectReviewCopy?.();
  });
  await expect(planner).toContainText('Review summary copied locally.');
  const copiedSummary = await page.evaluate(() =>
    (
      window as Window & { __projectClipboardWrites?: string[] }
    ).__projectClipboardWrites?.at(-1),
  );
  expect(copiedSummary).toContain('# GIMPshop Web Project Plan Review');
  expect(copiedSummary).toContain('Planning only. Nothing executed.');
  expect(copiedSummary).toContain(
    'Disposition counts: 1 unreviewed, 2 agree, 1 disagree, 1 defer.',
  );
  expect(copiedSummary).toContain(
    'Apply photo action: Denoise — Agree. User-authored note: Keep natural \\*texture\\*',
  );
  expect(copiedSummary).toContain(
    `Plan fingerprint: ${downloadedPlan.planFingerprint as string} (correlation only; not authentication or authorization).`,
  );
  expect(copiedSummary).toContain(
    'Advisory reviewer annotations only. Nothing was accepted for execution, approved, authorized, canaried, queued, or run.',
  );
  expect(copiedSummary).not.toContain(
    'Make the catalog consistent while retaining natural texture.',
  );
  expect(copiedSummary).not.toContain('Manual Review Canvas');
  expect(copiedSummary).not.toContain(
    'Subject replacement needs a separate manual review.',
  );
  const firstPlanAction = (
    downloadedPlan.oneOffActions as Array<{ id: string }> | undefined
  )?.[0];
  const firstPlanGap = (
    downloadedPlan.capabilityGaps as Array<{ id: string }> | undefined
  )?.[0];
  expect(firstPlanAction).toBeDefined();
  expect(firstPlanGap).toBeDefined();
  expect(copiedSummary).not.toContain(firstPlanAction!.id);
  expect(copiedSummary).not.toContain(firstPlanGap!.id);
  expect(copiedSummary).not.toContain('Gemini');
  const reviewDownloadPromise = page.waitForEvent('download');
  await planner
    .getByRole('button', { name: 'Download Review Summary' })
    .click();
  const reviewDownload = await reviewDownloadPromise;
  expect(reviewDownload.suggestedFilename()).toBe(
    'gimpshop-project-plan-review.md',
  );
  const reviewDownloadStream = await reviewDownload.createReadStream();
  let downloadedReviewSummary = '';
  for await (const chunk of reviewDownloadStream ?? [])
    downloadedReviewSummary += chunk.toString();
  expect(downloadedReviewSummary).toBe(copiedSummary);
  const handoffCard = planner
    .getByRole('heading', {
      name: 'AI Treatment Handoff',
    })
    .locator('xpath=ancestor::section[1]');
  await expect(handoffCard).toContainText('Local Only');
  await expect(handoffCard).toContainText('Unverified');
  await expect(handoffCard).toContainText(
    'Nothing is sent, queued, run, or approved.',
  );
  const prepareHandoff = handoffCard.getByRole('button', {
    name: 'Prepare Local Handoff',
  });
  await prepareHandoff.click();
  await expect(handoffCard).toContainText(
    'Local AI Treatment handoff prepared.',
  );
  await expect(handoffCard).toContainText(
    'Local companion proposal · Unverified',
  );
  await expect(handoffCard).toContainText('AI Treatment v3 intersection');
  await expect(handoffCard).toContainText(
    '1 one-time proposal + 1 planning-only proposal',
  );
  await expect(handoffCard).toContainText('1 capability gap');
  await expect(handoffCard).toContainText('Canary Required');
  await expect(handoffCard).toContainText(
    'Provider consent, canary evidence, and approval are not included or reused.',
  );

  const copyHandoff = handoffCard.getByRole('button', {
    name: 'Copy AI Treatment Handoff',
  });
  await copyHandoff.focus();
  await expect(copyHandoff).toBeFocused();
  await copyHandoff.click();
  await expect(handoffCard).toContainText(
    'AI Treatment handoff copied locally.',
  );
  const copiedHandoff = await page.evaluate(() =>
    (
      window as Window & { __projectClipboardWrites?: string[] }
    ).__projectClipboardWrites?.at(-1),
  );
  expect(copiedHandoff).toBeTruthy();
  const handoffDownloadPromise = page.waitForEvent('download');
  const downloadHandoff = handoffCard.getByRole('button', {
    name: 'Download AI Treatment Handoff',
  });
  await downloadHandoff.focus();
  await expect(downloadHandoff).toBeFocused();
  await downloadHandoff.click();
  const handoffDownload = await handoffDownloadPromise;
  expect(handoffDownload.suggestedFilename()).toBe(
    'gimpshop-project-intent-treatment-handoff.json',
  );
  const handoffStream = await handoffDownload.createReadStream();
  let downloadedHandoffText = '';
  for await (const chunk of handoffStream ?? [])
    downloadedHandoffText += chunk.toString();
  expect(downloadedHandoffText).toBe(copiedHandoff);
  const handoff = JSON.parse(downloadedHandoffText) as Record<string, unknown>;
  expect(handoff).toMatchObject({
    kind: 'gimpshop-project-intent-treatment-handoff',
    version: 1,
    policy: 'ai-treatment-v3-intersection',
    sourceOrigin: 'local-companion-unverified',
  });
  expect(handoff.sourcePlan).toEqual(downloadedPlan);
  expect(JSON.stringify(handoff.sourcePlan)).toBe(downloadedPlanText);
  const handoffText = JSON.stringify(handoff);
  expect(handoffText).not.toMatch(
    /reviewerAnnotations|reviewerAnnotationCounts|"decisions"|consentEvidence|canaryEvidence|approval|jobId|providerOutput|rawResponse/i,
  );
  expect(handoffText).not.toContain(safeNote);
  expect(handoffText).not.toContain('Needs a later local review');
  expect(handoffText).not.toMatch(/"(?:agree|disagree|defer)"/);
  await gapAnnotation.getByRole('radio', { name: 'Defer' }).click();
  await copyHandoff.click();
  const copiedHandoffAfterAnnotationChange = await page.evaluate(() =>
    (
      window as Window & { __projectClipboardWrites?: string[] }
    ).__projectClipboardWrites?.at(-1),
  );
  expect(copiedHandoffAfterAnnotationChange).toBe(copiedHandoff);
  await gapAnnotation
    .getByRole('radio', { name: 'Agree', exact: true })
    .click();
  await expect(
    planner.getByRole('button', { name: /^(Run|Queue|Approve|Canary)/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(2);
  expect(outbound).not.toBeNull();
  expect(planningPosts).toBe(1);

  const importAnotherPlan = planner
    .getByText('Import Another Plan', { exact: true })
    .locator('..')
    .locator('input[type="file"]');
  const importCandidate = async (name: string, text: string) => {
    await importAnotherPlan.setInputFiles({
      buffer: Buffer.from(text),
      mimeType: 'application/json',
      name,
    });
  };
  await importCandidate(
    'changed-project-intent-plan.json',
    changedCandidateText,
  );
  const comparison = planner
    .getByRole('heading', { name: 'Plan Comparison' })
    .locator('xpath=ancestor::section[1]');
  await expect(comparison).toContainText('Local Only');
  await expect(comparison).toContainText('Review Only');
  await expect(comparison).toContainText('Unverified');
  await expect(comparison).toContainText(
    'This local comparison is descriptive only. It is not approval, authority, provider input, or a Jobs action.',
  );
  await expect(comparison).toContainText('Apply Photo Action: Dehaze · Added');
  await expect(comparison).not.toContainText('Manual Review Canvas');
  await expect(comparison).not.toContainText(
    'Subject replacement needs a separate manual review.',
  );
  await expect(comparison).not.toContainText(
    'Make the catalog consistent while retaining natural texture.',
  );
  await expect(
    comparison.getByRole('button', { name: 'Keep Current Plan' }),
  ).toBeVisible();
  await expect(
    comparison.getByRole('button', { name: 'Replace Current Plan' }),
  ).toBeVisible();
  await expect(
    comparison.getByRole('heading', { name: 'Plan Comparison' }),
  ).toBeFocused();
  await expect(annotations).toContainText('4 of 5 items assessed');
  await expect(replayNote).toHaveValue(safeNote);
  await expect(handoffCard).toContainText(
    'AI Treatment handoff copied locally.',
  );
  await expect(planner.getByText('Round 0 of 3 · Request sent')).toBeVisible();
  await expect(
    planner.getByText('Round 1 of 3 · Plan validated'),
  ).toBeVisible();
  const stagedPlanDownload = page.waitForEvent('download');
  await planner.getByRole('button', { name: 'Download Plan JSON' }).click();
  const stagedPlan = await stagedPlanDownload;
  const stagedPlanStream = await stagedPlan.createReadStream();
  let stagedPlanText = '';
  for await (const chunk of stagedPlanStream ?? [])
    stagedPlanText += chunk.toString();
  expect(stagedPlanText).toBe(downloadedPlanText);
  await copyHandoff.click();
  const stagedHandoff = await page.evaluate(() =>
    (
      window as Window & { __projectClipboardWrites?: string[] }
    ).__projectClipboardWrites?.at(-1),
  );
  expect(stagedHandoff).toBe(copiedHandoff);
  expect(planningPosts).toBe(1);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(2);

  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await comparison.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expectViewportReachableControl(
    page,
    comparison.getByRole('button', { name: 'Keep Current Plan' }),
  );
  await expectViewportReachableControl(
    page,
    comparison.getByRole('button', { name: 'Replace Current Plan' }),
  );
  const comparisonChanges = comparison.getByText(/Replayable Step Changes/);
  await comparisonChanges.focus();
  await expect(comparisonChanges).toBeFocused();
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });

  await planner.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  await expect(comparison).toHaveCount(1);
  await comparison.getByRole('button', { name: 'Keep Current Plan' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Plan Comparison' }),
  ).toHaveCount(0);
  await expect(importAnotherPlan).toBeFocused();
  await expect(annotations).toContainText('4 of 5 items assessed');
  await expect(replayNote).toHaveValue(safeNote);
  await expect(
    handoffCard.getByRole('button', { name: 'Copy AI Treatment Handoff' }),
  ).toBeVisible();

  const invalidCandidateText = JSON.stringify({
    ...downloadedPlan,
    apiKey: 'must-not-appear-in-local-recovery',
  });
  await importCandidate(
    'unsafe-project-intent-plan.json',
    invalidCandidateText,
  );
  const importRecovery = planner.getByText(
    'The candidate plan could not be reviewed. The current plan was kept. Check the file and import it again.',
    { exact: true },
  );
  await expect(importRecovery).toBeVisible();
  await expect(importRecovery).toBeFocused();
  await expect(importRecovery).not.toContainText(
    'must-not-appear-in-local-recovery',
  );
  await expect(
    planner.getByRole('heading', { name: 'Plan Comparison' }),
  ).toHaveCount(0);
  await expect(annotations).toContainText('4 of 5 items assessed');
  await expect(replayNote).toHaveValue(safeNote);
  await expect(
    handoffCard.getByRole('button', { name: 'Copy AI Treatment Handoff' }),
  ).toBeVisible();

  await importCandidate(
    'representative-only-project-intent-plan.json',
    representativeOnlyCandidateText,
  );
  await expect(comparison).toContainText('2 current · 2 candidate');
  await expect(comparison).toContainText('Representative changed');
  await expect(comparison).toContainText('Order unchanged');
  await expect(comparison).toContainText('Replayable batch: unchanged');
  await comparison.getByRole('button', { name: 'Keep Current Plan' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Plan Comparison' }),
  ).toHaveCount(0);

  const rapidChangedImport = importCandidate(
    'rapid-changed-project-intent-plan.json',
    changedCandidateText,
  );
  const rapidIdenticalImport = importCandidate(
    'rapid-identical-project-intent-plan.json',
    downloadedPlanText,
  );
  await Promise.all([rapidChangedImport, rapidIdenticalImport]);
  await expect(comparison).toContainText(
    'Plan content is unchanged. No review-relevant changes found.',
  );
  await expect(
    comparison.getByRole('button', { name: 'Replace Current Plan' }),
  ).toHaveCount(0);
  await comparison.getByRole('button', { name: 'Dismiss Comparison' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Plan Comparison' }),
  ).toHaveCount(0);

  await importCandidate(
    'changed-project-intent-plan-again.json',
    changedCandidateText,
  );
  await expect(
    comparison.getByRole('button', { name: 'Replace Current Plan' }),
  ).toBeVisible();
  await comparison
    .getByRole('button', { name: 'Replace Current Plan' })
    .click();
  await expect(
    planner.getByText(
      'This imported v1 plan does not carry the original request.',
    ),
  ).toBeVisible();
  await expect(annotations).toContainText('0 of 6 items assessed');
  await expect(
    annotations.getByRole('radio', { name: 'Unreviewed', exact: true }),
  ).toHaveCount(6);
  await expect(
    annotations.getByRole('radio', { name: 'Unreviewed', exact: true }).first(),
  ).toBeChecked();
  await expect(annotations.locator('fieldset')).toHaveCount(6);
  await expect(reviewerNavigator).toBeEnabled();
  const replacementNavigationBaseline = {
    clipboardWrites: await page.evaluate(
      () =>
        (window as Window & { __projectClipboardWrites?: string[] })
          .__projectClipboardWrites?.length ?? 0,
    ),
    documents: (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
    downloads: downloadCount,
    planningPosts,
  };
  await reviewerNavigator.click();
  await expect(replayableAnnotation).toBeFocused();
  await expect(annotations.locator('fieldset')).toHaveCount(6);
  expect(planningPosts).toBe(replacementNavigationBaseline.planningPosts);
  expect(downloadCount).toBe(replacementNavigationBaseline.downloads);
  expect(
    await page.evaluate(
      () =>
        (window as Window & { __projectClipboardWrites?: string[] })
          .__projectClipboardWrites?.length ?? 0,
    ),
  ).toBe(replacementNavigationBaseline.clipboardWrites);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
  ).toBe(replacementNavigationBaseline.documents);
  await expect(replayNote).toHaveValue('');
  await expect(
    planner.getByText('AI Treatment handoff copied locally.', { exact: true }),
  ).toHaveCount(0);
  await expect(
    handoffCard.getByRole('button', { name: 'Prepare Local Handoff' }),
  ).toBeVisible();
  await expect(
    planner.getByText('Model Activity', { exact: true }),
  ).toHaveCount(0);
  const replacedPlanDownload = page.waitForEvent('download');
  await planner.getByRole('button', { name: 'Download Plan JSON' }).click();
  const replacedPlan = await replacedPlanDownload;
  const replacedPlanStream = await replacedPlan.createReadStream();
  let replacedPlanText = '';
  for await (const chunk of replacedPlanStream ?? [])
    replacedPlanText += chunk.toString();
  expect(replacedPlanText).toBe(changedCandidateText);
  expect(planningPosts).toBe(1);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(2);

  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await handoffCard.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expectViewportReachableControl(page, prepareHandoff);
  await expectViewportReachableControl(
    page,
    planner.getByRole('button', { name: 'Download Plan JSON' }),
  );
  const close = planner.locator('[aria-label="Close project automation"]');
  await expectViewportReachableControl(page, close);

  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await planner.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(
    planner.getByRole('heading', { name: 'What result do you want?' }),
  ).toBeVisible();
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Full Project Request' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'AI Treatment Handoff' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('button', { name: 'Prepare Local Handoff' }),
  ).toBeVisible();
  await expect(annotations).toContainText('0 of 6 items assessed');
  await expect(
    annotations.getByRole('radio', { name: 'Unreviewed', exact: true }).first(),
  ).toBeChecked();
  await expect(replayNote).toHaveValue('');
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toHaveCount(0);
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  const discardCopy = projectAutomationDiscardLocalWorkCopy({ intent: true, localCleanup: false });
  const discardIntent = page.getByRole('alertdialog', { name: discardCopy.title });
  await expect(discardIntent).toBeVisible();
  await expect(planner).toBeVisible();
  expect(planningPosts).toBe(1);
  await discardIntent.getByRole('button', { name: discardCopy.confirmLabel, exact: true }).click();
  await expect(planner).toBeHidden();
  expect(planningPosts).toBe(1);
  browserErrors.assertClean();
});

test('Full Project Request fences a late response after the goal changes and remains usable at phone width and 200% zoom', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]')
        return {
          getAttribute: () => 'playwright-project-intent-companion',
        } as unknown as E;
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        model: 'Gemini planning test route',
        planningProfiles: {
          fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
          reasoning: { model: 'gemini-3.6-flash', thinkingLevel: 'medium' },
        },
        provider: 'Gemini',
        ready: true,
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
  let requestArrived!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    requestArrived = resolve;
  });
  let releaseResponse!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  await page.route(
    '**/__gimpshop/local-ai/project-intent-plan',
    async (route) => {
      requestArrived();
      await release;
      await route.fulfill({
        body: JSON.stringify({ code: 'invalid-plan' }),
        contentType: 'application/json',
        status: 422,
      });
    },
  );
  await openFreshEditor(page);
  const detail = await openProjectDetail(
    page,
    'Full Project Request late result',
  );
  await dropImagePngsOnto(page, detail, ['late-intent-target.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  const zoomedFullProjectMain = planner.getByRole('main');
  const zoomedWorkspaceGeometry = await planner.evaluate((workspace) => {
    const main = workspace.querySelector('main:not([hidden])');
    const header = workspace.querySelector('header');
    const footer = workspace.querySelector('footer');
    if (!main || !header || !footer) return null;
    const rootZoom = Number.parseFloat(
      window.getComputedStyle(document.documentElement).zoom,
    );
    const safeRootZoom =
      Number.isFinite(rootZoom) && rootZoom > 0 ? rootZoom : 1;
    const mainBox = main.getBoundingClientRect();
    const headerBox = header.getBoundingClientRect();
    const footerBox = footer.getBoundingClientRect();
    return {
      headerBottom: headerBox.bottom,
      footerTop: footerBox.top,
      mainBottom: mainBox.bottom,
      mainHeight: mainBox.height,
      mainTop: mainBox.top,
      twoControlHeight: 44 * 2 * safeRootZoom,
    };
  });
  expect(
    zoomedWorkspaceGeometry,
    'the workspace should retain its header, main, and footer landmarks',
  ).not.toBeNull();
  if (zoomedWorkspaceGeometry) {
    expect(
      zoomedWorkspaceGeometry.mainTop,
      'the main workflow starts below the sticky header',
    ).toBeGreaterThanOrEqual(zoomedWorkspaceGeometry.headerBottom - 1);
    expect(
      zoomedWorkspaceGeometry.mainBottom,
      'the main workflow ends above the sticky footer',
    ).toBeLessThanOrEqual(zoomedWorkspaceGeometry.footerTop + 1);
    expect(
      zoomedWorkspaceGeometry.mainHeight,
      'the main workflow retains room for two 44px controls at 200% zoom',
    ).toBeGreaterThanOrEqual(zoomedWorkspaceGeometry.twoControlHeight);
  }
  await expect(
    planner.getByText('Automate Project', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByRole('button', { name: 'Close project automation' }),
  ).toBeVisible();
  await zoomedFullProjectMain.evaluate((element) => {
    element.scrollTop = 0;
  });
  await zoomedFullProjectMain.hover();
  await page.mouse.wheel(0, 500);
  await expect
    .poll(() => zoomedFullProjectMain.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await expectViewportReachableControl(
    page,
    planner.getByRole('button', { exact: true, name: 'Close' }),
  );
  const goal = planner.getByLabel('What do you want across this project?');
  const unbrokenPreviewGoal = 'x'.repeat(12000);
  await goal.fill(unbrokenPreviewGoal);
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const displayedPreviewGoal = planner
    .locator('p')
    .filter({ hasText: unbrokenPreviewGoal });
  await expect(displayedPreviewGoal).toBeVisible();
  const previewGoalBox = await displayedPreviewGoal.boundingBox();
  const previewViewport = page.viewportSize();
  expect(
    previewGoalBox,
    'unbroken max-length preview goal remains rendered at 375px and 200% zoom',
  ).not.toBeNull();
  if (previewGoalBox && previewViewport) {
    expect(previewGoalBox.x).toBeGreaterThanOrEqual(-1);
    expect(previewGoalBox.x + previewGoalBox.width).toBeLessThanOrEqual(
      previewViewport.width + 1,
    );
  }
  await assertNoViewportOverflow(page);
  await goal.fill('Create a consistent first planning proposal.');
  const consent = planner
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini planning attempt.' })
    .locator('input[type="checkbox"]');
  await consent.check();
  await planner
    .getByRole('button', { name: 'Create Planning-Only Plan' })
    .click();
  await requestStarted;
  await goal.fill('This changed while the first request was in flight.');
  releaseResponse();
  await expect(
    planner.getByText('Planning-only review', { exact: true }),
  ).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(planner).toContainText('The goal changed.');
  await expect(planner).toContainText('before renewing consent');
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toBeVisible();
  const createPlan = planner.getByRole('button', {
    name: 'Create Planning-Only Plan',
  });
  await expect(createPlan).toBeDisabled();
  await expect(createPlan).toHaveAttribute(
    'aria-describedby',
    'full-project-planning-blockers',
  );
  await goal.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  await goal.focus();
  await expect(goal).toBeFocused();
  const goalBox = await goal.boundingBox();
  const viewport = page.viewportSize();
  expect(
    goalBox,
    'goal remains rendered at 375px and 200% zoom',
  ).not.toBeNull();
  if (goalBox && viewport) {
    expect(goalBox.x).toBeGreaterThanOrEqual(-1);
    expect(goalBox.x + goalBox.width).toBeLessThanOrEqual(viewport.width + 1);
  }
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});

test('Full Project Request renders a local-only receipt for a confirmed pre-dispatch rejection', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]')
        return {
          getAttribute: () => 'playwright-project-intent-companion',
        } as unknown as E;
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        model: 'Gemini planning test route',
        planningProfiles: {
          fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
        },
        provider: 'Gemini',
        ready: true,
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route(
    '**/__gimpshop/local-ai/project-intent-plan',
    async (route) => {
      await route.fulfill({
        body: JSON.stringify({
          code: 'busy',
          providerDispatch: 'not-started',
          ready: true,
        }),
        contentType: 'application/json',
        status: 200,
      });
    },
  );
  await openFreshEditor(page);
  const detail = await openProjectDetail(
    page,
    'Full Project Request local receipt',
  );
  await dropImagePngsOnto(page, detail, ['local-receipt-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  await planner
    .getByLabel('What do you want across this project?')
    .fill('Create a careful planning proposal.');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await planner
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini planning attempt.' })
    .locator('input[type="checkbox"]')
    .check();
  await planner
    .getByRole('button', { name: 'Create Planning-Only Plan' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Planning Needs Your Review' }),
  ).toBeVisible();
  await expect(planner).toContainText('This attempt did not contact Gemini.');
  await expect(planner).toContainText(
    'The exact preview is prepared locally and has not been sent.',
  );
  browserErrors.assertClean();
});

test('retains a local Project Intent baseline while staging a consented revision', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, '__gimpshopClipboardText', {
      configurable: true,
      value: '',
      writable: true,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (
            window as Window & { __gimpshopClipboardText?: string }
          ).__gimpshopClipboardText = text;
        },
      },
    });
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<
      E extends Element,
    >(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]')
        return {
          getAttribute: (name: string) =>
            name === 'content' ? 'playwright-retained-baseline' : null,
        } as unknown as E;
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        model: 'Gemini test route',
        planningProfiles: {
          fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
        },
        provider: 'Gemini',
        ready: true,
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
  const outbound: Record<string, unknown>[] = [];
  const candidateSentinel = 'private-candidate-sentinel-7f43';
  let baselineCanonicalJson: string | null = null;
  let candidateCanonicalJson: string | null = null;
  await page.route(
    '**/__gimpshop/local-ai/project-intent-plan',
    async (route) => {
      const request = route.request().postDataJSON() as Record<string, unknown>;
      outbound.push(request);
      const plan = await page.evaluate(
        async (input) => {
          const planning =
            await import('/src/lib/automation/project/projectIntentPlanningContract.ts');
          const revised = input.goal === 'Reduce haze without losing texture.';
          const result = planning.compileProjectIntentPlanningDto(
            {
              batchRecipe: {
                description: revised
                  ? 'Reduce haze and export a new PNG copy. private-candidate-sentinel-7f43'
                  : 'Denoise and export a new PNG copy.',
                id: revised
                  ? 'revision-retained-baseline'
                  : 'baseline-retained-baseline',
                loop: 'product-cleanup',
                name: revised ? 'Retained Revision' : 'Retained Baseline',
                steps: [
                  { action: 'denoise', type: 'apply-photo-action' },
                  ...(revised
                    ? [{ action: 'dehaze', type: 'apply-photo-action' }]
                    : []),
                  {
                    export: { fileSuffix: 'ai-treatment', format: 'png' },
                    type: 'export',
                  },
                ],
                tags: ['e2e', revised ? 'revision' : 'baseline'],
              },
              capabilityGaps: [],
              oneOffActions: [],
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
          goal: string;
          project: { id: string; updatedAt: number };
          representativeTargetId: string;
          targets: { id: string; version: number | null }[];
        },
      );
      if (request.goal === 'Reduce haze without losing texture.') {
        candidateCanonicalJson = await page.evaluate(async (input) => {
          const plans =
            await import('/src/lib/automation/project/projectIntentPlan.ts');
          return plans.serializeProjectIntentPlanV1(input);
        }, plan);
      } else {
        baselineCanonicalJson = await page.evaluate(async (input) => {
          const plans =
            await import('/src/lib/automation/project/projectIntentPlan.ts');
          return plans.serializeProjectIntentPlanV1(input);
        }, plan);
      }
      await route.fulfill({
        body: [
          JSON.stringify({
            activity: { maxRounds: 3, round: 0, stage: 'request-sent' },
            type: 'activity',
          }),
          JSON.stringify({
            activity: { maxRounds: 3, round: 1, stage: 'plan-validated' },
            type: 'activity',
          }),
          JSON.stringify({ plan, type: 'plan' }),
        ].join('\n'),
        headers: { 'Content-Type': 'application/x-ndjson' },
        status: 200,
      });
    },
  );
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Retained baseline revision');
  await dropImagePngsOnto(page, detail, ['retained-baseline.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);
  const project = (await libraryApi(page).listProjects()).find(
    (candidate) => candidate.name === 'Retained baseline revision',
  );
  expect(project).toBeDefined();
  if (!project) return;
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  const baselineGoal = 'Clean the product image while preserving texture.';
  await planner
    .getByLabel('What do you want across this project?')
    .fill(baselineGoal);
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await planner
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini planning attempt.' })
    .locator('input[type="checkbox"]')
    .check();
  await planner
    .getByRole('button', { name: 'Create Planning-Only Plan' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Replayable Batch' }),
  ).toBeVisible();
  const annotations = planner
    .getByRole('heading', { name: 'Reviewer Annotations' })
    .locator('xpath=ancestor::section[1]');
  await annotations
    .getByRole('radio', { name: 'Agree', exact: true })
    .first()
    .click();
  const handoff = planner
    .getByRole('heading', { name: 'AI Treatment Handoff' })
    .locator('xpath=ancestor::section[1]');
  await handoff.getByRole('button', { name: 'Prepare Local Handoff' }).click();
  const baselineDownload = page.waitForEvent('download');
  await planner.getByRole('button', { name: 'Download Plan JSON' }).click();
  const baselineStream = await (await baselineDownload).createReadStream();
  let baselineText = '';
  for await (const chunk of baselineStream ?? [])
    baselineText += chunk.toString();
  await planner.getByRole('button', { name: 'Revise With Gemini' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Revise Current Plan' }).first(),
  ).toBeVisible();
  const revisionGoal = planner.getByLabel(
    'What should change in this retained plan?',
  );
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await expect(revisionGoal).toBeFocused();
  await revisionGoal.scrollIntoViewIfNeeded();
  const revisionGoalBox = await revisionGoal.boundingBox();
  const revisionViewport = await page.evaluate(() => ({
    height: window.innerHeight,
    width: window.innerWidth,
  }));
  expect(revisionGoalBox, 'revision textarea should render').not.toBeNull();
  if (revisionGoalBox) {
    expect(revisionGoalBox.x).toBeGreaterThanOrEqual(0);
    expect(revisionGoalBox.x + revisionGoalBox.width).toBeLessThanOrEqual(
      revisionViewport.width,
    );
    expect(revisionGoalBox.y).toBeGreaterThanOrEqual(0);
    expect(revisionGoalBox.y).toBeLessThanOrEqual(revisionViewport.height);
  }
  await expect(planner).toContainText('Current Baseline');
  await expect(planner).toContainText('Stored Locally');
  await expect(planner).toContainText('Review Only');
  await expect(planner).toContainText('Unverified Proposal');
  await expect(planner).toContainText('Local Companion Proposal');
  await expect(planner).not.toContainText('authoritative');
  await expect(planner).not.toContainText('Generated Locally');
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(revisionGoal).toHaveValue(baselineGoal);
  await expect(planner).toContainText('Current Baseline');
  await expect(planner).toContainText('Stored Locally');
  await expect(planner).toContainText('Unverified Proposal');
  await expect(
    planner.getByRole('heading', { name: 'Revision Preflight', exact: true }),
  ).toHaveCount(1);
  await expect(
    planner.getByRole('img', {
      name: 'Planning target: exact gridded provider preview',
    }),
  ).toHaveCount(0);
  await revisionGoal.fill('Reduce haze without losing texture.');
  const revisionPostsBeforeConsent = outbound.length;
  const revisionJobsBeforeConsent = await page.evaluate(async () => {
    const { useAutomationJobsStore } =
      await import('/src/state/automationJobsStore.ts');
    return useAutomationJobsStore.getState().jobs.length;
  });
  const revisionLibraryDocumentsBeforeConsent = (
    await libraryApi(page).listProjects()
  )
    .find((candidate) => candidate.id === project.id)
    ?.documents.map((document) => ({
      id: document.id,
      version: document.version,
    }));
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  const revisionConsent = planner
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini revision attempt.' })
    .locator('input[type="checkbox"]');
  const revisionRemoteDataDisclosure = planner.locator(
    '#full-project-remote-data-disclosure',
  );
  await expect(revisionRemoteDataDisclosure).toBeVisible();
  await expectDomOrder(revisionRemoteDataDisclosure, revisionConsent);
  await expect(revisionConsent).toHaveAttribute(
    'aria-describedby',
    'full-project-remote-data-disclosure',
  );
  await expect(revisionConsent).toHaveAccessibleDescription(
    /unpaid quota.*Google products.*sensitive imagery/i,
  );
  expect(outbound).toHaveLength(revisionPostsBeforeConsent);
  expect(
    await page.evaluate(async () => {
      const { useAutomationJobsStore } =
        await import('/src/state/automationJobsStore.ts');
      return useAutomationJobsStore.getState().jobs.length;
    }),
  ).toBe(revisionJobsBeforeConsent);
  expect(
    (await libraryApi(page).listProjects())
      .find((candidate) => candidate.id === project.id)
      ?.documents.map((document) => ({
        id: document.id,
        version: document.version,
      })),
  ).toEqual(revisionLibraryDocumentsBeforeConsent);
  await expect(revisionConsent).not.toBeChecked();
  await revisionConsent.check();
  await planner
    .getByRole('button', { name: 'Stage Revised Plan for Comparison' })
    .click();
  const comparison = planner
    .getByRole('heading', { name: 'Plan Comparison' })
    .locator('xpath=ancestor::section[1]');
  await expect(comparison).toBeVisible();
  await expect(
    comparison.getByRole('heading', { name: 'Plan Comparison' }),
  ).toBeFocused();
  const candidateReviewTrigger = comparison.getByRole('button', {
    name: 'Review Candidate Plan',
    exact: true,
  });
  await expect(candidateReviewTrigger).toBeVisible();
  const comparisonCopy = comparison.getByRole('button', {
    name: 'Copy Comparison Summary',
    exact: true,
  });
  const comparisonDownload = comparison.getByRole('button', {
    name: 'Download Comparison Summary',
    exact: true,
  });
  await expect(comparisonCopy).toBeVisible();
  await expect(comparisonDownload).toBeVisible();
  const comparisonOutboundCount = outbound.length;
  const comparisonDocumentCount =
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length ?? 0;
  const comparisonJobsCount = await page
    .getByRole('dialog', { name: 'Automation Jobs' })
    .count();
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await comparison.scrollIntoViewIfNeeded();
  await comparisonCopy.scrollIntoViewIfNeeded();
  await expect(comparisonCopy).toHaveCSS('min-height', '44px');
  await expect(comparisonDownload).toHaveCSS('min-height', '44px');
  await expectViewportReachableControl(page, comparisonCopy);
  await comparisonDownload.scrollIntoViewIfNeeded();
  await expectViewportReachableControl(page, comparisonDownload);
  await comparisonCopy.click();
  await expect(
    planner
      .locator('[role="status"]')
      .filter({ hasText: 'Comparison summary copied locally.' }),
  ).toHaveText('Comparison summary copied locally.');
  const comparisonMarkdown = await page.evaluate(
    () =>
      (window as Window & { __gimpshopClipboardText?: string })
        .__gimpshopClipboardText ?? '',
  );
  expect(
    comparisonMarkdown.startsWith('# GIMPshop Web Plan Comparison\n\n'),
  ).toBe(true);
  for (const safeField of [
    'Current source: Local Companion Proposal.',
    'Candidate source: Local Companion Proposal.',
    'Overall: changed.',
    '## Targets\n\n- Current 1; candidate 1; added 0; removed 0; changed 0; order changed no; representative changed no.',
    '## Replayable Batch\n\n- Presence: changed. Current steps: 2. Candidate steps: 3. Snapshots changed: no.',
    '## Other Comparison Signals',
    '- Metadata changed: yes.',
    '- Private review references changed: no.',
    '- One-time proposals: current 0; candidate 0; added 0; removed 0; order changed no; changed no.',
    '- Planning-only proposals: current 0; candidate 0; added 0; removed 0; order changed no; changed no.',
    '- Capability gaps: current 0; candidate 0; added 0; removed 0; order changed no; changed no.',
    'Local descriptive comparison only. No approval, provider, canary, Jobs, or execution authority is conveyed.',
  ]) {
    expect(comparisonMarkdown).toContain(safeField);
  }
  const baselineFingerprint = (
    JSON.parse(baselineCanonicalJson ?? '{}') as { planFingerprint?: string }
  ).planFingerprint;
  const candidateFingerprint = (
    JSON.parse(candidateCanonicalJson ?? '{}') as { planFingerprint?: string }
  ).planFingerprint;
  const privateComparisonValues = [
    candidateSentinel,
    'private goal',
    'private provider',
    'private model',
    'Gemini test route',
    'gemini-3.5-flash-lite',
    'request-sent',
    'plan-validated',
    'Reviewer Annotations',
    'Agree',
    'handoff',
    'baseline-retained-baseline',
    'revision-retained-baseline',
    'Retained Baseline',
    'Retained Revision',
    'Denoise and export a new PNG copy.',
    'Reduce haze and export a new PNG copy.',
    'product-cleanup',
    'e2e',
    'baseline',
    'revision',
    'Private capability gap',
    project.id,
    project.name,
    project.documents[0]?.id,
    project.documents[0]?.title,
    baselineFingerprint,
    candidateFingerprint,
  ].filter((value): value is string => Boolean(value));
  for (const privateValue of privateComparisonValues)
    expect(comparisonMarkdown).not.toContain(privateValue);
  await page.evaluate(() => {
    const urlConstructor = URL as typeof URL & {
      __gimpshopNativeCreateObjectURL?: typeof URL.createObjectURL;
    };
    urlConstructor.__gimpshopNativeCreateObjectURL =
      urlConstructor.createObjectURL.bind(urlConstructor);
    Object.defineProperty(urlConstructor, 'createObjectURL', {
      configurable: true,
      value: () => {
        throw new Error('forced comparison summary download failure');
      },
    });
  });
  await comparisonDownload.click();
  await expect(planner.getByRole('alert')).toHaveText(
    'The comparison summary could not be downloaded. The current plan and candidate comparison remain unchanged.',
  );
  await expect(comparison).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as Window & { __gimpshopClipboardText?: string })
          .__gimpshopClipboardText ?? '',
    ),
  ).toBe(comparisonMarkdown);
  await page.evaluate(() => {
    const urlConstructor = URL as typeof URL & {
      __gimpshopNativeCreateObjectURL?: typeof URL.createObjectURL;
    };
    if (urlConstructor.__gimpshopNativeCreateObjectURL) {
      Object.defineProperty(urlConstructor, 'createObjectURL', {
        configurable: true,
        value: urlConstructor.__gimpshopNativeCreateObjectURL,
      });
      delete urlConstructor.__gimpshopNativeCreateObjectURL;
    }
  });
  const comparisonDownloadPromise = page.waitForEvent('download');
  await comparisonDownload.click();
  await expect(
    planner
      .locator('[role="status"]')
      .filter({ hasText: 'Comparison summary download started locally.' }),
  ).toHaveText('Comparison summary download started locally.');
  const comparisonDownloadEvent = await comparisonDownloadPromise;
  expect(comparisonDownloadEvent.suggestedFilename()).toBe(
    'gimpshop-project-plan-comparison.md',
  );
  const comparisonDownloadStream =
    await comparisonDownloadEvent.createReadStream();
  const comparisonDownloadChunks: Buffer[] = [];
  for await (const chunk of comparisonDownloadStream ?? [])
    comparisonDownloadChunks.push(Buffer.from(chunk));
  expect(
    Buffer.concat(comparisonDownloadChunks).equals(
      Buffer.from(comparisonMarkdown),
    ),
  ).toBe(true);
  expect(outbound).toHaveLength(comparisonOutboundCount);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
  ).toBe(comparisonDocumentCount);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(comparisonJobsCount);
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(planner).not.toContainText(candidateSentinel);
  await expect(planner).not.toContainText(
    'Reduce haze without losing texture.',
  );
  await candidateReviewTrigger.click();
  const candidateReview = page.getByRole('dialog', {
    name: 'Candidate Plan Review',
  });
  await expect(candidateReview).toBeVisible();
  await expect(
    candidateReview.getByText('Local Review', { exact: true }),
  ).toBeVisible();
  await expect(
    candidateReview.getByText('Unverified Proposal', { exact: true }),
  ).toBeVisible();
  await expect(
    candidateReview.getByText('Current Plan Unchanged', { exact: true }),
  ).toBeVisible();
  await expect(candidateReview).toContainText(
    'Review does not approve, queue, run, contact provider, or authorize.',
  );
  await expect(candidateReview).toContainText('Candidate Scope');
  await expect(candidateReview).toContainText('1 target');
  await expect(candidateReview).toContainText('Replayable Steps');
  await expect(candidateReview).toContainText('Denoise');
  await expect(candidateReview).toContainText('Dehaze');
  await expect(candidateReview).toContainText(
    'Reduce haze without losing texture.',
  );
  await expect(candidateReview).not.toContainText(candidateSentinel);
  await expect(
    candidateReview.locator('#candidate-exact-json-content'),
  ).toHaveCount(0);
  const copyCandidateJson = candidateReview.getByRole('button', {
    name: 'Copy Candidate JSON',
    exact: true,
  });
  await expect(copyCandidateJson).toHaveCount(0);
  const showCandidateJson = candidateReview.getByRole('button', {
    name: 'Show Exact Candidate JSON',
  });
  await expect(showCandidateJson).toBeVisible();
  await showCandidateJson.click();
  const exactCandidateJson = candidateReview.locator(
    '#candidate-exact-json-content',
  );
  await expect(exactCandidateJson).toBeVisible();
  await expect(exactCandidateJson).toContainText(candidateSentinel);
  const exactCandidateText = await exactCandidateJson.textContent();
  expect(exactCandidateText).toBe(candidateCanonicalJson);
  expect(() => JSON.parse(exactCandidateText ?? '')).not.toThrow();
  expect(JSON.parse(exactCandidateText ?? '')).toMatchObject({
    planFingerprint: expect.any(String),
  });
  const exactCandidateBytes = Buffer.from(exactCandidateText ?? '', 'utf8');
  expect(
    exactCandidateBytes.equals(
      Buffer.from(candidateCanonicalJson ?? '', 'utf8'),
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await copyCandidateJson.scrollIntoViewIfNeeded();
  await expect(copyCandidateJson).toBeVisible();
  await expect(copyCandidateJson).toHaveCSS('min-height', '44px');
  await expectViewportReachableControl(page, copyCandidateJson);
  const candidateCopyOutboundCount = outbound.length;
  const candidateCopyDocumentCount =
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length ?? 0;
  const candidateCopyJobsCount = await page
    .getByRole('dialog', { name: 'Automation Jobs' })
    .count();
  await page.evaluate(() => {
    const clipboard = navigator.clipboard as Clipboard & {
      __gimpshopNativeWriteText?: typeof navigator.clipboard.writeText;
    };
    clipboard.__gimpshopNativeWriteText = clipboard.writeText.bind(clipboard);
    Object.defineProperty(clipboard, 'writeText', {
      configurable: true,
      value: async () => {
        throw new Error('forced candidate copy failure');
      },
    });
  });
  await copyCandidateJson.click();
  await expect(candidateReview.getByRole('alert')).toHaveText(
    'The candidate JSON could not be copied. The current plan and local candidate review remain unchanged.',
  );
  await expect(candidateReview).toBeVisible();
  expect(outbound).toHaveLength(candidateCopyOutboundCount);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
  ).toBe(candidateCopyDocumentCount);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(candidateCopyJobsCount);
  await page.evaluate(() => {
    const clipboard = navigator.clipboard as Clipboard & {
      __gimpshopNativeWriteText?: typeof navigator.clipboard.writeText;
    };
    if (clipboard.__gimpshopNativeWriteText) {
      Object.defineProperty(clipboard, 'writeText', {
        configurable: true,
        value: clipboard.__gimpshopNativeWriteText,
      });
      delete clipboard.__gimpshopNativeWriteText;
    }
  });
  await copyCandidateJson.click();
  await expect(candidateReview.getByRole('status')).toHaveText(
    'Candidate JSON copied locally.',
  );
  const copiedCandidateText = await page.evaluate(
    () =>
      (window as Window & { __gimpshopClipboardText?: string })
        .__gimpshopClipboardText ?? '',
  );
  expect(
    Buffer.from(copiedCandidateText, 'utf8').equals(exactCandidateBytes),
  ).toBe(true);
  await candidateReview
    .getByRole('button', { name: 'Hide Exact Candidate JSON' })
    .click();
  await expect(copyCandidateJson).toHaveCount(0);
  await expect(
    candidateReview
      .locator('[role="status"]')
      .filter({ hasText: 'Candidate JSON copied locally.' }),
  ).toHaveCount(0);
  await expect(
    candidateReview.locator('#candidate-exact-json-content'),
  ).toHaveCount(0);
  await showCandidateJson.click();
  await expect(copyCandidateJson).toBeVisible();
  await expect(
    candidateReview.locator('#candidate-exact-json-content'),
  ).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => {
    const urlConstructor = URL as typeof URL & {
      __gimpshopNativeCreateObjectURL?: typeof URL.createObjectURL;
    };
    urlConstructor.__gimpshopNativeCreateObjectURL =
      urlConstructor.createObjectURL.bind(urlConstructor);
    Object.defineProperty(urlConstructor, 'createObjectURL', {
      configurable: true,
      value: () => {
        throw new Error('forced candidate download failure');
      },
    });
  });
  await candidateReview
    .getByRole('button', { name: 'Download Candidate JSON' })
    .click();
  await expect(candidateReview).toBeVisible();
  await expect(candidateReview.getByRole('alert')).toHaveText(
    'The candidate JSON could not be downloaded. The current plan and local candidate review remain unchanged.',
  );
  expect(outbound).toHaveLength(2);
  await page.evaluate(() => {
    const urlConstructor = URL as typeof URL & {
      __gimpshopNativeCreateObjectURL?: typeof URL.createObjectURL;
    };
    if (urlConstructor.__gimpshopNativeCreateObjectURL) {
      Object.defineProperty(urlConstructor, 'createObjectURL', {
        configurable: true,
        value: urlConstructor.__gimpshopNativeCreateObjectURL,
      });
      delete urlConstructor.__gimpshopNativeCreateObjectURL;
    }
  });
  await expect(
    candidateReview.getByRole('button', { name: 'Download Candidate JSON' }),
  ).toHaveCSS('min-height', '44px');
  const candidateDownloadPromise = page.waitForEvent('download');
  await candidateReview
    .getByRole('button', { name: 'Download Candidate JSON' })
    .click();
  await expect(candidateReview.getByRole('status')).toContainText(
    'Candidate JSON download started locally.',
  );
  const candidateDownload = await candidateDownloadPromise;
  expect(candidateDownload.suggestedFilename()).toBe(
    'gimpshop-project-intent-candidate.json',
  );
  const candidateDownloadStream = await candidateDownload.createReadStream();
  let candidateDownloadText = '';
  for await (const chunk of candidateDownloadStream ?? [])
    candidateDownloadText += chunk.toString();
  expect(candidateDownloadText).toBe(candidateCanonicalJson);
  expect(
    Buffer.from(candidateDownloadText, 'utf8').equals(exactCandidateBytes),
  ).toBe(true);
  expect(JSON.parse(candidateDownloadText)).toMatchObject({
    planFingerprint: expect.any(String),
  });
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await assertNoViewportOverflow(page);
  const candidateDialogBox = await candidateReview.boundingBox();
  const candidateViewport = await page.evaluate(() => ({
    height: window.innerHeight,
    width: window.innerWidth,
  }));
  expect(
    candidateDialogBox,
    'candidate review dialog should render',
  ).not.toBeNull();
  if (candidateDialogBox) {
    expect(candidateDialogBox.x).toBeGreaterThanOrEqual(0);
    expect(candidateDialogBox.x + candidateDialogBox.width).toBeLessThanOrEqual(
      candidateViewport.width,
    );
  }
  await expect(
    candidateReview.getByRole('heading', { name: 'Candidate Plan Review' }),
  ).toBeVisible();
  await expect(
    candidateReview.getByText('Local Review', { exact: true }),
  ).toBeVisible();
  await expect(
    candidateReview.getByText('Unverified Proposal', { exact: true }),
  ).toBeVisible();
  await expect(
    candidateReview.getByText('Current Plan Unchanged', { exact: true }),
  ).toBeVisible();
  const zoomedCandidateDownload = candidateReview.getByRole('button', {
    name: 'Download Candidate JSON',
  });
  const zoomedCandidateClose = candidateReview.getByRole('button', {
    name: 'Close Review',
  });
  await expect(zoomedCandidateDownload).toHaveCSS('min-height', '44px');
  await expect(zoomedCandidateClose).toHaveCSS('min-height', '44px');
  await zoomedCandidateDownload.scrollIntoViewIfNeeded();
  await expectViewportReachableControl(page, zoomedCandidateDownload);
  await zoomedCandidateClose.scrollIntoViewIfNeeded();
  await expectViewportReachableControl(page, zoomedCandidateClose);
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  await candidateReview.getByRole('button', { name: 'Close Review' }).click();
  await expect(candidateReview).toBeHidden();
  await expect(candidateReviewTrigger).toBeFocused();
  expect(outbound).toHaveLength(2);
  await expect(comparison).toBeVisible();
  await expect(annotations).toContainText('1 of 2 items assessed');
  await expect(handoff).toContainText('Local AI Treatment handoff prepared.');
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(1);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  const revisionOutbound = JSON.stringify(outbound[1]);
  expect(revisionOutbound).not.toContain(baselineGoal);
  expect(revisionOutbound).not.toContain('Agree');
  expect(revisionOutbound).not.toContain('handoff');
  expect(revisionOutbound).not.toContain('Retained baseline revision');
  const stagedDownload = page.waitForEvent('download');
  await planner.getByRole('button', { name: 'Download Plan JSON' }).click();
  const stagedStream = await (await stagedDownload).createReadStream();
  let stagedText = '';
  for await (const chunk of stagedStream ?? []) stagedText += chunk.toString();
  expect(stagedText).toBe(baselineText);
  await comparison.getByRole('button', { name: 'Keep Current Plan' }).click();
  await expect(
    planner.getByRole('heading', { name: 'Plan Comparison' }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('button', { name: 'Revise With Gemini' }),
  ).toBeFocused();
  await planner.getByRole('button', { name: 'Revise With Gemini' }).click();
  await planner
    .getByLabel('What should change in this retained plan?')
    .fill('Reduce haze without losing texture.');
  await planner.getByRole('button', { name: 'Show What Gemini Sees' }).click();
  await planner
    .locator('label')
    .filter({ hasText: 'I allow one Local Gemini revision attempt.' })
    .locator('input[type="checkbox"]')
    .check();
  await planner
    .getByRole('button', { name: 'Stage Revised Plan for Comparison' })
    .click();
  await expect(
    comparison.getByRole('button', { name: 'Replace Current Plan' }),
  ).toBeVisible();
  await comparison
    .getByRole('button', { name: 'Replace Current Plan' })
    .click();
  await expect(annotations).toContainText('0 of 3 items assessed');
  await expect(
    handoff.getByRole('button', { name: 'Prepare Local Handoff' }),
  ).toBeVisible();
  await expect(
    planner.getByText('Reduce haze without losing texture.', { exact: true }),
  ).toBeVisible();
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(1);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await planner
    .getByRole('button', { name: 'Start Over' })
    .scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expectViewportReachableControl(
    page,
    planner.getByRole('button', { name: 'Start Over' }),
  );
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  browserErrors.assertClean();
});

test('keeps AI Treatment plan changes local, advisory, and bound to a fresh canary', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'AI Treatment plan changes');
  await dropImagePngsOnto(page, detail, ['plan-changes-target.png']);
  await expect
    .poll(
      async () =>
        (await libraryApi(page).listProjects()).find(
          (candidate) => candidate.name === 'AI Treatment plan changes',
        )?.documents.length,
    )
    .toBe(1);
  // The disposable canary opens a temporary editor tab, so retain a source
  // tab while returning to the project route for this end-to-end journey.
  await openProjectPhotoDetails(page, detail.locator('[data-project-doc-tile]').first());
  await detail.locator('[data-project-doc-open]').first().click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await page.getByRole('button', { name: 'Open the Project Hub' }).click();
  await expect(detail).toBeVisible();
  const project = (await libraryApi(page).listProjects()).find(
    (candidate) => candidate.name === 'AI Treatment plan changes',
  );
  const target = project?.documents[0];
  expect(project).toBeDefined();
  expect(target).toBeDefined();
  if (!project || !target) return;
  const buildPlan = async (action: 'denoise' | 'dehaze', marker: string) =>
    page.evaluate(
      async ({ action, marker, projectId, projectUpdatedAt, targetId }) => {
        const plans = await import('/src/lib/automation/project/aiTreatmentPlan.ts');
        const artifact = plans.createAiTreatmentPlanArtifact({
          goal: `private goal ${marker}`,
          modelLabel: `private model ${marker}`,
          projectId,
          projectUpdatedAt,
          providerLabel: `private provider ${marker}`,
          recipeSnapshot: {
            description: `private description ${marker}`,
            id: `private-recipe-${marker}`,
            loop: 'product-cleanup',
            name: `private name ${marker}`,
            steps: [
              { height: 900, type: 'resize-canvas', width: 1200 },
              { action, type: 'apply-photo-action' },
              {
                export: { fileSuffix: 'ai-treatment', format: 'png' },
                type: 'export',
              },
            ],
            tags: [marker],
          },
          selectedProjectRefIds: [targetId],
          toolCallSummaries: [
            {
              command: 'create-and-run-recipe-json',
              stepCount: 3,
              tool: `private tool ${marker}`,
            },
          ],
        });
        return plans.serializeAiTreatmentPlanArtifact(artifact);
      },
      {
        action,
        marker,
        projectId: project.id,
        projectUpdatedAt: project.updatedAt,
        targetId: target.id,
      },
    );
  const firstPlan = await buildPlan('denoise', 'first-private-marker');
  const changedPlan = await buildPlan('dehaze', 'second-private-marker');
  const planner = await openAutomation(page, detail);
  const planInput = planner
    .locator('label')
    .filter({ hasText: 'Import Gemini Plan JSON' })
    .locator('input[type="file"]');
  const importPlan = async (name: string, text: string) => {
    await planInput.setInputFiles({
      buffer: Buffer.from(text),
      mimeType: 'application/json',
      name,
    });
  };
  const importAnotherPlan = async (name: string, text: string) => {
    await planner.getByLabel('Import Another Gemini Plan').setInputFiles({
      buffer: Buffer.from(text),
      mimeType: 'application/json',
      name,
    });
  };
  await importPlan('first-plan.json', firstPlan);
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Plan Changes' }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('button', { name: 'Run 1 Disposable Local Canary' }),
  ).toBeEnabled();
  await planner
    .getByRole('button', { name: 'Run 1 Disposable Local Canary' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(
    planner.getByRole('button', { name: /Approve & Queue/ }),
  ).toBeEnabled();

  await importAnotherPlan('changed-plan.json', changedPlan);
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible();
  const changes = planner
    .getByRole('heading', { name: 'Plan Changes' })
    .locator('xpath=ancestor::section[1]');
  await expect(changes).toBeFocused();
  await expect(changes).toContainText('Local Only');
  await expect(changes).toContainText('Advisory');
  await expect(changes).toContainText('Unverified');
  await expect(changes).toContainText(
    'No prior canary carries forward. Run a fresh disposable local canary for the current plan.',
  );
  const safeDetails = changes.getByText('View Safe Change Summary', {
    exact: true,
  });
  await expect(
    safeDetails.locator('xpath=ancestor::details[1]'),
  ).not.toHaveAttribute('open', '');
  await expect(changes).not.toContainText('second-private-marker');
  await expect(changes).not.toContainText('private goal');
  await expect(changes).not.toContainText('private provider');
  await expect(changes).not.toContainText('private model');
  await expect(changes).not.toContainText(target.id);
  await expect(
    planner.getByRole('button', { name: /Approve & Queue/ }),
  ).toHaveCount(0);
  const generateChangedCanary = planner.getByRole('button', {
    name: 'Run 1 Disposable Local Canary',
  });
  await expect(generateChangedCanary).toBeVisible();
  await expectDomOrder(
    changes.getByRole('heading', { name: 'Plan Changes', exact: true }),
    generateChangedCanary,
  );
  await safeDetails.click();
  await expect(changes).toContainText('Not available for one or both plans');
  await expect(changes).toContainText('Apply Dehaze');
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents,
  ).toHaveLength(1);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);

  await importAnotherPlan('same-changed-plan.json', changedPlan);
  await expect(changes).toBeFocused();
  await expect(changes).toContainText(
    'No Semantic Changes from the previous plan reviewed in this workspace.',
  );
  await expect(
    planner.getByRole('button', { name: /Approve & Queue/ }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('button', { name: 'Run 1 Disposable Local Canary' }),
  ).toBeVisible();
  const safeDetailsSection = safeDetails.locator('xpath=ancestor::details[1]');
  if ((await safeDetailsSection.getAttribute('open')) !== null)
    await safeDetails.click();
  await expect(safeDetailsSection).not.toHaveAttribute('open', '');
  await page.setViewportSize({ width: 375, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });
  await changes.scrollIntoViewIfNeeded();
  await assertNoViewportOverflow(page);
  await expectViewportReachableControl(page, safeDetails);
  await page.keyboard.press('Tab');
  await expect(generateChangedCanary).toBeFocused();
  await expect(generateChangedCanary).toBeEnabled();
  await generateChangedCanary.click();
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toBeVisible({ timeout: 45_000 });
  const canaryBeforeResult = planner.getByRole('heading', {
    name: 'Canary · Before → Result',
    exact: true,
  });
  const reviewPlanChanges = planner.getByRole('heading', {
    name: 'Plan Changes',
    exact: true,
  });
  const completeTreatmentSteps = planner.getByRole('heading', {
    name: 'Complete Treatment Steps',
    exact: true,
  });
  await expect(canaryBeforeResult).toBeVisible();
  await expect(reviewPlanChanges).toBeVisible();
  await expect(completeTreatmentSteps).toBeVisible();
  await expectDomOrder(canaryBeforeResult, reviewPlanChanges);
  await expectDomOrder(reviewPlanChanges, completeTreatmentSteps);
  const reviewSurface = canaryBeforeResult.locator('xpath=ancestor::main[1]');
  await reviewSurface.evaluate((element) => {
    element.scrollTop = 0;
  });
  const reviewScrollBefore = await reviewSurface.evaluate(
    (element) => element.scrollTop,
  );
  await reviewSurface.hover();
  await page.mouse.wheel(0, 600);
  await expect
    .poll(() => reviewSurface.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(reviewScrollBefore);
  const reviewViewportWidth = await page.evaluate(() => window.innerWidth);
  const canaryFigures = [
    planner.locator('figure').filter({ hasText: /Canary Before ·/ }),
    planner.locator('figure').filter({ hasText: /Canary Result ·/ }),
  ];
  for (const figure of canaryFigures) {
    await expect(figure).toHaveCount(1);
    await figure.scrollIntoViewIfNeeded();
    const figureBox = await figure.boundingBox();
    expect(figureBox, 'canary figure should render').not.toBeNull();
    if (!figureBox) continue;
    expect(figureBox.x).toBeGreaterThanOrEqual(0);
    expect(figureBox.x + figureBox.width).toBeLessThanOrEqual(
      reviewViewportWidth,
    );
  }
  await page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
  browserErrors.assertClean();
});

test('imports a strict text-treatment plan, reviews a real canary, and queues one target', async ({
  page,
}, testInfo: TestInfo) => {
  const browserErrors = collectBrowserErrors(page);
  let providerPosts = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().includes('/__gimpshop/local-ai/')
    )
      providerPosts += 1;
  });
  await openFreshEditor(page);
  const createdProject = await libraryApi(page).createProject(
    'AI Treatment text canary journey',
  );
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();
  await page.locator(`[data-project-card="${createdProject.id}"]`).click();
  const detail = page.locator(`[data-project-detail="${createdProject.id}"]`);
  await expect(detail).toBeVisible();
  await dropImagePngsOnto(page, detail, ['text-canary-target.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);

  // Keep a real editor document active while the canary opens its disposable
  // tab. Starting from the Hub has no source tab, so cleanup would correctly
  // return to the Hub and hide the planner.
  await openProjectPhotoDetails(page, detail.locator('[data-project-doc-tile]').first());
  await detail.locator('[data-project-doc-open]').first().click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await page.getByRole('button', { name: 'Open the Project Hub' }).click();
  await expect(page.locator('#project-hub')).toBeVisible();
  // Returning from the editor preserves the project-detail route, so no second
  // card click is necessary (and would target a hidden card behind the detail).
  const reopenedDetail = page.locator(
    `[data-project-detail="${createdProject.id}"]`,
  );
  await expect(reopenedDetail).toBeVisible();

  const projects = await libraryApi(page).listProjects();
  const project = projects.find(
    (candidate) => candidate.name === 'AI Treatment text canary journey',
  );
  expect(
    project,
    'snapshot-backed project should remain in the local Library',
  ).not.toBeUndefined();
  const target = project?.documents[0];
  expect(
    target,
    'dropped PNG should produce a project document reference',
  ).not.toBeUndefined();
  if (!project || !target) return;

  // Use the real browser module to construct and fingerprint the current
  // artifact version. The test never invents a hash or hand-waves validation.
  const planJson = await page.evaluate(
    async ({ projectId, projectUpdatedAt, documentRefId }) => {
      const planModule = await import('/src/lib/automation/project/aiTreatmentPlan.ts');
      const recipe = {
        description:
          'Resize the canvas, add a small proof label, then export a new PNG.',
        id: 'e2e-ai-treatment-text-proof',
        loop: 'product-cleanup' as const,
        name: 'AI Treatment Text Proof',
        steps: [
          { type: 'resize-canvas' as const, width: 1200, height: 900 },
          {
            type: 'add-text-layer' as const,
            text: {
              color: '#ffffff',
              content: 'E2E',
              fontSize: 8,
              name: 'E2E Proof Label',
              position: { x: 1, y: 1 },
            },
          },
          {
            type: 'export' as const,
            export: { fileSuffix: 'ai-treatment', format: 'png' as const },
          },
        ],
        tags: ['ai-treatment', 'e2e'],
      };
      const artifact = planModule.createAiTreatmentPlanArtifact({
        goal: 'Resize, add a visible proof label, and create a new PNG while leaving the source untouched.',
        modelLabel: 'gemini-3.5-flash-lite',
        projectId,
        projectUpdatedAt,
        providerLabel: 'Imported E2E plan',
        recipeSnapshot: recipe,
        selectedProjectRefIds: [documentRefId],
        toolCallSummaries: [
          {
            command: 'create-and-run-recipe-json',
            stepCount: recipe.steps.length,
            tool: 'run-recipe-json',
          },
        ],
      });
      return planModule.serializeAiTreatmentPlanArtifact(artifact);
    },
    {
      documentRefId: target.id,
      projectId: project.id,
      projectUpdatedAt: project.updatedAt,
    },
  );

  const planner = await openAutomation(page, reopenedDetail);
  // Start with unrelated local examples. Importing a portable plan must clear
  // them and show the plan as a self-contained reviewed artifact.
  const exampleRadio = planner.getByRole('radio', {
    name: 'Match a Before & After',
  });
  await exampleRadio.focus();
  await page.keyboard.press('Space');
  await planner.getByRole('button', { name: 'Continue' }).click();
  const originalInput = planner.getByLabel('Upload Original');
  const desiredInput = planner.getByLabel('Upload Desired Result');
  await originalInput.setInputFiles({
    name: 'text-plan-before.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG,
  });
  await desiredInput.setInputFiles({
    name: 'text-plan-after.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG,
  });

  const planInput = planner
    .locator('label')
    .filter({ hasText: 'Import Gemini Plan JSON' })
    .locator('input[type="file"]');
  await planInput.setInputFiles({
    name: 'e2e-ai-treatment-plan.json',
    mimeType: 'application/json',
    buffer: Buffer.from(planJson),
  });
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible();
  await expect(planner).toContainText('Imported validated recipe');
  await expect(planner).toContainText('Imported plans are validated artifacts');
  await expect(
    planner.getByRole('region', { name: 'Planning Receipt' }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('img', {
      name: 'Original example: text-plan-before.png',
    }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('img', {
      name: 'Desired-result example: text-plan-after.png',
    }),
  ).toHaveCount(0);
  await expect(planner).toContainText(
    'Resize, add a visible proof label, and create a new PNG',
  );
  await expect(planner).toContainText(
    'Review the complete treatment steps above. Running one disposable canary is a separate local action; it does not contact Gemini, approve the plan, or queue the rollout.',
  );
  const canaryDocumentCount =
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length ?? 0;
  const canaryJobsCount = await page
    .getByRole('dialog', { name: 'Automation Jobs' })
    .count();
  const runCanary = planner.getByRole('button', {
    name: 'Run 1 Disposable Local Canary',
  });

  const closeWhileCanaryRuns = planner.getByRole('button', {
    exact: true,
    name: 'Close',
  });
  try {
    await page.evaluate(() => {
      const locks = navigator.locks;
      const originalDescriptor = Object.getOwnPropertyDescriptor(locks, 'request');
      const nativeRequest = locks.request.bind(locks);
      let blockNextAutomationLock = true;
      let canaryLockEntered = false;
      let releaseCanaryLock: () => void = () => {};
      const canaryLockReleased = new Promise<void>((resolve) => {
        releaseCanaryLock = resolve;
      });
      const wrappedRequest = <T,>(
        name: string,
        optionsOrCallback: LockOptions | LockGrantedCallback<T>,
        callback?: LockGrantedCallback<T>,
      ): Promise<T> => {
        const requestNative = () =>
          typeof optionsOrCallback === 'function'
            ? nativeRequest(name, optionsOrCallback)
            : nativeRequest(name, optionsOrCallback, callback!);
        if (
          blockNextAutomationLock &&
          (name === 'gimpshop-automation-execution' ||
            name.startsWith('gimpshop-automation-execution:'))
        ) {
          blockNextAutomationLock = false;
          canaryLockEntered = true;
          return canaryLockReleased.then(requestNative);
        }
        return requestNative();
      };
      Object.defineProperty(locks, 'request', {
        configurable: true,
        value: wrappedRequest,
      });
      const gateWindow = window as Window & {
        __aiTreatmentCanaryLockGate?: {
          readonly entered: boolean;
          release: () => void;
        };
      };
      gateWindow.__aiTreatmentCanaryLockGate = {
        get entered() {
          return canaryLockEntered;
        },
        release: () => {
          blockNextAutomationLock = false;
          if (originalDescriptor) {
            Object.defineProperty(locks, 'request', originalDescriptor);
          } else {
            Reflect.deleteProperty(locks, 'request');
          }
          releaseCanaryLock();
          delete gateWindow.__aiTreatmentCanaryLockGate;
        },
      };
    });
    await runCanary.evaluate((button) => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        (
          window as Window & {
            __aiTreatmentCanaryLockGate?: { readonly entered: boolean };
          }
        ).__aiTreatmentCanaryLockGate?.entered === true,
      undefined,
      { timeout: 15_000 },
    );
    expect(providerPosts).toBe(0);
    await expect(
      planner.getByRole('heading', { name: 'Applying Disposable Canary' }),
    ).toBeVisible();
    await expect(closeWhileCanaryRuns).toBeDisabled();
    await expect(planner).toContainText(
      'Wait for the disposable canary to finish before closing this workspace.',
    );
    await page.keyboard.press('Escape');
    await expect(planner).toBeVisible();
  } finally {
    if (!page.isClosed()) {
      await page.evaluate(() => {
        (
          window as Window & {
            __aiTreatmentCanaryLockGate?: { release: () => void };
          }
        ).__aiTreatmentCanaryLockGate?.release();
      });
    }
  }
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toBeVisible({ timeout: 45_000 });
  expect(providerPosts).toBe(0);
  expect(
    (await libraryApi(page).listProjects()).find(
      (candidate) => candidate.id === project.id,
    )?.documents.length,
  ).toBe(canaryDocumentCount);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(canaryJobsCount);
  await expect(closeWhileCanaryRuns).toBeEnabled();
  await expect(
    planner.getByRole('heading', {
      name: 'Teaching Example · Original → Desired',
    }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('heading', { name: 'Canary · Before → Result' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', {
      name: 'Teaching example original: text-plan-before.png',
    }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('img', {
      name: 'Teaching example desired result: text-plan-after.png',
    }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('img', { name: /Before canary:/ }),
  ).toBeVisible();
  await expect(
    planner.getByRole('img', { name: /Disposable canary result:/ }),
  ).toBeVisible();
  await expect(planner).toContainText(
    'Mutation steps: Resize canvas: 1200 × 900, Add text layer: E2E',
  );
  await expect(planner).toContainText(
    'This canary proves the exact recipe on one representative target',
  );
  await expect(planner).toContainText(
    'not identical appearance across heterogeneous targets',
  );
  await expect(planner).toContainText('review the reports after rollout');
  await expect(planner).toContainText('The canary was discarded');
  await expect(planner).toContainText(
    'The queued job attempts one flattened PNG copy per target; originals remain unchanged.',
  );

  const downloadPromise = page.waitForEvent('download', { timeout: 90_000 });
  await planner
    .getByRole('button', { name: 'Approve & Queue 1 Target' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Batch Treatment Submitted' }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(planner).toContainText('Approved AI treatment job queued.');
  await planner.getByRole('button', { name: 'View Jobs' }).click();

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /text-canary-target-ai-treatment\.png$/,
  );
  const downloadedPath = await download.path();
  expect(
    downloadedPath,
    'approved rollout should produce a browser download artifact',
  ).not.toBeNull();
  if (downloadedPath)
    await testInfo.attach('approved-ai-treatment-export.png', {
      path: downloadedPath,
      contentType: 'image/png',
    });

  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  const planMarker = JSON.parse(planJson).planFingerprint.slice(-8);
  const expectedJobName = await page.evaluate(async (serializedPlan) => {
    const model = await import(
      '/src/ui/automation/projectMission/projectAutomationModel.ts'
    );
    const artifact = JSON.parse(serializedPlan) as {
      planFingerprint: string;
      recipeSnapshot: { steps: unknown[] };
    };
    return model.projectAutomationAiTreatmentJobName(
      artifact.recipeSnapshot as never,
      artifact.planFingerprint,
    );
  }, planJson);
  expect(expectedJobName).toBe(`AI Treatment · Resize, Text · ${planMarker}`);
  const job = jobs.getByRole('article').filter({ hasText: expectedJobName });
  await expect(job).toBeVisible({ timeout: 30_000 });
  await expect(job).toContainText(/Queued|Running|Succeeded/);
  const technicalDetails = job.getByText('Technical Details').locator('..');
  await technicalDetails.locator('summary').click();
  await expect(technicalDetails).toContainText('Selected Targets');
  await expect(technicalDetails).toContainText('1');

  // The durable runner may still be encoding the export; when it reaches a
  // terminal report, assert user-facing outcome metrics rather than an opaque
  // job step count. A timeout here is a real execution boundary, not a fake pass.
  await expect
    .poll(async () => (await job.textContent()) ?? '', { timeout: 60_000 })
    .toContain(
      automationJobsBatchOutcomeSummary(automationJobStatusLabel('succeeded'), { processed: 1, skipped: 0, exported: 1 }),
    );
  browserErrors.assertClean();
});

test('imports a compound frozen-look plan, reviews ordered steps, and queues its PNG export', async ({
  page,
}, testInfo: TestInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const createdProject = await libraryApi(page).createProject(
    'AI Treatment portable look journey',
  );
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.locator(`[data-project-card="${createdProject.id}"]`).click();
  const detail = page.locator(`[data-project-detail="${createdProject.id}"]`);
  await expect(detail).toBeVisible();
  await dropImagePngsOnto(page, detail, ['look-canary-target.png']);
  await openProjectPhotoDetails(page, detail.locator('[data-project-doc-tile]').first());
  await detail.locator('[data-project-doc-open]').first().click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await page.getByRole('button', { name: 'Open the Project Hub' }).click();
  const reopenedDetail = page.locator(
    `[data-project-detail="${createdProject.id}"]`,
  );
  await expect(reopenedDetail).toBeVisible();

  const projects = await libraryApi(page).listProjects();
  const project = projects.find(
    (candidate) => candidate.id === createdProject.id,
  );
  const target = project?.documents[0];
  expect(
    target,
    'dropped PNG should produce a project document reference',
  ).not.toBeUndefined();
  if (!project || !target) return;

  // Construct the versioned snapshot from the app’s browser modules. The
  // imported plan contains the captured stack, not a provider response or a
  // live-preset lookup.
  const planJson = await page.evaluate(
    async ({ projectId, projectUpdatedAt, documentRefId }) => {
      const planModule = await import('/src/lib/automation/project/aiTreatmentPlan.ts');
      const snapshotsModule =
        await import('/src/lib/automation/project/lookPresetSnapshots.ts');
      const presetsModule = await import('/src/engine/ops/presets.ts');
      const preset = presetsModule.getPreset('vivid');
      if (!preset) throw new Error('Vivid fixture preset is unavailable.');
      const snapshot = snapshotsModule.captureLookPresetSnapshotV1(preset);
      const recipe: AutomationRecipe = {
        description:
          'Resize, denoise, apply captured Vivid, add fixed text, then export a new PNG.',
        id: 'e2e-ai-treatment-compound-proof',
        loop: 'product-cleanup' as const,
        name: 'AI Treatment Compound Proof',
        steps: [
          { type: 'resize-canvas' as const, width: 1200, height: 900 },
          { type: 'apply-photo-action' as const, action: 'denoise' },
          { type: 'apply-look-preset' as const, presetId: 'vivid' },
          {
            type: 'add-text-layer' as const,
            text: {
              color: '#ffffff',
              content: 'E2E',
              fontSize: 8,
              name: 'E2E Proof Label',
              position: { x: 1, y: 1 },
            },
          },
          {
            type: 'export' as const,
            export: { fileSuffix: 'ai-treatment', format: 'png' as const },
          },
        ],
        tags: ['ai-treatment', 'portable-look', 'e2e'],
      };
      const artifact = planModule.createAiTreatmentPlanArtifact({
        goal: 'Resize, denoise, give this project captured Vivid, label it, and keep the source untouched.',
        lookPresetSnapshots: [snapshot],
        modelLabel: 'Imported E2E plan',
        projectId,
        projectUpdatedAt,
        providerLabel: 'Imported E2E plan',
        recipeSnapshot: recipe,
        selectedProjectRefIds: [documentRefId],
        toolCallSummaries: [
          {
            command: 'create-and-run-recipe-json',
            stepCount: recipe.steps.length,
            tool: 'gimpshop.apply_recipe',
          },
        ],
      });
      return planModule.serializeAiTreatmentPlanArtifact(artifact);
    },
    {
      documentRefId: target.id,
      projectId: project.id,
      projectUpdatedAt: project.updatedAt,
    },
  );

  const planner = await openAutomation(page, reopenedDetail);
  await planner.getByText('Describe the Outcome', { exact: true }).click();
  await planner.getByRole('button', { name: 'Continue' }).click();
  const planInput = planner
    .locator('label')
    .filter({ hasText: 'Import Gemini Plan JSON' })
    .locator('input[type="file"]');
  await planInput.setInputFiles({
    name: 'e2e-ai-treatment-vivid-plan.json',
    mimeType: 'application/json',
    buffer: Buffer.from(planJson),
  });
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible();
  await expect(planner).toContainText('Vivid');
  await expect(planner).toContainText('Frozen Vivid look');
  await expect(planner).toContainText(
    'Includes Vibrance, Brightness-Contrast.',
  );
  await expect(planner).toContainText('non-destructive adjustments');
  await expect(planner).toContainText('flattened PNG copy');
  const readySteps = planner.getByRole('region', {
    name: 'Complete treatment steps',
  });
  await expect(readySteps).toContainText('Resize to 1200 × 900');
  await expect(readySteps).toContainText('Apply Frozen Vivid');
  await expect(readySteps).toContainText('Apply Denoise');
  await expect(readySteps).toContainText('Add Fixed Text');
  await expect(readySteps).toContainText('Export Fixed Flattened PNG');
  await expect(readySteps).toContainText('E2E');
  await expect(readySteps).toContainText('Position: 1, 1');
  await expect(readySteps).toContainText('Font size: 8');
  await expect(readySteps).toContainText(
    'Alignment: Unspecified (editor default)',
  );
  await expect(readySteps).toContainText('Style: regular');
  await expect(readySteps).toContainText('Color: #ffffff');
  expectTextInOrder((await readySteps.textContent()) ?? '', [
    'Resize to 1200 × 900',
    'Apply Denoise',
    'Apply Frozen Vivid',
    'Add Fixed Text',
    'Export Fixed Flattened PNG',
  ]);

  await planner
    .getByRole('button', { name: 'Run 1 Disposable Local Canary' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Review Disposable Canary' }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(planner).toContainText('Vivid');
  await expect(planner).toContainText('Frozen Vivid look');
  const reviewedSteps = planner.getByRole('region', {
    name: 'Complete treatment steps',
  });
  await expect(planner).toContainText(
    'Mutation steps: See the complete ordered recipe above',
  );
  await expect(reviewedSteps).toContainText('Mutation Steps');
  await expect(reviewedSteps).toContainText('Resize to 1200 × 900');
  await expect(reviewedSteps).toContainText('Apply Frozen Vivid');
  await expect(reviewedSteps).toContainText('Apply Denoise');
  await expect(reviewedSteps).toContainText('Add Fixed Text');
  await expect(reviewedSteps).toContainText('E2E');
  await expect(reviewedSteps).toContainText('Position: 1, 1');
  await expect(reviewedSteps).toContainText('Font size: 8');
  await expect(reviewedSteps).toContainText('Final Export');
  await expect(reviewedSteps).toContainText('Export Fixed Flattened PNG');
  expectTextInOrder((await reviewedSteps.textContent()) ?? '', [
    'Resize to 1200 × 900',
    'Apply Denoise',
    'Apply Frozen Vivid',
    'Add Fixed Text',
    'Export Fixed Flattened PNG',
  ]);

  const downloadPromise = page.waitForEvent('download', { timeout: 90_000 });
  await planner
    .getByRole('button', { name: 'Approve & Queue 1 Target' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Batch Treatment Submitted' }),
  ).toBeVisible({ timeout: 30_000 });
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /look-canary-target-ai-treatment\.png$/,
  );
  const downloadedPath = await download.path();
  if (downloadedPath)
    await testInfo.attach('approved-ai-treatment-vivid-export.png', {
      path: downloadedPath,
      contentType: 'image/png',
    });

  await planner.getByRole('button', { name: 'View Jobs' }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  const planMarker = JSON.parse(planJson).planFingerprint.slice(-8);
  const expectedJobName = await page.evaluate(async (serializedPlan) => {
    const model = await import(
      '/src/ui/automation/projectMission/projectAutomationModel.ts'
    );
    const artifact = JSON.parse(serializedPlan) as {
      planFingerprint: string;
      recipeSnapshot: { steps: unknown[] };
    };
    return model.projectAutomationAiTreatmentJobName(
      artifact.recipeSnapshot as never,
      artifact.planFingerprint,
    );
  }, planJson);
  expect(expectedJobName).toBe(
    `AI Treatment · Resize, Denoise, +2 · ${planMarker}`,
  );
  const job = jobs.getByRole('article').filter({ hasText: expectedJobName });
  await expect(job).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => (await job.textContent()) ?? '', { timeout: 60_000 })
    .toContain(
      automationJobsBatchOutcomeSummary(automationJobStatusLabel('succeeded'), { processed: 1, skipped: 0, exported: 1 }),
    );
  browserErrors.assertClean();
});

test('Project Intent hands off an exact replayable batch locally and protects the current AI review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Project Intent direct handoff');
  await dropImagePngsOnto(page, detail, ['handoff-one.png', 'handoff-two.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(2);

  const project = (await libraryApi(page).listProjects()).find(
    (candidate) => candidate.name === 'Project Intent direct handoff',
  );
  expect(project).toBeDefined();
  if (!project) return;
  const targets = await page.evaluate(async (projectId) => {
    const { useLibraryStore } = await import('/src/state/libraryStore.ts');
    const current = useLibraryStore
      .getState()
      .projects.find((candidate) => candidate.id === projectId);
    return (
      current?.documents.map((document) => ({
        id: document.id,
        version: document.revisionAtAdd ?? null,
      })) ?? []
    );
  }, project.id);
  const representativeTargetId = targets[0]?.id;
  expect(representativeTargetId).toBeTruthy();
  if (!representativeTargetId) return;
  const documentsBefore = project.documents.map((document) => ({
    id: document.id,
    version: document.version,
  }));
  const jobsBefore = await page.evaluate(async () => {
    const { useAutomationJobsStore } =
      await import('/src/state/automationJobsStore.ts');
    return useAutomationJobsStore.getState().jobs.length;
  });
  let providerPlanningPosts = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/__gimpshop\/local-ai\/(?:plan|project-intent-plan)$/.test(
        request.url(),
      )
    ) {
      providerPlanningPosts += 1;
    }
  });

  // Construct the plan through the browser's current strict contract. This
  // keeps the fixture bound to the exact project revisions while preserving
  // one excluded one-off and one capability gap for aggregate-only transfer.
  const planJson = await page.evaluate(
    async ({ projectId, projectVersion, representativeId, targetRefs }) => {
      const plans = await import('/src/lib/automation/project/projectIntentPlan.ts');
      const recipe = {
        description: 'Apply denoise and export a new PNG copy.',
        id: 'e2e-project-intent-direct-handoff',
        loop: 'product-cleanup' as const,
        name: 'Direct Handoff Cleanup',
        steps: [
          { action: 'denoise' as const, type: 'apply-photo-action' as const },
          {
            export: { fileSuffix: 'ai-treatment', format: 'png' as const },
            type: 'export' as const,
          },
        ],
        tags: ['e2e', 'direct-handoff'],
      };
      const plan = plans.createProjectIntentPlanV1({
        capabilityGaps: [
          {
            capability: 'Subject replacement needs a separate manual review.',
            id: 'direct-handoff-gap',
          },
        ],
        oneOffActions: [
          {
            arguments: { action: 'dehaze' },
            classification: plans.projectIntentToolClassification(
              'gimpshop.apply_photo_action',
            ),
            id: 'direct-handoff-one-off',
            toolName: 'gimpshop.apply_photo_action',
          },
        ],
        project: { id: projectId, version: projectVersion },
        representativeTargetId: representativeId,
        replayableBatch: {
          classification: plans.projectIntentToolClassification(
            'gimpshop.run_project_batch',
          ),
          lookPresetSnapshots: [],
          recipe,
        },
        targets: targetRefs,
      });
      return plans.serializeProjectIntentPlanV1(plan);
    },
    {
      projectId: project.id,
      projectVersion: project.updatedAt,
      representativeId: representativeTargetId,
      targetRefs: targets,
    },
  );
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  const planInput = planner
    .locator('label')
    .filter({ hasText: 'Import Plan JSON' })
    .locator('input[type="file"]');
  await expect(planInput).toHaveCount(1);
  await planInput.setInputFiles({
    buffer: Buffer.from(planJson),
    mimeType: 'application/json',
    name: 'direct-project-intent-plan.json',
  });
  await expect(
    planner.getByText('Planning-only review', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Replayable Batch' }),
  ).toBeVisible();
  await expect(planner).toContainText('2 targets');
  await expect(planner).toContainText('Apply photo action: Denoise');
  await expect(planner).toContainText(
    'Subject replacement needs a separate manual review.',
  );

  const handoffCard = planner
    .getByRole('heading', { name: 'AI Treatment Handoff' })
    .locator('xpath=ancestor::section[1]');
  await expect(handoffCard).toBeVisible();
  await expect(
    handoffCard.getByRole('button', { name: 'Prepare Local Handoff' }),
  ).toHaveCount(1);
  await handoffCard
    .getByRole('button', { name: 'Prepare Local Handoff' })
    .click();
  await expect(handoffCard).toContainText(
    'Local AI Treatment handoff prepared.',
  );
  await expect(handoffCard).toContainText('Canary Required');
  await expect(handoffCard).toContainText(
    'Provider consent, canary evidence, and approval are not included or reused.',
  );
  await expect(handoffCard).toContainText(
    '1 one-time proposal + 0 planning-only proposal',
  );
  await expect(handoffCard).toContainText('1 capability gap');
  await expect(
    handoffCard.getByRole('button', { name: 'Review in AI Treatment' }),
  ).toBeVisible();

  const reviewButton = handoffCard.getByRole('button', {
    name: 'Review in AI Treatment',
  });
  const visibleIntentSurface = planner.locator(
    'main:not([aria-hidden="true"])',
  );
  await expect(visibleIntentSurface).toContainText(
    '2 plan targets · representative: handoff-one',
  );
  await expect(visibleIntentSurface).toContainText('Target 1: handoff-one');
  await expect(visibleIntentSurface).toContainText('Target 2: handoff-two');
  await reviewButton.click();
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible();
  const visibleAiSurface = planner.locator('main:not([aria-hidden="true"])');
  await expect(visibleAiSurface).toHaveCount(1);
  await expect(planner).toContainText('Project Intent Handoff');
  await expect(planner).toContainText(
    'Local Only · Unverified Proposal · Fresh Canary Required',
  );
  await expect(planner).toContainText(
    '1 one-time action, 0 planning-only reads, and 1 capability gap remain in Project Intent review.',
  );
  await expect(visibleAiSurface).toContainText('2 photos selected.');
  await expect(visibleAiSurface).toContainText('Apply Denoise');
  await expect(visibleAiSurface).not.toContainText(
    'Subject replacement needs a separate manual review.',
  );
  await expect(visibleAiSurface).not.toContainText(
    'Apply one published photo action such as denoise',
  );
  await expect(visibleAiSurface).not.toContainText(
    'local-companion-unverified',
  );
  await expect(visibleAiSurface).not.toContainText(
    'Imported plan · Unverified',
  );
  await expect(planner).toContainText('Export Fixed Flattened PNG');
  await expect(
    planner.getByRole('region', { name: 'Complete treatment steps' }),
  ).toContainText('Export Fixed Flattened PNG');
  await expect(
    planner.getByRole('region', { name: 'Planning Receipt' }),
  ).toHaveCount(0);
  await expect(
    planner.getByRole('button', { name: 'Run 1 Disposable Local Canary' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('button', { name: /Approve & Queue/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(providerPlanningPosts).toBe(0);
  expect(
    (await libraryApi(page).listProjects())
      .find((candidate) => candidate.id === project.id)
      ?.documents.map((document) => ({
        id: document.id,
        version: document.version,
      })),
  ).toEqual(documentsBefore);
  expect(
    await page.evaluate(async () => {
      const { useAutomationJobsStore } =
        await import('/src/state/automationJobsStore.ts');
      return useAutomationJobsStore.getState().jobs.length;
    }),
  ).toBe(jobsBefore);

  // Returning to Project Intent keeps the exact handoff draft. Re-requesting
  // it while an AI review exists must offer a non-destructive keep path.
  await planner
    .getByRole('button', { name: 'Review Excluded Items in Project Intent' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Full Project Request' }),
  ).toBeVisible();
  await expect(
    planner.getByRole('heading', { name: 'Review Lanes' }),
  ).toBeFocused();
  const secondReviewButton = planner.getByRole('button', {
    name: 'Review in AI Treatment',
  });
  await secondReviewButton.click();
  const replacementDialog = page.getByRole('alertdialog', {
    name: 'Start a Fresh AI Treatment Review?',
  });
  await expect(replacementDialog).toBeVisible();
  await expect(replacementDialog).toContainText(
    'Nothing is sent, run, approved, or queued.',
  );
  await replacementDialog
    .getByRole('button', { name: 'Keep Current Review' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Full Project Request' }),
  ).toBeVisible();
  await expect(secondReviewButton).toBeFocused();
  await expect(planner).toContainText(
    'Current AI Treatment review was kept. Project Intent handoff remains local and untransferred.',
  );
  expect(providerPlanningPosts).toBe(0);

  // The explicit replacement path starts a fresh review with the same exact
  // local recipe and still no provider/Jobs/editor/Library side effect.
  await secondReviewButton.click();
  await expect(replacementDialog).toBeVisible();
  await replacementDialog
    .getByRole('button', { name: 'Start Fresh Review' })
    .click();
  await expect(
    planner.getByRole('heading', { name: 'Treatment Plan Ready' }),
  ).toBeVisible();
  await expect(planner).toContainText('Project Intent Handoff');
  await expect(planner).toContainText('Apply Denoise');
  await expect(planner).toContainText('Fresh Canary Required');
  await expect(planner).toContainText(
    'Fresh AI Treatment review opened locally. Nothing was sent, run, approved, or queued.',
  );
  await expect(
    planner.getByRole('region', { name: 'Planning Receipt' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  expect(providerPlanningPosts).toBe(0);
  expect(
    (await libraryApi(page).listProjects())
      .find((candidate) => candidate.id === project.id)
      ?.documents.map((document) => ({
        id: document.id,
        version: document.version,
      })),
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
