import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { collectBrowserErrors, makeImagePngDataTransfer, openFreshEditor } from './helpers';
import { readCcDocument } from './cc-fixtures';
import { cpDocumentContent, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`photo entry, words, window drop and first Keep at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const ask = await openPublicAsk(page, 'hub');
    const open = ask.getByRole('button', { name: ASK_COPY.openPhoto, exact: true });
    await expect(open).toBeVisible();
    await expect(ask.locator('[data-ask-starters]')).toHaveCount(0);
    await expect(ask.getByText(ENGINE_CONNECTION_COPY.absent, { exact: true })).toHaveCount(0);
    const composer = ask.locator('[data-ask-composer]');
    await composer.fill('Make it warmer');
    const submit = ask.locator('form button[type="submit"]');
    await expect(submit).toBeDisabled();
    await submit.locator('..').focus();
    await expect(page.getByRole('tooltip')).toContainText(ASK_COPY.noSource);
    expect(await readCcDocument(page)).toBeNull();
    await composer.focus();
    const transfer = await makeImagePngDataTransfer(page, ['photo.png']);
    await ask.dispatchEvent('dragenter', { dataTransfer: transfer });
    const hint = page.getByRole('status', { name: 'Drop image or GIMPshop project to open it' });
    await expect(hint).toBeVisible();
    await ask.dispatchEvent('drop', { dataTransfer: transfer });
    await transfer.dispose();
    await expect(hint).toBeHidden();
    await expect(composer).toHaveValue('Make it warmer');
    await expect(submit).toBeEnabled();
    const source = await readCcDocument(page);
    expect(source?.undo).toBe(0);
    await submitPublicAsk(page, 'Make it warmer');
    expect(await readCcDocument(page)).toEqual(source);
    await keepPublicAsk(page, 1);
    await ask.getByRole('button', { name: ASK_COPY.undoKeep, exact: true }).click();
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(source!));
    errors.assertClean();
  });
}
