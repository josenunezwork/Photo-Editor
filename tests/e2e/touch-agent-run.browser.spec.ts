import { openCompactAgentDocument, type CompactAgentFixture } from './compact-agent-fixtures';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import {
  AGENT_RUN_DEFAULT_BUDGET_V1,
  fingerprintAgentProposalV1,
  parseAgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { fingerprintAgentResponseCorrelationV2 } from '@/lib/automation/provider/agentCompanion';
import {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY,
  AGENT_LOOK_MARKS_READ_COPY,
  AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY,
  AGENT_RING_ASSIST_PEEK_DISMISS_COPY,
  AGENT_RING_ASSIST_PEEK_SUMMARY_COPY,
  CRITIC_VOICE_COPY_V1,
  agentDeferredMilestoneWaitingSentenceV1,
  agentRunDirectProviderConsentSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';
import {
  CIRCLE_IT_ACCEPT_LABEL,
  CIRCLE_IT_RING_LABEL,
} from '@/ui/canvas/segmentation-lazy/circleItCopy';
import {
  assertNoViewportOverflow,
  collectBrowserErrors,
  mainCanvas,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
  settleRender,
} from './helpers';

/**
 * AX33 — the first touch-emulating proof of the Agent Run REVIEW surfaces.
 *
 * Everything below runs at 375x812 CSS px with `hasTouch`/`isMobile`, copying
 * the one shipped precedent (`projects-responsive.home-library.spec.ts`) so
 * the coarse-pointer media state is active in the browser rather than only
 * inferred from class names. The file name deliberately ends in
 * `agent-run.browser.spec.ts` so `playwright.agent.config.ts`'s unanchored
 * `testMatch` collects it without a config edit (the `mcp-inbox.` precedent).
 *
 * What this file does NOT claim: emulated touch is not a phone (no real
 * digitizer, no software keyboard, no iOS Safari), and the target sweep
 * measures only the states this spec drives.
 */

const STATUS_PATH = '/__gimpshop/local-ai/agent/status';
const PLANNING_STATUS_PATH = '/__gimpshop/local-ai/status';
const TURN_PATH = '/__gimpshop/local-ai/agent/turn';

/** Deterministic pass: any observed non-null value lies inside [0, 10000]. */
const EXPECTATION_ALWAYS_PASS = JSON.stringify({
  version: 'agent-outcome-expectation-v1',
  scope: 'whole-image',
  assertions: [
    { metric: 'luminance-p50', comparator: 'within', rangeBp: [0, 10_000] },
  ],
});

const AGENT_CONSENT = agentRunDirectProviderConsentSentenceV1(
  'Google Gemini',
  AGENT_RUN_DEFAULT_BUDGET_V1,
);

interface AgentRequest {
  readonly observation: { readonly observationDigest: string };
  readonly runId: string;
  readonly turn: number;
}

const companionProposalActionIdByPage = new WeakMap<Page, string>();

/**
 * Local copy of the scripted companion installer. The canonical helper is a
 * non-exported function inside `agent-run.browser.spec.ts`, which this lane
 * does not own; this copy keeps only what the touch proof needs (narration
 * envelope support for the passing expectation; no select_rect branch).
 */
async function installReadyCompanion(
  page: Page,
  proposalForTurn: (turn: number) => Record<string, unknown>,
): Promise<() => number> {
  let turnRequests = 0;
  await page.route('**' + STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        model: 'gemini-3.6-flash',
        profile: 'agentic-reasoning-v1',
        ready: true,
      }),
      status: 200,
    });
  });
  await page.route('**' + PLANNING_STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        model: 'gemini-3.6-flash',
        planningProfiles: ['fast', 'reasoning'],
        provider: 'Gemini',
        ready: true,
        regionSuggestionsReady: true,
      }),
      status: 200,
    });
  });
  await page.route('**' + TURN_PATH, async (route: Route) => {
    turnRequests += 1;
    const request = route.request().postDataJSON() as AgentRequest;
    const fixtureResponse = proposalForTurn(request.turn);
    const {
      expectation: fixtureExpectation,
      intent: fixtureIntent,
      ...proposal
    } = fixtureResponse as Record<string, unknown> & {
      expectation?: unknown;
      intent?: unknown;
    };
    const narration =
      typeof fixtureIntent === 'string' ||
      typeof fixtureExpectation === 'string'
        ? {
            expectation:
              typeof fixtureExpectation === 'string'
                ? fixtureExpectation
                : null,
            intent: typeof fixtureIntent === 'string' ? fixtureIntent : null,
          }
        : null;
    const parsedProposal = parseAgentProposalV1(proposal);
    if (!parsedProposal)
      throw new Error('Touch Agent Run fixture returned an invalid proposal.');
    const { actionDigest } = narration
      ? await fingerprintAgentResponseCorrelationV2(
          parsedProposal,
          undefined,
          narration,
        )
      : await fingerprintAgentProposalV1(parsedProposal);
    const actionId = 'touch-action-' + request.turn.toString();
    companionProposalActionIdByPage.set(page, actionId);
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        proposal: {
          actionDigest,
          actionId,
          basedOnObservationDigest: request.observation.observationDigest,
          model: 'gemini-3.6-flash',
          profile: 'agentic-reasoning-v1',
          proposal: parsedProposal,
          runId: request.runId,
          turn: request.turn,
          version: 'agent-run-v1',
          ...(narration && narration.intent !== null
            ? { intent: narration.intent }
            : {}),
          ...(narration && narration.expectation !== null
            ? { expectation: narration.expectation }
            : {}),
        },
      }),
      status: 200,
    });
  });
  return () => turnRequests;
}

async function openAgentRunOnCompactFixture(page: Page, fixture: CompactAgentFixture): Promise<Locator> {
  await openFreshEditor(page);
  await openCompactAgentDocument(page, 'Phone interaction fixture', fixture);
  const workspace = await openLegacyAgentRunWorkspace(page);
  await expect(workspace).toHaveCount(1);
  return workspace;
}

async function openAgentRunOnLayeredSample(page: Page): Promise<Locator> {
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible())
    await restore.getByRole('button', { name: 'Discard' }).click();
  const workspace = await openLegacyAgentRunWorkspace(page);
  await expect(workspace).toHaveCount(1);
  return workspace;
}

/**
 * A small but real imported image for phone-only interaction cases.
 *
 * The source stays binary at its alpha boundary (a fully transparent frame and
 * fully opaque center) so the import and provenance paths still have an alpha
 * edge to inspect. The center is a deterministic two-axis gradient, rather
 * than a flat swatch, so the Agent Run measurement and exact-preview paths
 * retain actual image content. The decode-side check rejects a browser PNG
 * encode that would weaken either fixture invariant before the file is dropped.
 */
async function openAgentRunOnTouchRasterFixture(page: Page): Promise<Locator> {
  await openFreshEditor(page);
  const canvas = page.locator('#canvas-workspace');
  await expect(canvas).toBeVisible();
  const dataTransfer = await page.evaluateHandle(async () => {
    const width = 384;
    const height = 240;
    const border = 16;
    const source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    const context = source.getContext('2d');
    if (!context) throw new Error('No 2D context for the phone raster fixture.');
    const image = context.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const transparent = x < border || x >= width - border || y < border || y >= height - border;
        if (transparent) continue;
        const xRatio = (x - border) / (width - border * 2 - 1);
        const yRatio = (y - border) / (height - border * 2 - 1);
        image.data[offset] = Math.round(36 + 184 * xRatio);
        image.data[offset + 1] = Math.round(48 + 152 * yRatio);
        image.data[offset + 2] = Math.round(222 - 126 * xRatio);
        image.data[offset + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => {
      source.toBlob((result) => resolve(result), 'image/png');
    });
    if (!blob) throw new Error('The phone raster fixture PNG did not encode.');
    const bitmap = await createImageBitmap(blob);
    const decoded = document.createElement('canvas');
    decoded.width = width;
    decoded.height = height;
    const decodedContext = decoded.getContext('2d');
    if (!decodedContext) throw new Error('No decode context for the phone raster fixture.');
    decodedContext.drawImage(bitmap, 0, 0);
    bitmap.close();
    const decodedPixels = decodedContext.getImageData(0, 0, width, height).data;
    const alphaAt = (x: number, y: number) => decodedPixels[(y * width + x) * 4 + 3];
    const redAt = (x: number, y: number) => decodedPixels[(y * width + x) * 4];
    if (
      alphaAt(0, 0) !== 0
      || alphaAt(border, border) !== 255
      || alphaAt(Math.floor(width / 2), Math.floor(height / 2)) !== 255
      || redAt(border, Math.floor(height / 2)) >= redAt(width - border - 1, Math.floor(height / 2))
    ) {
      throw new Error('The phone raster fixture lost its binary alpha border or gradient center.');
    }
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'phone-agent-run-gradient.png', { type: 'image/png' }));
    return transfer;
  });
  await canvas.dispatchEvent('dragover', { dataTransfer });
  await canvas.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await expect.poll(async () => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const document = state.document;
    const active = document?.layers.find((layer) => layer.id === document.activeLayerId);
    const raster = active?.type === 'raster'
      ? active
      : document?.layers.find((layer) => layer.type === 'raster');
    const pixels = raster ? state.resourceBridge?.readLayerPixels?.(raster) : null;
    if (!document || !raster || !pixels) return null;
    const alphaAt = (x: number, y: number) => pixels.data[(y * pixels.width + x) * 4 + 3];
    const redAt = (x: number, y: number) => pixels.data[(y * pixels.width + x) * 4];
    return {
      dimensions: [document.width, document.height, pixels.width, pixels.height],
      gradient: redAt(16, 120) < redAt(367, 120),
      sourceName: raster.sourceProvenance?.original.name ?? null,
      transparentBorder: alphaAt(0, 0) === 0,
      opaqueCenter: alphaAt(192, 120) === 255,
    };
  })).toEqual({
    dimensions: [384, 240, 384, 240],
    gradient: true,
    sourceName: 'phone-agent-run-gradient.png',
    transparentBorder: true,
    opaqueCenter: true,
  });
  const workspace = await openLegacyAgentRunWorkspace(page);
  await expect(workspace).toHaveCount(1);
  return workspace;
}

