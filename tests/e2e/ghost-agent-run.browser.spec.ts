import { expect, test, type Page } from '@playwright/test';
import { AGENT_ON_DEVICE_PREVIEW_UNAVAILABLE_COPY } from '../../src/ui/automation/runWorkspace/copy';

import {
  collectBrowserErrors,
  openFreshEditor,
  settleRender,
} from './helpers';

interface GhostAutomationWindow extends Window {
  gimpshopAutomation?: {
    createBlankDocument: (payload: {
      height: number;
      name: string;
      width: number;
    }) => Promise<unknown>;
  };
}

const GHOST_GOAL = 'Give this a warm vintage look.';

async function openGhostComposer(
  page: Page,
  document: Readonly<{ height: number; name: string; width: number }>,
  options: Readonly<{ expectStoryboard?: boolean }> = {},
) {
  await openFreshEditor(page);
  await page.evaluate(async (input) => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
    const api = (window as GhostAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument(input);
  }, document);
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible())
    await restore.getByRole('button', { name: 'Discard' }).click();
  await page.getByText(document.name, { exact: true }).click();
  await page
    .getByRole('button', { exact: true, name: 'Open Agent Run' })
    .click();
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(workspace).toBeVisible();
  const source = workspace.getByTestId('agent-run-source-disclosure');
  await source.locator("summary[aria-label='Run source']").click();
  const local = workspace.getByTestId('agent-run-source-local-planner');
  await expect(local).toBeEnabled();
  await local.check();
  await expect(local).toBeChecked();
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill(GHOST_GOAL);
  await expect(goal).toBeFocused();
  const storyboard = workspace.getByTestId('agent-ghost-storyboard');
  if (options.expectStoryboard !== false) {
    await expect(storyboard).toBeVisible();
    await expect(
      storyboard.getByTestId('agent-ghost-steps').locator(':scope > li'),
    ).toHaveCount(3);
  }
  await expect(goal).toBeFocused();
  return { goal, storyboard, workspace };
}

async function installGhostWitness(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const chrome = document.querySelector('.app-chrome');
    if (!(chrome instanceof HTMLElement) || !state.document)
      throw new Error('Ghost witness source unavailable.');
    Reflect.set(window, '__ax29GhostWitness', {
      document: state.document,
      history: state.history,
      isolation: [] as Array<{ active: boolean; at: number }>,
      notice: [] as boolean[],
      revision: state.document.revision,
      startedAt: performance.now(),
      storeIsolation: [state.automationDocumentIsolationActive],
      undo: state.history.undoStack.length,
    });
    const unsubscribe = editor.useEditorStore.subscribe((next) => {
      const witness = Reflect.get(window, '__ax29GhostWitness') as {
        storeIsolation: boolean[];
      };
      witness.storeIsolation.push(next.automationDocumentIsolationActive);
    });
    Reflect.set(window, '__ax29GhostStoreUnsubscribe', unsubscribe);
    const observer = new MutationObserver(() => {
      const witness = Reflect.get(window, '__ax29GhostWitness') as {
        isolation: Array<{ active: boolean; at: number }>;
        notice: boolean[];
      };
      witness.isolation.push({
        active: chrome.hasAttribute('inert'),
        at: performance.now(),
      });
      witness.notice.push(
        document.querySelector(
          '[data-agent-workspace-modal-layer="automation-isolation"]',
        ) !== null,
      );
    });
    observer.observe(chrome, { attributeFilter: ['inert'], attributes: true });
    observer.observe(document.body, { childList: true, subtree: true });
    Reflect.set(window, '__ax29GhostObserver', observer);
  });
}

async function readGhostWitness(page: Page) {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const witness = Reflect.get(window, '__ax29GhostWitness') as {
      document: unknown;
      history: unknown;
      isolation: Array<{ active: boolean; at: number }>;
      notice: boolean[];
      revision: number;
      startedAt: number;
      storeIsolation: boolean[];
      undo: number;
    };
    const observer = Reflect.get(window, '__ax29GhostObserver');
    if (observer instanceof MutationObserver) observer.disconnect();
    const unsubscribe = Reflect.get(window, '__ax29GhostStoreUnsubscribe');
    if (typeof unsubscribe === 'function') unsubscribe();
    const isolatedAt = witness.isolation.find((entry) => entry.active)?.at;
    const restoredAt = witness.isolation.find(
      (entry) => !entry.active && isolatedAt !== undefined && entry.at >= isolatedAt,
    )?.at;
    return {
      documentIdentityRestored: state.document === witness.document,
      finalIsolation: document
        .querySelector('.app-chrome')
        ?.hasAttribute('inert'),
      historyIdentityRestored: state.history === witness.history,
      isolationNoticeSeen: witness.notice.includes(true),
      isolationNoticeCleared:
        document.querySelector(
          '[data-agent-workspace-modal-layer="automation-isolation"]',
        ) === null,
      isolationDurationMs:
        isolatedAt === undefined || restoredAt === undefined
          ? null
          : restoredAt - isolatedAt,
      isolationTransitions: witness.isolation.map(({ active }) => active),
      revision: state.document?.revision ?? null,
      sourceRevision: witness.revision,
      undo: state.history.undoStack.length,
      sourceUndo: witness.undo,
      storeIsolationTransitions: witness.storeIsolation,
      wallDurationMs: performance.now() - witness.startedAt,
    };
  });
}

