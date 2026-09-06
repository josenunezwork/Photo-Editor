/**
 * MCP external-command inbox — the browser side of IMP18 Lane G
 * (`docs/adr/0015-mcp-companion-endpoint.md`).
 *
 * A same-device agent process submits commands over `POST /__gimpshop/mcp`
 * (Node-side, no Origin header — the gate refuses anything browser-shaped).
 * Submission parks the command; it appears in the visible Agent Command inbox
 * of the AI & Automation panel labeled as external, and NOTHING runs until an
 * operator performs the same load-and-run gesture a hand-pasted command needs.
 * Polling is mount-scoped to the panel (owner call G-4): a command submitted to
 * a closed panel is never fetched, and one past its `expiresAt` never surfaces.
 *
 * Runs under `playwright.agent.config.ts` (project `chromium-agent-run`), whose
 * dev server sets `GIMPSHOP_MCP=1` so the endpoint mounts and the compile-time
 * `__LOCAL_MCP_INBOX__` flag turns the panel surface on. The filename rides the
 * existing `agent-run\.browser\.spec\.ts` testMatch regex.
 *
 * Node-side observability rides the companion's own state machine instead of
 * sleeps: `queued → delivered` happens exactly when the browser fetches the
 * inbox snapshot, so "the closed panel never polled" is assertable as "the
 * entry is still `queued` after seconds of signal-gated page work".
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import {
  MCP_COMPANION_ROUTE,
  MCP_SESSION_ID_HEADER,
} from '../../scripts/mcp-companion';
import { LOCAL_AGENT_COMPANION_INBOX_PATH } from '@/lib/automation/agent/mcp/mcpInboxClient';
import {
  MCP_REQUEST_CANCEL_TOOL_NAME,
  MCP_REQUEST_STATUS_TOOL_NAME,
} from '@/lib/automation/agent/mcp/mcpToolCatalog';
import { LOCAL_AI_COMPANION_NONCE_HEADER } from '@/lib/automation/provider/aiTreatmentCompanion';
import {
  collectBrowserErrors,
  expectStableAcrossFrames,
  getStatus,
  libraryApi,
  openFreshEditor,
} from './helpers';

/** The pinned view command the operator gesture executes. */
const FIT_COMMAND_ID = 'editor.view.fit-on-screen';
/** Sets zoom to exactly 1 so a later fit (>1 for a 128×96 doc) is observable. */
const ACTUAL_SIZE_COMMAND_ID = 'editor.view.actual-size';

const INBOX_CARD = '[data-automation-mcp-inbox="ready"]';
const RESULT_PANE = '[data-automation-agent-command-result="ready"]';

interface AgentAutomationWindow {
  gimpshopAutomation?: {
    createBlankDocument: (payload: {
      height: number;
      name: string;
      width: number;
    }) => Promise<unknown>;
  };
}

interface McpToolOutcome {
  readonly isError: boolean;
  readonly structured: Record<string, unknown>;
}

async function mcpInitialize(request: APIRequestContext): Promise<string> {
  const response = await request.post(MCP_COMPANION_ROUTE, {
    data: {
      id: 1,
      jsonrpc: '2.0',
      method: 'initialize',
      params: {
        capabilities: {},
        clientInfo: { name: 'gimpshop-e2e-mcp-probe', version: '1' },
        protocolVersion: '2025-03-26',
      },
    },
  });
  expect(
    response.status(),
    'A Node-side (no-Origin) MCP client must be admitted',
  ).toBe(200);
  const sessionId = response.headers()[MCP_SESSION_ID_HEADER];
  if (!sessionId) throw new Error('MCP initialize returned no session id header.');
  return sessionId;
}

async function mcpDeleteSession(
  request: APIRequestContext,
  sessionId: string,
): Promise<void> {
  const response = await request.delete(MCP_COMPANION_ROUTE, {
    headers: { [MCP_SESSION_ID_HEADER]: sessionId },
  });
  expect(response.status()).toBe(204);
}

async function mcpToolCall(
  request: APIRequestContext,
  sessionId: string,
  name: string,
  args?: Record<string, unknown>,
): Promise<McpToolOutcome> {
  const response = await request.post(MCP_COMPANION_ROUTE, {
    data: {
      id: 2,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name, ...(args === undefined ? {} : { arguments: args }) },
    },
    headers: { [MCP_SESSION_ID_HEADER]: sessionId },
  });
  expect(response.status()).toBe(200);
  const envelope = (await response.json()) as {
    result?: { isError?: boolean; structuredContent?: Record<string, unknown> };
  };
  const structured = envelope.result?.structuredContent;
  if (!structured) {
    throw new Error('tools/call returned no structured result: ' + JSON.stringify(envelope));
  }
  return { isError: envelope.result?.isError === true, structured };
}

