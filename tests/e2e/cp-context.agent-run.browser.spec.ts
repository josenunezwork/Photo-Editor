import { expect, test } from '@playwright/test';
import { ASK_COPY, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY } from '@/ui/automation/agentRun/creative/partner/context/contextCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { libraryApi, openFreshEditor, revealAskOptions } from './helpers';

test('CP18 public context: saved direction influences an explicit request and cross-tab deletion revokes only the pending Keep', async ({ page, context }, testInfo) => {
  await openFreshEditor(page);
  // Library setup creates only the empty project; context capture, save, include,
  // consume and delete below all use mounted public UI and real native photos.
  const project = await libraryApi(page).createProject('CP18 shared direction project');
  const original = await importCcFixture(page, 'CP18 direction source');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await revealAskOptions(host);
  await host.getByRole('button', { name: ASK_COPY.context, exact: true }).click();
  await host.getByRole('combobox', { name: CONTEXT_COPY.projectSelection, exact: true }).selectOption(project.id);
  await host.getByRole('button', { name: CONTEXT_COPY.saveDirectionOpen, exact: true }).click();
  const save = host.getByRole('form', { name: CONTEXT_COPY.saveDirection, exact: true });
  await save.getByLabel(CONTEXT_COPY.directionName, { exact: true }).fill('Restrained warmth');
  await save.getByRole('button', { name: CONTEXT_COPY.save, exact: true }).click();
  const saved = host.getByRole('article', { name: CONTEXT_COPY.record('Restrained warmth'), exact: true });
  await expect(saved).toBeVisible();
  await expect(saved.getByText(CONTEXT_COPY.notIncluded, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(original);

  const second = await context.newPage();
  await openFreshEditor(second);
  const target = await importCcFixture(second, 'CP18 direction target');
  const targetHost = await openPublicAsk(second);
  await revealAskOptions(targetHost);
  await targetHost.getByRole('button', { name: ASK_COPY.context, exact: true }).click();
  await targetHost.getByRole('combobox', { name: CONTEXT_COPY.projectSelection, exact: true }).selectOption(project.id);
  const included = targetHost.getByRole('article', { name: CONTEXT_COPY.record('Restrained warmth'), exact: true });
  await included.getByRole('button', { name: new RegExp(`^${CONTEXT_COPY.include} Restrained warmth$`) }).click();
  await expect(included.getByText(CONTEXT_COPY.included, { exact: true })).toBeVisible();
  await expect(included.getByText(CONTEXT_COPY.notConsumed, { exact: true })).toBeVisible();
  expect(await readCcDocument(second)).toEqual(target);
  await targetHost.getByTestId('ask-context-panel').getByRole('button', { name: CONTEXT_COPY.return, exact: true }).click();
  await submitPublicAsk(second, 'Make it brighter');
  const kept = await keepPublicAsk(second, 1);
  expect(kept.layers[0]!.effects.map(effect => effect.type)).toEqual(['exposure', 'color-temperature']);
  expect(kept.layers[0]!.effects[1]!.params.temperature).toBeGreaterThan(0);
  expect(kept.layers[0]!.sourceHash).toBe(target.layers[0]!.sourceHash);
  const pendingKeep = await submitPublicAsk(second, 'Make it brighter');
  await targetHost.locator('[data-ask-composer="true"]').fill('Do not lose these next words');
  // A direction names its own delete control, and Save Direction created this preview,
  // so deleting the record deletes those bytes and the card says exactly that.
  await saved.getByRole('button', { name: new RegExp(`^${CONTEXT_COPY.deleteSavedDirection} Restrained warmth$`) }).click();
  await expect(saved).toHaveCount(0);
  await expect(host.getByText(CONTEXT_COPY.deletedPreview.deleted, { exact: true })).toBeVisible();
  // The second tab is told without being polled: the consumed context is gone, so the
  // pending Keep is withdrawn rather than left pressable, and the reason is displayed.
  await expect(pendingKeep).toHaveCount(0);
  // The Ask host's one polite announcement region, not the composer's own repeat of
  // the same reason next to the words it is protecting.
  await expect(targetHost.locator('div[role="status"][aria-live="polite"][aria-atomic="true"]'))
    .toHaveText(ASK_REFUSAL_COPY['stale-context']);
  await expect(targetHost.locator('[data-ask-composer="true"]')).toHaveValue('Do not lose these next words');
  expect(await readCcDocument(second)).toEqual(kept);
  expect(await readCcDocument(page)).toEqual(original);
  await attachCpEvidence(testInfo, 'cp-cross-tab-context.json', JSON.stringify({ project, original, target, kept }), 'application/json');
  await attachCpEvidence(testInfo, 'cp-cross-tab-revoked.png', await second.screenshot(), 'image/png');
  await second.close();
});
