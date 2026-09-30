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
import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  AGENT_CANVAS_REPLY_RESHOW_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_INSTANT_ADMISSION_PENDING_COPY,
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_ADMISSION_REFUSED_COPY,
  AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1,
  AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY,
  AGENT_INSTANT_EXIT_ACTION_COPY,
  AGENT_INSTANT_EXIT_IMMEDIATE_COPY,
  AGENT_INSTANT_REWIND_ACTION_LABEL_V1,
  AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  AGENT_RUN_RESTORE_POINT_SAVED_COPY,
  AGENT_INSTANT_WINDOW_KEPT_COPY,
  agentInstantCanvasReplyAccessibleNameV1,
  agentInstantRewindConfirmationCopyV1,
  agentInstantRunHistoryGroupLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';

import {
  AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  CRITIC_VOICE_COPY_V1,
} from '@/ui/automation/agentRun/workspace/copy';

import {
  collectBrowserErrors,
  getStatus,
  libraryApi,
  openFreshEditor,
  openLegacyAgentRunWorkspace,
  selectAgentIntakePace,
} from './helpers';

/*
 * OAS M6 (root's decision 18) — the apply-edits radio ("Ask before each edit /
 * Instant"), its Run Instantly button and the intake's exit button are gone.
 * Instant is what the ONE pace's default "Don't stop" position means on the
 * proven keyless seat: the intake wrapper says so, Make It begins admission,
 * the wrapper carries `data-agent-instant-window="live"` for exactly as long
 * as the grant does, and moving the pace to "Review each edit" is the exit.
 * The canvas-reply strip's own third control keeps the exit's label. Every
 * case below keeps its intent and reads those seams.
 */
const INSTANT_ENTRY = '[data-agent-intake-entry="instant-run"]';
const INSTANT_WINDOW_LIVE = '[data-agent-instant-window="live"]';
const MAKE_IT = '[data-testid="agent-run-make-it"]';
const paceRadio = (workspace: Locator, pace: 'dont-stop' | 'plan' | 'review') =>
  workspace.locator(`[data-agent-run-pace="${pace}"]`);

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
 * sampling a state.
 *
 * ## Status after CR4-window (north-star § 11.24, 2026-09-04)
 * The defect is FIXED — decision acknowledgements now have their own
 * `role="status"` line that the auto-save never writes — so the scenario below
 * asserts that Keep's sentence PERSISTS, as it did before the repair. This
 * recorder stays beside that assertion rather than being deleted: it is the
 * only thing that would still pass if the sentence went back to being
 * destroyed, so keeping both is what separates "emitted and kept" from
 * "emitted and lost" instead of collapsing the two into one silent failure.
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
  await openLegacyAgentRunWorkspace(page);
  await expect(agentRunWorkspace(page)).toBeVisible();
  /*
    OAS M6 (decision 18). The shared opener takes M4's reviewed pace step
    (decision 16) because the reviewed specs are the majority; this file
    exercises the default position, "Don't stop", which on this proven keyless
    seat IS Instant — so it takes the one step back. A person's click on a
    radio, nothing a person does not have.
  */
  await selectAgentIntakePace(agentRunWorkspace(page), 'dont-stop');
}

/**
 * The canonical KEYLESS INSTANT intake — the twin of
 * `prepareAndRunProviderGoal` in `tests/e2e/agent-run.browser.spec.ts`.
 *
 * CR4's RENAME lane (2026-09-04). The provider helper's third statement ticks a
 * checkbox whose accessible name is
 * `agentRunDirectProviderConsentSentenceV1('Google Gemini', …)`; this seat has
 * no such checkbox and no Prepare control at all, because the gesture that
 * opens the window IS the consent (ADR 0070). Two helpers, two seats, and
 * neither one branches on a build default:
 *
 * - the source is CHOSEN here rather than inherited. On a keyless build
 *   `resolveAgentRunSourceV1` already answers `local-planner`, so this is a
 *   no-op on the seat it is written for — and a loud failure on any build where
 *   a provider is offered, which is exactly the silence a defaulted helper
 *   would buy;
 * - the wait is on the admission actually SETTLING (§ 3.3's awaited durable
 *   write), not on a sleep: `Saving Restore Point…` may be gone by the time the
 *   first poll runs, so the race-tolerant read below accepts either the pending
 *   label or the exit control that only exists once the grant is published;
 * - and both consent surfaces are asserted ABSENT, so a scenario that thinks it
 *   is testing Instant cannot quietly be testing Ask.
 *
 * It is for ADMITTED windows. A scenario about a refusal (`version-slots-full`)
 * must drive the intake itself — this helper would time out on the exit that a
 * refused admission never publishes, which is the correct failure.
 */
/**
 * CR8-evidence — the same Instant-eligible fixture, over pixels.
 *
 * Identical to `openInstantEligibleAgentRun` in everything Instant admission
 * cares about — a live, Library-tracked, snapshot-backed document with Agent
 * Run open on it — and different in the one thing a measured reading cares
 * about: it has coverage. The quick canvas is fully transparent and every
 * inspection metric in this tree is coverage-weighted, so no critic can say
 * anything true about it; the layered sample has seven layers and content
 * nobody chose, so what a tone step does to its highlights is a property of
 * the artwork rather than of the edit.
 *
 * A single opaque 1600 x 1000 black-to-white ramp is neither. It is the same
 * size as the quick canvas every scenario above uses, and its histogram is
 * flat by construction, so `posterize levels 4` sends its top quarter to the
 * ceiling exactly — a highlight-clipping increase that does not depend on a
 * photograph.
 */
async function openInstantEligibleRampFixture(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  await page.evaluate(async (fileName) => {
    const api = (window as Window & {
      gimpshopAutomation?: {
        openImageDataUrl: (request: { dataUrl: string; name: string }) => Promise<unknown>;
      };
    }).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    const width = 1600;
    const height = 1000;
    const source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    const context = source.getContext('2d');
    if (!context) throw new Error('No 2D context for the ramp fixture.');
    const gradient = context.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, '#000000');
    gradient.addColorStop(1, '#ffffff');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    await api.openImageDataUrl({ dataUrl: source.toDataURL('image/png'), name: fileName });
  }, `${name}.png`);
  // The fixture's own postcondition, asserted before anything depends on it.
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  const api = libraryApi(page);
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
  await openLegacyAgentRunWorkspace(page);
  await expect(agentRunWorkspace(page)).toBeVisible();
  /*
    OAS M6 (decision 18). The shared opener takes M4's reviewed pace step
    (decision 16) because the reviewed specs are the majority; this file
    exercises the default position, "Don't stop", which on this proven keyless
    seat IS Instant — so it takes the one step back. A person's click on a
    radio, nothing a person does not have.
  */
  await selectAgentIntakePace(agentRunWorkspace(page), 'dont-stop');
}

