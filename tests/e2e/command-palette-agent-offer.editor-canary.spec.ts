import { expect, test, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

import { collectBrowserErrors, openFreshEditor, settleRender } from './helpers';

/**
 * The Agent Run goal-preflight graph moved out of install precache and into the
 * on-demand `agent-lazy/` root (CS1-followups bundle repair): its only static
 * importers were already Agent Run's own chunks, and the Command Palette
 * reaches it through the debounced `await import()` in
 * `commandPaletteAgentOffer.ts`.
 *
 * Byte gates prove the ~25 kB gzip left the precached set. Only a browser can
 * prove the palette's Agent Run offer row still appears once they have — the
 * whole point of an eviction is that it changes WHEN a module loads, and the
 * offer row is the one user-visible surface whose timing this change alters.
 *
 * This spec asserts the boundary in both directions, mirroring
 * `whole-layer-filters.editor-canary.spec.ts`:
 *  - an ordinary editor boot, and even an OPEN palette with an ordinary
 *    command query, never fetches the preflight module; and
 *  - typing an outcome sentence fetches it and renders the offer row, with no
 *    console error on the way.
 *
 * The second direction is the one that matters most. `commandPaletteAgentOffer`
 * swallows a failed chunk load deliberately (`.catch(() => undefined)`, "an
 * honest absence, never an error surface"), so a broken first-use boundary
 * would NOT throw — it would silently stop offering Agent Run forever, and no
 * byte gate or console check could see it. Asserting the row actually renders
 * is what closes that hole.
 */

const PREFLIGHT_MODULE = 'agentGoalPreflight';

/**
 * Records every URL the page requests, from before the first navigation.
 *
 * Playwright's request event rather than `performance.getEntriesByType`: the
 * Resource Timing buffer caps at 250 entries by default and a Vite dev boot
 * requests far more modules than that, so a browser-side probe silently drops
 * exactly the evidence this spec exists to read.
 */
function recordRequests(page: Page): { urls: () => readonly string[] } {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return { urls: () => urls };
}

interface AgentOfferProbeWindow {
  gimpshopAutomation?: {
    createBlankDocument: (payload: { height: number; name: string; width: number }) => Promise<unknown>;
    runEditorCommand: (request: { allowUi?: boolean; id: string }) => Promise<{ outcome: string }>;
  };
}

async function seedDocument(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const api = (window as AgentOfferProbeWindow).gimpshopAutomation;
    if (!api) throw new Error('The automation bridge is not ready for the agent-offer fixture.');
    await api.createBlankDocument({ height: 8, name: 'Palette agent offer proof', width: 8 });

    // Pro mode keeps the palette in its full command listing rather than the
    // essentials contextual home, and closing the hub puts the editor chrome
    // (and the Agent Run window command the offer row depends on) on screen.
    editor.useEditorStore.getState().setExperienceMode('pro');
    editor.useEditorStore.getState().setHubOpen(false);
  });

  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await settleRender(page);
}

const offerRow = (page: Page) => page.locator('[data-command-palette-agent-offer="true"]');

test.describe('the palette agent offer loads its verdict on first use', () => {
  test('an editor boot never fetches the goal preflight, and an outcome query still offers Agent Run', async ({
    page,
  }) => {
    const errors = collectBrowserErrors(page);
    const requests = recordRequests(page);

    await openFreshEditor(page);
    await seedDocument(page);

    // Direction 1a: the eviction is real at boot.
    expect(
      requests.urls().filter((url) => url.includes(PREFLIGHT_MODULE)),
      'the agent goal preflight must not be fetched by an ordinary editor boot',
    ).toEqual([]);

    // Open through the editor command itself rather than a keystroke: the
    // palette's own dialog is the scope every other assertion hangs off, and a
    // bare `getByRole('combobox')` would otherwise match the properties
    // panel's blend-mode Select.
    const opened = await page.evaluate(async () => {
      const api = (window as AgentOfferProbeWindow).gimpshopAutomation;
      if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
      return api.runEditorCommand({ allowUi: true, id: 'editor.edit.command-palette' });
    });
    expect(opened.outcome).toBe('opened-ui');

    // CP17 renamed the command centre to `Search Commands`; its dialog name is
    // `ASK_ENTRY_COPY.searchTitle`, imported rather than re-typed here.
    const dialog = page.getByRole('dialog', { exact: true, name: ASK_ENTRY_COPY.searchTitle });
    await expect(dialog).toBeVisible();
    const palette = dialog.getByRole('combobox');
    await expect(palette).toBeVisible();

    // Direction 1b: an ordinary command query stays on the cheap synchronous
    // path. `commandPaletteAgentOfferCandidateGoal` rejects a prefix match on
    // the top-ranked title, so no preflight fetch should be triggered at all.
    await palette.fill('gaussian bl');
    await expect(offerRow(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    expect(
      requests.urls().filter((url) => url.includes(PREFLIGHT_MODULE)),
      'a prefix-matching command query must not fetch the agent goal preflight',
    ).toEqual([]);

    // Direction 2: an outcome sentence fetches the deferred module and the
    // offer row actually renders. `make the photo warmer` is an outcome, not a
    // command title, so the candidate heuristic admits it and the preflight
    // returns its most positive class.
    await palette.fill('make the photo warmer');

    await expect(
      offerRow(page),
      'the Agent Run offer row must still appear once the deferred preflight resolves',
    ).toBeVisible();

    expect(
      requests.urls().filter((url) => url.includes(PREFLIGHT_MODULE)).length,
      'the outcome query must have fetched the agent goal preflight exactly once',
    ).toBe(1);

    // The subtitle names the goal verbatim: proof the row is bound to THIS
    // query and not a stale verdict from an earlier keystroke.
    await expect(offerRow(page)).toContainText('make the photo warmer');

    errors.assertClean();
  });
});
