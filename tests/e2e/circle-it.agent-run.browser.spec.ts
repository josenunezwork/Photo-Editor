/**
 * CR7 Cut 2 / Cut 3 — Circle It's ring assist, in a real browser.
 *
 * ## Why this filename
 * `playwright.agent.config.ts`'s `chromium-agent-run` regex requires one of its
 * alternatives to sit IMMEDIATELY before a literal `.browser.spec.ts`, so the
 * discriminator goes on the LEFT: `circle-it.agent-run.browser.spec.ts` is
 * collected; `agent-run-circle-it.browser.spec.ts` would silently never run
 * (`docs/agents/e2e-discipline.md` § 1a).
 *
 * ## What only a browser can prove
 * Four things, and no unit test reaches any of them:
 *
 * 1. **The ring is a real pointer gesture on a real canvas.** The Lasso section
 *    takes pointer capture, and a synthetic `.click()` would sail past both the
 *    capture and the document-space mapping that turns client coordinates into
 *    the polygon the model scores.
 * 2. **Pointer-up stages and does not accept.** The assertion that matters is a
 *    NEGATIVE one taken between the release and the press — History and the
 *    document revision must not have moved — and it is only meaningful against
 *    a live store.
 * 3. **The composer's settled noun really did read the document.** The readout
 *    appears only after `requestLocalSelectionCandidatePreview` returned a
 *    settled two-scope inspection pair from one bounded GPU readback. There is
 *    no fake for a compositor.
 * 4. **The phone form is the same product.** At 375 x 812 with real touch the
 *    settled noun still speaks, and its face refusal still refuses.
 *
 * ## Status: RUN (2026-09-05, `chromium-agent-run`)
 * The first run found a real product defect and a real product gap, both of
 * which only a browser could have found:
 *
 * - **Defect, fixed.** The accept control is inside the canvas section, which
 *   takes pointer capture, so a real press on `Use Selected Region` was
 *   swallowed and nothing happened — no selection, no History entry, the panel
 *   still open. That is blind-spot 1 in `docs/agents/e2e-discipline.md` § 3,
 *   and every unit test had passed because a synthetic click bypasses capture.
 *   `CircleItCandidateHost` now stops the press reaching the canvas.
 * - **Gap, reported.** The ring cannot be drawn at 375 px at all; the phone
 *   scenario's doc comment carries the evidence and the reason.
 *
 * Nothing here asserts on a provider seat.
 *
 * ## Deliberately not exercised
 * `Find Local Match` never runs. It fetches and compiles a 16,371,837-byte
 * model, and cr7 § 3.8's measurement — not a functional gate — is where that
 * belongs. What this file proves instead is the property that makes a cold or
 * slow model survivable: `Keep Ring Selection` needs no model result and is
 * publishable throughout.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  CIRCLE_IT_ACCEPT_LABEL,
  CIRCLE_IT_CANCEL_LABEL,
  CIRCLE_IT_DRAW_AGAIN_LABEL,
  CIRCLE_IT_FIND_MATCH_LABEL,
  CIRCLE_IT_RING_LABEL,
} from '@/ui/canvas/segmentation-lazy/circleItCopy';
import {
  CIRCLE_IT_FACE_REFUSAL_COPY,
  CIRCLE_IT_NOUN_DRAW_PROMPT_COPY,
  CIRCLE_IT_NOUN_HEADING_COPY,
} from '@/ui/automation/agentRun/workspace/circleItNounCopy';

import {
  assertNoViewportOverflow,
  collectBrowserErrors,
  mainCanvas,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
  settleRender,
} from './helpers';

function agentRunWorkspace(page: Page): Locator {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

function candidateHost(page: Page): Locator {
  return page.getByTestId('circle-it-candidate-host');
}

/**
 * Local copy of the run-source selector. The canonical helper lives in
 * `agent-run.browser.spec.ts`, which this lane does not own; the keyless seat is
 * the only one Circle It exists on, so this spec needs its own.
 */
async function chooseLocalPlanner(workspace: Locator): Promise<void> {
  const source = workspace.getByTestId('agent-run-source-disclosure');
  await expect(source.locator("summary[aria-label^='Run source — ']")).toBeVisible();
  await source.locator("summary[aria-label^='Run source — ']").click();
  const localPlanner = workspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
  await expect(localPlanner).toBeChecked();
}

/**
 * The fixture is the LAYERED sample, not a blank canvas, and that is load-bearing.
 *
 * Circle It's noun path refuses a document it could not read, and a transparent
 * quick canvas reads back as zero sampled cells in both scopes — a correct
 * refusal, and a useless fixture. The layered sample is also the document
 * cr7 § 3.8's latency protocol names.
 */
