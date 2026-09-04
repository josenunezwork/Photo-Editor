/**
 * CR4 Half A — the keyless "Instant" posture, in a real browser.
 *
 * ## Status: WRITTEN BUT NOT RUN
 * This lane is forbidden from running Playwright (the owner's no-concurrent-
 * suites rule, and a sibling lane was live throughout). The spec is handed to
 * the orchestrator's RENAME / e2e-helper lane, which owns `tests/e2e/**` and
 * runs `npm run test:e2e:agent-run` serially after both CR4 halves integrate.
 * Treat every expectation below as a claim about the implementation, not as
 * evidence about it.
 *
 * ## Why this filename
 * `playwright.agent.config.ts`'s `chromium-agent-run` regex requires one of its
 * alternatives to sit IMMEDIATELY before a literal `.browser.spec.ts`, so the
 * discriminator has to be on the left: `instant-local.agent-run.browser.spec.ts`
 * is collected, `agent-run-instant-local.browser.spec.ts` would silently never
 * run (`docs/agents/e2e-discipline.md` § 1a). Confirm with
 * `npx playwright test --config=playwright.agent.config.ts --list`.
 *
 * ## What it proves
 * The four things a unit test cannot: that a real keyless seat offers the
 * posture at all, that the durable Library write actually happens before any
 * pixel moves, that an admitted child shows neither the Prepare control nor the
 * consent checkbox, and that a refusal leaves the editor byte-for-byte where it
 * was. It never asserts on a provider seat — those live in the existing
 * provider specs and must stay untouched.
 */
import { expect, test, type Page } from '@playwright/test';

import {
  AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_INSTANT_ADMISSION_PENDING_COPY,
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_ADMISSION_REFUSED_COPY,
  AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1,
  AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY,
  AGENT_INSTANT_EXIT_ACTION_COPY,
  AGENT_INSTANT_EXIT_IMMEDIATE_COPY,
  AGENT_INSTANT_POSTURE_ASK_COPY,
  AGENT_INSTANT_POSTURE_DETAIL_COPY,
  AGENT_INSTANT_POSTURE_INSTANT_COPY,
  AGENT_INSTANT_POSTURE_LEGEND_COPY,
  AGENT_INSTANT_REWIND_ACTION_LABEL_V1,
  AGENT_INSTANT_RUN_ACTION_COPY,
  agentInstantCanvasReplyAccessibleNameV1,
  agentInstantRunHistoryGroupLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';

import { collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';

function agentRunWorkspace(page: Page) {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

/** Revision, undo depth, and redo depth — the three numbers a refusal must not move. */
async function editorFacts(page: Page): Promise<{
  revision: number | null;
  undo: number;
  redo: number;
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
      redo: state.history.redoStack.length,
    };
  });
}

/** How many saved versions the tracked ref currently holds. */
async function savedVersionCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const linkage = await import('/src/ui/projects/projectDocumentLinkage.ts');
    const library = await import('/src/state/libraryStore.ts');
    const editor = await import('/src/state/editorStore.ts');
    const documentId = editor.useEditorStore.getState().document?.id;
    if (!documentId) return -1;
    const link = linkage.getProjectDocumentLink(documentId);
    if (!link) return -1;
    const ref = library.useLibraryStore
      .getState()
      .projects.find((project) => project.id === link.projectId)
      ?.documents.find((candidate) => candidate.id === link.refId);
    return ref?.versions?.length ?? 0;
  });
}

/**
 * A live, Library-tracked, snapshot-backed document with Agent Run open on it.
 *
 * Instant refuses outright without all three — a restore point needs somewhere
 * durable to go — so this is the fixture, not a convenience.
 */
