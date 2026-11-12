import { expect, test } from '@playwright/test';
import { ASK_COPY, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY } from '@/ui/automation/agentRun/creative/partner/context/contextCopy';
import { recoveryDismissalNote } from '@/ui/canvas/recoverySessionCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { libraryApi, openFreshEditor, revealAskOptions } from './helpers';

/**
 * CP12/CP13 project Forget through mounted public UI only. Both saved directions
 * are created by the real Save Direction control on a real inspected candidate,
 * and Forget is reached through its own confirmation, never through storage.
 */
test('CP12 public Forget: one project loses its saved context while another project keeps its own', async ({ page, context }, testInfo) => {
  await openFreshEditor(page);
  const projectA = await libraryApi(page).createProject('CP12 forget project A');
  const projectB = await libraryApi(page).createProject('CP12 forget project B');
  const original = await importCcFixture(page, 'CP12 forget source');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await revealAskOptions(host);
  await host.getByRole('button', { name: ASK_COPY.context, exact: true }).click();
  const chooser = host.getByRole('combobox', { name: CONTEXT_COPY.projectSelection, exact: true });

  async function saveDirection(projectId: string, name: string) {
    await chooser.selectOption(projectId);
    await host.getByRole('button', { name: CONTEXT_COPY.saveDirectionOpen, exact: true }).click();
    const form = host.getByRole('form', { name: CONTEXT_COPY.saveDirection, exact: true });
    await form.getByLabel(CONTEXT_COPY.directionName, { exact: true }).fill(name);
    await form.getByRole('button', { name: CONTEXT_COPY.save, exact: true }).click();
    const article = host.getByRole('article', { name: CONTEXT_COPY.record(name), exact: true });
    await expect(article).toBeVisible();
    // Save Direction created this preview, so the card says the preview goes with it.
    await expect(article.getByText(CONTEXT_COPY.deleteOwnedDirectionMeaning, { exact: true })).toBeVisible();
    return article;
  }

  await saveDirection(projectA.id, 'Evening amber');
  await saveDirection(projectB.id, 'Quiet daylight');
  // Saving context is not an edit: the photo is byte-identical to the import.
  expect(await readCcDocument(page)).toEqual(original);

  // A second tab holds a Keep that is explicitly bound to project A's context.
  const second = await context.newPage();
  await openFreshEditor(second);
  const target = await importCcFixture(second, 'CP12 forget target');
  const secondHost = await openPublicAsk(second);
  await revealAskOptions(secondHost);
  await secondHost.getByRole('button', { name: ASK_COPY.context, exact: true }).click();
  await secondHost.getByRole('combobox', { name: CONTEXT_COPY.projectSelection, exact: true }).selectOption(projectA.id);
  const boundToA = secondHost.getByRole('article', { name: CONTEXT_COPY.record('Evening amber'), exact: true });
  await boundToA.getByRole('button', { name: new RegExp(`^${CONTEXT_COPY.include} Evening amber$`) }).click();
  await expect(boundToA.getByText(CONTEXT_COPY.included, { exact: true })).toBeVisible();
  // Scope to the context panel's own control: the host still renders a second
  // "Back to Conversation" that Lane A1 owns removing.
  await secondHost.getByTestId('ask-context-panel').getByRole('button', { name: CONTEXT_COPY.return, exact: true }).click();
  const pendingKeep = await submitPublicAsk(second, 'Make it brighter');
  await expect(pendingKeep).toBeEnabled();

  // Forget project A through its own explicit confirmation.
  await chooser.selectOption(projectA.id);
  await host.getByText(CONTEXT_COPY.forgetTitle, { exact: true }).click();
  await expect(host.getByText(CONTEXT_COPY.forgetMeaning, { exact: true })).toBeVisible();
  await host.getByRole('button', { name: CONTEXT_COPY.forgetAction, exact: true }).click();
  await expect(host.getByRole('article', { name: CONTEXT_COPY.record('Evening amber'), exact: true })).toBeVisible();
  await host.getByRole('button', { name: CONTEXT_COPY.forgetConfirm, exact: true }).click();
  await expect(host.getByRole('article', { name: CONTEXT_COPY.record('Evening amber'), exact: true })).toHaveCount(0);
  await expect(host.getByText(CONTEXT_COPY.forgotten(1, 1), { exact: true })).toBeVisible();
  await expect(host.getByText(CONTEXT_COPY.forgottenState, { exact: true })).toBeVisible();

  // The other tab's Keep was bound to the forgotten project's context. That tab is
  // told by the cross-tab hint and re-reads the authoritative revision for itself, so
  // the Keep is withdrawn with its reason rather than left pressable. Nothing was
  // committed: the publication boundary was never reached, and the photo is still the
  // imported one.
  await expect(pendingKeep).toHaveCount(0);
  // The Ask host's one polite announcement region, not the composer's own repeat of
  // the same reason next to the words it is protecting.
  await expect(secondHost.locator('div[role="status"][aria-live="polite"][aria-atomic="true"]'))
    .toHaveText(ASK_REFUSAL_COPY['stale-context']);
  await expect.poll(async () => (await readCcDocument(second))?.undo).toBe(0);
  expect(await readCcDocument(second)).toEqual(target);
  await attachCpEvidence(testInfo, 'cp-context-forget-revoked-keep.png', await second.screenshot(), 'image/png');

  // Project B's saved direction is still usable in an explicit new request.
  await chooser.selectOption(projectB.id);
  const retained = host.getByRole('article', { name: CONTEXT_COPY.record('Quiet daylight'), exact: true });
  await expect(retained).toBeVisible();
  await retained.getByRole('button', { name: new RegExp(`^${CONTEXT_COPY.include} Quiet daylight$`) }).click();
  await expect(retained.getByText(CONTEXT_COPY.included, { exact: true })).toBeVisible();
  await host.getByTestId('ask-context-panel').getByRole('button', { name: CONTEXT_COPY.return, exact: true }).click();
  await submitPublicAsk(page, 'Make it brighter');
  const kept = await keepPublicAsk(page, 1);
  expect(kept.layers[0]!.effects.map(effect => effect.type)).toEqual(['exposure', 'color-temperature']);
  expect(kept.layers[0]!.sourceHash).toBe(original.layers[0]!.sourceHash);

  // Forget removed companion context only: both Library projects and the photo remain.
  expect((await libraryApi(page).listProjects()).map(project => project.name).sort())
    .toEqual(['CP12 forget project A', 'CP12 forget project B']);

  // A reload states the fence rather than an ambiguous empty list.
  await page.reload();
  // A reload drops the dropped-in photo, so re-enter Ask through the Hub's no-photo entry.
  await expect(page.locator('#project-hub')).toBeVisible();
  // The dirty photo can offer recovery after the Hub mounts. Close that public
  // prompt to keep its checkpoint without restoring a tab over the Hub entry.
  const restore = page.getByRole('dialog').filter({ hasText: recoveryDismissalNote });
  const offered = await restore
    .waitFor({ state: 'visible', timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (offered) await restore.getByRole('button', { name: /^Close .+ dialog$/ }).click();
  await expect(restore).toHaveCount(0);
  const reopened = await openPublicAsk(page, 'hub');
  await revealAskOptions(reopened);
  await reopened.getByRole('button', { name: ASK_COPY.context, exact: true }).click();
  await reopened.getByRole('combobox', { name: CONTEXT_COPY.projectSelection, exact: true }).selectOption(projectA.id);
  await expect(reopened.getByText(CONTEXT_COPY.forgottenState, { exact: true })).toBeVisible();
  await expect(reopened.getByRole('article', { name: CONTEXT_COPY.record('Evening amber'), exact: true })).toHaveCount(0);
  await reopened.getByRole('combobox', { name: CONTEXT_COPY.projectSelection, exact: true }).selectOption(projectB.id);
  await expect(reopened.getByRole('article', { name: CONTEXT_COPY.record('Quiet daylight'), exact: true })).toBeVisible();

  await attachCpEvidence(testInfo, 'cp-context-forget.json',
    JSON.stringify({ projectA, projectB, original, target, kept }), 'application/json');
  await attachCpEvidence(testInfo, 'cp-context-forget.png', await page.screenshot(), 'image/png');
  await second.close();
});
