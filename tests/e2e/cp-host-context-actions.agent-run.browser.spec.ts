import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY } from '@/ui/automation/agentRun/creative/partner/context/contextCopy';
import { expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, libraryApi, openFreshEditor, revealAskOptions } from './helpers';

test('CP19 public context: a written intention becomes the live request while unsent words and the Library are untouched', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const externalRequests: string[] = [];
  page.on('request', request => { const url = new URL(request.url()); if (/^https?:$/u.test(url.protocol) && !/^(?:localhost|127\.0\.0\.1)$/u.test(url.hostname)) externalRequests.push(request.url()); });
  await openFreshEditor(page);
  const api = libraryApi(page);
  const project = await api.createProject('CP19 written intention project');
  await importCcFixture(page, 'CP19 intention source');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  const beforeLibrary = await api.getProjectAnalytics(project.id);
  const beforeDocument = (await readCcDocument(page))!;

  const composer = host.locator('[data-ask-composer="true"]');
  const unsent = 'Do not lose these next words';
  await composer.fill(unsent);

  await revealAskOptions(host);
  await host.getByRole('button', { name: ASK_COPY.context, exact: true }).click();
  await host.getByRole('combobox', { name: CONTEXT_COPY.projectSelection, exact: true }).selectOption(project.id);
  // A written boundary is the only preference this surface composes; the compared save path went
  // with the comparison runtime that never wrote a witnessed event for it.
  const write = host.getByRole('button', { name: CONTEXT_COPY.writeVeto, exact: true });
  await expectCcHitTarget(write);
  await write.click();
  const form = host.getByRole('form', { name: CONTEXT_COPY.saveVeto, exact: true });
  const intention = 'Make it a little cooler';
  await form.getByLabel(CONTEXT_COPY.writtenIntention, { exact: true }).fill(intention);
  await expect(form.getByRole('radio', { name: CONTEXT_COPY.thisEdit, exact: true })).toBeChecked();
  const useForEdit = form.getByRole('button', { name: CONTEXT_COPY.useForEdit, exact: true });
  await expectCcHitTarget(useForEdit);
  await useForEdit.click();
  await expect(form).toHaveCount(0);

  await host.getByRole('button', { name: CONTEXT_COPY.return, exact: true }).click();
  // The words became this assignment's live request and produced a new checked draft.
  await expect(host.locator('[data-ask-conversation-scroll] ol').getByText(intention, { exact: true })).toBeVisible();
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  // Unsent composer words are the person's; using an intention never consumes them.
  await expect(composer).toHaveValue(unsent);
  // Nothing was published and nothing was written to the Library by this action.
  expect(await readCcDocument(page)).toEqual(beforeDocument);
  expect(await api.getProjectAnalytics(project.id)).toEqual(beforeLibrary);
  await attachCpEvidence(testInfo, 'cp19-written-intention.png', await page.screenshot(), 'image/png');

  const kept = await keepPublicAsk(page, 1);
  expect(kept.layers[0]!.sourceHash).toBe(beforeDocument.layers[0]!.sourceHash);
  await expect(composer).toHaveValue(unsent);
  expect(externalRequests).toEqual([]);
  errors.assertClean();
});
