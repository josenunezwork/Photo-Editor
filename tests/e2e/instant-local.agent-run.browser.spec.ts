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
  AGENT_INSTANT_ADMISSION_PENDING_COPY,
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_ADMISSION_REFUSED_COPY,
  AGENT_INSTANT_EXIT_ACTION_COPY,
  AGENT_INSTANT_EXIT_IMMEDIATE_COPY,
  AGENT_INSTANT_POSTURE_ASK_COPY,
  AGENT_INSTANT_POSTURE_DETAIL_COPY,
  AGENT_INSTANT_POSTURE_INSTANT_COPY,
  AGENT_INSTANT_POSTURE_LEGEND_COPY,
  AGENT_INSTANT_RUN_ACTION_COPY,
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