async function activeAgentLayerHandle(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const graphModule = await import(
      '/src/lib/automation/agent/agentDocumentGraph.ts'
    );
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    if (!document) throw new Error('Agent Run document unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active Agent layer handle unavailable.');
    return graph.activeHandle;
  });
}

function primaryAgentAction(workspace: Locator): Locator {
  return workspace.locator('[data-agent-run-primary-action]');
}

/**
 * A REAL single-finger touch drag through CDP's input domain, in CSS pixels.
 * The a11y playbook's rule is that a synthetic no-op distinguishes nothing:
 * `Input.dispatchTouchEvent` goes through Chromium's real input pipeline
 * (touch → pointer events, capture, scroll gestures), so a card that does not
 * resolve under THIS drag was genuinely not resolvable by it — and the same
 * helper is shown capable of driving the wipe divider, so the negative result
 * is not a dead input path.
 */
async function touchDrag(
  page: Page,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const steps = 12;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ id: 1, x: from.x, y: from.y }],
    });
    for (let index = 1; index <= steps; index += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            id: 1,
            x: from.x + ((to.x - from.x) * index) / steps,
            y: from.y + ((to.y - from.y) * index) / steps,
          },
        ],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  } finally {
    await cdp.detach();
  }
}

/**
 * The element's VISIBLE box: its client rect intersected with every ancestor
 * that clips (`overflow` other than visible). `boundingBox()` alone cannot
 * prove the un-clipping fix — `getBoundingClientRect` ignores ancestor
 * overflow, so a handle half-buried under `overflow-hidden` still reports its
 * full 44px. This measurement goes red when the clipping returns.
 */
async function visibleBox(
  locator: Locator,
): Promise<{ width: number; height: number }> {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    let left = rect.left;
    let right = rect.right;
    let top = rect.top;
    let bottom = rect.bottom;
    let ancestor = element.parentElement;
    while (ancestor) {
      const style = getComputedStyle(ancestor);
      const box = ancestor.getBoundingClientRect();
      if (style.overflowX !== 'visible') {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (style.overflowY !== 'visible') {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      ancestor = ancestor.parentElement;
    }
    return {
      height: Math.max(0, bottom - top),
      width: Math.max(0, right - left),
    };
  });
}

interface MeasuredTarget {
  readonly height: number;
  readonly name: string;
  readonly width: number;
}

/**
 * Measure every enabled interactive control currently rendered inside the
 * open Agent Run sheet. Checkbox and radio inputs measure their wrapping
 * `<label>` where one exists — the codebase's shipped convention (audit §5:
 * label wrappers exist precisely so the input's own box is never the target).
 */
async function sweepSheetTargets(page: Page): Promise<MeasuredTarget[]> {
  return page.evaluate(() => {
    const sheet = document.querySelector('[data-agent-workspace-sheet="open"]');
    if (!sheet) throw new Error('The Agent Run sheet is not open.');
    const measured: { height: number; name: string; width: number }[] = [];
    const controls = sheet.querySelectorAll<HTMLElement>(
      'button, summary, [role="slider"], input, select, textarea',
    );
    for (const control of controls) {
      if (
        (control instanceof HTMLButtonElement ||
          control instanceof HTMLInputElement ||
          control instanceof HTMLSelectElement ||
          control instanceof HTMLTextAreaElement) &&
        control.disabled
      )
        continue;
      const target =
        control instanceof HTMLInputElement &&
        (control.type === 'checkbox' || control.type === 'radio')
          ? (control.closest('label') ?? control)
          : control;
      const rect = target.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(target);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      measured.push({
        height: rect.height,
        name: (
          control.getAttribute('aria-label') ??
          control.textContent ??
          control.tagName
        )
          .trim()
          .replace(/\s+/gu, ' ')
          .slice(0, 60),
        width: rect.width,
      });
    }
    return measured;
  });
}

/** Consent-bearing accessible names that must hold the 44px house floor. */
const CONSENT_TARGET_PATTERN =
  /^(Keep Edit|Undo Edit|Approve|Keep Result|Undo|Revert|Stop|Decline|Keep All Passed|Undo the Newest|Confirm: Undo|Review & Continue)/u;

function recordSweep(
  label: string,
  targets: readonly MeasuredTarget[],
): { smallestAny: number; smallestConsent: number | null } {
  expect(targets.length, `${label}: the sweep saw at least one control`).toBeGreaterThan(0);
  let smallestAny = Infinity;
  let smallestConsent: number | null = null;
  for (const target of targets) {
    const smallestAxis = Math.min(target.width, target.height);
    smallestAny = Math.min(smallestAny, smallestAxis);
    expect(
      smallestAxis,
      `${label}: "${target.name}" measures ${target.width.toFixed(1)}x${target.height.toFixed(1)} — under the 24px SC 2.5.8 floor`,
    ).toBeGreaterThanOrEqual(23.5);
    if (CONSENT_TARGET_PATTERN.test(target.name)) {
      smallestConsent =
        smallestConsent === null
          ? smallestAxis
          : Math.min(smallestConsent, smallestAxis);
      expect(
        smallestAxis,
        `${label}: consent control "${target.name}" measures ${target.width.toFixed(1)}x${target.height.toFixed(1)} — under the 44px house floor`,
      ).toBeGreaterThanOrEqual(43.5);
    }
  }
  console.log(
    `[ax33 sweep] ${label}: ${targets.length.toString()} controls; smallest any-axis ${smallestAny.toFixed(1)}px; smallest consent ${smallestConsent === null ? 'n/a' : smallestConsent.toFixed(1) + 'px'}`,
  );
  return { smallestAny, smallestConsent };
}

/**
 * Local copy of the agent-run spec's non-exported run-source selector. The
 * canonical helper lives in `agent-run.browser.spec.ts`, which this lane does
 * not own; the keyless (local-planner) seat is the only route that puts a
 * proposal on the live canvas, so the phone peek proof needs it.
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

/** Document identity and History depth — the "nothing was applied" witness. */
async function editorHistoryState(page: Page): Promise<{
  redo: number;
  revision: number | null;
  undo: number;
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      redo: state.history.redoStack.length,
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
    };
  });
}

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { height: 812, width: 375 },
});

