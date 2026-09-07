import { expect, test, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

import { collectBrowserErrors, openFreshEditor, settleRender } from './helpers';

/**
 * The Agent Run goal-preflight graph moved out of install precache and into the
 * on-demand `agent-lazy/` root (CS1-followups bundle repair). At that point the
 * Command Palette still reached it through a debounced `await import()`, so this
 * spec's second direction proved the deferred fetch happened exactly once.
 *
 * CP17 then removed the fetch entirely. The palette's synthetic row now offers
 * *Ask*, and `commandPaletteAskDraftGoal` in `commandPaletteAgentOffer.ts`
 * accepts a draft before judging capability — "Navigation never imports the
 * planner". So the eviction this spec guards got STRICTER, not looser: the
 * preflight module must be fetched ZERO times by the palette, on any keystroke,
 * and the offer row must still render.
 *
 * This spec asserts the boundary in both directions, mirroring
 * `whole-layer-filters.editor-canary.spec.ts`:
 *  - an ordinary editor boot, and even an OPEN palette with an ordinary
 *    command query, never fetches the preflight module; and
 *  - typing an outcome sentence renders the offer row bound to that exact
 *    query, with no console error and still no preflight fetch.
 *
 * The second direction is the one that matters most. The offer path swallows a
 * failed chunk load deliberately ("an honest absence, never an error surface"),
 * so a broken first-use boundary would NOT throw — it would silently stop
 * offering Ask forever, and no byte gate or console check could see it.
 * Asserting the row actually renders is what closes that hole.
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
  test('an editor boot never fetches the goal preflight, and an outcome query still offers Ask', async ({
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

    // Direction 2: an outcome sentence renders the offer row — and since CP17
    // it renders WITHOUT the deferred preflight. `make the photo warmer` is an
    // outcome, not a command title, so the candidate heuristic admits it;
    // `commandPaletteAskDraftGoal` then accepts the draft on length alone,
    // because Ask judges capability after the request arrives, not in the
    // palette. The row therefore has to appear with zero preflight fetches.
    await palette.fill('make the photo warmer');

    await expect(
      offerRow(page),
      'the palette must still offer Ask for an outcome sentence',
    ).toBeVisible();

    expect(
      requests.urls().filter((url) => url.includes(PREFLIGHT_MODULE)),
      'the palette must reach Ask without importing the agent goal preflight at all',
    ).toEqual([]);

    // The row names its recipient, and the subtitle names the goal verbatim:
    // proof it is bound to THIS query and not to a stale verdict from an
    // earlier keystroke.
    await expect(offerRow(page)).toContainText(ASK_ENTRY_COPY.offer);
    await expect(offerRow(page)).toContainText('make the photo warmer');

    errors.assertClean();
  });
});