async function openInstantEligibleAgentRun(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  const api = libraryApi(page);
  await page.locator('[data-hub-nav="start"]').click();
  await page
    .getByRole('button', {
      name: 'Create a quick 1600 by 1000 pixel transparent canvas',
    })
    .click();
  await api.runEditorCommand('editor.window.toggle-project-panel');
  const project = await api.createProject(name);
  await page.locator(`[data-project-add-document="${project.id}"]`).click();
  await expect
    .poll(async () => (await api.getProjectAnalytics(project.id)).documentCount)
    .toBe(1);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await page.getByRole('button', { exact: true, name: 'Open Agent Run' }).click();
  await expect(agentRunWorkspace(page)).toBeVisible();
}

test('a keyless seat offers the posture, and Ask is what it opens in', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant posture default');
  const workspace = agentRunWorkspace(page);

  await expect(workspace.getByText(AGENT_INSTANT_POSTURE_LEGEND_COPY)).toBeVisible();
  await expect(workspace.getByText(AGENT_INSTANT_POSTURE_ASK_COPY).first()).toBeVisible();
  await expect(workspace.getByText(AGENT_INSTANT_POSTURE_INSTANT_COPY)).toBeVisible();
  await expect(workspace.getByText(AGENT_INSTANT_POSTURE_DETAIL_COPY)).toBeVisible();

  // Ask is selected, Instant is not, and no run gesture exists yet.
  await expect(workspace.locator('[data-testid="agent-instant-posture-ask"]')).toBeChecked();
  await expect(
    workspace.locator('[data-testid="agent-instant-posture-instant"]'),
  ).not.toBeChecked();
  await expect(workspace.locator('[data-testid="agent-instant-run"]')).toHaveCount(0);

  // The ordinary path is intact and is still the one that starts a run.
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toBeVisible();
  browserErrors.assertClean();
});

test('selecting Instant grants nothing until Run Instantly is pressed', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant selection grants nothing');
  const workspace = agentRunWorkspace(page);
  const before = await editorFacts(page);
  const versionsBefore = await savedVersionCount(page);

  await workspace.locator('[data-testid="agent-instant-posture-instant"]').check();
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_RUN_ACTION_COPY }),
  ).toBeVisible();

  // Nothing ran, nothing was saved, and the ordinary control is still there.
  expect(await editorFacts(page)).toEqual(before);
  expect(await savedVersionCount(page)).toBe(versionsBefore);
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toBeVisible();
  browserErrors.assertClean();
});

test('an admitted window saves a restore point first, then hides Prepare and the checkbox', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant admission');
  const workspace = agentRunWorkspace(page);
  const versionsBefore = await savedVersionCount(page);

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('make the layer a little more opaque');
  await workspace.locator('[data-testid="agent-instant-posture-instant"]').check();
  const run = workspace.getByRole('button', { name: AGENT_INSTANT_RUN_ACTION_COPY });
  await expect(run).toBeEnabled();
  await run.click();

  // The pending label is the visible proof that dispatch WAITS for the write.
  // It may settle quickly, so this is a race-tolerant observation of either the
  // pending label or the state that only exists after it.
  await expect
    .poll(async () => {
      const pending = await workspace
        .getByText(AGENT_INSTANT_ADMISSION_PENDING_COPY)
        .count();
      const exit = await workspace
        .getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY })
        .count();
      return pending + exit;
    })
    .toBeGreaterThan(0);

  // Exactly one durable version was written, before anything ran.
  await expect.poll(() => savedVersionCount(page)).toBe(versionsBefore + 1);

  // The two visible consent surfaces are gone — and only these two.
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.locator('[data-testid="agent-run-interactive-s-consent"]'),
  ).toHaveCount(0);

  // The exit is reachable for as long as the window is.
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY }),
  ).toBeVisible();

  /*
    North-star § 11.21's refusal half, in the browser: this window is live and
    admitted, and it has witnessed no edit — the goal above is one the on-device
    planner does not serve, so its turn refuses and applies nothing. A window
    that applied nothing has nothing to keep, compare or rewind, so it gets no
    run-history group and no host. The count is taken on quiet ground, after the
    admission has settled and the durable write above has been observed, so it
    is the state the run actually reached rather than a "not rendered yet".
  */
  await expect(
    workspace.locator('[data-agent-canvas-reply-controls="true"]'),
  ).toHaveCount(0);
  browserErrors.assertClean();
});