test('triages a milestone review at 375px with real touch input and no gesture consent', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { layer: targetHandle, opacityBps: 4200 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 2) {
      return {
        args: { layer: targetHandle, visible: false },
        expectation: EXPECTATION_ALWAYS_PASS,
        intent: 'Hide the layer to compare the result.',
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });

  const workspace = await openAgentRunOnCompactFixture(page, 'compact-two-rasters');
  targetHandle = await activeAgentLayerHandle(page);

  // --- §3.7 step 1: containment. The workspace below 900px is a real modal
  // sheet whose width is min(520, 100vw - --toolbar-w). The Pro rail is one
  // 52 px column, or two (88 px) when one does not fit the window's height, as
  // at 375 x 812, so read the rail's own width rather than assume it.
  const sheet = page.locator('[data-agent-workspace-sheet="open"]');
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveAttribute(
    'aria-modal',
    'true',
  );
  await assertNoViewportOverflow(page);
  const sheetBox = await sheet.boundingBox();
  expect(sheetBox).not.toBeNull();
  const toolbarWidth = await page.locator('aside[aria-label="Editor tools"]').evaluate((element) => element.getBoundingClientRect().width);
  expect(Math.abs((sheetBox?.width ?? 0) - Math.min(520, 375 - toolbarWidth))).toBeLessThanOrEqual(1);

  // Drive turn 1 to its proposal review.
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 42%, then hide the active layer.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const approve = conversation.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeVisible();
  const proposalSweep = recordSweep(
    'proposal review',
    await sweepSheetTargets(page),
  );
  expect(proposalSweep.smallestConsent).not.toBeNull();

  // --- §3.7 step 6 (first half): a TAP approves — the labelled press works
  // under real touch. `page.tap` refuses without hasTouch.
  const actionId = await approve.getAttribute('data-agent-proposal-action-id');
  expect(actionId).toBe(companionProposalActionIdByPage.get(page));
  await approve.tap();
  await expect(
    conversation.locator(`button[data-agent-proposal-action-id="${actionId}"]`),
  ).toHaveCount(0);

  // Turn 1 committed and paused for its exact result review.
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(requestCount()).toBe(1);
  recordSweep('result review', await sweepSheetTargets(page));

  // ADR 0010 grant + Review At Milestones, exactly as the desktop proof does.
  await workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary')
    .click();
  await workspace
    .getByRole('button', { name: 'Allow Layer Properties until milestone review' })
    .click();
  await workspace
    .getByRole('button', { name: 'Confirm allow Layer Properties' })
    .click();
  const milestoneRadio = workspace.getByRole('radio', {
    name: /Review At Milestones/u,
  });
  await expect(milestoneRadio).toBeEnabled();
  await milestoneRadio.check();
  await expect(milestoneRadio).toBeChecked();

  // Fresh reviewed segment; the allowlisted turn-2 edit then defers its exact
  // review to the milestone (its expectation deterministically passes).
  await workspace
    .getByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview/u })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await workspace.getByRole('button', { name: 'Review & Continue' }).click();

  const milestone = page.getByRole('region', { name: 'Milestone review' });
  await expect(
    milestone.getByRole('heading', { name: 'Milestone Review — Deferred Edits' }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(milestone.getByRole('button', { name: /^Keep Edit Turn \d+ · /u })).toBeVisible();
  await expect(milestone.getByRole('button', { name: /^Undo Edit Turn \d+ · /u })).toBeVisible();
  await expect(
    milestone.getByTestId('agent-run-milestone-keep-all'),
  ).toHaveText('Keep All Passed (1)');
  await assertNoViewportOverflow(page);

  // --- §3.7 step 2 at the triage stage.
  recordSweep('milestone triage', await sweepSheetTargets(page));

  // --- §3.7 step 3: at 375px the deferred card's evidence defaults to
  // Side-by-side and the container query stacks it — the full-width
  // Before-above-After pair IS the simplified mobile diff.
  const modeGroup = milestone.getByRole('group', { name: 'Comparison mode' });
  await expect(
    modeGroup.getByRole('button', { name: 'Side-by-side' }),
  ).toHaveAttribute('aria-pressed', 'true');
  const beforeFrame = milestone.getByRole('img', { name: 'Before local edit' });
  const afterFrame = milestone.getByRole('img', { name: 'After local edit' });
  await beforeFrame.scrollIntoViewIfNeeded();
  const beforeBox = await beforeFrame.boundingBox();
  const afterBox = await afterFrame.boundingBox();
  expect(beforeBox).not.toBeNull();
  expect(afterBox).not.toBeNull();
  expect((beforeBox?.y ?? 0) + (beforeBox?.height ?? 0)).toBeLessThanOrEqual(
    (afterBox?.y ?? 0) + 1,
  );

  // --- §3.7 step 4: the wipe handle keeps its full box at both extremes.
  await modeGroup.getByRole('button', { name: 'Wipe' }).tap();
  const divider = milestone.getByRole('slider', {
    name: 'Wipe divider position',
  });
  await divider.scrollIntoViewIfNeeded();
  await divider.focus();
  await divider.press('Home');
  await expect(divider).toHaveAttribute('aria-valuenow', '0');
  const atStart = await visibleBox(divider);
  expect(
    atStart.width,
    `visible handle width at 0% is ${atStart.width.toFixed(1)}px`,
  ).toBeGreaterThanOrEqual(43.5);
  await divider.press('End');
  await expect(divider).toHaveAttribute('aria-valuenow', '100');
  const atEnd = await visibleBox(divider);
  expect(
    atEnd.width,
    `visible handle width at 100% is ${atEnd.width.toFixed(1)}px`,
  ).toBeGreaterThanOrEqual(43.5);
  console.log(
    `[ax33 wipe] visible handle width 0%: ${atStart.width.toFixed(1)}px; 100%: ${atEnd.width.toFixed(1)}px`,
  );

  // A real touch drag on the handle drives the divider.
  await divider.press('Home');
  await expect(divider).toHaveAttribute('aria-valuenow', '0');
  const handleBox = await divider.boundingBox();
  expect(handleBox).not.toBeNull();
  if (!handleBox) throw new Error('Wipe handle has no layout box.');
  const handleCenter = {
    x: handleBox.x + handleBox.width / 2,
    y: handleBox.y + handleBox.height / 2,
  };
  await touchDrag(page, handleCenter, {
    x: handleCenter.x + 120,
    y: handleCenter.y,
  });
  const draggedTo = Number(await divider.getAttribute('aria-valuenow'));
  expect(draggedTo).toBeGreaterThan(0);
  console.log(`[ax33 wipe] touch drag moved the divider to ${draggedTo.toString()}%`);

  // --- §3.7 step 5: the swipe invariant, live. A horizontal then a vertical
  // real-touch drag across the card BODY (its title line, not the handle)
  // resolves nothing: the card count is unchanged, the same card's Undo Edit
  // is still present, and no page error fired. M3's mutation proves this
  // drag is capable of resolving the card when a touch handler exists.
  const cardTitle = milestone.getByText(/^Turn 2 ·/u);
  await cardTitle.scrollIntoViewIfNeeded();
  const titleBox = await cardTitle.boundingBox();
  expect(titleBox).not.toBeNull();
  if (!titleBox) throw new Error('Deferred card title has no layout box.');
  const titleCenter = {
    x: titleBox.x + titleBox.width / 2,
    y: titleBox.y + titleBox.height / 2,
  };
  await touchDrag(page, titleCenter, {
    x: titleCenter.x + 140,
    y: titleCenter.y,
  });
  await touchDrag(page, titleCenter, {
    x: titleCenter.x,
    y: Math.max(80, titleCenter.y - 120),
  });
  // `ol > li` counts the deferred CARDS; a bare listitem role would also
  // match the diff viewer's parameter-delta chips.
  await expect(milestone.locator('ol > li')).toHaveCount(1);
  await expect(milestone.getByRole('button', { name: /^Undo Edit Turn \d+ · /u })).toHaveCount(1);
  await expect(milestone.getByTestId('agent-run-milestone-block-reason')).toHaveText(
    agentDeferredMilestoneWaitingSentenceV1(1),
  );
  browserErrors.assertClean();

  // --- §3.7 step 6: a TAP keeps — the deliberate labelled press, and only
  // it, resolves the card.
  const keepEdit = milestone.getByRole('button', { name: /^Keep Edit Turn \d+ · /u });
  await keepEdit.scrollIntoViewIfNeeded();
  await keepEdit.tap();
  await expect(
    page.getByRole('heading', { name: 'Milestone Review — Deferred Edits' }),
  ).toHaveCount(0);
  browserErrors.assertClean();
});

/**
 * CR1 §10.4 arm B — the phone peek contract, at the same 375 x 812 coarse
 * pointer as the provider proof above.
 *
 * The point of peek is that the thing under review is the photo, so the
 * ordinary full-height modal sheet has to become a non-modal strip: the sheet
 * changes mode, the whole review column leaves the accessibility tree and the
 * tab order, and focus lands on the portalled peek host — never on Approve,
 * because a key still finishing its press to dismiss the on-screen keyboard
 * must not be able to resolve consent. `Back to Review` is the exit that
 * preserves the proposal.
 *
 * The provider modal assertions and the 44 px sweeps in the case above are a
 * different route and are untouched.
 */
