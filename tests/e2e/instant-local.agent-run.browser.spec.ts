/**
 * CR4 Half A — the keyless "Instant" posture, in a real browser.
 *
 * ## Status: RUN AND GREEN (2026-09-04, `chromium-agent-run`)
 * Written unrun — the authoring lanes are forbidden from running Playwright
 * (the owner's no-concurrent-suites rule) — and handed to the orchestrator's
 * e2e lane, which owns `tests/e2e/**` and runs `npm run test:e2e:agent-run`
 * serially. Every scenario here has since been executed under that entry point;
 * the two repairs it took are dated in the scenario doc-comments that needed
 * them. Anything added below without a dated run note is still a claim about
 * the implementation, not evidence about it.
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
  AGENT_INSTANT_WINDOW_KEPT_COPY,
  agentInstantCanvasReplyAccessibleNameV1,
  agentInstantRunHistoryGroupLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';

import { collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';

function agentRunWorkspace(page: Page) {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

/** Where the recorder below parks what it has seen. */
interface RunStatusLineRecorder {
  readonly __agentRunStatusLine?: string[];
}

/**
 * Starts recording every distinct value the run's status line takes.
 *
 * CR4-peek repair (2026-09-04). `AgentRunWorkspace`'s `checkpointStatus` is ONE
 * `role="status"` line, shared by decision acknowledgements and by the
 * background recovery-checkpoint chatter — and `keepInstantWindow` ends with
 * `addTimeline('instant-window-kept', 'ok')`, which is a dependency of the
 * safe-boundary auto-save effect. So Keep's own sentence is on screen for about
 * 20 ms (measured in the trace of the first run of this scenario) before
 * `checkpoint-saving` and then `checkpoint-saved` overwrite it. No retrying
 * matcher can see it, and no sleep may be used to try.
 *
 * A `MutationObserver` installed while the page is idle is the real signal for
 * a value that appears and leaves: it records the transition itself rather than
 * sampling a state. This asserts that the acknowledgement was EMITTED, never
 * that it persisted, so it stays true unchanged if the product stops
 * destroying it. That defect is flagged, not pinned, in
 * `.codex/cr4-undo-is-the-consent.md`'s 2026-09-04 deviation.
 */
async function recordRunStatusLine(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    const read = () => {
      for (const node of document.querySelectorAll('[role="status"]')) {
        const text = node.textContent?.trim() ?? '';
        if (text.length > 0 && !seen.includes(text)) seen.push(text);
      }
    };
    read();
    new MutationObserver(read).observe(document.body, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    (window as unknown as RunStatusLineRecorder & { __agentRunStatusLine: string[] })
      .__agentRunStatusLine = seen;
  });
}

/**
 * What the recorder has seen so far, `[]` before it is installed.
 *
 * Never throws on a missing global: `expect.poll` retries a falsy or mismatched
 * RETURN and not a thrown error (`docs/agents/e2e-discipline.md` §2), so a
 * helper that threw here would turn a first-poll timing gap into an instant
 * failure.
 */
async function runStatusLine(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as RunStatusLineRecorder).__agentRunStatusLine ?? [],
  );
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
 * ## What it asserts about the strip, and where the rest of it lives
 * `Keep` is the strip's primary label, and the strip is EFFECTIVE-PEEK ONLY
 * (cr1 §4.3). This scenario is the DESKTOP column, where the review card beside
 * the host already carries the one approval control, so the two `toHaveCount(0)`
 * assertions below say what they have always said at this width: the host adds
 * no second decision surface here. What they no longer say — and what cr4-mount
 * wrote them to say — is "and nowhere else, in any state": cr4-peek (north-star
 * §11.22) gave the peek registration a `run-history` owner kind, so on a phone
 * this seat now reaches the strip and Keep is a labelled press on it. That is
 * proven in `the run-history seat reaches the phone strip` below.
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

  // The strip is peek-only, and this is the desktop column. Neither the
  // post-commit verb nor the fixed return control renders here, so the host
  // adds no second decision surface beside a card that already has one.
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

/**
 * CR4-peek (north-star § 11.22) — the run-history seat on a phone.
 *
 * ## Status: RUN AND GREEN (2026-09-04, `chromium-agent-run`)
 * Written unrun by the cr4-peek lane; first executed by the orchestrator's e2e
 * lane, which found one wrong assertion here and no defect in § 11.22's
 * substrate. Both of the lane's own suspicions — `toBeFocused()` on the peek
 * host, and `#agent-run-region-decision-heading` as the hand-back destination —
 * passed on the first run. What failed was the acknowledgement below, which the
 * product overwrites ~20 ms after emitting it; see `recordRunStatusLine`.
 *
 * cr4-mount rendered the one chip host for a live run-history group, but the
 * strip that carries `Keep` and the Instant exit is effective-peek only, and
 * peek could be requested by exactly one owner kind: a proposal whose
 * speculative pixels are on the canvas. An admitted Instant window is by
 * definition the state with no such proposal, so on a phone a person could
 * compare and rewind from the chip and could not keep from it, while the exit
 * sat in the review column the sheet was covering.
 *
 * ## Why it crosses the breakpoint mid-test rather than starting narrow
 * `openInstantEligibleAgentRun` drives Hub, the project panel and the document
 * add — surfaces with their own narrow forms. Doing the setup at the file's
 * width and resizing after the edit lands keeps this scenario about peek, and
 * it exercises cr1 §4.2's breakpoint-crossing rule for free: the same run, the
 * same window, the same witnessed edit on the other side of 900 px.
 *
 * ## What only a browser can say here
 * The peek host is a SIBLING of the review column, and in peek that column is
 * `inert` — so every locator below is page-scoped rather than workspace-scoped.
 * A jsdom test can inject a peek context; it cannot prove that the real Shell,
 * the real AppShell snapshot and a real witnessed edit line up to put a
 * reachable `Keep` on screen.
 */
