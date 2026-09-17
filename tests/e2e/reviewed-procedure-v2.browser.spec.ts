import { expect, test, type Page } from '@playwright/test';

import {
  collectBrowserErrors,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
  settleRender,
} from './helpers';

const AGENT_TURN_PATH = '/__gimpshop/local-ai/agent/turn';
const LOCAL_AI_PATH = '/__gimpshop/local-ai/';
const V2_ACKNOWLEDGEMENT =
  'I acknowledge that mutations are local, review-gated, and undoable.';

/**
 * The import deliberately has duplicate human-facing names.  V2 must offer
 * local candidates for a person to distinguish; it must never bind by name.
 */
function procedureV2Json(): string {
  return JSON.stringify({
    version: 'agent-procedure-v2',
    title: 'Duplicate-name local layer review',
    roles: [
      { key: 'source-art', label: 'Source art', accepts: ['raster'] },
      { key: 'reference-art', label: 'Reference art', accepts: ['raster'] },
    ],
    steps: [
      { id: 'status', title: 'Check document', tool: 'gimpshop.get_status', args: {} },
      {
        id: 'hide-source',
        title: 'Hide source art',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'layer-role', role: 'source-art' },
        args: { visible: false },
      },
      {
        id: 'hide-reference',
        title: 'Hide reference art',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'layer-role', role: 'reference-art' },
        args: { visible: false },
      },
    ],
  });
}

async function closeExternalRequests(page: Page): Promise<() => number> {
  let companionTurns = 0;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === AGENT_TURN_PATH) {
      companionTurns += 1;
      await route.abort('blockedbyclient');
      return;
    }
    // Browser proof must be provider-free.  Local Vite assets and any local
    // status probe remain available; every non-local origin is closed.
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  return () => companionTurns;
}

async function openProcedureV2(
  page: Page,
  _options: { readonly narrow?: boolean } = {},
): Promise<ReturnType<Page['getByRole']>> {
  await openFreshEditor(page);
  await openLayeredSample(page);
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    return document ? { layerCount: document.layers.length, ready: true } : { layerCount: 0, ready: false };
  })).toEqual({ layerCount: 7, ready: true });
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('V2 role fixture needs the layered sample.');
    const background = current.layers[0];
    const lockedRaster = current.layers[2];
    const secondRaster = current.layers[3];
    if (!background || !lockedRaster || !secondRaster)
      throw new Error('V2 role fixture layers are unavailable.');
    // Make the binding conditions through real local editor commands rather
    // than a test-only object mutation: duplicate names, a locked raster, and
    // the existing text layer for an incompatible raster-role choice.
    const store = editor.useEditorStore.getState();
    store.setLayerName(background.id, 'Duplicate art');
    store.setLayerLocked(lockedRaster.id, true);
    store.setLayerName(secondRaster.id, 'Duplicate art');
    store.setExperienceMode('pro');
  });
  // `openFreshEditor` clears persisted tab state, so do not invoke the legacy
  // restore-dialog recovery here: its Discard action closes the just-opened
  // sample when a browser session races a previous-tab prompt.
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      name: state.document?.name ?? null,
      locked: state.document?.layers[2]?.locked ?? false,
      names: [state.document?.layers[0]?.name, state.document?.layers[3]?.name],
    };
  })).toEqual({ history: 3, name: 'Layered sample project', locked: true, names: ['Duplicate art', 'Duplicate art'] });
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  // Native rename/lock commands publish a fresh document. Let the canvas and
  // dock consume that publication before querying the freshly rendered panel
  // trigger; this is intentionally not a forced click over a detaching node.
  await settleRender(page);
  // IMP30 moved Agent Run out of the Pro dock into its own workspace behind a
  // top-bar entry; CP17 made that entry Ask, so the specialized legacy
  // workspace is reached through Ask's explicit `Advanced Details` exit. Both
  // presentations are unchanged — a column beside the canvas at >=900 px, a
  // modal sheet below that — and `_options.narrow` stays inert: the caller's
  // viewport, not this helper, selects the presentation.
  const workspace = await openLegacyAgentRunWorkspace(page);
  // OAS M4c (ADR 0088, ruling 5c): the Procedure tab is gone; a step list is
  // opened from the prompt, on the same admission shell the tab mounted.
  await workspace.locator('[data-agent-intake-affordance="steps"]').click();
  await expect(workspace.getByTestId('agent-run-steps-pause')).toBeVisible();
  const procedure = workspace.getByRole('region', { name: 'Reviewed Procedure' });
  await expect(procedure).toBeVisible();
  await procedure.getByRole('textbox', { name: 'Reviewed procedure JSON' }).fill(procedureV2Json());
  await procedure.getByRole('button', { name: 'Review Imported Procedure' }).click();
  await expect(procedure).toContainText('Duplicate-name local layer review');
  await expect(procedure).toHaveAttribute('data-agent-procedure-version', 'agent-procedure-v2');
  await settleRender(page);
  return procedure;
}