async function runInstantLocalGoal(page: Page, goal: string): Promise<void> {
  const workspace = agentRunWorkspace(page);

  const source = workspace.getByTestId('agent-run-source-disclosure');
  const summary = source.locator("summary[aria-label^='Run source — ']");
  await expect(summary).toBeVisible();
  await summary.click();
  const localPlanner = workspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
  await expect(localPlanner).toBeChecked();

  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(goal);
  // "Don't stop" is the default and, on this seat, IS Instant.
  await expect(workspace.locator(INSTANT_ENTRY)).toHaveCount(1);
  const run = workspace.locator(MAKE_IT);
  // Gate on quiet ground: the readiness poll happens BEFORE the click that
  // saturates the main thread with admission, capture and the local turn.
  await expect(run).toBeEnabled();
  await run.click();

  const live = workspace.locator(INSTANT_WINDOW_LIVE);
  await expect
    .poll(async () => {
      const pending = await workspace
        .getByText(AGENT_INSTANT_ADMISSION_PENDING_COPY)
        .count();
      return pending + (await live.count());
    })
    .toBeGreaterThan(0);
  // Settled: the wrapper says the window is live for exactly as long as the grant is.
  await expect(live).toHaveCount(1);

  // Neither consent surface belongs to this seat.
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.locator('[data-testid="agent-run-interactive-s-consent"]'),
  ).toHaveCount(0);
}

test('a keyless seat opens on the one pace, and "Don’t stop" is Instant there', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant posture default');
  const workspace = agentRunWorkspace(page);

  // One tempo control with three positions, the default first — and none of
  // the retired vocabulary.
  await expect(paceRadio(workspace, 'dont-stop')).toBeChecked();
  await expect(paceRadio(workspace, 'plan')).not.toBeChecked();
  await expect(paceRadio(workspace, 'review')).not.toBeChecked();
  await expect(workspace.locator('[data-testid="agent-instant-posture"]')).toHaveCount(0);
  await expect(workspace.locator('[data-testid="agent-run-plan-mode-toggle"]')).toHaveCount(0);

  // The seat is Make It and it is Instant; no window is live yet.
  await expect(workspace.locator(INSTANT_ENTRY)).toHaveCount(1);
  await expect(workspace.locator(MAKE_IT)).toHaveText(/Make It/u);
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(0);

  // The ordinary path is one pace step away, verbatim.
  await selectAgentIntakePace(workspace, 'review');
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toBeVisible();
  await expect(workspace.locator(MAKE_IT)).toHaveCount(0);
  browserErrors.assertClean();
});

test('the default position grants nothing until Make It is pressed', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant selection grants nothing');
  const workspace = agentRunWorkspace(page);
  const before = await editorFacts(page);
  const versionsBefore = await savedVersionCount(page);

  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill('make the layer a little more opaque');
  await expect(workspace.locator(MAKE_IT)).toBeEnabled();

  // Nothing ran, nothing was saved, and no window is live.
  expect(await editorFacts(page)).toEqual(before);
  expect(await savedVersionCount(page)).toBe(versionsBefore);
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(0);
  browserErrors.assertClean();
});

test('an admitted window saves a restore point first, then hides Prepare and the checkbox', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant admission');
  const workspace = agentRunWorkspace(page);
  const versionsBefore = await savedVersionCount(page);

  /*
    The intake, the wait on the admission actually settling, and the absence of
    both consent surfaces are `runInstantLocalGoal`'s — this is the scenario
    that documents what the helper asserts, so it calls it rather than keeping
    a second copy of the same six statements beside it. The pending label is
    still the visible proof that dispatch WAITS for the durable write; the
    helper reads it race-tolerantly, because it may already have settled.
  */
  await runInstantLocalGoal(page, 'make the layer a little more opaque');

  // Exactly one durable version was written, before anything ran.
  await expect.poll(() => savedVersionCount(page)).toBe(versionsBefore + 1);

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
  await expect(workspace.locator(MAKE_IT)).toBeEnabled();
  await workspace.locator(MAKE_IT).click();

  const refusal = workspace.locator('[data-testid="agent-instant-admission-refused"]');
  await expect(refusal).toContainText(AGENT_INSTANT_ADMISSION_REFUSED_COPY);
  await expect(refusal).toContainText(
    AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['version-slots-full'],
  );

  // Zero edits, no sixth version, and "Review each edit" is on.
  expect(await editorFacts(page)).toEqual(before);
  expect(await savedVersionCount(page)).toBe(MAX_DOCUMENT_VERSIONS);
  await expect(paceRadio(workspace, 'review')).toBeChecked();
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
  await runInstantLocalGoal(page, 'Set the active layer opacity to 50%.');

  // Before the edit lands there is nothing to keep, so there is no host. After
  // it lands there is exactly one, and the group's own summary says so.
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  await expect(host).toBeVisible();
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  await expect(host).toContainText(AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY);

  // One chip, named for what it opens, and it is the trigger for one listbox.
  const trigger = workspace.getByRole('button', {
    name: `${AGENT_CANVAS_REPLY_RESHOW_COPY} — ${agentInstantCanvasReplyAccessibleNameV1(
      agentInstantRunHistoryGroupLabelV1(1),
    )}`,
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

  // And the window is still live, on the pace position that admitted it — the
  // exit is one pace step away, as it always is.
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(1);
  await expect(paceRadio(workspace, 'dont-stop')).toBeChecked();
  browserErrors.assertClean();
});

/**
 * CR4-window (north-star § 11.23) — a window that is actually a window.
 *
 * ## What was broken, and how it was measured
 * Three defects stood between "apply up to four supported local edits without
 * pausing" and one edit, all three invisible in jsdom and all three measured in
 * Chromium against this config:
 *
 * 1. **The generation fence.** `agentInstantGrantAdmitsMutationV1` fenced on
 *    the `documentGeneration` fixed at admission, and every applied edit
 *    publishes a new one, so the window could never match its own second
 *    proposal. It now advances at the MARK — the one boundary where the
 *    mutation checkpoint and the commit witness agree the edit was the
 *    agent's own.
 * 2. **The plan fence.** Admission necessarily precedes any ADR 0013 plan, so a
 *    window is minted fenced to the goal; Half A then joined the live plan's
 *    status and cursor into the probe, so the window refused its own first plan
 *    step and every step after it. The window now re-fences ONCE, onto the plan
 *    the operator accepted, and the fence is the plan's identity rather than
 *    its progress.
 * 3. **The relief order.** Every plan step is plan-deferrable by construction,
 *    `||` short-circuits, and Instant's arm sat last — so on a plan run it was
 *    never evaluated, the window never latched its child run, its own edit was
 *    never marked, and the § 3.11 observer then read that unmarked edit as a
 *    hand edit and revoked the window. Instrumented before the fix: after
 *    `Approve Plan` the posture snapped back to Ask with the grant gone and no
 *    group at all.
 *
 * ## Why a plan, and not four goals typed in a row
 * The landed local planner emits exactly ONE mutating proposal per plan-less
 * goal (`planLocalTurn` finishes at `complete` once its single bounded edit is
 * committed and verified), and a new goal is a new child run with a new run id
 * and a new fence, which § 3.5 calls a new window and ADR 0070 decision 4 gives
 * its own restore point. So four edits inside ONE window, over ONE restore
 * point, is only reachable through a multi-step plan — the route this scenario
 * takes, and the reason it presses `Approve Plan` exactly once.
 *
 * ## The two pause causes, distinguished
 * The fence is one. The other is the fresh preview: a deferred edit prepares a
 * post-commit exact preview and then parks at `paused` because that preview is
 * unconsented, waiting for `Review & Continue`. This scenario deliberately
 * leaves the plan card's own preview-consent checkbox UNTICKED, so the plan
 * grant cannot be what continues the run — the window's own arm is, which is
 * what ADR 0070 decision 5 and the ADR 0023 / 0061 amendment ("counted to one
 * child window and at most four mutations") describe. There is exactly one
 * press after the plan is approved: none.
 */
test('four keyless edits apply in one window, over one restore point', async ({
  page,
}) => {
  // Four real captures, four executor commits and four post-commit previews:
  // this is a long scenario by construction, not by waiting. No sleep is used;
  // every step below gates on a value.
  test.setTimeout(240_000);
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant four-edit window');
  const workspace = agentRunWorkspace(page);
  const versionsBefore = await savedVersionCount(page);

  /*
    Four clauses the closed lexicon serves, each naming its operation and every
    value, and each with an EMPTY inspection group — so the synthesized plan is
    four mutation steps with no baseline read in front of them. That matters
    twice: ADR 0070 decision 2 admits reads only when the accepted plan lists
    them, and a read step would spend a turn this scenario does not need.
  */
  await runInstantLocalGoal(
    page,
    'Add a sepia effect to the whole image with amount 0.8, add a posterize effect to the whole image with levels 4, add a solarize effect to the whole image with threshold 0.5, and apply an invert filter to the whole image.',
  );

  // The plan is the operator's decision and stays one: ADR 0013 approval is not
  // something Instant may skip, and this is the only press in the scenario.
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-agent-plan-step-tool]')).toHaveCount(4);
  const planPreviewConsent = card.getByRole('checkbox', {
    name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  });
  await expect(planPreviewConsent).not.toBeChecked();
  await card.getByRole('button', { name: 'Approve Plan' }).click();

  /*
    From here nothing is clicked. Four edits land, each one marked at its own
    commit boundary, each one re-arming the fence the next one is admitted
    against — and the group's own summary is the count.
  */
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  await expect
    .poll(async () => host.textContent(), { timeout: 180_000 })
    .toContain(agentInstantRunHistoryGroupLabelV1(4));

  // Four native History commands for one admission: the window admitted ONCE
  // and never re-admitted (§ 3.5's boundary is still unimplemented, and no
  // fifth edit was attempted here). ONE Library version exists, not four and
  // not two: the awaited admission's (§ 3.3), which AX21's per-run-id trigger
  // now adopts instead of writing a second (CR4-restore, north-star § 11.25 —
  // this line read `+ 2` when CR4-window measured the defect). Four edits
  // added no second either: nothing in this window re-admitted, so no edit
  // bought its own restore point.
  expect((await editorFacts(page)).undo).toBe(4);
  await expect.poll(() => savedVersionCount(page)).toBe(versionsBefore + 1);
  expect(await savedVersionCount(page)).toBe(versionsBefore + 1);

  /*
    The four edits landed with no press between them, which IS the proof that
    the fresh-preview pause is gone: every one of them prepared a post-commit
    exact preview that on an Ask run parks at `paused` until the operator
    consents and presses Review & Continue, and nothing in this scenario
    consented or pressed after `Approve Plan`.

    What the run does at the END of the window is the opposite, and deliberately
    so: the window is spent, so it relieves nothing and hands the ordinary
    consent surface straight back (§ 3.5's "falls back to Ask"). Its own
    scenario below is the one that pins that; here it is only the reason not to
    assert the checkbox is absent at this point.
  */
  // Four frames, named for the four checkpoints, under the one chip.
  const trigger = workspace.getByRole('button', {
    name: `${AGENT_CANVAS_REPLY_RESHOW_COPY} — ${agentInstantCanvasReplyAccessibleNameV1(
      agentInstantRunHistoryGroupLabelV1(4),
    )}`,
  });
  await trigger.click();
  const frames = workspace.getByRole('listbox');
  await expect(
    frames.getByRole('option', { name: AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1 }),
  ).toBeVisible();
  for (const index of [1, 2, 3, 4]) {
    await expect(
      frames.getByRole('option', { name: new RegExp('Agent edit ' + index.toString()) }),
    ).toBeVisible();
  }

  // The window is still the operator's, still exitable, and still Instant.
  await expect(paceRadio(workspace, 'dont-stop')).toBeChecked();
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(1);
  // OAS M6 — the always-reachable exit is the pace itself: "Review each
  // edit" is enabled and one press away for as long as the window is live.
  await expect(paceRadio(workspace, 'review')).toBeEnabled();
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(1);
  browserErrors.assertClean();
});