async function openCircleItEditor(page: Page): Promise<Locator> {
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
    // The ring rides the Lasso's pointer lifecycle, so the Lasso has to be the
    // active tool. Set through the store: which control selects a tool is the
    // toolbar's contract, not this feature's.
    editor.useEditorStore.getState().setActiveTool('lasso');
  });
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible()) await restore.getByRole('button', { name: 'Discard' }).click();
  await openLegacyAgentRunWorkspace(page);
  const workspace = agentRunWorkspace(page);
  await expect(workspace).toBeVisible();
  await chooseLocalPlanner(workspace);
  return workspace;
}

/** Document identity and History depth — the "nothing was published" witness. */
async function editorFacts(page: Page): Promise<{
  hasSelection: boolean;
  redo: number;
  revision: number | null;
  undo: number;
  undoTop: string | null;
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const undo = state.history.undoStack;
    return {
      hasSelection: state.document?.selection?.bounds != null,
      redo: state.history.redoStack.length,
      revision: state.document?.revision ?? null,
      undo: undo.length,
      undoTop: undo.length > 0 ? (undo[undo.length - 1]?.label ?? null) : null,
    };
  });
}

/**
 * Draws a ring on the canvas with real pointer input.
 *
 * `hover()` first, on quiet ground, for the reason the playbook's first proven
 * trap gives: `boundingBox()` neither scrolls nor complains, so a raw
 * `mouse.down()` at a stale box presses empty viewport and the scenario fails
 * on its first assertion with no locator error. The hover scrolls, waits for
 * the box to settle, and waits for the canvas to be the event target.
 */
async function drawRing(page: Page, canvas: Locator): Promise<void> {
  await canvas.hover();
  const box = await canvas.boundingBox();
  expect(box, 'the canvas has no box to draw on').not.toBeNull();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;
  const r = Math.min(box!.width, box!.height) / 6;
  await page.mouse.move(cx + r, cy);
  await page.mouse.down();
  for (let step = 1; step <= 12; step += 1) {
    const angle = (step / 12) * Math.PI * 2;
    await page.mouse.move(cx + r * Math.cos(angle), cy + r * Math.sin(angle));
  }
  await page.mouse.up();
}

test('a settled noun offers the ring, pointer-up stages it, and one labelled press publishes it', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openCircleItEditor(page);

  // The composer's settled noun is the door. It appears only after the canvas
  // returned a settled two-scope reading of this document — a noun offered over
  // a document nobody could read is exactly what the preflight refuses.
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill('brighten the subject by 20');
  const readout = workspace.getByTestId('agent-run-circle-it-noun');
  await expect(readout).toBeVisible();
  await expect(readout).toContainText(CIRCLE_IT_NOUN_HEADING_COPY);
  await expect(readout).toContainText(CIRCLE_IT_NOUN_DRAW_PROMPT_COPY);
  await expect(readout).toContainText('Subject');

  await settleRender(page);
  const before = await editorFacts(page);
  expect(before.hasSelection).toBe(false);

  await drawRing(page, mainCanvas(page));

  // Staged, reviewable — and NOTHING has been published. This is the assertion
  // the whole cut exists for, and it has to be taken here, between the release
  // and the press, because both states are otherwise identical from outside.
  const host = candidateHost(page);
  await expect(host).toBeVisible();
  const staged = await editorFacts(page);
  expect(staged.undo, 'pointer-up added a History entry').toBe(before.undo);
  expect(staged.redo).toBe(before.redo);
  expect(staged.revision, 'pointer-up moved the document revision').toBe(before.revision);
  expect(staged.hasSelection, 'pointer-up published a selection').toBe(false);

  // The raw ring is publishable with no model result at all: the model action is
  // offered, never taken, and every control beside it stays enabled.
  await expect(host.getByRole('button', { name: CIRCLE_IT_FIND_MATCH_LABEL })).toBeEnabled();
  await expect(host.getByRole('button', { name: CIRCLE_IT_DRAW_AGAIN_LABEL })).toBeEnabled();
  await expect(host.getByRole('button', { name: CIRCLE_IT_CANCEL_LABEL })).toBeEnabled();

  const accept = host.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL });
  await expect(accept).toBeVisible();
  await accept.click();

  // One ordinary, editable selection and exactly one History entry, named for
  // the candidate that produced it.
  await expect.poll(async () => (await editorFacts(page)).hasSelection).toBe(true);
  const applied = await editorFacts(page);
  expect(applied.undo).toBe(before.undo + 1);
  expect(applied.undoTop).toBe(CIRCLE_IT_RING_LABEL);
  await expect(candidateHost(page)).toHaveCount(0);
  browserErrors.assertClean();
});