test('keeps the canvas reachable in phone peek', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openAgentRunOnCompactFixture(page, 'compact-raster');
  const canvas = page.locator('#canvas-workspace');
  const modalSheet = page.locator('[data-agent-workspace-sheet="open"]');
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');

  // Quiet ground, before the turn saturates the main thread: an ordinary
  // review is still the full-height modal sheet over an unclaimed canvas.
  await expect(modalSheet).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveAttribute(
    'aria-modal',
    'true',
  );
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  const before = await editorHistoryState(page);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  const primary = primaryAgentAction(workspace);
  await expect(primary).toBeEnabled();
  await primary.click();

  // --- entry. The sheet's own mode attribute is the signal that AppShell
  // committed the peek snapshot; the strip's status is the signal that the
  // Canvas then admitted the frame. Both are polled, nothing is slept on.
  await expect(peekSheet).toHaveCount(1);
  await expect(modalSheet).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  const strip = page.locator('[data-agent-canvas-reply-controls="true"]');
  await expect(strip).toHaveAttribute(
    'data-agent-canvas-reply-status',
    'showing',
  );
  await expect(canvas).toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );

  // --- the review column is inert and out of the accessibility tree, and the
  // peek host is its SIBLING (a control portalled inside an inert subtree
  // would be a focus trap with no way out).
  const peekHost = page.locator('[data-agent-canvas-reply-peek-host="true"]');
  await expect(peekHost).toHaveCount(1);
  expect(
    await page.evaluate(() => {
      const host = document.querySelector(
        '[data-agent-canvas-reply-peek-host="true"]',
      );
      const column = document.querySelector(
        '[data-agent-workspace-column="sheet"]',
      );
      const sheet = document.querySelector(
        '[data-agent-workspace-sheet="peek"]',
      );
      const controls = document.querySelector(
        '[data-agent-canvas-reply-controls="true"]',
      );
      if (!host || !column || !sheet || !controls)
        throw new Error('Peek topology is not mounted.');
      return {
        columnAriaHidden: column.getAttribute('aria-hidden'),
        columnInert: column.hasAttribute('inert'),
        controlsInsideHost: host.contains(controls),
        hostInsideReviewColumn: column.contains(host),
        hostParentIsSheetRoot: host.parentElement === sheet,
        hostSiblingOfReviewColumn: host.parentElement === column.parentElement,
      };
    }),
  ).toEqual({
    columnAriaHidden: 'true',
    columnInert: true,
    controlsInsideHost: true,
    hostInsideReviewColumn: false,
    hostParentIsSheetRoot: true,
    hostSiblingOfReviewColumn: true,
  });
  // Ledger and Close belong to the review column, so they leave the tree with
  // it; the peek host's own region takes their place.
  await expect(
    page.getByRole('button', { exact: true, name: 'Ledger' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Close the Agent workspace' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('region', {
      exact: true,
      name: AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY,
    }),
  ).toHaveCount(1);

  // --- focus is on the host region, never on the consent control.
  const approve = strip.locator('[data-agent-canvas-reply-primary="true"]');
  const back = strip.locator('[data-agent-canvas-reply-back="true"]');
  await expect(peekHost).toBeFocused();
  await expect(approve).not.toBeFocused();
  await expect(approve).toHaveText(AGENT_CANVAS_REPLY_APPROVE_COPY);
  await expect(back).toHaveText(AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY);

  // --- both strip controls hold the 44 px house floor, measured against the
  // clipping ancestors rather than by `getBoundingClientRect` alone.
  for (const [label, control] of [
    [AGENT_CANVAS_REPLY_APPROVE_COPY, approve],
    [AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY, back],
  ] as const) {
    const box = await visibleBox(control);
    expect(
      box.height,
      `peek strip: "${label}" measures ${box.width.toFixed(1)}x${box.height.toFixed(1)} — under the 44px house floor`,
    ).toBeGreaterThanOrEqual(43.5);
  }

  // --- §4.3's compact-height probe. The strip has no fixed height; at
  // 390 x 420 it may wrap, but no control may vanish or clip.
  await page.setViewportSize({ height: 420, width: 390 });
  await expect(peekSheet).toHaveCount(1);
  await expect(
    strip.locator('[data-agent-canvas-reply-trigger="true"]'),
  ).toBeVisible();
  for (const [label, control] of [
    [AGENT_CANVAS_REPLY_APPROVE_COPY, approve],
    [AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY, back],
  ] as const) {
    await expect(control).toBeVisible();
    const box = await visibleBox(control);
    expect(
      box.height,
      `390x420 peek strip: "${label}" measures ${box.width.toFixed(1)}x${box.height.toFixed(1)}`,
    ).toBeGreaterThanOrEqual(43.5);
  }
  await page.setViewportSize({ height: 812, width: 375 });
  await expect(peekSheet).toHaveCount(1);

  // The proposal identity survives the whole excursion. It is read by
  // attribute, not by role: the card publishing it is inert and aria-hidden
  // for as long as peek owns the sheet.
  const pendingProposal = page.locator('[data-agent-proposal-action-id]');
  await expect(pendingProposal).toHaveCount(1);
  const pendingActionId = await pendingProposal.getAttribute(
    'data-agent-proposal-action-id',
  );
  expect(pendingActionId).toBeTruthy();

  // --- exit. `Back to Review` restores the modal review; it never approves,
  // rejects, stops, closes, or undoes.
  await back.tap();
  await expect(modalSheet).toBeVisible();
  await expect(peekSheet).toHaveCount(0);
  await expect(canvas).not.toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );
  await expect(
    page.getByRole('button', { exact: true, name: 'Ledger' }),
  ).toHaveCount(1);
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(
    conversation.locator(
      `button[data-agent-proposal-action-id="${pendingActionId ?? ''}"]`,
    ),
  ).toHaveCount(1);
  expect(await editorHistoryState(page)).toEqual(before);
  browserErrors.assertClean();
});

/**
 * CR3 — the handle at 375 × 812, with real touch emulation.
 *
 * The two things this has to prove are the two that a desktop run cannot: the
 * rail is actually reachable over a NON-modal peek strip (with a live focus
 * trap and a backdrop it could not be dragged at all), and the release gesture
 * has a labelled `type="button"` twin that carries the value — the AX33 § 3.5
 * narrowing's own requirement.
 */
test('keeps the proposal strength handle operable at 375 by 812', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openAgentRunOnCompactFixture(page, 'compact-raster');
  const canvas = page.locator('#canvas-workspace');
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  // The 8:5 fixture opens fit to the window, and at 375 x 812 that leaves the
  // VISIBLE document about 164 px tall inside a 323 x 672 canvas box. The rail
  // hugs the visible document's right edge and takes a 16 px gap at each end,
  // so the usable band is ~132 px — under the 160 px floor at which § 4 says
  // the handle must refuse rather than cover the image with a cramped control.
  // That withdrawal is correct behaviour, not the subject here, so zoom to
  // 100% first through the editor's own Actual Size action: someone about to
  // finish an edit with their hand is looking at the pixels.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().actualSize();
  });
  const before = await editorHistoryState(page);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await primaryAgentAction(workspace).click();

  // Peek is non-modal, or the rail is undraggable by construction.
  await expect(peekSheet).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  await expect(canvas).toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );

  const rail = page.locator('[data-agent-proposal-strength-rail="true"]');
  await expect(rail).toHaveCount(1);
  const thumb = page.getByRole('slider', { name: 'Proposal strength' });
  await expect(thumb).toBeVisible();

  // Targets: the rail lane, the strip's value-carrying primary, and the fixed
  // `Back to Review` twin are each at least 44 px in their gesture axis.
  const lane = rail.locator('[style*="touch-action"]').first();
  const laneBox = await lane.boundingBox();
  expect(laneBox, 'the rail has a measured band').not.toBeNull();
  expect(laneBox!.width).toBeGreaterThanOrEqual(44);
  expect(laneBox!.height).toBeGreaterThanOrEqual(160);

  const apply = page.getByRole('button', { name: /^Apply \d/ });
  await expect(apply).toBeVisible();
  const applyBox = await apply.boundingBox();
  expect(applyBox!.height).toBeGreaterThanOrEqual(44);
  const back = page.getByRole('button', {
    name: AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  });
  const backBox = await back.boundingBox();
  expect(backBox!.height).toBeGreaterThanOrEqual(44);

  // The strip's primary carries the exact value it would apply BEFORE the tap,
  // so nobody presses it blind. Read here, while the value is still only
  // displayed and nothing has been applied.
  await expect(apply).toHaveAccessibleName(/^Apply \d/);

  // A real captured touch on the rail: the canvas follows, the document does
  // not. The tap is deliberately a quarter down the band rather than at its
  // centre — the centre IS the proposed 100%, and a tap there would resolve
  // into the unchanged approval path instead of moving the value.
  await page.touchscreen.tap(
    laneBox!.x + laneBox!.width / 2,
    laneBox!.y + laneBox!.height / 4,
  );
  // CR3d / ADR 0069 — a tap is a captured release, and this seat is the one the
  // ADR covers: a keyless proposal review with no plan step behind it. So the
  // tap APPLIES, where until 2026-09-03 it was answered with the
  // authority-pending sentence. One tap, one edit: one revision and one undo
  // entry, and no second handle left over the canvas to spend again.
  await expect
    .poll(async () => (await editorHistoryState(page)).revision)
    .toBe((before.revision ?? 0) + 1);
  const afterTap = await editorHistoryState(page);
  expect(afterTap.undo).toBe(before.undo + 1);
  await expect(
    page.getByText(AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY),
  ).toHaveCount(0);
  await expect(page.locator('[data-agent-proposal-strength-rail="true"]')).toHaveCount(0);

  // …and nothing has overflowed the viewport.
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});

/* ── CR6 Cut A — Look with real touch ────────────────────────────────────────
 *
 * ## Status: RUN, and it found three defects (2026-09-04)
 * Written unrun by the authoring lane and first executed by the e2e lane under
 * `npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run`.
 * All three failures were the product, not the scenario:
 *
 *  1. a tap leaves a phantom mouse cursor, and pressing Look renders the
 *     findings under it, so `pointerenter` auditioned a finding nobody chose;
 *  2. one tap is one gesture the browser spends as focus-then-click, and with
 *     the staged correction resolving in the 5 ms between them, the FIRST tap
 *     on a finding committed the edit;
 *  3. the audition puts the canvas in CR1's peek, peek inerts the review
 *     column, the browser blurs the row the tap focused, and this region's
 *     focus-within boundary revoked the audition — a 110 ms flash and nothing
 *     else.
 *
 * ## What only real touch can prove
 * That the tap PAIR is real: touch never synthesises hover, so a first tap can
 * only audition and a second tap on the same still-current finding is the one
 * explicit request. A jsdom test cannot express `pointerType` at all (its
 * synthetic pointer events carry neither `pointerType` nor `buttons`), and it
 * holds `activeFindingId` still between a focus and a click, which is exactly
 * where defects 1 and 2 lived. It also proves that the canvas pins are
 * REACHABLE at all on a phone, which needs CR1's peek to have dropped
 * `aria-modal` and the backdrop in the same render — and which is not a nicety
 * here but the only finding surface a phone has once peek is on, because peek
 * inerts the review column the rows live in.
 */
async function openLookEligibleTouchEditor(page: Page): Promise<Locator> {
  await openFreshEditor(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  const canvas = page.locator('#canvas-workspace');
  await expect(canvas).toBeVisible();
  // One opaque, flat 96 x 96 PNG: exactly one raster layer, nine tiles of
  // 1,024 opaque samples each, clipped highlights and zero tone spread
  // everywhere. See the fixture note in `agent-run.browser.spec.ts`.
  const dataTransfer = await page.evaluateHandle(async () => {
    const transfer = new DataTransfer();
    const source = document.createElement('canvas');
    source.width = 96;
    source.height = 96;
    const context = source.getContext('2d');
    if (!context) throw new Error('No 2D context for the Look fixture.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 96, 96);
    const blob = await new Promise<Blob | null>((resolve) => {
      source.toBlob((result) => resolve(result), 'image/png');
    });
    if (!blob) throw new Error('The Look fixture PNG did not encode.');
    transfer.items.add(new File([blob], 'cr6-look-touch.png', { type: 'image/png' }));
    return transfer;
  });
  await canvas.dispatchEvent('dragover', { dataTransfer });
  await canvas.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await expect
    .poll(async () => page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      return editor.useEditorStore.getState().document?.layers.length ?? 0;
    }))
    .toBe(1);
  const workspace = await openLegacyAgentRunWorkspace(page);
  return workspace;
}