/**
 * CR4-window (north-star § 11.23) — the other half of the fence.
 *
 * The generation fence now advances, and it must advance in exactly one place:
 * at the mark, which is the proof the edit was the agent's own. § 3.11's
 * foreign-commit rule is what the other side of that looks like — a generation
 * change nobody marked still ends the window, immediately and visibly.
 *
 * This is the mutation script's second arm made into a product assertion. If
 * the fence ever advanced on an unmarked generation, this scenario is what goes
 * red: the window would carry on across a hand edit it had no proof of, which
 * is precisely the authority ADR 0070 decision 6 refuses.
 *
 * The hand edit runs through the automation bridge's `runEditorCommand`, which
 * is the human-visible command inbox and not an agent surface: it publishes an
 * ordinary native command that carries no Instant provenance, exactly like a
 * menu press would.
 */
test('a hand edit mid-window revokes the window it did not belong to', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant hand-edit revocation');
  const workspace = agentRunWorkspace(page);

  await runInstantLocalGoal(page, 'Set the active layer opacity to 50%.');

  // One witnessed edit, marked, with the window still live around it.
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  // OAS M6 — the always-reachable exit is the pace itself: "Review each
  // edit" is enabled and one press away for as long as the window is live.
  await expect(paceRadio(workspace, 'review')).toBeEnabled();
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(1);
  const beforeHandEdit = await editorFacts(page);

  // A hand edit. Nothing about it is the agent's, so nothing marks it.
  await libraryApi(page).runEditorCommand('editor.layer.add-white-layer-mask');
  await expect.poll(async () => (await editorFacts(page)).undo).toBe(beforeHandEdit.undo + 1);

  // The window ends, on the operator's own change, with no press: the pace
  // is "Review each edit" again, the exit goes with the grant it revoked, and
  // the seat that needed a live window is gone with it.
  await expect(paceRadio(workspace, 'review')).toBeChecked();
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY }),
  ).toHaveCount(0);
  await expect(host).toHaveCount(0);

  // Native History is untouched by the revocation — the agent's edit and the
  // hand edit both stand, and both stay undoable.
  expect((await editorFacts(page)).undo).toBe(beforeHandEdit.undo + 1);
  browserErrors.assertClean();
});

/**
 * CR4-window (north-star § 11.23) — the fifth.
 *
 * The window's count is `AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1`, which is
 * the protocol's own `maxMutations` and not a second number, and ADR 0070
 * decision 4 says a child may hold at most four unresolved witnessed
 * mutations. A FIVE-step approved plan is the honest way to ask the question in
 * a browser: the window admits and marks four, and refuses the fifth.
 *
 * ## What the refusal looks like from the operator's chair
 * § 3.5: "the proposal remains unexecuted and the UI falls back to Ask." That
 * is what this scenario measures, in three facts taken together — the run stops
 * having applied exactly four edits, the group's summary stops at four, and the
 * ordinary preview consent the window had been standing in for is back on
 * screen. Nothing was clicked to produce any of them.
 *
 * The fifth step of the plan is still there and still approved; what it no
 * longer has is a window to ride. Continuing it needs the operator's own
 * consent and press, which is exactly the pause Instant removed for the first
 * four and exactly the pause ADR 0070 decision 4 says the fifth must have.
 */