test('a staged ring cannot publish into a same-size replacement document', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openCircleItEditor(page);
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill('brighten the subject by 20');
  await expect(workspace.getByTestId('agent-run-circle-it-noun')).toBeVisible();
  await drawRing(page, mainCanvas(page));
  const accept = candidateHost(page).getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL });
  await expect(accept).toBeVisible();
  const before = await editorFacts(page);

  // Exercise the same-task race before React can withdraw the old review.
  // Dimensions and ID stay equal; only the exact document binding changes.
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const current = useEditorStore.getState().document;
    const button = document.querySelector<HTMLButtonElement>('[data-testid="circle-it-accept"]');
    if (!current || !button) throw new Error('The staged ring is unavailable.');
    useEditorStore.setState({ document: { ...current, revision: current.revision + 1 } });
    button.click();
  });

  const after = await editorFacts(page);
  expect(after.hasSelection).toBe(false);
  expect(after.undo).toBe(before.undo);
  expect(after.revision).toBe((before.revision ?? 0) + 1);
  await expect(candidateHost(page)).toHaveCount(0);
  browserErrors.assertClean();
});

test('face is refused rather than guessed, and asks the canvas for no region', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openCircleItEditor(page);

  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill('soften the face by 15');
  const readout = workspace.getByTestId('agent-run-circle-it-noun');
  await expect(readout).toBeVisible();
  await expect(readout).toContainText(CIRCLE_IT_FACE_REFUSAL_COPY);
  // The refusal names no candidate and mounts no review: nothing on screen
  // offers a face, and nothing substitutes Subject or Skin for one.
  await expect(candidateHost(page)).toHaveCount(0);
  expect(await readout.textContent()).not.toContain('Skin');
  browserErrors.assertClean();
});

test.describe('the phone form', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 812, width: 375 } });

  /**
   * ## What this scenario proves, and what it deliberately cannot
   *
   * It proves Cut 3's phone form: at 375 x 812 with real touch, the settled
   * noun renders its readout and its face refusal, both are legible, and
   * nothing pushes the page sideways.
   *
   * It does NOT draw a ring, and the reason is a REAL GAP the first run of this
   * file found in Chromium on 2026-09-05, not a limitation of the harness. At
   * 375 px the Agent Run workspace is still a full-height modal sheet, so it
   * covers the canvas completely — `canvas.hover()` times out with the goal
   * textarea named as the intercepting element. Dismissing the sheet to reach
   * the canvas unmounts `GoalComposer`, whose hook cleanup aborts the request,
   * which disarms the ring: cr7 § 3.4's own rule that a close detaches the
   * awaiting caller. So on a phone the noun path can ASK for a ring and the
   * person cannot draw one.
   *
   * cr7 § 4 assumed CR1's non-modal peek would carry this, and it would — but
   * the peek is entered when a RUN reaches a review, and the composer's settled
   * noun never starts a run. Closing that gap means changing where the ring is
   * armed or making the composer path enter peek, both of which are workspace
   * and AppShell edits outside CR7 Cut 2's § 8 ownership. It is reported to the
   * orchestrator rather than papered over with a scenario that pretends the
   * canvas was reachable.
   */
  test('renders the settled-noun readout and the face refusal at 375px', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    const workspace = await openCircleItEditor(page);
    const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });

    await goal.fill('brighten the subject by 20');
    const readout = workspace.getByTestId('agent-run-circle-it-noun');
    await expect(readout).toBeVisible();
    await expect(readout).toContainText(CIRCLE_IT_NOUN_DRAW_PROMPT_COPY);
    await expect(readout).toContainText('Subject');
    await assertNoViewportOverflow(page);

    // The refusal is the phone's most important sentence here: it is the one
    // that must not quietly become a Subject match on a small screen.
    await goal.fill('soften the face by 15');
    await expect(readout).toContainText(CIRCLE_IT_FACE_REFUSAL_COPY);
    expect(await readout.textContent()).not.toContain('Skin');
    await assertNoViewportOverflow(page);

    // Nothing about a readout may touch the document.
    const facts = await editorFacts(page);
    expect(facts.hasSelection).toBe(false);
    expect(facts.undo).toBe(0);
    browserErrors.assertClean();
  });
});