/** Submit one command tool and assert the park-for-human contract. */
async function mcpEnqueue(
  request: APIRequestContext,
  sessionId: string,
  tool: string,
  args?: Record<string, unknown>,
): Promise<{ expiresAt: number; requestId: string }> {
  const outcome = await mcpToolCall(request, sessionId, tool, args);
  expect(outcome.isError, JSON.stringify(outcome.structured)).toBe(false);
  expect(outcome.structured.outcome).toBe('pending-human-review');
  expect(outcome.structured.status).toBe('queued');
  const requestId = outcome.structured.requestId;
  const expiresAt = outcome.structured.expiresAt;
  if (typeof requestId !== 'string' || typeof expiresAt !== 'number') {
    throw new Error('Enqueue returned no requestId/expiresAt: ' + JSON.stringify(outcome.structured));
  }
  return { expiresAt, requestId };
}

async function mcpStatus(
  request: APIRequestContext,
  sessionId: string,
  requestId: string,
): Promise<string> {
  const outcome = await mcpToolCall(request, sessionId, MCP_REQUEST_STATUS_TOOL_NAME, {
    requestId,
  });
  expect(outcome.isError, JSON.stringify(outcome.structured)).toBe(false);
  const status = outcome.structured.status;
  if (typeof status !== 'string') {
    throw new Error('Status tool returned no status: ' + JSON.stringify(outcome.structured));
  }
  return status;
}

/**
 * Boot to the editor with a live 128×96 blank document in the Pro workspace,
 * leaving the (default-collapsed) Automation panel closed. Mirrors the
 * `openAgentRun` idiom in `agent-run.browser.spec.ts`.
 */
async function openProEditorWithBlankDocument(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  await page.evaluate(async (documentName) => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
    const api = (window as AgentAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({ height: 96, name: documentName, width: 128 });
  }, name);
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible()) {
    await restore.getByRole('button', { name: 'Discard' }).click();
  }
  await page.getByText(name, { exact: true }).click();
}

/**
 * Expand the Automation panel (mounting the lazy AutomationPanel — polling
 * starts here) and open the Developer & Agent Integrations disclosure that
 * holds the Agent Command inbox. All waits ride visible-mount signals.
 */
async function expandAutomationPanelIntegrations(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Expand Automation panel/u }).click();
  const summary = page.getByText('Developer & Agent Integrations', { exact: true });
  await expect(summary).toBeVisible();
  await summary.click();
  await expect(page.getByLabel('Automation agent command', { exact: true })).toBeVisible();
}