test('the window admits four and refuses the fifth', async ({ page }) => {
  test.setTimeout(240_000);
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant fifth refusal');
  const workspace = agentRunWorkspace(page);

  // The four-edit goal plus one more clause the closed lexicon serves.
  await runInstantLocalGoal(
    page,
    'Add a sepia effect to the whole image with amount 0.8, add a posterize effect to the whole image with levels 4, add a solarize effect to the whole image with threshold 0.5, apply an invert filter to the whole image, and set the active layer opacity to 50%.',
  );

  const card = workspace.getByTestId('agent-run-plan-review');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-agent-plan-step-tool]')).toHaveCount(5);
  await card.getByRole('button', { name: 'Approve Plan' }).click();

  // Four marked edits — and then the fifth, which the window cannot admit.
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  await expect
    .poll(async () => host.textContent(), { timeout: 180_000 })
    .toContain(agentInstantRunHistoryGroupLabelV1(4));

  /*
    The ordinary consent surface returning IS the refusal, and it is the signal
    to gate on: the window suppresses it only while it can still relieve
    something, so it reappearing means `agentInstantWindowExhaustedV1` is true
    and the run has stopped. Gating here rather than on a count also means the
    two assertions below are taken on settled ground.
  */
  await expect(
    workspace.locator('[data-testid="agent-run-interactive-s-consent"]'),
  ).toBeVisible();
  expect((await editorFacts(page)).undo).toBe(4);
  await expect(workspace).not.toContainText(agentInstantRunHistoryGroupLabelV1(5));

  // The window is not revoked — nothing foreign happened — so the pace the
  // person chose is still theirs, and the exit is still one press away.
  await expect(paceRadio(workspace, 'dont-stop')).toBeChecked();
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(1);
  // OAS M6 — the always-reachable exit is the pace itself: "Review each
  // edit" is enabled and one press away for as long as the window is live.
  await expect(paceRadio(workspace, 'review')).toBeEnabled();
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(1);

  /*
    Now take the fallback: consent, and press. The fifth step applies — ADR
    0013's plan deferral is a separate, shipped relief source and it is what
    still re-times an approved step — and the window refuses to own it. That
    refusal is what these three assertions are: no fifth frame, no fifth slot,
    and § 3.11 ending the window over a commit it holds no mark for.

    This is also where `markInstantCommand`'s admission gate is load-bearing.
    Marking every witnessed edit of a run that merely HAS a live grant would
    put an edit the window refused into the window's own ledger, count and
    rewind proof — the group would read five over a four-slot window — and
    would silence the § 3.11 revocation that is the operator's signal that
    Instant is over.
  */
  await workspace.locator('[data-testid="agent-run-interactive-s-consent"]').check();
  const primary = workspace.getByRole('button', { name: 'Review & Continue' });
  await expect(primary).toBeEnabled();
  await primary.click();
  await expect.poll(async () => (await editorFacts(page)).undo).toBe(5);
  await expect(workspace).not.toContainText(agentInstantRunHistoryGroupLabelV1(5));
  await expect(paceRadio(workspace, 'review')).toBeChecked();
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY }),
  ).toHaveCount(0);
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
  await runInstantLocalGoal(page, 'Set the active layer opacity to 50%.');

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
      name: `${AGENT_CANVAS_REPLY_RESHOW_COPY} — ${agentInstantCanvasReplyAccessibleNameV1(groupLabel)}`,
    }),
  ).toHaveAttribute('aria-haspopup', 'listbox');

  // Installed on quiet ground, BEFORE the press. It records the TRANSITION;
  // the persistence pin below records the state it now settles into.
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
  /*
    North-star § 11.24, proven rather than flagged: the sentence is still there.
    Before CR4-window this line failed at 15 s — `checkpointStatus` was ONE
    `role="status"` multiplexing decision acknowledgements and the background
    recovery-checkpoint chatter, and `keepInstantWindow`'s own
    `addTimeline('instant-window-kept', 'ok')` is a dependency of the
    safe-boundary auto-save effect, so Keep's receipt re-fired the save that
    overwrote Keep's confirmation about 20 ms later with a sentence ending
    "nothing in your document changed". The acknowledgement now has its own live
    region, which the auto-save cannot write; the retrying matcher is the right
    assertion for a value that stays, and it re-reads after the chatter has been
    through its own line.
  */
  await expect(workspace).toContainText(AGENT_INSTANT_WINDOW_KEPT_COPY);
  await expect(
    workspace.locator('[data-agent-run-decision-status="true"]'),
  ).toHaveText(AGENT_INSTANT_WINDOW_KEPT_COPY);
  // And Keep is not the exit: settling closes the window without touching the
  // pace the person chose, so "Don't stop" is still the selected position.
  await expect(paceRadio(workspace, 'dont-stop')).toBeChecked();
  // The window is closed: Half A's exit goes with the grant it revoked.
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY }),
  ).toHaveCount(0);
  browserErrors.assertClean();
});

test('moving the pace to "Review each edit" is the exit: it revokes the window and hands the ordinary control back', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant exit');
  const workspace = agentRunWorkspace(page);

  await runInstantLocalGoal(page, 'make the layer a little more opaque');

  await paceRadio(workspace, 'review').check();

  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(0);
  await expect(paceRadio(workspace, 'review')).toBeChecked();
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

/**
 * CR4-restore (north-star § 11.25) — one restore point per Instant run.
 *
 * ## Status: RUN AND GREEN (2026-09-04, `chromium-agent-run`)
 * Run by the implementing lane, in a worktree whose `node_modules` is a copy
 * (§ 4 of `docs/agents/e2e-discipline.md`), as the whole file: 12 passed, 30.0 s.
 *
 * ## What was broken, and how it was measured
 * ADR 0070 decision 3: "the client must atomically save exactly one editable
 * Library version." CR4-window measured two, stably: § 3.3's awaited admission
 * saved one before any pixel moved, and AX21's ordinary per-run-id trigger
 * (`AgentRunRestorePoint.tsx`) then saved another when the child reached
 * `requesting`. Two of the five capacity slots per run, on a feature whose
 * whole promise is that undo is the consent — and `version-slots-full`, the
 * admission's own refusal, arriving twice as fast.
 *
 * ## Why this needs a browser
 * The count is only real in the real Library. In jsdom `prepareExactPreview`
 * cannot produce a preview, so no Instant run ever reaches stage `requesting`
 * and the second write is unreachable — the seam is unit-tested on both sides
 * (`AgentRunWorkspace.instant.test.tsx`, `run/AgentRunRestorePoint.test.tsx`)
 * and only this file can add them up.
 *
 * ## The gate, and what the mutation actually does here
 * The restore-point notice is the trigger's own answer, rendered whether it
 * adopted or minted, so waiting for it is what makes the count below settled
 * rather than early.
 *
 * Measured with the adoption branch neutralised (2026-09-04): in THIS scenario
 * the count stays at `+1` and the NOTICE is what goes red — the second mint's
 * own fenced capture throws while the window's edit is mid-flight, so AX21
 * refuses `capture-failed` and tells the operator the run is "not
 * snapshot-protected" over a document that has a perfectly good pre-run version
 * saved by the admission. The `+2` CR4-window measured is the plan route, where
 * `Approve Plan` leaves the document quiescent long enough for the second write
 * to succeed; `four keyless edits apply in one window, over one restore point`
 * is the scenario that pins that number, and it fails at `Received: 2` under the
 * same mutation. Both reds are the same defect seen from two sides: a second
 * write that either costs a slot or lies about the first.
 */
test('one Instant window leaves exactly one new Library version', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Instant one restore point');
  const workspace = agentRunWorkspace(page);
  const versionsBefore = await savedVersionCount(page);

  // The served closed-set goal: one witnessed edit is enough to prove a run
  // that actually reached `requesting`, and a longer window is a different
  // scenario's job.
  await runInstantLocalGoal(page, 'Set the active layer opacity to 50%.');

  // The window applied its edit, so the run is past `requesting` and AX21's
  // trigger has had its turn.
  await expect(workspace.locator('[data-agent-canvas-reply-controls="true"]')).toContainText(
    agentInstantRunHistoryGroupLabelV1(1),
  );
  const notice = workspace.locator('[data-testid="agent-run-restore-point-notice"]');
  await expect(notice).toHaveText(AGENT_RUN_RESTORE_POINT_SAVED_COPY);

  // Exactly one. Taken twice, with the second read after the group label and
  // the notice have both settled, so a late second write cannot hide behind a
  // poll that stopped as soon as it saw the number it wanted.
  await expect.poll(() => savedVersionCount(page)).toBe(versionsBefore + 1);
  expect(await savedVersionCount(page)).toBe(versionsBefore + 1);
  browserErrors.assertClean();
});

