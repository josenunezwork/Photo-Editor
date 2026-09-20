import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  inspectLibraryProjectBriefGoalBlockV1,
} from '@/lib/automation/agent/brief/agentBriefProjectCompiler';

import {
  collectBrowserErrors,
  dropImagePngsOnto,
  getStatus,
  libraryApi,
  openFreshEditor,
} from './helpers';

/* -------------------------------------------------------------------------- *
 * CP3 §12, row "Standing Brief" — the one row the R57 route × artifact matrix
 * recorded with NO e2e case on any artifact: `Brief the Agent`
 * (`AgentProjectBriefEditor.tsx`) appeared in no `tests/e2e/**` spec at all,
 * and its only coverage was the component test beside it.
 *
 * The row's required parity is "Persistence, deletion, disclosure and
 * membership", so this file drives all four through displayed UI:
 *
 *  - disclosure  — the consent sentence is on screen and the publish control
 *                  is described by it, and the compiled goal text is the
 *                  visible, human-authored brief and nothing else;
 *  - membership  — the handoff reveals the goal only when the ACTIVE document
 *                  belongs to this project, and the compiled block names the
 *                  project;
 *  - persistence — the brief survives a full reload;
 *  - deletion    — `Clear Brief` empties it durably.
 *
 * The expected goal block is COMPILED by the product's own compiler here
 * rather than re-typed, so a change to the block format fails as a compiler
 * change and never as a stale sentence in a test.
 *
 * This spec retires nothing. The standing-brief handoff is the Hub-side
 * fallback route that publishes into the LEGACY Agent Run goal
 * (`agentBriefProjectHandoff.ts` → `openAgentWorkspace()`, which sets the
 * surface to `legacy`), and proving it works is part of the evidence that the
 * legacy workspace is still load-bearing.
 * -------------------------------------------------------------------------- */

const PROJECT_NAME = 'Standing Brief Parity';
const OBJECTIVE = 'Warm evening light across the whole set';
const KEEP_LINES = ['Skin tones stay natural', 'Sky detail stays visible'];
const CONSTRAINT_LINES = ['Highlights stay recoverable'];
const SUCCESS_LINES = ['Every photo reads as one evening set'];

/**
 * The exact goal block the product will compile from the four visible fields.
 * `inspectLibraryProjectBriefGoalBlockV1` is the shipped compiler; calling it
 * keeps this spec bound to the format contract instead of to a transcript.
 */
function expectedGoalBlock(): string {
  const inspection = inspectLibraryProjectBriefGoalBlockV1(
    PROJECT_NAME,
    {
      avoid: CONSTRAINT_LINES,
      keep: KEEP_LINES,
      objective: OBJECTIVE,
      successChecks: SUCCESS_LINES,
      updatedAt: 0,
    },
    [],
  );
  if (!inspection.ok) {
    throw new Error(
      `The fixture brief is not publishable by the product compiler: ${inspection.code}`,
    );
  }
  return inspection.text;
}

async function openProjectsSection(page: Page): Promise<Locator> {
  await page.getByRole('button', { exact: true, name: 'Projects' }).click();
  const section = page.locator('[data-hub-section="projects"]');
  await expect(section).toBeVisible();
  return section;
}

async function openProjectDetail(page: Page, projectId: string): Promise<Locator> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  // Returning from the editor re-enters the hub on the detail it left, so the
  // card grid is not on screen at all. Leave any other project's detail first,
  // then take the card route.
  if ((await detail.count()) === 0 || !(await detail.isVisible())) {
    const back = page.locator('[data-project-detail-back="true"]');
    if (await back.isVisible()) {
      await back.click();
    }
    const section = await openProjectsSection(page);
    const card = section.locator(`[data-project-card="${projectId}"]`);
    await expect(card).toBeVisible();
    await card.click();
  }
  await expect(detail).toBeVisible();
  return detail;
}

/** Idempotent: the disclosure toggle is a toggle, so never click it blindly. */
async function openBriefEditor(detail: Locator): Promise<Locator> {
  const toggle = detail.locator('[data-project-brief-toggle="true"]');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const editor = detail.locator('[data-project-brief-editor="true"]');
  await expect(editor).toBeVisible();
  return editor;
}

function briefField(editor: Locator, key: 'objective' | 'keep' | 'avoid' | 'successChecks'): Locator {
  return editor.locator(`[data-project-brief-field="${key}"]`);
}

async function fillBrief(editor: Locator): Promise<void> {
  await briefField(editor, 'objective').fill(OBJECTIVE);
  await briefField(editor, 'keep').fill(KEEP_LINES.join('\n'));
  await briefField(editor, 'avoid').fill(CONSTRAINT_LINES.join('\n'));
  await briefField(editor, 'successChecks').fill(SUCCESS_LINES.join('\n'));
  // Blur the last field so the editor's own `onBlur` flush runs; the debounced
  // save is a timer, and a reload assertion must not race it.
  await editor.locator('[data-project-brief-publish="true"]').focus();
}

async function expectBriefFieldsRestored(editor: Locator): Promise<void> {
  await expect(briefField(editor, 'objective')).toHaveValue(OBJECTIVE);
  await expect(briefField(editor, 'keep')).toHaveValue(KEEP_LINES.join('\n'));
  await expect(briefField(editor, 'avoid')).toHaveValue(CONSTRAINT_LINES.join('\n'));
  await expect(briefField(editor, 'successChecks')).toHaveValue(SUCCESS_LINES.join('\n'));
}