test('storyboards and renders a whole local ghost without committing the branch', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const providerRequests: string[] = [];
  page.on('request', (request) => {
    if (
      request.url().includes('/__gimpshop/local-ai/agent/turn') ||
      /generativelanguage|api\.openai/u.test(request.url())
    )
      providerRequests.push(request.url());
  });
  const { storyboard } = await openGhostComposer(page, {
    height: 96,
    name: 'Ghost Preview Review',
    width: 128,
  });
  await expect(storyboard).toContainText(
    'This ran on your device and sent nothing.',
  );
  await installGhostWitness(page);
  const ghost = storyboard.getByRole('button', { name: 'Ghost preview' });

  await ghost.click();

  await expect(
    storyboard.getByRole('img', {
      name: 'Uncommitted ghost preview of the complete local plan',
    }),
  ).toBeVisible();
  await expect(ghost).toBeFocused();
  await expect(page.locator('.app-chrome')).not.toHaveAttribute('inert', '');
  const witness = await readGhostWitness(page);
  expect(witness.isolationTransitions).toContain(true);
  expect(witness.isolationTransitions).toContain(false);
  expect(witness.storeIsolationTransitions).toContain(true);
  expect(witness.storeIsolationTransitions.at(-1)).toBe(false);
  expect(witness.finalIsolation).toBe(false);
  expect(witness.documentIdentityRestored).toBe(true);
  expect(witness.historyIdentityRestored).toBe(true);
  expect(witness.isolationNoticeSeen).toBe(true);
  expect(witness.isolationNoticeCleared).toBe(true);
  expect(witness.revision).toBe(witness.sourceRevision);
  expect(witness.undo).toBe(witness.sourceUndo);
  expect(providerRequests).toEqual([]);
  browserErrors.assertClean();
});

test('measures the bounded ghost branch on a 24 megapixel document', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const { storyboard } = await openGhostComposer(page, {
    height: 4_000,
    name: 'Ghost Preview 24 MP Performance',
    width: 6_000,
  });
  await settleRender(page);
  await installGhostWitness(page);

  await storyboard.getByRole('button', { name: 'Ghost preview' }).click();
  await expect(
    storyboard.getByRole('img', {
      name: 'Uncommitted ghost preview of the complete local plan',
    }),
  ).toBeVisible({ timeout: 60_000 });
  const witness = await readGhostWitness(page);

  expect(witness.documentIdentityRestored).toBe(true);
  expect(witness.historyIdentityRestored).toBe(true);
  expect(witness.revision).toBe(witness.sourceRevision);
  expect(witness.undo).toBe(witness.sourceUndo);
  expect(witness.isolationDurationMs).not.toBeNull();
  console.log(
    `AX29 24 MP ghost: wall ${witness.wallDurationMs.toFixed(2)} ms; isolation ${witness.isolationDurationMs?.toFixed(2)} ms`,
  );
  browserErrors.assertClean();
});

test('fails quietly when the on-device preview chunk cannot load', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route(
    '**/src/ui/automation/runWorkspace/ghost/AgentGhostStoryboard.tsx*',
    (route) => route.abort('failed'),
  );
  const { goal, storyboard, workspace } = await openGhostComposer(
    page,
    { height: 64, name: 'Ghost Chunk Failure', width: 64 },
    { expectStoryboard: false },
  );

  await expect(
    workspace.getByRole('status').filter({
      hasText: AGENT_ON_DEVICE_PREVIEW_UNAVAILABLE_COPY,
    }),
  ).toBeVisible();
  await expect(storyboard).toHaveCount(0);
  await expect(goal).toBeFocused();
  expect(pageErrors).toEqual([]);
});