function roleSelect(procedure: ReturnType<Page['getByRole']>, roleLabel: string) {
  return procedure.getByRole('combobox', { name: `Layer for “${roleLabel}” role` });
}

async function readDocumentState(page: Page): Promise<{ history: number; revision: number }> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return { history: state.history.undoStack.length, revision: state.document?.revision ?? -1 };
  });
}

test('V2 binds duplicate local layer roles explicitly and remains provider-free across Agent Run tabs', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const companionTurns = await closeExternalRequests(page);
  const procedure = await openProcedureV2(page);

  const source = roleSelect(procedure, 'Source art');
  const reference = roleSelect(procedure, 'Reference art');
  const confirm = procedure.getByRole('button', { name: 'Confirm Role Bindings' });
  await expect(procedure.getByText('Bind Layer Roles', { exact: true })).toBeVisible();
  await expect(procedure).toContainText('never matched automatically');
  await expect(source).toHaveValue('');
  await expect(reference).toHaveValue('');
  await expect(confirm).toBeDisabled();
  // Preview/acknowledgement controls are not mounted until an authority exists;
  // absence is the closed pre-binding state, not an enabled escape hatch.
  await expect(procedure.getByRole('button', { name: 'Prepare Local Preview' })).toHaveCount(0);

  // Locked choices are visibly disabled.  An incompatible candidate and a
  // forged option both leave the controlled selection empty, so neither can
  // reach the binding confirmation callback.
  await expect(source.locator('option', { hasText: 'Locked' })).toBeDisabled();
  await source.selectOption('candidate-1');
  await reference.selectOption('candidate-1');
  await expect(confirm).toBeDisabled();
  await expect(procedure.locator('fieldset').getByRole('status')).toContainText('Each role must use a different layer');
  const incompatible = reference.locator('option[value="candidate-5"]');
  await expect(incompatible).toBeDisabled();
  await expect(incompatible).toContainText('Incompatible with this role');
  await reference.evaluate((element) => {
    (element as HTMLSelectElement).value = 'candidate-5';
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(reference).toHaveValue('candidate-1');
  await reference.evaluate((element) => {
    const option = document.createElement('option');
    option.value = 'candidate-999';
    option.text = 'Forged candidate';
    element.append(option);
    (element as HTMLSelectElement).value = option.value;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(reference).toHaveValue('candidate-1');
  await reference.selectOption('candidate-4');
  await expect(confirm).toBeEnabled();

  // OAS M4c (ruling 5c): there is no tab to switch away from and back; the
  // steps host stays mounted on the one surface, so the bindings simply hold.
  await expect(source).toHaveValue('candidate-1');
  await expect(reference).toHaveValue('candidate-4');
  await confirm.click();
  await expect(procedure).toContainText('Role bindings confirmed.');
  await expect(procedure.getByRole('checkbox', { name: V2_ACKNOWLEDGEMENT })).toBeEnabled();
  await expect(procedure.getByRole('button', { name: 'Prepare Local Preview' })).toBeDisabled();

  expect(companionTurns()).toBe(0);
  errors.assertClean();
});

test('V2 requires a distinct review witness between exact role-targeted mutations and revokes authority on history change', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const companionTurns = await closeExternalRequests(page);
  const procedure = await openProcedureV2(page);
  const before = await readDocumentState(page);

  await roleSelect(procedure, 'Source art').selectOption('candidate-1');
  await roleSelect(procedure, 'Reference art').selectOption('candidate-4');
  await procedure.getByRole('button', { name: 'Confirm Role Bindings' }).click();
  await procedure.getByRole('checkbox', { name: V2_ACKNOWLEDGEMENT }).check();
  await procedure.getByRole('button', { name: 'Prepare Local Preview' }).click();
  await expect(procedure.getByRole('img', { name: 'Exact local procedure preview' })).toBeVisible();
  await procedure.getByRole('button', { name: 'Run Until Next Review' }).click();

  await expect(procedure).toHaveAttribute('data-agent-procedure-result-code', 'review-required');
  await expect(procedure).toContainText('Step hide-source');
  await expect(procedure).toContainText(`revision ${before.revision} → ${before.revision + 1}`);
  await expect(procedure).toContainText('source-art');
  await expect(procedure.getByRole('button', { name: 'Keep Result & Continue Procedure' })).toBeDisabled();
  await expect(procedure).toContainText('Review this exact checkpoint before the next local mutation.');
  await expect.poll(() => readDocumentState(page)).toEqual({ history: before.history + 1, revision: before.revision + 1 });

  await procedure.getByRole('checkbox', { name: 'I reviewed this exact local checkpoint.' }).check();
  await procedure.getByRole('button', { name: 'Keep Result & Continue Procedure' }).click();
  await expect(procedure).toContainText('Step hide-reference');
  await expect(procedure).toContainText(`revision ${before.revision + 1} → ${before.revision + 2}`);
  await expect.poll(() => readDocumentState(page)).toEqual({ history: before.history + 2, revision: before.revision + 2 });
  await expect(procedure.getByRole('checkbox', { name: 'I reviewed this exact local checkpoint.' })).toBeFocused();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
  });
  await expect(procedure).toContainText('Bindings are stale');
  const rebind = procedure.getByRole('button', { name: 'Rebind Layer Roles' });
  await expect(rebind).toHaveCount(1);
  await expect(rebind).toBeEnabled();
  await expect(procedure.getByRole('button', { name: 'Run Until Next Review' })).toBeDisabled();
  expect(companionTurns()).toBe(0);
  errors.assertClean();
});