/**
 * CR4-restore (north-star § 11.25) — the pin the fix owes every other run.
 *
 * ## Status: RUN AND GREEN (2026-09-04, `chromium-agent-run`)
 * Run by the implementing lane with the scenario above, and proven red under
 * the second mutation of § 11 (the adoption branch widened to fire when there
 * is no proof): the count never reaches `+1`, because an Ask run would have
 * been left with no restore point at all.
 *
 * The adoption branch is claimed by ONE run id and proved against the live
 * document's Library ref; an ordinary consented run has no such proof, so it
 * reaches AX21's mint on the path it has always taken and saves its own single
 * restore point. This scenario is what goes red if the branch ever widens into
 * "skip the mint whenever anything was minted recently" — the shape that would
 * leave an Ask run silently unprotected.
 *
 * It runs on the same keyless, Library-tracked fixture as the Instant
 * scenarios, and takes the ordinary route through it: Prepare, the preview
 * consent checkbox, and the primary action.
 */
test('an ordinary consented run still saves exactly one restore point', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleAgentRun(page, 'Ask run restore point');
  const workspace = agentRunWorkspace(page);
  const versionsBefore = await savedVersionCount(page);

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  // The reviewed tempo is one pace step away, and nothing after it changes it.
  await selectAgentIntakePace(workspace, 'review');
  await expect(paceRadio(workspace, 'review')).toBeChecked();
  const prepare = workspace.getByRole('button', { name: 'Prepare Exact Preview' });
  await expect(prepare).toBeEnabled();
  await prepare.click();
  await workspace.locator('[data-testid="agent-run-interactive-s-consent"]').check();
  const primary = workspace.locator('[data-agent-run-primary-action]');
  await expect(primary).toBeEnabled();
  await primary.click();

  // The trigger's own answer, then the count it produced.
  const notice = workspace.locator('[data-testid="agent-run-restore-point-notice"]');
  await expect(notice).toHaveText(AGENT_RUN_RESTORE_POINT_SAVED_COPY);
  await expect.poll(() => savedVersionCount(page)).toBe(versionsBefore + 1);
  expect(await savedVersionCount(page)).toBe(versionsBefore + 1);
  browserErrors.assertClean();
});

/* ────────────────────────────────────────────────────────────────────────────
   CR4's RENAME lane (2026-09-04) — the browser scenarios cr4 Half B and
   cr4-host handed up as PROSE.

   ## Status: RUN AND GREEN (2026-09-04, `chromium-agent-run`, e2e lane)
   Both lanes were forbidden `tests/e2e/**` by the cr4 spec's § 8 negative list,
   so each described the browser proof its own unit tests could not give and
   left it to this lane; the five below are those descriptions written as
   scenarios. They were handed up UNRUN — those lanes are forbidden Playwright
   too — and the orchestrator's e2e gate has since executed all five under
   `npm run test:e2e:agent-run`. Three were green on the first run. The two
   pointer-driven ones were not, and BOTH failures were this file's, not the
   product's: `boundingBox()` neither scrolls nor complains, and the chip is
   ~700 px below the fold of the run column, so the raw `mouse.down()` pressed
   empty viewport and no hold ever began. `hover()` now gates each press. The
   second failure hiding behind it — that Playwright cannot background a page
   at all — is dated in the tab-switch scenario's own comment. Anything added
   here later is a claim about the implementation until a run dates it too.

   ## What only a browser can say about a hold
   Every one of them turns on a real, captured press. `element.click()` and a
   window-dispatched `KeyboardEvent` both skip pointer capture, both skip the
   250 ms the audition has to outlast, and neither can lose a tab — which is
   why cr4-host's three release paths (`pointerup` off the trigger, the hidden
   tab, the held key) are exactly the paths a synthetic test cannot reach.

   The signal they all read is the accessible one: while the run-checkpoint
   before-source holds the canvas, CanvasView's comparison live region carries
   the sentence pinned below, and every end of the hold empties it. It is a
   literal in `src/ui/canvas/CanvasView.tsx` (the `comparisonActive` ternary's
   `transientComparisonCheckpointShowing` arm) rather than an exported constant,
   so it is restated here; promoting it into `workspace/copy.ts` is CR4 product
   code and belongs to whoever owns that file next, not to a pin lane.
   ──────────────────────────────────────────────────────────────────────────── */

/** CanvasView's comparison channel while a run checkpoint is being auditioned. */
const COMPARISON_CHECKPOINT_ANNOUNCEMENT =
  'Showing the saved comparison point. Release to return to the current canvas.';

/**
 * The announcement, as a locator: present exactly while the hold is showing the
 * before-source, and absent the moment any release path restores the document.
 *
 * `exact` matters. The region is one of CanvasView's five persistent live
 * regions and it renders the empty string when nothing is being auditioned, so
 * an exact match resolves to that one element and to no ancestor whose own text
 * merely contains it — which is what lets the count below be an assertion
 * rather than an existence check.
 */
function comparingHold(page: Page) {
  return page.getByText(COMPARISON_CHECKPOINT_ANNOUNCEMENT, { exact: true });
}

/** The one witnessed edit every hold scenario below is taken over. */
async function oneWitnessedInstantEdit(page: Page, name: string): Promise<void> {
  await openInstantEligibleAgentRun(page, name);
  await runInstantLocalGoal(page, 'Set the active layer opacity to 50%.');
  await expect(
    agentRunWorkspace(page).locator('[data-agent-canvas-reply-controls="true"]'),
  ).toContainText(agentInstantRunHistoryGroupLabelV1(1));
}

/**
 * cr4 Half B, handed up: "a drag release over the run-history frame group
 * performs no Undo".
 *
 * The group lives inside a SHARED host whose other callers — cr1's proposal
 * frames, cr2b's plan frames, cr3b's strength frames — legitimately commit on
 * selection. So "a release resolves nothing" cannot be a property of the host;
 * it has to be a property of these callbacks, and `touchConsentInvariant.test.ts`
 * clause 5 pins that at the source level. This is the same claim measured
 * through a real pointer, which is the only place the browser's own
 * mousedown/mouseup → click target rule is in play.
 */