/** One real single-finger tap through CDP's input domain, in CSS pixels. */
async function touchTap(page: Page, target: Locator): Promise<void> {
  /*
   * Scrolled into view, never HOVERED. A raw press at a `boundingBox()`
   * neither scrolls nor complains, so the box has to be brought on screen
   * first — but `hover()` does it by moving the mouse, and a phone has no
   * mouse. On a Look finding that mouse move IS an audition
   * (`transientCanvasMarkHoverAuditionsV1` admits `pointerType: 'mouse'`), so
   * hovering here auditioned the row before the tap the scenario was about,
   * dropped the sheet to peek, and then timed out reaching for a row that the
   * peek had made inert. `scrollIntoViewIfNeeded` waits for the same
   * attached-and-stable box and delivers no pointer event at all.
   */
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('The tap target has no box.');
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    touchPoints: [{ x: point.x, y: point.y }],
    type: 'touchStart',
  });
  await session.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
  await session.detach();
}

test('Look on a phone: the first tap auditions, and only a second tap on the same finding applies it', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openLookEligibleTouchEditor(page);
  const canvas = page.locator('#canvas-workspace');
  await chooseLocalPlanner(workspace);

  const door = workspace.getByTestId('agent-look-door');
  await expect(door).toBeVisible();
  const doorBox = await door.boundingBox();
  expect(doorBox).not.toBeNull();
  expect(doorBox!.height).toBeGreaterThanOrEqual(44);
  await touchTap(page, door);

  const region = workspace.locator('[data-agent-look-region="true"]');
  await expect(region).toBeVisible();
  const rows = region.locator('[data-agent-look-finding-id]');
  await expect.poll(async () => rows.count()).toBe(2);
  const before = await editorHistoryState(page);

  // --- the first tap. It auditions and stops.
  const strip = page.locator('[data-agent-canvas-reply-controls="true"]');
  await touchTap(page, rows.first());
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');
  expect(await editorHistoryState(page)).toEqual(before);

  // --- peek: the sheet is non-modal, so the canvas and its pins are reachable
  // rather than sitting behind a backdrop inside a focus trap.
  await expect(page.locator('[data-agent-workspace-sheet="peek"]')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  const pins = canvas.locator('[data-transient-canvas-marks="true"] [data-transient-canvas-mark-id]');
  await expect.poll(async () => pins.count()).toBe(2);
  for (const pin of await pins.all()) {
    const box = await pin.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round(box!.width)).toBeGreaterThanOrEqual(44);
    expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44);
  }
  /*
   * The audition SURVIVES the peek, rather than flashing on and off: entering
   * peek makes the review column inert, which blurs the row the tap focused,
   * and the region's focus-within boundary is one plausible clear away from
   * taking the speculative frame back down with it. Asserted after the peek
   * assertions above have already had to be true, so this is persistence and
   * not the same first sample again.
   */
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');
  await expect(strip).toHaveAttribute('data-agent-canvas-reply-status', 'showing');

  /*
   * --- from here the finding rows are behind the peek: the review column is
   * `inert` and `aria-hidden` while the canvas holds the frame (CR1's peek —
   * `keeps the canvas reachable in phone peek` above pins that topology), so
   * the pins ARE the phone's finding surface, which is the reachability claim
   * this scenario exists to make. Both findings measure the same upper-left
   * cell on this flat fixture, so before CR6b's fan (north-star §11.28) their
   * two 44 px pins drew at exactly ONE point and only the later-painted one
   * could be touched — here, in peek, with the rows inert, that left the
   * covered finding with no target at all. They must now be two whole targets
   * apart, and the second-ranked one is the one this scenario reaches.
   *
   * A tap on a DIFFERENT finding is that finding's FIRST tap, not the second
   * tap of the pair: it switches the audition and applies nothing.
   */
  const centres = await pins.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }),
  );
  expect(centres).toHaveLength(2);
  expect(Math.hypot(centres[0]!.x - centres[1]!.x, centres[0]!.y - centres[1]!.y))
    .toBeGreaterThanOrEqual(44);

  const second = pins.nth(1);
  await touchTap(page, second);
  await expect(second).toHaveAttribute('data-transient-canvas-mark-active', 'true');
  await expect(pins.first()).toHaveAttribute('data-transient-canvas-mark-active', 'false');
  // Quiet ground before the second tap: the switched audition is staged and on
  // the canvas. Until it is, a tap could only ever be another first tap.
  await expect(strip).toContainText('Local tone spread');
  await expect(strip).toHaveAttribute('data-agent-canvas-reply-status', 'showing');
  expect(await editorHistoryState(page)).toEqual(before);

  // --- a real drag that STARTS on a pin resolves nothing at all (AX33 § 3.5,
  // ADR 0072 decision 5): no commit, and no layer move either, because the pin
  // stops the pointer from reaching the tool under it.
  const pinBox = await second.boundingBox();
  expect(pinBox).not.toBeNull();
  await touchDrag(
    page,
    { x: pinBox!.x + pinBox!.width / 2, y: pinBox!.y + pinBox!.height / 2 },
    { x: pinBox!.x + pinBox!.width / 2 + 120, y: pinBox!.y + pinBox!.height / 2 },
  );
  expect(await editorHistoryState(page)).toEqual(before);
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');

  // --- the second tap on the SAME still-current finding. One edit, one step.
  await touchTap(page, second);
  await expect.poll(async () => (await editorHistoryState(page)).undo).toBe(before.undo + 1);
  const after = await editorHistoryState(page);
  expect(after.revision).toBe((before.revision ?? 0) + 1);
  expect(after.redo).toBe(0);
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});

test('the Look door stays on the first screen at 390 by 420, and Cancel hands focus back', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ height: 420, width: 390 });
  const workspace = await openLookEligibleTouchEditor(page);
  await chooseLocalPlanner(workspace);

  /*
   * The short-height canary. cr4 Half A's 245 px posture control pushed the
   * goal field under the fold here and broke the landed first-screen pin, so
   * this asserts the same guarantee for CR6's control: the goal and the
   * current next action are both still on the first screen, and the workspace
   * has not scrolled itself away to reveal the Look button.
   */
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  const primary = primaryAgentAction(workspace);
  await expect(goal).toBeVisible();
  await expect(primary).toBeVisible();
  const scrollTop = await workspace.evaluate((node) => node.scrollTop);
  expect(scrollTop).toBe(0);
  const goalBox = await goal.boundingBox();
  const primaryBox = await primary.boundingBox();
  expect(goalBox).not.toBeNull();
  expect(primaryBox).not.toBeNull();
  expect(primaryBox!.y + primaryBox!.height).toBeLessThanOrEqual(420);

  const door = workspace.getByTestId('agent-look-door');
  await expect(door).toBeVisible();
  await touchTap(page, door);
  const region = workspace.locator('[data-agent-look-region="true"]');
  await expect(region).toBeVisible();

  // Cancel dismisses Look entirely and hands focus back to the button that
  // opened it, so a keyboard or switch user is not stranded at the document.
  await touchTap(page, region.locator('[data-agent-look-cancel="true"]'));
  await expect(region).toHaveCount(0);
  await expect(workspace.getByTestId('agent-look-door')).toBeFocused();
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});

/* ---------------------------------------------------------------------------
 * CR7 / ADR 0073 — Circle It on a phone
 * ------------------------------------------------------------------------- */

/**
 * Stages a reviewed region without making it the subject.
 *
 * The desktop scenario in `agent-run.browser.spec.ts` owns the real pointer
 * path — Marquee tool, drag, `selection.active` — and proves that the region a
 * person draws is the one the composite masks with. What this file owns is the
 * phone form: peek, the inert review column, the 44 px labelled press, and the
 * fact that no gesture resolves the composite. So the region and the target
 * layer are set through the store here, deliberately, rather than re-proving a
 * drag at 375 px where the sheet covers the canvas.
 */
async function stageReviewedRegion(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const selectionModule = await import('/src/model/Selection.ts');
    const state = editor.useEditorStore.getState();
    const document = state.document;
    if (!document) throw new Error('No document is open.');
    const active = document.layers.find((layer) => layer.id === document.activeLayerId);
    const raster = active?.type === 'raster'
      ? active
      : document.layers.find((layer) => layer.type === 'raster');
    if (!raster) throw new Error('The document has no active raster layer.');
    state.setActiveLayer(raster.id);
    const data = new Float32Array(document.width * document.height);
    for (let y = Math.floor(document.height * 0.3); y < Math.floor(document.height * 0.6); y += 1) {
      for (let x = Math.floor(document.width * 0.3); x < Math.floor(document.width * 0.6); x += 1) {
        data[y * document.width + x] = 1;
      }
    }
    editor.useEditorStore.getState().setSelectionDirect(
      selectionModule.createSelectionFromMask(document.width, document.height, data),
      'Stage reviewed region',
    );
  });
}