test('V2 retains its keyboard recovery path and never leaks authority into DOM, receipts, or clipboard at 720px and 200% zoom', async ({ page, context }) => {
  const errors = collectBrowserErrors(page);
  const companionTurns = await closeExternalRequests(page);
  await page.setViewportSize({ width: 720, height: 900 });
  const procedure = await openProcedureV2(page);
  // This is browser page scale, not just a spoofed devicePixelRatio; CSS
  // overflow must still remain bounded inside the 720px layout.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  const firstRole = roleSelect(procedure, 'Source art');
  await expect(firstRole).toBeFocused();
  await firstRole.selectOption('candidate-1');
  await roleSelect(procedure, 'Reference art').selectOption('candidate-4');
  const confirm = procedure.getByRole('button', { name: 'Confirm Role Bindings' });
  await expect(confirm).toBeEnabled();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  await confirm.press('Enter');
  const acknowledgement = procedure.getByRole('checkbox', { name: V2_ACKNOWLEDGEMENT });
  await expect(acknowledgement).toBeFocused();
  await page.keyboard.press('Space');
  const preview = procedure.getByRole('button', { name: 'Prepare Local Preview' });
  await expect(preview).toBeFocused();

  const layout = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    procedureClientWidth: document.querySelector<HTMLElement>('[aria-label="Reviewed Procedure"]')?.clientWidth ?? -1,
    procedureScrollWidth: document.querySelector<HTMLElement>('[aria-label="Reviewed Procedure"]')?.scrollWidth ?? -1,
    text: document.body.innerText,
  }));
  expect(layout.clientWidth).toBe(720);
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
  expect(layout.procedureScrollWidth).toBeLessThanOrEqual(layout.procedureClientWidth + 1);
  expect(layout.text).not.toMatch(/\b(?:layer|document)-[0-9]+\b|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|\b(?:nonce|binding secret)\b/i);
  const copied = await page.evaluate(async () => navigator.clipboard?.readText?.().catch(() => '') ?? '');
  expect(copied).not.toMatch(/\b(?:layer|document)-[0-9]+\b|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|\bnonce\b/i);
  await expect(procedure.locator('[data-agent-procedure-receipt]')).not.toContainText(/layer-[0-9]+|[0-9a-f]{8}-/i);
  expect(companionTurns()).toBe(0);
  expect(LOCAL_AI_PATH).toContain('local-ai');
  errors.assertClean();
});

test('V2 Confirm Role Bindings has a genuine pointer target in the 360px Agent Run sheet', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const companionTurns = await closeExternalRequests(page);
  await page.setViewportSize({ width: 360, height: 800 });
  const procedure = await openProcedureV2(page, { narrow: true });
  // Below 900 px the Agent workspace presents as a full-height modal sheet
  // (IMP30); the old narrow Inspector drawer no longer hosts Agent Run.
  const sheet = page.locator('[data-agent-workspace-sheet="open"]');
  await expect(sheet).toBeVisible();
  await roleSelect(procedure, 'Source art').selectOption('candidate-1');
  await roleSelect(procedure, 'Reference art').selectOption('candidate-4');
  const confirm = procedure.getByRole('button', { name: 'Confirm Role Bindings' });
  await expect(confirm).toBeEnabled();
  await confirm.scrollIntoViewIfNeeded();
  await expect(confirm).toBeInViewport();
  const centerHit = await confirm.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit === button || button.contains(hit);
  });
  expect(centerHit).toBe(true);
  await confirm.click();
  await expect(procedure.getByRole('checkbox', { name: V2_ACKNOWLEDGEMENT })).toBeVisible();
  expect(companionTurns()).toBe(0);
  errors.assertClean();
});