test('copies a standing project brief into the legacy Agent Run goal from a member document, and keeps, then clears, it across a reload', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const project = await libraryApi(page).createProject(PROJECT_NAME);

  const detail = await openProjectDetail(page, project.id);
  await dropImagePngsOnto(page, detail, ['brief-source.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);

  // Membership is established the way a person establishes it: by opening one
  // of THIS project's documents, which is what registers the hub open link the
  // handoff reads.
  // Scope to the tile: the detail header's own `Open AI and automation for
  // this project` control also starts with "Open ".
  await detail
    .locator('[data-project-doc-tile]')
    .first()
    .getByRole('button', { name: /^Open / })
    .click();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect.poll(async () => (await getStatus(page)).document !== null).toBe(true);
  const beforeHandoff = await getStatus(page);

  await page.getByRole('button', { name: 'Back to the Project Hub' }).click();
  const hubDetail = await openProjectDetail(page, project.id);
  const editor = await openBriefEditor(hubDetail);

  // Disclosure: the consent sentence is displayed, and the publish control is
  // described by that exact element rather than by an unlabelled tooltip.
  const consent = editor.locator('#project-brief-consent-copy');
  await expect(consent).toBeVisible();
  expect((await consent.innerText()).trim().length).toBeGreaterThan(0);
  const publish = editor.locator('[data-project-brief-publish="true"]');
  await expect(publish).toHaveAttribute('aria-describedby', 'project-brief-consent-copy');

  await fillBrief(editor);
  await expect(publish).toHaveAttribute('aria-disabled', 'false');
  await publish.click();

  // The handoff opened the LEGACY workspace with the compiled brief drafted,
  // and started nothing: no history entry, no document revision.
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  await expect(workspace).toBeVisible();
  const goal = workspace.getByLabel('Agent Run goal');
  await expect(goal).toHaveValue(expectedGoalBlock());
  // Membership again, from the other side: the compiled block names the
  // project the brief belongs to.
  expect(expectedGoalBlock()).toContain(PROJECT_NAME);
  const afterHandoff = await getStatus(page);
  expect(afterHandoff.history).toEqual(beforeHandoff.history);
  expect(afterHandoff.document?.revision).toBe(beforeHandoff.document?.revision);

  // Persistence: a full reload, then back through the public hub route.
  await page.reload();
  await expect(page.locator('#project-hub')).toBeVisible();
  const reloadedDetail = await openProjectDetail(page, project.id);
  const reloadedToggle = reloadedDetail.locator('[data-project-brief-toggle="true"]');
  await expect(reloadedToggle).toContainText('Brief set');
  const reloadedEditor = await openBriefEditor(reloadedDetail);
  await expectBriefFieldsRestored(reloadedEditor);

  // Deletion: Clear Brief empties the visible fields and the durable record.
  await reloadedEditor.locator('[data-project-brief-clear="true"]').click();
  await expect(reloadedEditor.locator('[data-project-brief-notice]')).toBeVisible();
  await expect(briefField(reloadedEditor, 'objective')).toHaveValue('');
  await expect(briefField(reloadedEditor, 'keep')).toHaveValue('');
  await expect(briefField(reloadedEditor, 'avoid')).toHaveValue('');
  await expect(briefField(reloadedEditor, 'successChecks')).toHaveValue('');

  await page.reload();
  await expect(page.locator('#project-hub')).toBeVisible();
  const clearedDetail = await openProjectDetail(page, project.id);
  await expect(
    clearedDetail.locator('[data-project-brief-toggle="true"]'),
  ).toContainText('Not set');
  const clearedEditor = await openBriefEditor(clearedDetail);
  await expect(briefField(clearedEditor, 'objective')).toHaveValue('');
  errors.assertClean();
});

test('states the honest inbox position instead of replacing a standing brief that is already waiting', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // Two projects, and the open document belongs to the OTHER one. That is what
  // makes this a membership test rather than a "no document at all" test: with
  // a live document on screen, `setHubOpen(false)` would actually work, so a
  // handoff that ignored project membership would visibly reveal the goal here.
  const other = await libraryApi(page).createProject('Standing Brief Bystander');
  const otherDetail = await openProjectDetail(page, other.id);
  await dropImagePngsOnto(page, otherDetail, ['bystander-source.png']);
  await expect(otherDetail.locator('[data-project-doc-tile]')).toHaveCount(1);
  await otherDetail
    .locator('[data-project-doc-tile]')
    .first()
    .getByRole('button', { name: /^Open / })
    .click();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect.poll(async () => (await getStatus(page)).document !== null).toBe(true);
  await page.getByRole('button', { name: 'Back to the Project Hub' }).click();

  const project = await libraryApi(page).createProject(PROJECT_NAME);
  const detail = await openProjectDetail(page, project.id);
  const editor = await openBriefEditor(detail);
  await fillBrief(editor);

  const publish = editor.locator('[data-project-brief-publish="true"]');
  await publish.click();

  // The open document is not a member of this project, so the goal is NOT
  // revealed: the hub keeps the surface and the legacy workspace never takes it.
  await expect(editor.locator('[data-project-brief-notice="success"]')).toBeVisible();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
  await expect(
    page.getByRole('region', { exact: true, name: 'Interactive Agent Run' }),
  ).toHaveCount(0);

  // A second copy cannot overwrite the waiting one. The honest answer is a
  // queue position, and it still starts nothing.
  await expect(
    page.locator('[data-agent-workspace-preserved="hidden"]').getByLabel('Agent Run goal'),
  ).toHaveValue(expectedGoalBlock());
  await publish.click();
  const queued = editor.locator('[data-project-brief-notice="neutral"]');
  await expect(queued).toBeVisible();
  await expect(queued).toContainText('1');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
  await expect(
    page.getByRole('region', { exact: true, name: 'Interactive Agent Run' }),
  ).toHaveCount(0);
  errors.assertClean();
});
