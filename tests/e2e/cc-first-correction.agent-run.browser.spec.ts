import { expect, test } from '@playwright/test';

import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

import {
  expectCcHitTarget,
  importCcFixture,
  openCcLocalWorkspace,
  readCcDocument,
  requestCcAudition,
} from './cc-fixtures';
import { canvasArtifact, collectBrowserErrors, openFreshEditor } from './helpers';

/**
 * Independent mounted-path acceptance. These tests deliberately do not import
 * the CC reducer, candidate builder, controller, or a synthetic acceptance API.
 * Browser execution is owed after the real shared host is integrated.
 */
test('CC-F1: the ordinary local ask mounts a visible audition before region setup without publishing', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC first visible audition');
  await openCcLocalWorkspace(page);
  const before = await canvasArtifact(page, testInfo, 'cc-source-before-ask');

  const experience = await requestCcAudition(page);
  await expect(experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true })).toBeVisible();
  const mark = experience.getByRole('button', { name: COPY.requestRegion, exact: true });
  await expectCcHitTarget(mark);
  await expect(experience.getByText(COPY.regionAccepted, { exact: true })).toHaveCount(0);
  const audition = await canvasArtifact(page, testInfo, 'cc-initial-audition');
  expect(audition.hash).not.toBe(before.hash);
  expect(await readCcDocument(page)).toEqual(source);
  errors.assertClean();
});

test('CC-F1 cancel: a displayed audition can be cancelled through its real control without a hidden command', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC cancel visible audition');
  await openCcLocalWorkspace(page);
  const before = await canvasArtifact(page, testInfo, 'cc-before-cancelled-ask');
  const experience = await requestCcAudition(page);
  const cancel = experience.getByRole('button', { name: COPY.cancel, exact: true });
  await expectCcHitTarget(cancel);
  await cancel.click();
  await expect.poll(async () => {
    const state = await readCcDocument(page);
    return state?.undo;
  }).toBe(0);
  expect(await readCcDocument(page)).toEqual(source);
  const after = await canvasArtifact(page, testInfo, 'cc-after-cancel');
  // The Agent workspace remains in place, so the same crop compares real frames.
  expect(after.hash).toBe(before.hash);
  errors.assertClean();
});

for (const width of [375, 390]) {
  test(`CC-F5: ${width}px keyboard ask preserves normal Enter and mounts the same editable session`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const source = await importCcFixture(page, `CC ${width}px keyboard source`);
    await openCcLocalWorkspace(page);
    const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
    await goal.fill('Make this feel like a summer evening');
    await goal.press('Enter');
    await expect(goal).toHaveValue('Make this feel like a summer evening\n');
    await expect(page.getByTestId('creative-session-experience')).toHaveCount(0);
    const experience = await requestCcAudition(page);
    const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await expect(correction).toBeVisible();
    await correction.fill('Less warmth here');
    await correction.press('Enter');
    await expect(correction).toHaveValue('Less warmth here\n');
    await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
    expect(await readCcDocument(page)).toEqual(source);
    // Missing region disables correction without turning the newline into an edit.
    await expect(experience.getByRole('button', { name: COPY.submitCorrection, exact: true })).toBeDisabled();
    await correction.press('Escape');
    expect(await readCcDocument(page)).toEqual(source);
    errors.assertClean();
  });
}
