import { expect, test } from '@playwright/test';

import { openAgentRun } from './agent-run-support';
import {
  collectBrowserErrors,
  openLegacyAgentRunWorkspace,
  selectAgentIntakePace,
} from './helpers';

test('an unfinished Agent Run goal returns after closing and reopening the same photo', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openAgentRun(page, 'UX14 unfinished Agent Run goal');
  const goal = page.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Warm the portrait while preserving its shadows.');
  await page.getByRole('button', { name: 'Close the Agent workspace', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Interactive Agent Run', exact: true })).toHaveCount(0);

  await openLegacyAgentRunWorkspace(page);
  await expect(page.getByRole('textbox', { name: 'Agent Run goal' })).toHaveValue('Warm the portrait while preserving its shadows.');
  await expect(page.getByRole('alertdialog', { name: 'Close the Agent Workspace?' })).toHaveCount(0);
  await page.setViewportSize({ width: 800, height: 720 });
  await expect(page.locator('[data-agent-workspace-column="sheet"]')).toBeVisible();
  const sheet = page.getByRole('dialog', { name: 'Agent Run', exact: true });
  await sheet.focus();
  await expect(sheet).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Interactive Agent Run', exact: true })).toHaveCount(0);
  await openLegacyAgentRunWorkspace(page);
  await expect(page.getByRole('textbox', { name: 'Agent Run goal' })).toHaveValue('Warm the portrait while preserving its shadows.');
  errors.assertClean();
});

test('modified Enter during composition keeps the Agent Run goal in the field', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openAgentRun(page, 'UX14 Agent Run composition');
  const workspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  await selectAgentIntakePace(workspace, 'review');
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Set opacity to 50%.');
  await expect(workspace.getByRole('button', { name: 'Prepare Exact Preview' })).toBeEnabled();
  await goal.dispatchEvent('compositionstart');
  await goal.press('Control+Enter');
  await expect(workspace.getByTestId('agent-run-interactive-s-consent')).toHaveCount(0);
  await expect(goal).toHaveValue('Set opacity to 50%.');
  await goal.dispatchEvent('compositionend');
  await goal.press('Control+Enter');
  await expect(workspace.getByTestId('agent-run-interactive-s-consent')).toBeVisible();
  errors.assertClean();
});