test('a drag released across the run-history frames undoes nothing', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await oneWitnessedInstantEdit(page, 'Instant drag release');
  const workspace = agentRunWorkspace(page);
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  const before = await editorFacts(page);

  const trigger = host.locator('[data-agent-canvas-reply-trigger="true"]');
  await trigger.click();
  const frames = workspace.getByRole('listbox');
  await expect(frames).toBeVisible();
  const action = host.locator('[data-agent-canvas-reply-group-action="true"]');
  // Nothing is selected yet, so the one reversal control cannot even be armed.
  await expect(action).toHaveAttribute('aria-disabled', 'true');

  const from = await frames
    .getByRole('option', { name: AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1 })
    .boundingBox();
  const to = await frames
    .getByRole('option', { name: /Agent edit 1/ })
    .boundingBox();
  if (!from || !to) throw new Error('The run-history frames have no layout.');

  // The gesture a touch surface makes by accident: press on one frame, release
  // over another. The browser dispatches its `click` to the two targets' common
  // ancestor — the listbox — so no frame's `onCommit` runs at all, and the
  // hover the drag passes through auditions without selecting.
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();

  // No undo, no redo, no revision — and no selection either, which is the
  // discriminator: a release that HAD committed would have closed the listbox
  // and enabled the action.
  expect(await editorFacts(page)).toEqual(before);
  await expect(action).toHaveAttribute('aria-disabled', 'true');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  await expect(paceRadio(workspace, 'dont-stop')).toBeChecked();
  browserErrors.assertClean();
});

/**
 * cr4 Half B, handed up: "the two-press confirmed rewind exposes Redo".
 *
 * The whole authority argument of ADR 0070 rests on this being true: an
 * unreviewed edit is admissible because it is visibly reversible, and the
 * reversal is a labelled press plus a second explicit confirmation — never a
 * gesture, never a selection. What the second press leaves behind is native
 * Redo, which is why the confirmation sentence says so.
 */
test('two labelled presses rewind the window, and Redo still holds the edit', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await oneWitnessedInstantEdit(page, 'Instant two-press rewind');
  const workspace = agentRunWorkspace(page);
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  const before = await editorFacts(page);
  expect(before.redo).toBe(0);

  // Selection is not execution: a press on a frame records a target and stops.
  await host.locator('[data-agent-canvas-reply-trigger="true"]').click();
  await workspace
    .getByRole('listbox')
    .getByRole('option', { name: AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1 })
    .click();
  expect(await editorFacts(page)).toEqual(before);

  const action = host.locator('[data-agent-canvas-reply-group-action="true"]');
  await expect(action).toHaveText(AGENT_INSTANT_REWIND_ACTION_LABEL_V1);
  await expect(action).toHaveAttribute('aria-disabled', 'false');

  // The first press asks the question — in the group's own words, naming the
  // count and the target — and changes no document.
  await action.click();
  await expect(action).toHaveText(AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1);
  await expect(host).toContainText(
    agentInstantRewindConfirmationCopyV1(1, AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1),
  );
  expect(await editorFacts(page)).toEqual(before);

  // The second press is the only path in the product that presses native Undo.
  await action.click();
  await expect.poll(async () => (await editorFacts(page)).undo).toBe(before.undo - 1);
  const after = await editorFacts(page);
  expect(after.redo).toBe(1);

  // A live rewind ENDS Instant — success or drift — and the recovery it leaves
  // behind is the Redo the confirmation promised.
  await expect(paceRadio(workspace, 'review')).toBeChecked();
  await expect(host).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: AGENT_INSTANT_EXIT_ACTION_COPY }),
  ).toHaveCount(0);
  browserErrors.assertClean();
});

/**
 * cr4-host, handed up: "a hold ended by switching tabs restores current pixels".
 *
 * `onHoldEnd` fires exactly once across seven paths, and a hidden tab is the
 * one no synthetic PRESS can reach: it is the browser, not the page, that
 * decides the press is over. Failing to restore here is the worst of the seven,
 * because the operator comes back to a stale image and believes it is current.
 *
 * ## What is real here, and what is driven (e2e lane, 2026-09-04)
 * The authoring note this replaces asked for "a real second tab, never a
 * redefinition of `document.visibilityState` dressed up as one". Playwright
 * cannot give one. Measured against this repo's Playwright (1.61.1) on
 * 2026-09-04: `browserContext.newPage()` opens a separate top-level WINDOW, not
 * a tab in the current one, and activating one window does not occlude another
 * — so after `other.bringToFront()` the opener still reports `visible` and has
 * received no `visibilitychange` at all, in headless AND in headed.
 * `Emulation.setPageVisibilityState` no longer exists in the protocol
 * ("wasn't found"), and `Page.setWebLifecycleState('frozen')` leaves visibility
 * untouched. There is no honest second tab to be had.
 *
 * So exactly one thing is driven: the notification the browser itself would
 * have delivered. Everything the product does with it stays real. The press is
 * a genuine captured pointer that is STILL PHYSICALLY DOWN when the page goes
 * hidden; the getters are overridden BEFORE the event, so a handler that reads
 * `document.visibilityState` or `document.hidden` reads the same thing it would
 * have read; the event is dispatched on `document` and bubbles exactly as the
 * real one does, so a listener on `window` is exercised too; the return to the
 * tab deletes the shadowing properties rather than freezing a lie; and the
 * release that follows is a real `mouse.up` delivered through a real capture.
 * What this does NOT prove is that Chromium fires `visibilitychange` when a tab
 * is backgrounded — that is the browser's contract, not this product's, and it
 * is the only part of the path a browser test here can no longer own.
 */
test('a hold ended by switching tabs restores the current canvas', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await oneWitnessedInstantEdit(page, 'Instant hold tab switch');
  const workspace = agentRunWorkspace(page);
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  const trigger = host.locator('[data-agent-canvas-reply-trigger="true"]');
  const before = await editorFacts(page);

  // The chip sits ~700 px below the fold of the run column, and `boundingBox`
  // neither scrolls to it nor complains: the first run of this scenario pressed
  // empty viewport at y ≈ 1734 of a 1000 px page and no hold ever began.
  // `hover()` is the real signal for "this point is the chip" — it scrolls, it
  // waits for the box to stop moving, and it waits for the trigger to be the
  // element that actually receives events there — and it runs on quiet ground,
  // before the press rather than after it.
  await trigger.hover();
  const box = await trigger.boundingBox();
  if (!box) throw new Error('The run-history chip has no layout.');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // The 250 ms is waited out by polling the signal it produces, never slept.
  await expect(comparingHold(page)).toHaveCount(1);

  // Switching away. See this scenario's doc-comment for why the notification is
  // driven rather than performed, and for what stays real on both sides of it.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  expect(await page.evaluate(() => document.visibilityState)).toBe('hidden');

  // The press is still physically down, and the audition is already over.
  await expect(comparingHold(page)).toHaveCount(0);

  // Switching back: the shadowing own-properties are deleted, so the page reads
  // its real state off `Document.prototype` again instead of a frozen lie.
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  expect(await page.evaluate(() => document.visibilityState)).toBe('visible');

  // The physical release the capture still owes the trigger.
  await page.mouse.up();

  // Ending a hold twice ends it once: the release path is idempotent, and a
  // hold has never resolved anything in either direction.
  await expect(comparingHold(page)).toHaveCount(0);
  expect(await editorFacts(page)).toEqual(before);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  browserErrors.assertClean();
});

