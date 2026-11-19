import { GENERAL_IMAGE_ACTION_COPY as ACTION } from '@/ui/automation/agentRun/generalImage/generalImageActionCopy';
import { expectCompactEngineResult } from './engine-result-layout-fixtures';
import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { prepare, status } from './generalImageFollowupFixture';
import { GENERAL_IMAGE_FOLLOWUP_COPY as FOLLOWUP } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`refines and blends without publication, keeps one step and exactly undoes at ${String(size.width)}`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    const { followups, attempts, requests, panel } = await prepare(page);
    await expectCompactEngineResult(page);
    await expect(panel.locator('[data-general-image-action-bar] input')).toHaveCount(1);
    await expect(followups.getByRole('textbox')).toHaveCount(0);
    await expect(panel.getByRole('textbox', { name: ACTION.direction, exact: true })).toHaveCount(1);
    const chipButtons = followups.locator('.grid-cols-2 button');
    const chipSizes = await chipButtons.evaluateAll(buttons => buttons.map(button => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })));
    expect(new Set(chipSizes.map(size => size.height)).size).toBe(1);
    expect(new Set(chipSizes.map(size => size.width)).size).toBe(1);
    await expect(followups.getByText(new RegExp(`^${FOLLOWUP.cost(String.raw`\$\d+\.\d{2,3}`, String.raw`\$\d+\.\d{2,3}`)}$`))).toBeVisible();
    const before = await status(page);
    await followups.getByRole('button', { name: new RegExp(`^${FOLLOWUP.detail}`) }).click();
    await expect(followups.getByRole('button', { name: FOLLOWUP.step(2), exact: true })).toHaveAttribute('aria-pressed', 'true');
    const firstSource = attempts[0]!.assets.find(asset => asset.role === 'source')!;
    const secondSource = attempts[1]!.assets.find(asset => asset.role === 'source')!;
    expect(Buffer.from(secondSource.rgbaBase64, 'base64')[0]).toBe(Buffer.from(firstSource.rgbaBase64, 'base64')[0]! + 40);
    const composer = panel.getByRole('textbox', { name: ACTION.direction, exact: true });
    await composer.fill(FOLLOWUP.lighting);
    await page.keyboard.press('Enter');
    await expect(followups.getByRole('button', { name: FOLLOWUP.step(3), exact: true })).toHaveAttribute('aria-pressed', 'true');
    const thirdSource = attempts[2]!.assets.find(asset => asset.role === 'source')!;
    expect(Buffer.from(thirdSource.rgbaBase64, 'base64')[0]).toBe(Buffer.from(secondSource.rgbaBase64, 'base64')[0]! + 40);
    await expect(composer).toHaveValue('');
    const count = requests();
    await followups.getByRole('slider', { name: FOLLOWUP.strength }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(followups.getByRole('slider', { name: FOLLOWUP.strength })).toHaveValue('99');
    expect(requests()).toBe(count);
    expect(await status(page)).toEqual(before);
    await followups.getByRole('button', { name: FOLLOWUP.step(1), exact: true }).click();
    await expect(followups.getByRole('button', { name: FOLLOWUP.step(1), exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: testInfo.outputPath(`followup-${String(size.width)}x${String(size.height)}.png`) });
    await page.getByRole('button', { name: COPY.keep, exact: true }).click();
    const receipt = page.locator('[data-general-image-completion="kept"]');
    await expect(receipt).toBeVisible();
    await expect(panel).toBeHidden();
    await expect(page.locator('[data-ask-composer]')).toBeFocused();
    await expect(page.locator('[data-ask-composer]')).toHaveValue('');
    await receipt.getByRole('button', { name: COPY.refineKept, exact: true }).click();
    await expect(panel.locator('[data-general-image-kept]')).toBeVisible();
    expect((await status(page)).undo).toBe(before.undo + 1);
    await panel.locator('[data-general-image-kept-undo]').click();
    expect(await status(page)).toEqual({ ...before, redo: 1 });
    await followups.getByRole('button', { name: FOLLOWUP.less, exact: true }).click();
    await expect(followups).toContainText(FOLLOWUP.closed);
    await panel.getByRole('button', { name: COPY.newTask, exact: true }).click();
    await panel.getByRole('button', { name: SETUP.useCurrentPhoto, exact: true }).click();
    const expected = Buffer.from(firstSource.rgbaBase64, 'base64');
    await expect.poll(async () => {
      const url = await panel.locator('img').first().getAttribute('src');
      if (!url?.startsWith('data:image/png;base64,')) return false;
      return PNG.sync.read(Buffer.from(url.split(',')[1]!, 'base64')).data.equals(expected);
    }).toBe(true);
  });
}

test('Discard releases the whole unkept chain', async ({ page }) => {
  const { followups } = await prepare(page);
  const before = await status(page);
  await followups.getByRole('button', { name: new RegExp(`^${FOLLOWUP.detail}`) }).click();
  await expect(followups.getByRole('button', { name: FOLLOWUP.step(2), exact: true })).toBeVisible();
  await page.getByRole('button', { name: RESULT.discard, exact: true }).click();
  await expect(page.locator('[data-general-image-followups]')).toHaveCount(0);
  await expect(page.locator('[data-general-image-canvas-result]')).toHaveCount(0);
  expect(await status(page)).toEqual(before);
});