test('Circle It on a phone: the review takes the non-modal peek, and only the labelled press commits', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openAgentRunOnTouchRasterFixture(page);
  const canvas = page.locator('#canvas-workspace');
  const modalSheet = page.locator('[data-agent-workspace-sheet="open"]');
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  await expect(modalSheet).toBeVisible();
  await stageReviewedRegion(page);
  const before = await editorHistoryState(page);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Add an exposure adjustment with exposure 0.4.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  const primary = primaryAgentAction(workspace);
  await expect(primary).toBeEnabled();
  await primary.click();

  // The exposure intent measures before it proposes, so the planner's own
  // bounded read takes the ordinary review first.
  const approveRead = workspace
    .getByRole('region', { exact: true, name: 'Agent Run Conversation' })
    .getByRole('button', { name: 'Approve' });
  await expect(approveRead).toBeVisible();
  await touchTap(page, approveRead);

  const strip = page.getByTestId('circle-it-review-strip');
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute('data-circle-it-preview', 'exact');

  // --- peek, in the strict sense: no dialog, no backdrop, canvas reachable.
  await expect(peekSheet).toHaveCount(1);
  await expect(modalSheet).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-transient-document-preview-active', 'true');

  // --- the strip renders into the peek host, which is a SIBLING of the
  // review column, never a descendant: a control inside content that peek
  // marks `inert` would be a focus trap with no way out.
  expect(
    await page.evaluate(() => {
      const host = document.querySelector('[data-agent-canvas-reply-peek-host="true"]');
      const column = document.querySelector('[data-agent-workspace-column="sheet"]');
      const controls = document.querySelector('[data-testid="circle-it-review-strip"]');
      if (!host || !column || !controls) throw new Error('Circle It peek topology is not mounted.');
      return {
        columnInert: column.hasAttribute('inert'),
        controlsInsideHost: host.contains(controls),
        controlsInsideReviewColumn: column.contains(controls),
        hostSiblingOfReviewColumn: host.parentElement === column.parentElement,
      };
    }),
  ).toEqual({
    columnInert: true,
    controlsInsideHost: true,
    controlsInsideReviewColumn: false,
    hostSiblingOfReviewColumn: true,
  });

  // --- every control is a labelled 44 px button, measured against its
  // clipping ancestors rather than by its own rectangle alone.
  for (const action of ['apply', 'back-to-review', 'cancel'] as const) {
    const control = strip.locator(`[data-circle-it-action="${action}"]`);
    await expect(control).toBeVisible();
    const box = await visibleBox(control);
    expect(box.height, action).toBeGreaterThanOrEqual(44);
    expect(box.width, action).toBeGreaterThan(0);
  }

  // --- AX33 § 3.5, behaviourally: a touch on the canvas is a gesture, and a
  // gesture resolves nothing. The composite this strip approves is three
  // native commands; "the tap that ended somewhere accepted it" is the one
  // shortcut it cannot afford.
  const canvasBox = await canvas.boundingBox();
  if (!canvasBox) throw new Error('The canvas has no box.');
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    touchPoints: [{ x: canvasBox.x + canvasBox.width / 2, y: canvasBox.y + canvasBox.height / 3 }],
    type: 'touchStart',
  });
  await session.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
  await session.detach();
  expect(await editorHistoryState(page)).toMatchObject({
    revision: before.revision,
    undo: before.undo,
  });
  await expect(strip).toBeVisible();

  // --- the one labelled press, and the three History steps it costs.
  await touchTap(page, strip.locator('[data-circle-it-action="apply"]'));
  await expect.poll(async () => (await editorHistoryState(page)).undo).toBe(before.undo + 3);
  // The review is over and the sheet is an ordinary review again — focus is
  // not left on a control that no longer exists.
  await expect(strip).toHaveCount(0);
  await expect(peekSheet).toHaveCount(0);
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});

/*
 * CR6c / north-star § 11.32 — the post-edit marks, on a phone that can reach them.
 *
 * CR6b published the change hotspots and then measured, in Chromium on
 * 2026-09-04, that a phone could do nothing at all with them: after a keyless
 * commit at 375 x 812 the sheet was `aria-modal="true"` again and covered the
 * photograph (sheet 323 x 812 over a canvas of 323 x 672), so AppShell's
 * `isolateAgentWorkspaceModalBackground` had marked all eight sibling branches
 * `inert`. Every pin sat in an inert subtree, `elementFromPoint` at a pin's own
 * centre returned a control inside the sheet, and the only exit was Close —
 * which retires the marks with the workspace. That isolation is CORRECT; what
 * was missing was an owner that asks for the non-modal strip.
 *
 * This scenario is the positive form of the three `aria-modal` / `inert` /
 * `elementFromPoint` assertions that stood here before it. The seat is CR1's
 * peek substrate with a third owner kind (§ 11.22 made that a table row), its
 * strip primary is `Keep` — the post-commit verdict, wired to the SAME
 * retirement the next commit, Stop, Clear and Close already use — and its third
 * control opens the shipped human-only reading for the pin in hand.
 *
 * A hotspot still explains and does nothing else, so History is sampled after
 * the commit and asserted unchanged through the reading and through Keep.
 */

/**
 * How long the shipped human-only Pixel Provenance reading may take to appear.
 *
 * `inspectPixelProvenance` is a synchronous walk of up to 64 compositor stages
 * and the spatial ones re-render the whole document. Desktop provenance keeps
 * its full-size layered fixture and its independently measured budget. This
 * phone interaction case imports the guarded 384 × 240 raster above instead:
 * it still exercises the same inspector route twice, but its binary alpha edge
 * and opaque gradient center are verified before Agent Run opens. The wait
 * remains on the dialog itself rather than a guessed delay.
 */
const PIXEL_PROVENANCE_READING_TIMEOUT_MS = 45_000;
// The labelled press publishes the ring as a selection through the reviewed
// mask path, which composites the whole 7-layer sample before it answers.
// Measured: 3.3 s inside a quiet three-worker gate, 8–11 s alone, 19–23 s
// with other suites on the machine (the fast gate's first run, 2026-09-17);
// the default 15 s poll sat inside that spread. Sized like the runner
// ceilings in docs/agents/e2e-discipline.md: from the numbers, with room.
const RING_PUBLISH_TIMEOUT_MS = 60_000;

/** The shipped dialog primitive's own close control (`dialogCloseMeta`). */
const PROVENANCE_CLOSE_LABEL = 'Close Pixel Provenance Inspector dialog';