/**
 * cr4-host, handed up: "a held Space/Enter on the chip auditions without the
 * browser's synthesized click opening the listbox, and a short press still
 * opens it".
 *
 * A `<button>` synthesizes a click from Enter on keydown and from Space on
 * keyup, so without suppression no key could ever be HELD on this trigger —
 * the first keydown would open the listbox over the frame the hold is about to
 * show. Suppressing native activation for the press is what buys the keyboard
 * the same audition the pointer has, and the cost of getting it wrong is a
 * chip that no longer opens at all, so both halves are asserted here.
 */
test('a held key on the chip auditions, and a short press still opens the listbox', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await oneWitnessedInstantEdit(page, 'Instant held key audition');
  const workspace = agentRunWorkspace(page);
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  const trigger = host.locator('[data-agent-canvas-reply-trigger="true"]');
  const before = await editorFacts(page);

  await trigger.focus();
  await page.keyboard.down('Space');
  await expect(comparingHold(page)).toHaveCount(1);
  // The audition is showing and the listbox is not: the synthesized activation
  // was suppressed for the whole press.
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(workspace.getByRole('listbox')).toHaveCount(0);

  await page.keyboard.up('Space');
  await expect(comparingHold(page)).toHaveCount(0);
  // And the release is not a late click either.
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(workspace.getByRole('listbox')).toHaveCount(0);
  expect(await editorFacts(page)).toEqual(before);

  // A press shorter than the hold delay is the click it always was.
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(workspace.getByRole('listbox')).toBeVisible();
  expect(await editorFacts(page)).toEqual(before);
  browserErrors.assertClean();
});

/**
 * cr4-host, handed up: "a press that begins on the chip and releases off it
 * still ends the hold (real pointer capture)".
 *
 * The trigger captures the pointer at pointer-DOWN, not when the delay
 * elapses, precisely so a press that wanders off it is still delivered here.
 * An uncaptured trigger never sees that release, and a hold nobody ends leaves
 * audition pixels standing in for the document — the same failure as the
 * hidden tab, reached by the commonest gesture there is.
 */
test('a press released off the chip still ends the hold', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await oneWitnessedInstantEdit(page, 'Instant hold released off chip');
  const workspace = agentRunWorkspace(page);
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  const trigger = host.locator('[data-agent-canvas-reply-trigger="true"]');
  const before = await editorFacts(page);

  await trigger.hover();
  const box = await trigger.boundingBox();
  if (!box) throw new Error('The run-history chip has no layout.');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(comparingHold(page)).toHaveCount(1);

  // Well clear of the chip, and released there. Capture is what makes this a
  // release of THIS press rather than an event some other element swallows.
  await page.mouse.move(box.x + box.width / 2, Math.max(box.y - 220, 4), { steps: 10 });
  await page.mouse.up();

  await expect(comparingHold(page)).toHaveCount(0);
  // The activation that trails a completed hold is the tail of the press, so
  // it opens nothing — and it undoes nothing.
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(await editorFacts(page)).toEqual(before);
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  browserErrors.assertClean();
});

/**
 * cr4 Half B, handed up and then REFUSED by the RENAME lane: "hold Backslash
 * inside Agent Run restores current pixels".
 *
 * The refusal was correct and is the reason this scenario exists. Half B built
 * the binding (`compare-run-checkpoint` on `Backslash`, gated on
 * `run-checkpoint-comparison`) and its release resolver, and every unit test
 * agreed both were right — but `AgentRunWorkspace.tsx` supplied neither the
 * gate nor either handler and bound `onKeyUp` nowhere, so the keystroke
 * resolved to nothing on every seat. A jsdom case cannot see that, because a
 * jsdom case supplies the props itself. Only pressing the key on the real
 * surface can (north-star § 11.26).
 *
 * ## Status: RUN AND GREEN (2026-09-04, `chromium-agent-run`), first run.
 *
 * The key is held from a control INSIDE the workspace boundary, which is what
 * makes exactly one of the two `\` peeks live: the editor's own
 * "Hold to peek before effects" is suppressed for any event whose target sits
 * under `data-automation-workspace-host`, so the announcement asserted here
 * can only be the run-checkpoint one. If the boundary ever stopped applying,
 * the editor's peek would answer instead and `comparingHold` would be 0.
 */
test('a held Backslash shows the saved point, and the release restores the canvas', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await oneWitnessedInstantEdit(page, 'Instant key hold');
  const workspace = agentRunWorkspace(page);
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  const trigger = host.locator('[data-agent-canvas-reply-trigger="true"]');
  const before = await editorFacts(page);

  // A real, focusable control inside the surface, and not the chip: the chip's
  // own blur handler ends ITS hold, so pressing from there would leave two
  // release paths in play and prove neither. `focus()` scrolls, which is the
  // quiet-ground half of the same lesson `hover()` teaches the pointer
  // scenarios above. (OAS M6: the intake's exit button is gone, so the
  // starters summary is the control — not an input, which the keymap's target
  // rule refuses first.)
  const inside = workspace.getByLabel('Goal starters and recent goals');
  await inside.focus();

  await page.keyboard.down('Backslash');
  await expect(comparingHold(page)).toHaveCount(1);
  // A hold displays. It does not open the listbox, and it resolves nothing.
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(workspace.getByRole('listbox')).toHaveCount(0);

  await page.keyboard.up('Backslash');
  await expect(comparingHold(page)).toHaveCount(0);
  expect(await editorFacts(page)).toEqual(before);
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  browserErrors.assertClean();
});

/**
 * cr4 Half B's second half: a keyup that never arrives.
 *
 * The commonest way a hold ends is not a release — it is the window losing
 * focus while the key is still down, at which point the browser delivers the
 * keyup somewhere else and the canvas would be left showing a saved point that
 * reads as the current document.
 *
 * ## Status: RUN AND GREEN (2026-09-04, `chromium-agent-run`), first run.
 *
 * ## Why the notification is driven, measured rather than assumed
 * The hidden-tab scenario above found that `newPage()` opens a separate
 * top-level window that occludes nothing. Focus is a different signal, so it
 * was measured separately on 2026-09-04 under this repo's Playwright before
 * this scenario was written: a page that counts `window` `blur` events, a
 * second page opened and `bringToFront()`-ed, and the opener's count read back
 * — **0**, while a dispatched `blur` on the same page reads 1. Playwright can
 * no more deactivate a window than it can background a tab.
 *
 * So the one signal the browser itself would deliver is dispatched, and
 * everything around it stays real: the key is genuinely still down, the
 * handler is the shipped one, and the physical keyup afterwards travels the
 * real path. What this scenario no longer owns is Chromium's contract to fire
 * `blur` when its window is deactivated; that is the browser's, not this
 * product's.
 */