test("delivers an external MCP command to the visible inbox and executes it only on the operator's load-and-run gesture", async ({
  page,
  request,
}) => {
  const errors = collectBrowserErrors(page);

  await openProEditorWithBlankDocument(page, 'MCP inbox arrival proof');

  // Deterministic document baseline on quiet ground BEFORE anything is
  // enqueued. The panel remains closed so its immediate mount poll, rather
  // than a later periodic poll, delivers the parked command below.
  // Zoom is exactly 1, so fit-on-screen (>1 for a 128×96 document in a
  // 1440×1000 window) is an unambiguous execution signal.
  await libraryApi(page).runEditorCommand(ACTUAL_SIZE_COMMAND_ID);
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(1);
  const before = await getStatus(page);

  const sessionId = await mcpInitialize(request);
  const parked = await mcpEnqueue(request, sessionId, 'run-editor-command', {
    id: FIT_COMMAND_ID,
  });
  expect(parked.expiresAt).toBeGreaterThan(Date.now());

  await expandAutomationPanelIntegrations(page);
  // The Agent Command textarea ships with a default example command; capture
  // it so "the arrival changed nothing" is asserted against the real default
  // rather than an assumed empty string.
  const defaultCommandText = await page
    .getByLabel('Automation agent command', { exact: true })
    .inputValue();
  expect(defaultCommandText).not.toContain(FIT_COMMAND_ID);

  // (1) ARRIVAL — the mounted panel's immediate poll delivers the card,
  // labeled external, showing the manifest command name and its expiry.
  const inbox = page.locator(INBOX_CARD);
  await expect(inbox).toBeVisible();
  await expect(inbox.getByText('External · MCP', { exact: true })).toBeVisible();
  await expect(inbox.getByText('run-editor-command', { exact: true })).toBeVisible();
  await expect(inbox.getByText(/Expires in (?:9|10) minutes/u)).toBeVisible();

  // (2) NO EXECUTION ON ARRIVAL — delivered to the operator, still parked:
  // the companion marks it `delivered` (the browser fetched it) but the
  // document, history, zoom, textarea, and result pane are all untouched.
  expect(await mcpStatus(request, sessionId, parked.requestId)).toBe('delivered');
  await expect(page.getByLabel('Automation agent command', { exact: true })).toHaveValue(
    defaultCommandText,
  );
  await expect(page.locator(RESULT_PANE)).toHaveCount(0);
  const onArrival = await getStatus(page);
  expect(onArrival.viewport.zoom).toBe(1);
  expect(onArrival.document?.revision).toBe(before.document?.revision);
  expect(onArrival.history).toEqual(before.history);
  await expectStableAcrossFrames(
    page,
    async () => (await getStatus(page)).viewport.zoom,
    { frames: 6, message: 'Zoom changed without an operator gesture.' },
  );

  // THE GESTURE — load places the exact command JSON into the same textarea a
  // hand-pasted command uses; Run executes it through the unchanged gates.
  await inbox.getByRole('button', { name: 'Load Into Agent Command' }).click();
  const expectedCommandJson = JSON.stringify(
    { command: 'run-editor-command', payload: { id: FIT_COMMAND_ID } },
    null,
    2,
  );
  await expect(page.getByLabel('Automation agent command', { exact: true })).toHaveValue(
    expectedCommandJson,
  );
  await page.getByRole('button', { name: 'Run Agent Command' }).click();

  const resultPane = page.locator(RESULT_PANE);
  await expect(resultPane).toBeVisible();
  // Menu-dispatch commands report `invoked`; checked executions report
  // `completed`. Either is an execution outcome — the zoom change below is the
  // state-level proof the command actually ran.
  await expect(resultPane).toHaveValue(/"outcome": "(?:completed|invoked)"/u);
  await expect(resultPane).toHaveValue(new RegExp(FIT_COMMAND_ID.replace(/\./gu, '\\.')));
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBeGreaterThan(1.5);

  // The arrival leaves the inbox and the run's outcome — result text included —
  // reaches the external client through the status tool.
  await expect(page.locator(INBOX_CARD)).toHaveCount(0);
  await expect
    .poll(() => mcpStatus(request, sessionId, parked.requestId))
    .toBe('completed');
  const final = await mcpToolCall(request, sessionId, MCP_REQUEST_STATUS_TOOL_NAME, {
    requestId: parked.requestId,
  });
  expect(typeof final.structured.resultText).toBe('string');
  expect((final.structured.resultText as string).length).toBeGreaterThan(0);

  await mcpDeleteSession(request, sessionId);
  errors.assertClean();
});

test('never fetches externally parked commands while the AI & Automation panel is closed', async ({
  page,
  request,
}) => {
  const errors = collectBrowserErrors(page);

  // Enqueue BEFORE the page even boots. If inbox polling were app-global
  // instead of panel-mounted, its immediate first poll at boot would flip this
  // entry to `delivered` during the signal-gated work below. The command name
  // is unique within this file so the absence assertion later cannot collide
  // with an entry a previously failed test may have stranded on the shared
  // companion queue.
  const sessionId = await mcpInitialize(request);
  const parked = await mcpEnqueue(request, sessionId, 'create-blank-document', {
    height: 32,
    width: 32,
  });

  // Seconds of real, signal-gated page work with the panel closed: boot to the
  // hub, mount a document, enter the Pro editor, normalize zoom.
  await openProEditorWithBlankDocument(page, 'MCP panel-gated proof');
  await libraryApi(page).runEditorCommand(ACTUAL_SIZE_COMMAND_ID);
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(1);

  // (3a) PANEL-GATED — after all that page-alive time, the entry was never
  // fetched: `delivered` happens exactly at snapshot fetch, and it is still
  // `queued`.
  expect(await mcpStatus(request, sessionId, parked.requestId)).toBe('queued');

  // Withdraw it while still unseen (always-safe direction), then enqueue a
  // fresh sentinel before mounting the panel. Its arrival therefore proves
  // the mount's immediate poll; cancelled work must never surface.
  const cancelled = await mcpToolCall(request, sessionId, MCP_REQUEST_CANCEL_TOOL_NAME, {
    requestId: parked.requestId,
  });
  expect(cancelled.isError, JSON.stringify(cancelled.structured)).toBe(false);
  expect(cancelled.structured.status).toBe('cancelled');

  const sentinel = await mcpEnqueue(request, sessionId, 'get-status');
  await expandAutomationPanelIntegrations(page);

  const inbox = page.locator(INBOX_CARD);
  await expect(inbox).toBeVisible();
  const sentinelCard = inbox.locator('div.bg-input').filter({ hasText: 'get-status' });
  await expect(sentinelCard).toBeVisible();
  await expect(inbox.getByText('create-blank-document', { exact: true })).toHaveCount(0);
  expect(await mcpStatus(request, sessionId, parked.requestId)).toBe('cancelled');
  expect((await getStatus(page)).viewport.zoom).toBe(1);

  // Dismiss is the other operator verdict; the external client sees it too,
  // and this test's card leaves the queue's pending set.
  await sentinelCard.getByRole('button', { name: 'Dismiss' }).click();
  await expect(sentinelCard).toHaveCount(0);
  await expect
    .poll(() => mcpStatus(request, sessionId, sentinel.requestId))
    .toBe('dismissed');

  errors.assertClean();
  await mcpDeleteSession(request, sessionId);
});