test('post-edit change marks take the non-modal seat on a phone, and Keep settles them', async ({
  page,
}) => {
  // Two readings of the shipped provenance route, plus the run. The budget is
  // named rather than guessed; see the constant above.
  test.setTimeout(180_000);
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openAgentRunOnTouchRasterFixture(page);
  const canvas = page.locator('#canvas-workspace');
  const modalSheet = page.locator('[data-agent-workspace-sheet="open"]');
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  // Quiet ground: opening a document and the workspace marks nothing.
  await expect(canvas.locator('[data-transient-canvas-marks="true"]')).toHaveCount(0);
  await expect(modalSheet).toBeVisible();

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 60%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  const primary = primaryAgentAction(workspace);
  await expect(primary).toBeEnabled();
  await primary.click();

  // The keyless proposal shows on the canvas, which drops the sheet into CR1's
  // non-modal peek; its primary control is the Approve this run needs.
  const strip = page.locator('[data-agent-canvas-reply-controls="true"]');
  const approve = strip.locator('[data-agent-canvas-reply-primary="true"]');
  await expect(approve).toBeVisible();
  const before = await editorHistoryState(page);
  await touchTap(page, approve);
  await expect
    .poll(async () => (await editorHistoryState(page)).undo)
    .toBe(before.undo + 1);
  const committed = await editorHistoryState(page);

  // --- the marks describe the frame that just committed, and the seat takes
  // the strip from CR1's owner the moment the review it belonged to is gone.
  const host = canvas.locator('[data-transient-canvas-marks="true"]');
  await expect(host).toHaveAttribute('aria-label', 'Change hotspots');
  const pins = host.locator('[data-transient-canvas-mark-id]');
  await expect.poll(async () => pins.count()).toBeGreaterThan(0);
  expect(await pins.count()).toBeLessThanOrEqual(3);

  const marksStrip = page.locator('[data-agent-look-marks-strip="true"]');
  await expect(marksStrip).toBeVisible();
  await expect(marksStrip).toContainText(AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY);
  await expect(peekSheet).toHaveCount(1);
  await expect(modalSheet).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);

  // --- and the strip's two controls are labelled 44 px buttons, measured
  // against their clipping ancestors rather than by their own rectangles.
  const keep = marksStrip.getByRole('button', { name: AGENT_CANVAS_REPLY_VERB_KEEP_COPY });
  const read = marksStrip.getByRole('button', { name: AGENT_LOOK_MARKS_READ_COPY });
  for (const [name, control] of [['keep', keep], ['read', read]] as const) {
    await expect(control).toBeVisible();
    const box = await visibleBox(control);
    expect(box.height, name).toBeGreaterThanOrEqual(44);
    expect(box.width, name).toBeGreaterThan(0);
  }

  // --- what a tap can reach, asked of the DOM rather than assumed. This is the
  // exact evaluation CR6b's scenario ran to prove the marks were UNREACHABLE;
  // every value it returned has flipped, and the strip lives in the peek host,
  // a sibling of the review column rather than a descendant of it.
  const topology = await page.evaluate(() => {
    const sheet = document.querySelector('[data-agent-workspace-sheet="peek"]');
    const column = document.querySelector('[data-agent-workspace-column="sheet"]');
    const peekHost = document.querySelector('[data-agent-canvas-reply-peek-host="true"]');
    const controls = document.querySelector('[data-agent-look-marks-strip="true"]');
    const marks = [
      ...document.querySelectorAll<HTMLElement>('[data-transient-canvas-mark-id]'),
    ];
    if (!sheet || !column || !peekHost || !controls || marks.length === 0) {
      throw new Error('The phone marks topology is not mounted.');
    }
    const topmost = marks.filter((mark) => {
      const rect = mark.getBoundingClientRect();
      return (
        document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2,
        ) === mark
      );
    });
    return {
      everyPinInert: marks.some((mark) => mark.closest('[inert]') !== null),
      everyPinTakesFocus: marks.every((mark) => {
        mark.focus();
        return document.activeElement === mark;
      }),
      sheetIsModal: sheet.getAttribute('aria-modal'),
      // The id of a pin a finger can actually land on, so the tap below
      // addresses one rather than hoping the first is not under the strip.
      tappablePinId: topmost[0]?.getAttribute('data-transient-canvas-mark-id') ?? null,
      stripInsidePeekHost: peekHost.contains(controls),
      stripInsideReviewColumn: column.contains(controls),
    };
  });
  /*
    Every value CR6b measured has flipped, with one deliberate qualification.
    `tappablePinId` is a pin rather than "every pin": the strip is a real
    control occupying the bottom band of the viewport, so an anchor underneath
    it is occluded by something the person can see — which is exactly why the
    seat carries `Read this change` as well as the pins, and why cr6 § 4 item 8
    already says a pin may be absent while its finding stays reachable. What is
    unconditional is the part that was false before: no pin is inert, every pin
    takes focus, and the sheet is not a dialog.
  */
  expect({ ...topology, tappablePinId: topology.tappablePinId !== null }).toEqual({
    everyPinInert: false,
    everyPinTakesFocus: true,
    sheetIsModal: null,
    tappablePinId: true,
    stripInsidePeekHost: true,
    stripInsideReviewColumn: false,
  });

  // --- a tap on a pin opens the shipped human-only reading, and the reading
  // changes nothing. `touchTap` scrolls without hovering on purpose: a mouse
  // move over a mark is an audition on the pre-edit host and a phone has no
  // mouse.
  await touchTap(page, host.locator(`[data-transient-canvas-mark-id="${topology.tappablePinId ?? ''}"]`));
  const inspector = page.getByRole('dialog', { name: 'Pixel Provenance Inspector' });
  await expect(inspector).toBeVisible({ timeout: PIXEL_PROVENANCE_READING_TIMEOUT_MS });
  await expect(inspector.locator('[data-pixel-provenance-agent-step]'))
    .toContainText(/Agent step \d+ · checkpoint \d+/);
  expect(await editorHistoryState(page)).toEqual(committed);
  // Closed by its own labelled control rather than by a key: a phone has no
  // Escape, and the shipped dialog's dismissal is deliberately guarded.
  await touchTap(page, inspector.getByRole('button', { name: PROVENANCE_CLOSE_LABEL }));
  await expect(inspector).toHaveCount(0);

  // --- and the strip's own reading control reaches the same reading without
  // asking anyone to find a 44 px target on a photograph. It forwards the press
  // to the pin, which is the only route the reading has ever had; nothing is
  // bypassed, and it still changes nothing.
  await touchTap(page, read);
  await expect(inspector).toBeVisible({ timeout: PIXEL_PROVENANCE_READING_TIMEOUT_MS });
  await expect(inspector.locator('[data-pixel-provenance-agent-step]'))
    .toContainText(/Agent step \d+ · checkpoint \d+/);
  expect(await editorHistoryState(page)).toEqual(committed);
  await touchTap(page, inspector.getByRole('button', { name: PROVENANCE_CLOSE_LABEL }));
  await expect(inspector).toHaveCount(0);

  // --- Keep settles the seat. It is the post-commit verdict on an edit that
  // already landed, so it retires the annotation and touches nothing else: the
  // pins go, peek ends, the sheet is the ordinary review again, focus is not
  // stranded on `<body>`, and History is exactly where the commit left it.
  await touchTap(page, keep);
  await expect(host).toHaveCount(0);
  await expect(marksStrip).toHaveCount(0);
  await expect(peekSheet).toHaveCount(0);
  await expect(modalSheet).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => {
      const active = document.activeElement;
      if (!active || active === document.body) return 'body';
      return active.closest('[data-agent-workspace-sheet]') === null ? 'outside' : 'inside-sheet';
    }))
    .toBe('inside-sheet');
  expect(await editorHistoryState(page)).toEqual(committed);
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});


/* ── CR8a-feed — the reading, on a phone ─────────────────────────────────────
 *
 * The desktop arm proves the measurement; this proves it is legible where the
 * review column is not. At 375 x 812 a pending plan drops CR1's sheet to peek,
 * which takes the whole review column out of the tree — so if the readings
 * lived anywhere but inside the chip host, a phone would show pixels that clip
 * and say nothing about them.
 *
 * The fixture is the flat `#f0f0f0` raster the desktop arm explains: bright
 * enough that a subtle brighten clips every pixel, dark enough that the
 * committed document clips none, so the finding does not depend on the content
 * of a photograph.
 */
async function openCriticFixtureTouchEditor(page: Page): Promise<Locator> {
  await openFreshEditor(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  const canvas = page.locator('#canvas-workspace');
  await expect(canvas).toBeVisible();
  const dataTransfer = await page.evaluateHandle(async () => {
    const transfer = new DataTransfer();
    const source = document.createElement('canvas');
    source.width = 96;
    source.height = 96;
    const context = source.getContext('2d');
    if (!context) throw new Error('No 2D context for the critic fixture.');
    context.fillStyle = '#f0f0f0';
    context.fillRect(0, 0, 96, 96);
    const blob = await new Promise<Blob | null>((resolve) => {
      source.toBlob((result) => resolve(result), 'image/png');
    });
    if (!blob) throw new Error('The critic fixture PNG did not encode.');
    transfer.items.add(new File([blob], 'cr8a-feed-touch.png', { type: 'image/png' }));
    return transfer;
  });
  await canvas.dispatchEvent('dragover', { dataTransfer });
  await canvas.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await expect
    .poll(async () => page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      return editor.useEditorStore.getState().document?.layers.length ?? 0;
    }))
    .toBe(1);
  const workspace = await openLegacyAgentRunWorkspace(page);
  return workspace;
}

test('reads the critics\u2019 measurement in phone peek at 375 by 812', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openCriticFixtureTouchEditor(page);
  const canvas = page.locator('#canvas-workspace');
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  const before = await editorHistoryState(page);

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Make it a little brighter.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await primaryAgentAction(workspace).click();

  // Peek, and genuinely non-modal: the photograph the reading is about is the
  // thing on screen.
  await expect(peekSheet).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  await expect(canvas).toHaveAttribute(
    'data-transient-document-preview-active',
    'true',
  );

  const suggestions = page.getByRole('region', {
    name: AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  });
  await expect(suggestions).toHaveCount(1);
  await expect(suggestions).toBeVisible();
  const printer = CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'];
  const clipping = suggestions.locator(
    '[data-critic-code="highlight-clipping-introduced"]',
  );
  await expect(clipping).toHaveCount(1);
  await expect(clipping).toContainText(printer.label);
  await expect(clipping).toContainText(printer.stance);
  await expect(clipping).toContainText(/\d+\.\d%/u);

  // A reading is copy on a phone too: no control, no gesture, nothing applied.
  await expect(suggestions.getByRole('button')).toHaveCount(0);
  await assertNoViewportOverflow(page);
  expect(await editorHistoryState(page)).toEqual(before);
  browserErrors.assertClean();
});

/* ── CR6c — the two Circle It gaps cr7c handed up (north-star § 11.39) ───────
 *
 * Cut 2 shipped the ring's mode, gesture, staging rule and copy with no visible
 * way to choose them, and with no phone form at all. The two scenarios below
 * are one each. They deliberately sit at opposite widths: the tool option is an
 * editor control and belongs beside the canvas it draws on, and the phone form
 * is only a question at the width where the sheet covers that canvas.
 */

/** Draws a ring on the canvas with real mouse input, gated on quiet ground. */
async function drawRingWithMouse(page: Page, canvas: Locator): Promise<void> {
  // `hover()` first, for the reason the playbook's first proven trap gives: a
  // raw `mouse.down()` at a `boundingBox()` neither scrolls nor complains, so
  // it presses empty viewport and the scenario fails with no locator error.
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

/** Document identity and History depth — the "nothing was published" witness. */
async function circleItFacts(page: Page): Promise<{
  hasSelection: boolean;
  undo: number;
  undoTop: string | null;
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const undo = state.history.undoStack;
    return {
      hasSelection: state.document?.selection?.bounds != null,
      undo: undo.length,
      undoTop: undo.length > 0 ? (undo[undo.length - 1]?.label ?? null) : null,
    };
  });
}