test('a hold the window loses focus mid-press restores exactly once', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await oneWitnessedInstantEdit(page, 'Instant key hold blur');
  const workspace = agentRunWorkspace(page);
  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  const before = await editorFacts(page);

  const inside = workspace.getByLabel('Goal starters and recent goals');
  await inside.focus();
  await page.keyboard.down('Backslash');
  await expect(comparingHold(page)).toHaveCount(1);

  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); });
  await expect(comparingHold(page)).toHaveCount(0);

  // The physical release the press still owes. Ending a hold twice ends it
  // once: the audition does not come back, and nothing else moved either.
  await page.keyboard.up('Backslash');
  await expect(comparingHold(page)).toHaveCount(0);
  expect(await editorFacts(page)).toEqual(before);

  // And the surface is not wedged — the next hold is the same hold.
  await inside.focus();
  await page.keyboard.down('Backslash');
  await expect(comparingHold(page)).toHaveCount(1);
  await page.keyboard.up('Backslash');
  await expect(comparingHold(page)).toHaveCount(0);
  expect(await editorFacts(page)).toEqual(before);
  await expect(host).toContainText(agentInstantRunHistoryGroupLabelV1(1));
  browserErrors.assertClean();
});

/**
 * CR8-evidence (north-star § 11.36) — the critics speak under a history frame.
 *
 * ## What this proves that no unit test can
 * That the run loop's WIDENED capture gate produces readings a person can
 * actually see, on the seat where an Instant window lives. Three things have to
 * be true at once and only a real browser has all three: a real GPU readback of
 * the committed document, a real marked commit at the checkpoint/witness
 * boundary, and cr1's chip host rendering the group that a marked commit
 * publishes. jsdom has none of them — the workspace's own instant suite says
 * so in as many words ("the positive half needs a witnessed, marked commit,
 * which only a full local run produces").
 *
 * ## Why these two steps, in this order
 * `exposure 3` is eight stops of gain: whatever the sample's highlights were,
 * they are at the ceiling afterwards, so the first edit introduces highlight
 * clipping by a margin no sampler jitter can erase. It also carries an outcome
 * expectation of its own (`luminance-percentiles`), so it exercises the UNION
 * half of the widened gate — the critics ride the readback the expectation was
 * already paying for. `posterize levels 4` carries no inspection group at all,
 * so the second edit exercises the other half: a capture taken for the critics
 * alone. Applied to an already-blown image it introduces no NEW clipping, which
 * is why the voice belongs to the first frame and to that frame only.
 *
 * ## The fixture is the layered sample, not the quick canvas
 * Every scenario above runs on a 1600 × 1000 TRANSPARENT canvas, which has no
 * coverage weight at all — the inspection metrics that describe clipped
 * highlights are coverage-weighted, so a transparent document cannot produce a
 * reading about anything. This one opens the shipped layered sample and tracks
 * that in the project instead, which is the same Library-backed, snapshot-source
 * state Instant admission requires.
 */
test('a history frame carries the readings of its own edit, and no other', async ({
  page,
}) => {
  // Two real captures per edit on a 1600 × 1000 photograph, two executor
  // commits, and two post-commit previews. Long by construction; nothing waits
  // on a clock.
  test.setTimeout(240_000);
  const browserErrors = collectBrowserErrors(page);
  await openInstantEligibleRampFixture(page, 'Instant history readings');
  const workspace = agentRunWorkspace(page);

  /*
    Two mutating steps and no read in front of them. Every clause here declares
    an EMPTY inspection group, so the synthesized plan is two mutations — the
    shape the four-edit scenario above already proves an Instant window applies
    without pausing. (A clause that declares its own inspection group, such as
    exposure, adds a bounded read step and this window then parks at an
    ordinary proposal review instead; measured in Chromium on 2026-09-05.)

    `posterize levels 4` sends the ramp's top quarter to the ceiling, which is
    a highlight-clipping increase no sampler jitter can erase. `sepia amount
    0.8` over that already-blown top band leaves its encoded luminance above
    the same clip level, so the second edit introduces no NEW clipping — which
    is why the voice belongs to the first frame and to that frame only.
  */
  await runInstantLocalGoal(
    page,
    'Add a posterize effect to the whole image with levels 4, and add a sepia effect to the whole image with amount 0.8.',
  );

  // ADR 0013 approval is the operator's, and the only press before the edits.
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-agent-plan-step-tool]')).toHaveCount(2);
  await card.getByRole('button', { name: 'Approve Plan' }).click();

  const host = workspace.locator('[data-agent-canvas-reply-controls="true"]');
  await expect
    .poll(async () => host.textContent(), { timeout: 180_000 })
    .toContain(agentInstantRunHistoryGroupLabelV1(2));

  const trigger = workspace.getByRole('button', {
    name: `${AGENT_CANVAS_REPLY_RESHOW_COPY} — ${agentInstantCanvasReplyAccessibleNameV1(
      agentInstantRunHistoryGroupLabelV1(2),
    )}`,
  });
  await trigger.click();
  const frames = workspace.getByRole('listbox');
  await expect(frames).toBeVisible();

  /*
    The displayed frame is the window's before-state, which is a STATE and not
    an edit: it has no predecessor to be compared against, so it carries no
    record — and § 3.3's degradation is that a frame with no record says
    nothing at all rather than announcing eight unmeasured checks.
  */
  const readings = workspace.locator('[data-critic-frame-voices="true"]');
  await expect(readings).toHaveCount(0);

  /*
    Hovering an option is how this host changes which frame is displayed
    (`onPointerEnter` → audition), and `hover()` scrolls the option into view
    and waits for it to be the event target first — the Agent Run column is
    taller than the viewport, and a raw press at a bounding box would land on
    empty viewport with no locator error at all.
  */
  await frames.getByRole('option', { name: /Agent edit 1/ }).hover();

  const clipping = readings.locator('[data-critic-code="highlight-clipping-introduced"]');
  await expect(clipping).toBeVisible({ timeout: 30_000 });
  await expect(clipping).toContainText(CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'].label);
  await expect(clipping).toContainText(CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'].stance);

  /*
    A history frame is the one non-committing frame group (§ 3.3): the reading
    is text, and CR8's `Frame suggestions` region carries no control at all —
    not a rewind, not a preview button, not a disabled mystery button.
  */
  const suggestions = workspace.getByRole('region', {
    name: AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  });
  await expect(suggestions).toBeVisible();
  await expect(suggestions.getByRole('button')).toHaveCount(0);

  // The option the reading describes points at it, so a screen reader hears the
  // measurement as part of the frame rather than as loose text beside it.
  await expect(
    frames.getByRole('option', { name: /Agent edit 1/ }),
  ).toHaveAttribute('aria-describedby', /critic/);

  /*
    The second edit is posterize over an already-blown image: it introduces no
    NEW clipping, so the clipping voice belongs to the first frame and goes with
    it. This is the half that proves the readings are keyed to their own
    command — a feed that published one array for the whole group, or that
    re-derived the comparison against whichever frame is selected, would keep
    the voice here.
  */
  await frames.getByRole('option', { name: /Agent edit 2/ }).hover();
  await expect
    .poll(async () => readings.locator('[data-critic-code]').evaluateAll(
      (nodes) => nodes.map((node) => node.getAttribute('data-critic-code')),
    ))
    .not.toContain('highlight-clipping-introduced');

  // And nothing here reversed, kept, or approved anything: two edits, two undo
  // entries, and the window is still open.
  expect((await editorFacts(page)).undo).toBe(2);
  // OAS M6 — the always-reachable exit is the pace itself: "Review each
  // edit" is enabled and one press away for as long as the window is live.
  await expect(paceRadio(workspace, 'review')).toBeEnabled();
  await expect(workspace.locator(INSTANT_WINDOW_LIVE)).toHaveCount(1);
  browserErrors.assertClean();
});