test('never surfaces an arrival whose expiresAt has passed (expired-unseen)', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);

  await openProEditorWithBlankDocument(page, 'MCP expired-unseen proof');

  // Serve the panel's own poll a snapshot holding one already-expired entry
  // and one live sentinel. Route-mocked BEFORE the panel mounts (the
  // controller pulls immediately on mount); the real client, nonce header,
  // fail-closed parser, and merge filter all stay under test.
  let snapshotHits = 0;
  let sawNonceHeader = false;
  await page.route('**' + LOCAL_AGENT_COMPANION_INBOX_PATH, async (route) => {
    snapshotHits += 1;
    sawNonceHeader =
      sawNonceHeader ||
      Boolean(route.request().headers()[LOCAL_AI_COMPANION_NONCE_HEADER]);
    const now = Date.now();
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ready: true,
        snapshot: {
          entries: [
            // Command names here are unique within this file, so a card an
            // earlier failed test stranded on the real queue can never satisfy
            // (or pollute) the assertions below.
            {
              command: 'list-recipes',
              commandJson: '{"command":"list-recipes"}',
              expiresAt: now - 5_000,
              id: 'expiredexternalrequest0001',
              receivedAt: now - 300_000,
            },
            {
              command: 'get-manifest',
              commandJson: '{"command":"get-manifest"}',
              expiresAt: now + 600_000,
              id: 'livesentinelrequest000001',
              receivedAt: now,
            },
          ],
          generatedAt: now,
        },
      }),
      status: 200,
    });
  });

  await expandAutomationPanelIntegrations(page);

  // Real elapsed-poll signal: at least two snapshot fetches were served and
  // consumed before the negative assertion below.
  await expect
    .poll(() => snapshotHits, {
      message: 'The mounted panel never polled the inbox snapshot route.',
    })
    .toBeGreaterThanOrEqual(2);

  const inbox = page.locator(INBOX_CARD);
  // The live sentinel renders — the snapshot was parsed and accepted, so the
  // expired entry's absence is the expiry filter, not a wholesale refusal.
  await expect(inbox.getByText('get-manifest', { exact: true })).toBeVisible();
  await expect(inbox.getByText('list-recipes', { exact: true })).toHaveCount(0);
  expect(sawNonceHeader, 'The inbox poll must carry the page nonce header').toBe(true);

  // Back on the real companion — which never parked the fabricated sentinel —
  // the next poll's authoritative snapshot drops it from the panel.
  await page.unroute('**' + LOCAL_AGENT_COMPANION_INBOX_PATH);
  await expect(inbox.getByText('get-manifest', { exact: true })).toHaveCount(0);

  errors.assertClean();
});

test('refuses MCP submissions that originate from a browser context', async ({ page }) => {
  // No console-error collector here on purpose: the expected 403 logs a
  // resource-load error line in the console.
  await openFreshEditor(page);

  const refusal = await page.evaluate(async (routePath) => {
    const response = await fetch(routePath, {
      body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'initialize', params: {} }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    return {
      body: (await response.json()) as Record<string, unknown>,
      status: response.status,
    };
  }, MCP_COMPANION_ROUTE);

  // A browser fetch always carries an Origin header on POST; the gate refuses
  // it wholesale, so only genuinely external (Node-side) processes can enqueue.
  expect(refusal.status).toBe(403);
  expect(refusal.body.code).toBe('browser-origin-present');
});