test('a full version history refuses admission and applies no edit', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant refusal at five');
  const workspace = agentRunWorkspace(page);

  // Fill every slot through the ordinary versioning path, so the refusal under
  // test is the real capacity fence and not a stubbed one.
  await page.evaluate(async (cap) => {
    const linkage = await import('/src/ui/projects/projectDocumentLinkage.ts');
    const library = await import('/src/state/libraryStore.ts');
    const editor = await import('/src/state/editorStore.ts');
    const documentId = editor.useEditorStore.getState().document?.id;
    if (!documentId) throw new Error('No live document.');
    const link = linkage.getProjectDocumentLink(documentId);
    if (!link) throw new Error('Document is not tracked in a Library project.');
    for (let index = 0; index < cap; index += 1) {
      await library.useLibraryStore
        .getState()
        .pushDocumentVersion(link.projectId, link.refId, {
          tileDocumentId: 'e2e-instant-tile-' + index.toString(),
          estimatedBytes: 64,
        });
    }
  }, MAX_DOCUMENT_VERSIONS);
  await expect.poll(() => savedVersionCount(page)).toBe(MAX_DOCUMENT_VERSIONS);

  const before = await editorFacts(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('make the layer a little more opaque');
  await workspace.locator('[data-testid="agent-instant-posture-instant"]').check();
  await workspace.getByRole('button', { name: AGENT_INSTANT_RUN_ACTION_COPY }).click();

  const refusal = workspace.locator('[data-testid="agent-instant-admission-refused"]');
  await expect(refusal).toContainText(AGENT_INSTANT_ADMISSION_REFUSED_COPY);
  await expect(refusal).toContainText(
    AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['version-slots-full'],
  );

  // Zero edits, no sixth version, and Ask is back.
  expect(await editorFacts(page)).toEqual(before);
  expect(await savedVersionCount(page)).toBe(MAX_DOCUMENT_VERSIONS);
  await expect(workspace.locator('[data-testid="agent-instant-posture-ask"]')).toBeChecked();
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toBeVisible();
  browserErrors.assertClean();
});

/**
 * CR4-mount (north-star § 11.21) — the one chip host, rendering for a live
 * run-history group.
 *
 * Also handed up UNRUN; the header's status note governs this scenario too.
 *
 * This is the state cr1's host could not cover: an admitted Instant window
 * applies its edits without pausing, so nothing is ever pending review, so
 * `canvasReply` is null and the host never mounted — leaving Half B's
 * filmstrip, cr4-host's hold-to-compare and the two-press rewind with nowhere
 * to render during ordinary Instant work. One witnessed edit is what turns the
 * group on, and only a real run produces one: the marks come from the commit
 * witness, so jsdom can assert the absence but never the presence.
 *
 * ## What it deliberately does NOT assert, and why
 * `Keep` is the strip's primary label, and the strip is EFFECTIVE-PEEK ONLY —
 * cr1 §4.3's gate, which this lane was told to leave unchanged. Peek is entered
 * only while a canvas-reply owner is registered (`registerPeek` is called from
 * the `canvasReplyOffer` effect in `AgentRunWorkspace.tsx`), and this seat is
 * by definition the state where there is no such owner. So on every viewport
 * reachable today this host renders its DESKTOP form, and `Keep`, `Back to
 * Review` and the exit slot render nowhere. The primary's own contract is
 * proven under an injected peek context in
 * `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx`; the
 * two `toHaveCount(0)` assertions below pin the honest browser truth so that a
 * later lane which teaches peek about this seat has to change this file
 * deliberately rather than by accident.
 */