test('the run-history seat reaches the phone strip, and Keep settles the window from it', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant peek strip');
  const workspace = agentRunWorkspace(page);

  // The same served goal the § 11.21 scenario uses: only a real witnessed edit
  // turns the group on, and the closed-set phrasing is what the on-device
  // planner actually serves.
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace.locator('[data-testid="agent-instant-posture-instant"]').check();
  const run = workspace.getByRole('button', { name: AGENT_INSTANT_RUN_ACTION_COPY });
  // Gate on quiet ground, before the click that saturates the main thread.
  await expect(run).toBeEnabled();
  await run.click();

  const groupLabel = agentInstantRunHistoryGroupLabelV1(1);
  await expect(workspace.locator('[data-agent-canvas-reply-controls="true"]')).toContainText(
    groupLabel,
  );

  await page.setViewportSize({ height: 812, width: 375 });

  // Peek, requested by an owner that did not exist before § 11.22.
  const sheet = page.locator('[data-agent-workspace-sheet="peek"]');
  await expect(sheet).toBeVisible();
  // Non-modal in the same render (§ 11.4): no dialog, and the review column
  // and its ledger have left the accessibility tree.
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  await expect(page.locator('[data-agent-workspace-column]')).toHaveAttribute('inert', '');

  const strip = page.locator('[data-agent-canvas-reply-peek-host="true"]');
  await expect(strip).toBeVisible();
  // Focus lands on the peek host region, never on the primary: a key still
  // being pressed to dismiss the on-screen keyboard must not settle a window.
  await expect(strip).toBeFocused();

  // § 11.21's composition, now that it has somewhere to render. The identity
  // slot is the group's own summary, the primary is the post-commit verb, the
  // fixed return control is ABSENT because nothing is pending review, and the
  // third control is Half A's always-visible exit.
  await expect(strip).toContainText(groupLabel);
  const keep = strip.locator('[data-agent-canvas-reply-primary="true"]');
  await expect(keep).toHaveText(AGENT_CANVAS_REPLY_VERB_KEEP_COPY);
  await expect(keep).not.toBeFocused();
  await expect(strip.locator('[data-agent-canvas-reply-back="true"]')).toHaveCount(0);
  await expect(strip.locator('[data-agent-canvas-reply-secondary="true"]')).toHaveText(
    AGENT_INSTANT_EXIT_ACTION_COPY,
  );
  // The chip is still the one chip, and it is still the only thing that opens
  // the listbox. Nothing about cr1's host semantics changed to get here.
  await expect(
    strip.getByRole('button', {
      name: agentInstantCanvasReplyAccessibleNameV1(groupLabel),
    }),
  ).toHaveAttribute('aria-haspopup', 'listbox');

  // Installed on quiet ground, BEFORE the press, because Keep's own
  // acknowledgement does not survive to be polled for — see the helper.
  await recordRunStatusLine(page);

  // One labelled press settles the window: the marks are recorded kept, the
  // grant and its comparison checkpoint are released, and with the seat gone
  // there is no owner left to hold peek.
  await keep.click();

  await expect(page.locator('[data-agent-workspace-sheet="peek"]')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toBeVisible();
  await expect(page.locator('[data-agent-canvas-reply-controls="true"]')).toHaveCount(0);
  // Focus is handed back into the restored review subtree — never stranded on
  // `<body>` by the host that just unmounted under it.
  await expect(page.locator('#agent-run-region-decision-heading')).toBeFocused();
  // The settlement path ran, under its own copy: `keepInstantWindow` is the
  // only thing in the product that emits this sentence, so it separates Keep
  // from the exit and from a bare `releaseInstantWindow` that dropped the
  // grant without settling the marks.
  await expect
    .poll(() => runStatusLine(page))
    .toContain(AGENT_INSTANT_WINDOW_KEPT_COPY);
  // And Keep is not the exit: settling closes the window without touching the
  // posture the person chose, so Instant is still the selected one.
  await expect(
    workspace.locator('[data-testid="agent-instant-posture-instant"]'),
  ).toBeChecked();
  // The window is closed: Half A's exit goes with the grant it revoked.
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY }),
  ).toHaveCount(0);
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