test.describe('the Circle Region tool option', () => {
  // Desktop, and no touch: this is the editor's own Lasso options bar, which is
  // where a person choosing a selection mode actually is. The file's 375 px
  // touch context is the wrong question for it.
  test.use({ hasTouch: false, isMobile: false, viewport: { height: 1000, width: 1440 } });

  /**
   * cr7 § 3.4 asked for "a visible Lasso option named `Circle Region`" and
   * cr7c could not build it: `LassoMode` and its exhaustive tables sit in five
   * files outside Cut 2's ownership, so the ring shipped armed only by the
   * Agent Run composer's settled noun. This is the option, end to end — chosen
   * from the options bar, drawn with a real pointer, staged rather than
   * published, and accepted by the one labelled press the ring has ever had.
   */
  test('arms the ring from the Lasso options bar, and pointer-up still only stages it', async ({
    page,
  }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().setExperienceMode('pro');
      // Which control selects a TOOL is the toolbar's contract, not this
      // option's; what this scenario owns is the mode toggle beside it.
      editor.useEditorStore.getState().setActiveTool('lasso');
    });
    const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
    if (await restore.isVisible()) await restore.getByRole('button', { name: 'Discard' }).click();

    // A radio inside the options bar's `Lasso mode` group — the same shape
    // `Free` and `Poly` have always had, which is the point: the ring is a
    // Lasso mode, not a separate tool.
    const circleRegion = page.getByRole('radio', { name: 'Circle Region lasso mode' });
    await expect(circleRegion).toBeVisible();
    await settleRender(page);
    const before = await circleItFacts(page);
    expect(before.hasSelection).toBe(false);

    // --- a freehand ring first, to show the option is what changes the
    // behaviour rather than the gesture. This drag publishes a selection.
    await drawRingWithMouse(page, mainCanvas(page));
    await expect.poll(async () => (await circleItFacts(page)).hasSelection, { timeout: RING_PUBLISH_TIMEOUT_MS }).toBe(true);
    const freehand = await circleItFacts(page);
    expect(freehand.undo).toBe(before.undo + 1);
    expect(freehand.undoTop).toBe('Lasso select');
    await expect(page.getByTestId('circle-it-candidate-host')).toHaveCount(0);

    // --- the same gesture with the option chosen stages instead of publishing.
    await circleRegion.click();
    await settleRender(page);
    const armed = await circleItFacts(page);
    await drawRingWithMouse(page, mainCanvas(page));

    const host = page.getByTestId('circle-it-candidate-host');
    await expect(host).toBeVisible();
    const staged = await circleItFacts(page);
    expect(staged.undo, 'pointer-up added a History entry').toBe(armed.undo);
    expect(staged.undoTop, 'pointer-up published a selection').toBe(armed.undoTop);

    // --- and the ring's one acceptance is unchanged: a labelled press, on the
    // review the canvas mounts for itself, with no model result required.
    const accept = host.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL });
    await expect(accept).toBeVisible();
    await accept.click();
    await expect.poll(async () => (await circleItFacts(page)).undo).toBe(armed.undo + 1);
    expect((await circleItFacts(page)).undoTop).toBe(CIRCLE_IT_RING_LABEL);
    await expect(host).toHaveCount(0);
    browserErrors.assertClean();
  });
});

/**
 * CR6c — the ring's phone form (north-star § 11.39).
 *
 * cr7c measured the gap here and recorded it rather than papering over it: at
 * 375 x 812 the Agent Run sheet is a full-height modal over the canvas —
 * `canvas.hover()` times out naming the goal textarea as the intercepting
 * element — and dismissing the sheet to reach the canvas unmounts
 * `GoalComposer`, whose cleanup aborts the request and so disarms the ring.
 * cr7 § 4 assumed CR1's peek would carry it, but peek is entered when a RUN
 * reaches a review and a settled noun starts no run.
 *
 * The seat is a fourth peek owner kind, and it is entered by a LABELLED PRESS
 * rather than by the offer appearing: peek takes the whole review column out of
 * the tab order, so a seat that opened itself the moment a goal settled would
 * take the goal field away from someone still typing into it. That press is the
 * first assertion below.
 */
test('the armed ring gets a phone seat, and only the labelled press publishes the region', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openAgentRunOnLayeredSample(page);
  const canvas = page.locator('#canvas-workspace');
  const modalSheet = page.locator('[data-agent-workspace-sheet="open"]');
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  await expect(modalSheet).toBeVisible();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    // The ring rides the Lasso's pointer lifecycle, so the Lasso has to be the
    // active tool. Set through the store, as cr7c's desktop scenario does:
    // which control selects a tool is the toolbar's contract, not this seat's,
    // and at 375 px the toolbar is behind the sheet this scenario is about.
    editor.useEditorStore.getState().setActiveTool('lasso');
  });

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('brighten the subject by 20');

  // The composer's settled noun is the door, and it opens only after the canvas
  // returned a settled two-scope reading of this document.
  const readout = workspace.getByTestId('agent-run-circle-it-noun');
  await expect(readout).toBeVisible();
  await expect(readout).toContainText('Subject');

  // --- the offer alone changes nothing: the sheet is still the full review and
  // the goal field is still reachable.
  await expect(modalSheet).toBeVisible();
  await expect(peekSheet).toHaveCount(0);
  await expect(workspace.getByRole('textbox', { name: 'Agent Run goal' })).toBeEnabled();

  const open = readout.getByRole('button', { name: AGENT_RING_ASSIST_PEEK_SUMMARY_COPY });
  await expect(open).toBeVisible();
  // Scrolled into view before measuring, never hovered: the composer column is
  // taller than 812 px, and `visibleBox` intersects with every clipping
  // ancestor — a control below the fold measures 0 and says nothing about its
  // target size.
  await open.scrollIntoViewIfNeeded();
  const box = await visibleBox(open);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await settleRender(page);
  const before = await circleItFacts(page);
  expect(before.hasSelection).toBe(false);
  await touchTap(page, open);

  // --- the seat: non-modal, canvas live, strip in the peek host.
  await expect(peekSheet).toHaveCount(1);
  await expect(modalSheet).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  const ringStrip = page.locator('[data-agent-ring-assist-strip="true"]');
  await expect(ringStrip).toBeVisible();
  expect(
    await page.evaluate(() => {
      const column = document.querySelector('[data-agent-workspace-column="sheet"]');
      const peekHost = document.querySelector('[data-agent-canvas-reply-peek-host="true"]');
      const controls = document.querySelector('[data-agent-ring-assist-strip="true"]');
      const workspaceCanvas = document.querySelector('#canvas-workspace');
      if (!column || !peekHost || !controls || !workspaceCanvas) {
        throw new Error('The ring seat topology is not mounted.');
      }
      return {
        canvasInert: workspaceCanvas.closest('[inert]') !== null,
        columnInert: column.hasAttribute('inert'),
        stripInsidePeekHost: peekHost.contains(controls),
        stripInsideReviewColumn: column.contains(controls),
      };
    }),
  ).toEqual({
    canvasInert: false,
    columnInert: true,
    stripInsidePeekHost: true,
    stripInsideReviewColumn: false,
  });

  // --- and now the gesture cr7c could not reach at all. Pointer-up stages;
  // nothing is published between the release and the press.
  await drawRingWithMouse(page, canvas);
  const host = page.getByTestId('circle-it-candidate-host');
  await expect(host).toBeVisible();
  const staged = await circleItFacts(page);
  expect(staged.undo, 'pointer-up added a History entry').toBe(before.undo);
  expect(staged.hasSelection, 'pointer-up published a selection').toBe(false);
  await expect(peekSheet).toHaveCount(1);
  await expect(modalSheet).toHaveCount(0);
  expect(await canvas.evaluate((element) => element.closest('[inert]') !== null)).toBe(false);

  const accept = host.getByRole('button', { name: CIRCLE_IT_ACCEPT_LABEL });
  await expect(accept).toBeVisible();
  await touchTap(page, accept);
  await expect.poll(async () => (await circleItFacts(page)).hasSelection, { timeout: RING_PUBLISH_TIMEOUT_MS }).toBe(true);
  const applied = await circleItFacts(page);
  expect(applied.undo).toBe(before.undo + 1);
  expect(applied.undoTop).toBe(CIRCLE_IT_RING_LABEL);
  await expect(host).toHaveCount(0);

  // --- the region is the person's now, so the seat is over: the offer no
  // longer names a ring, the strip is gone, and the review sheet is back.
  await expect(ringStrip).toHaveCount(0);
  await expect(peekSheet).toHaveCount(0);
  await expect(modalSheet).toBeVisible();
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});

/**
 * The other half of the seat: "not now".
 *
 * The strip's one control withdraws the offer, and withdrawing has to reach the
 * canvas — the request's AbortSignal is what disarms the ring there. A seat
 * that only hid its own strip would leave a Lasso quietly staging rings behind
 * a sheet the person just asked to have back.
 */
test('the ring seat hands the review sheet back, and the ring with it', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await openAgentRunOnLayeredSample(page);
  const modalSheet = page.locator('[data-agent-workspace-sheet="open"]');
  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');

  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('brighten the subject by 20');
  const readout = workspace.getByTestId('agent-run-circle-it-noun');
  await expect(readout).toBeVisible();
  await touchTap(page, readout.getByRole('button', { name: AGENT_RING_ASSIST_PEEK_SUMMARY_COPY }));

  const ringStrip = page.locator('[data-agent-ring-assist-strip="true"]');
  await expect(ringStrip).toBeVisible();
  await expect(peekSheet).toHaveCount(1);

  await settleRender(page);
  const before = await circleItFacts(page);
  await touchTap(page, ringStrip.getByRole('button', { name: AGENT_RING_ASSIST_PEEK_DISMISS_COPY }));

  await expect(ringStrip).toHaveCount(0);
  await expect(peekSheet).toHaveCount(0);
  await expect(modalSheet).toBeVisible();
  // The goal field is reachable again, which is the whole reason the seat is a
  // press rather than an automatic transition.
  await expect(workspace.getByRole('textbox', { name: 'Agent Run goal' })).toBeEnabled();

  // And the ring is disarmed: a drag on the canvas that the sheet no longer
  // covers would have staged one. Nothing was published either way.
  expect(await circleItFacts(page)).toEqual(before);
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});