test('one witnessed Instant edit gives the run-history group the one chip host', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant run-history host');
  const workspace = agentRunWorkspace(page);

  /*
    The goal has to be one the on-device planner actually SERVES, because this
    is the one scenario in the file that needs a witnessed edit rather than an
    admission. `make the layer a little more opaque` is classified
    `outside-agent-run` by the goal preflight and refused by the planner as
    `goal-unmatched`, so it can never produce a mark, a group, or a host. This
    is the closed-set phrasing the provider-free specs already run on.
  */
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace.locator('[data-testid="agent-instant-posture-instant"]').check();
  const run = workspace.getByRole('button', { name: AGENT_INSTANT_RUN_ACTION_COPY });
  // Gate on quiet ground: the readiness poll happens BEFORE the click that
  // saturates the main thread with admission, capture and the local turn.
  await expect(run).toBeEnabled();
  await run.click();

  // Before the edit lands there is nothing to keep, so there is no host. After
  // it lands there is exactly one, and the group's own summary says so.
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  await expect(host).toBeVisible();
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  await expect(host).toContainText(AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY);

  // One chip, named for what it opens, and it is the trigger for one listbox.
  const trigger = workspace.getByRole('button', {
    name: agentInstantCanvasReplyAccessibleNameV1(agentInstantRunHistoryGroupLabelV1(1)),
  });
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  // The group's own frames and its one reversal control, exactly as cr4-host
  // built them. Opening the listbox selects nothing and undoes nothing.
  await trigger.click();
  const frames = workspace.getByRole('listbox');
  await expect(frames).toBeVisible();
  await expect(
    frames.getByRole('option', { name: AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1 }),
  ).toBeVisible();
  await expect(frames.getByRole('option', { name: /Agent edit 1/ })).toBeVisible();
  await expect(
    workspace.getByRole('button', {
      name: new RegExp('^' + AGENT_INSTANT_REWIND_ACTION_LABEL_V1),
    }),
  ).toBeVisible();

  // The strip is peek-only and this seat never enters peek — see the block
  // comment above. Neither the post-commit verb nor the fixed return control
  // is on the desktop column, so the host adds no second decision surface.
  await expect(
    workspace.getByRole('button', { exact: true, name: AGENT_CANVAS_REPLY_VERB_KEEP_COPY }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY }),
  ).toHaveCount(0);

  // And the always-visible exit is still Half A's, in the intake where it has
  // always been.
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY }),
  ).toBeVisible();
  browserErrors.assertClean();
});

test('the exit revokes the window and hands the ordinary control back', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant exit');
  const workspace = agentRunWorkspace(page);

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('make the layer a little more opaque');
  await workspace.locator('[data-testid="agent-instant-posture-instant"]').check();
  await workspace.getByRole('button', { name: AGENT_INSTANT_RUN_ACTION_COPY }).click();

  const exit = workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY });
  await expect(exit).toBeVisible();
  await exit.click();

  await expect(exit).toHaveCount(0);
  await expect(workspace.locator('[data-testid="agent-instant-posture-ask"]')).toBeChecked();
  await expect(workspace).toContainText(AGENT_INSTANT_EXIT_IMMEDIATE_COPY);

  /*
    The gesture bought a window, an internally prepared exact preview, and the
    consent for that preview's generation — `runInstantly` writes the ordinary
    `consentGenerationRef` / `consentProfileRef` / `consented` state, because
    for that keyless window the gesture IS the consent. Revoking the window has
    to revoke all three, or Ask resumes over a preview nobody pressed Prepare
    for and a consent nobody ticked. `Prepare Exact Preview` rather than
    `Refresh Exact Preview` is the visible difference between the two, and this
    is a browser-only proof: in jsdom `prepareExactPreview` cannot produce a
    preview at all, so the unit-level exit test passes either way.
  */
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toBeVisible();
  await expect(
    workspace.getByRole('button', { name: 'Refresh Exact Preview' }),
  ).toHaveCount(0);
  browserErrors.assertClean();
});
