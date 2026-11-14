import { createHash } from 'node:crypto';

import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';

import type { AutomationExecutionCapability } from '@/lib/automation/recipe/executionGate';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { COLOR_PANEL_MORE_COPY } from '@/ui/panels/color/colorPanelMoreCopy';

export interface CanaryStatus {
  activeLayer: {
    blendMode: string;
    effectCount: number;
    hasMask: boolean;
    id: string;
    locked: boolean;
    name: string;
    opacity: number;
    parentId: string | null;
    styleCount: number;
    type: string;
    visible: boolean;
  } | null;
  activeTool: string;
  automationExecution: AutomationExecutionCapability;
  document: { height: number; name: string; revision: number; width: number } | null;
  effectComparison: { active: boolean; enabled: boolean; peek: boolean; split: number };
  experienceMode: 'essentials' | 'pro';
  history: { redoCount: number; undoCount: number };
  selection: { active: boolean; bounds: { h: number; w: number; x: number; y: number } | null; feather: number; height: number; width: number } | null;
  structure: { effectCount: number; layerCount: number; maskCount: number };
  viewport: { panX: number; panY: number; zoom: number };
}

export interface BrowserErrorCollector {
  assertClean: () => void;
}

export interface CanvasArtifact {
  bytes: Buffer;
  hash: string;
  height: number;
  pixels: Uint8Array;
  width: number;
}

export function collectBrowserErrors(page: Page): BrowserErrorCollector {
  const errors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push('console: ' + message.text());
    }
  });
  page.on('pageerror', (error) => {
    errors.push('pageerror: ' + error.message);
  });

  return {
    assertClean: () => expect(errors, errors.join('\n')).toEqual([]),
  };
}

export async function openFreshEditor(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation))).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
  // IMP8 PM-first shell: every boot lands on the Project Hub (`hubOpen` initial
  // true), a full-bleed sibling layer inside the always-mounted #canvas-workspace.
  // The shell root carries `data-hub-open` so tests can assert the mode directly.
  await expectProjectHub(page);
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
}

export async function expectProjectHub(page: Page): Promise<void> {
  // The hub is the landing surface of the always-mounted #canvas-workspace, not a
  // route: the workspace stays visible and the hub renders as a full-bleed sibling
  // of the WebGL canvas inside it. Both must be present whenever the hub is open.
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect(page.locator('#project-hub')).toBeVisible();
}

export async function getStatus(page: Page): Promise<CanaryStatus> {
  return page.evaluate(() => {
    const api = window.gimpshopAutomation;

    if (!api) {
      throw new Error('The GIMPshop automation bridge is not ready.');
    }

    return api.getStatus();
  });
}

export function mainCanvas(page: Page): Locator {
  return page.locator('#canvas-workspace > canvas[data-effect-comparison-active]');
}

/** Bounds every condition-wait helper below. A timeout, never a delay. */
const SETTLE_TIMEOUT_MS = 10_000;
/**
 * Ceiling for the layered sample's open phase (the click through the store
 * publish and the editor chrome chunk). The default 10 s expect timeout is
 * sized on hardware GL: CI run 35170593916 (Linux, two cores, Playwright's
 * `--enable-unsafe-swiftshader` software WebGL2) failed 34 of its 35 browser
 * canaries at exactly this gate — `layerCount` read 0 for the whole window, or
 * the poll's own evaluate never returned inside it, because the five
 * 1600 x 1000 canvas-2D paints plus the first 7-layer effect-stack composite
 * saturate the main thread there for longer than 10 s (one sibling, on the
 * same runner, got through under the ceiling). The assertion is unchanged; the
 * wait is sized to the slowest supported machine, as `settleRender` says: a
 * slow machine waits longer instead of racing a fixed delay.
 */
const DOCUMENT_OPEN_TIMEOUT_MS = 60_000;

/**
 * Waits for the page to actually be visually settled, rather than sleeping a
 * guessed number of milliseconds.
 *
 * Three real signals, in order:
 *  1. two animation frames — the compositor's render effect draws on rAF, so
 *     two frames guarantee at least one full pass over the newest state;
 *  2. `document.fonts.ready` — text metrics are final;
 *  3. no *finite* CSS transition or animation is still running. Indefinite
 *     animations (spinners, pulses) are excluded on purpose: they never finish,
 *     and a screenshot helper must not block on them.
 *
 * Step 3 is polled through Playwright's retrying `expect.poll`, so a slow
 * machine waits longer instead of racing a fixed delay, and a page that never
 * settles fails with a named error instead of a silent flake downstream.
 */
export async function settleRender(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    });
    await document.fonts.ready;
  });

  await expect
    .poll(
      () => page.evaluate(() => new Promise<number>((resolve) => {
        // Sample on a frame boundary so a transition that starts on this
        // commit is already registered when it is counted.
        window.requestAnimationFrame(() => {
          resolve(document.getAnimations().filter((animation) => animation.playState === 'running'
            && animation.effect?.getComputedTiming().iterations !== Infinity).length);
        });
      })),
      {
        message: 'CSS transitions/animations never finished; the page is not visually settled.',
        timeout: SETTLE_TIMEOUT_MS,
      },
    )
    .toBe(0);
}

/**
 * Proves a value does NOT change while the page keeps running.
 *
 * The absence of a future update cannot be awaited — there is no signal for
 * "nothing else will happen". This samples across real animation frames instead
 * of sleeping: it is clocked by the page's own render loop (a slow machine
 * therefore observes a LONGER real window, the opposite of a fixed delay), and
 * it fails on the first divergent sample rather than at the end of a guess.
 */
export async function expectStableAcrossFrames<T>(
  page: Page,
  sample: () => Promise<T>,
  options: { frames?: number; message?: string } = {},
): Promise<void> {
  const frames = options.frames ?? 12;
  const baseline = await sample();

  for (let index = 0; index < frames; index += 1) {
    await page.evaluate(() => new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    }));
    expect(
      await sample() as unknown,
      options.message ?? `Value changed on frame ${(index + 1).toString()} of ${frames.toString()}.`,
    ).toEqual(baseline as unknown);
  }
}

export async function openLayeredSample(page: Page): Promise<void> {
  // The automation bridge arrives with a lazy chunk (IMP13 Lane A), and
  // `getStatus` THROWS while the global is absent — `expect.poll` does not
  // retry a thrown error, so an ungated first call turns a boot race into an
  // instant failure. Specs that boot through `openFreshEditor` are already
  // gated; hosted-access boots through its own route mocks and is not. Gate
  // here so every caller inherits the wait — and gate BEFORE the click, while
  // the page is idle: after the click the document-open work saturates the
  // main thread, and an extra poll's evaluate round-trips + backoff there
  // measurably slowed every serial agent spec (~2 min per file run).
  await expect.poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation))).toBe(true);
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount, { timeout: DOCUMENT_OPEN_TIMEOUT_MS })
    .toBe(7);
  await expect
    .poll(async () => (await getStatus(page)).structure.maskCount, { timeout: DOCUMENT_OPEN_TIMEOUT_MS })
    .toBe(1);
  // U4: the document is open by here, but the editor CHROME is not. The tool
  // options bar, tool rail, tab strip, panel dock and status bar all arrive in
  // ONE lazy chunk behind `Suspense fallback={null}` in `src/ui/layout/AppShell.tsx`,
  // and until it resolves the stage grid gives `#canvas-workspace` no area —
  // measured at 52 x 38, with the WebGL canvas sized to match. That state is
  // *stable*, so `settleRender` and every pixel-resample below it would settle
  // on the wrong geometry instead of waiting for the real one; thirteen live
  // lane worktrees under the repository widened the window enough to fail
  // canvas-parity cases 6/6. `data-document-state` is the chrome's own
  // published fact (`src/ui/layout/Toolbar.tsx`; the options bar and status bar
  // publish it too, and all three come out of that one chunk, so the first is
  // proof). Gate on it before settling, never after.
  await expect(
    page.locator('[data-document-state="ready"]').first(),
    'the editor chrome chunk has resolved',
  ).toBeVisible({ timeout: DOCUMENT_OPEN_TIMEOUT_MS });
  await settleRender(page);
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Consecutive identical captures required before a frame counts as presented. */
const STABLE_CANVAS_SAMPLES = 2;

/**
 * Captures the canvas crop repeatedly until the composited pixels stop
 * changing, then returns that settled frame.
 *
 * `settleRender` proves the DOM is settled, but it cannot prove the WebGL
 * canvas has *presented* the newest document: the renderer schedules heavy
 * passes on its own frames, so a crop taken immediately after a store update
 * can still show the previous document. The pixels are the only signal that
 * actually covers that, and unlike a fixed delay it stretches on a slow
 * machine instead of failing.
 */
export async function canvasArtifact(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<CanvasArtifact> {
  // Capture a stable center crop through the page compositor. A direct WebGL
  // element screenshot can observe a discarded default framebuffer, while the
  // outer quarters contain timing-dependent toasts, rulers, and action HUDs.
  // That crop is also what makes the settle loop below terminate at all: the
  // canvas's bottom-right corner is a four-seat stack of floating chrome
  // (view bar 0.75rem, notification bell 3.5rem fine, Jobs launcher 6.5rem
  // fine, contextual strip above it — `src/ui/canvas/overlay/canvasCornerSeats.ts`),
  // and its right-anchored, fractionally positioned icons are rasterised at
  // alternating sub-pixel phases almost every frame, so a whole-canvas hash
  // only matched when two captures happened to land on the same phase (UX8
  // ground truth U3). The tallest fine-pointer seat tops out ~150 px above the
  // canvas's bottom edge, inside the quarter this clip drops at every viewport
  // that calls this helper (the narrowest is 720 x 900); a caller at a coarse
  // pointer or a much shorter workspace must re-check that arithmetic rather
  // than assume it.
  // Hide presentation-only overlays just for the screenshot so selections,
  // guides, cursors, and a tall stack of transient notification toasts do not
  // become false document-pixel differences.
  const box = await mainCanvas(page).boundingBox();

  if (!box) {
    throw new Error('The main WebGL canvas does not have a visible bounding box.');
  }

  const clip = {
    x: Math.round(box.x + box.width * 0.2),
    y: Math.round(box.y + box.height * 0.25),
    width: Math.max(1, Math.floor(box.width * 0.6)),
    height: Math.max(1, Math.floor(box.height * 0.5)),
  };
  const capture = async (): Promise<{ bytes: Buffer; hash: string }> => {
    const bytes = await page.screenshot({
      animations: 'disabled',
      clip,
      style: [
        '#canvas-workspace > canvas.pointer-events-none', '[data-instant-effect-pill-seat="true"]',
        // The whole toast stack, not just its two live regions: the overflow
        // line beneath them ("N more in Recent notifications") is outside both.
        '#canvas-workspace [data-canvas-toast-stack="true"]',
        '#canvas-workspace > div > [aria-live="assertive"][role="alert"]',
        '#canvas-workspace > div > [aria-live="polite"][role="status"]',
      ].join(', ') + ' { visibility: hidden !important; }',
    });
    return { bytes, hash: sha256(bytes) };
  };

  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let previous = await capture();
  let identicalRuns = 0;

  while (identicalRuns < STABLE_CANVAS_SAMPLES) {
    if (Date.now() > deadline) {
      throw new Error(
        `The canvas never stopped changing while capturing "${name}"; it is still presenting new frames.`,
      );
    }

    await page.evaluate(() => new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    }));

    const current = await capture();
    identicalRuns = current.hash === previous.hash ? identicalRuns + 1 : 0;
    previous = current;
  }

  const decoded = PNG.sync.read(previous.bytes);
  await testInfo.attach(name + '.png', { body: previous.bytes, contentType: 'image/png' });
  return {
    bytes: previous.bytes,
    hash: previous.hash,
    height: decoded.height,
    pixels: new Uint8Array(decoded.data),
    width: decoded.width,
  };
}

export function expectCanvasArtifactsEqual(
  actual: CanvasArtifact,
  expected: CanvasArtifact,
  options: { maxChangedPixelRatio?: number; maxChannelDelta?: number } = {},
): void {
  expect({ width: actual.width, height: actual.height }).toEqual({ width: expected.width, height: expected.height });
  const maxChannelDelta = options.maxChannelDelta ?? 2;
  let changedPixels = 0;
  let largestDelta = 0;

  for (let offset = 0; offset < actual.pixels.length; offset += 4) {
    const delta = Math.max(
      Math.abs((actual.pixels[offset] ?? 0) - (expected.pixels[offset] ?? 0)),
      Math.abs((actual.pixels[offset + 1] ?? 0) - (expected.pixels[offset + 1] ?? 0)),
      Math.abs((actual.pixels[offset + 2] ?? 0) - (expected.pixels[offset + 2] ?? 0)),
      Math.abs((actual.pixels[offset + 3] ?? 0) - (expected.pixels[offset + 3] ?? 0)),
    );
    largestDelta = Math.max(largestDelta, delta);

    if (delta > maxChannelDelta) {
      changedPixels += 1;
    }
  }

  const totalPixels = actual.width * actual.height;
  const changedPixelRatio = totalPixels > 0 ? changedPixels / totalPixels : 0;
  expect(
    changedPixelRatio,
    `${changedPixels.toString()} of ${totalPixels.toString()} pixels changed by more than ${maxChannelDelta.toString()} channels; largest delta ${largestDelta.toString()}`,
  ).toBeLessThanOrEqual(options.maxChangedPixelRatio ?? 0.001);
}

// --- Library / Projects-browser automation surface ------------------------
//
// A serializable mirror of the document-agnostic Library methods the automation
// bridge exposes (see src/automationRuntime/AutomationBridge.tsx). These narrow
// serializable projections are checked against the real ambient bridge type.

export interface LibraryProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  notes: string;
  colorTag: string | null;
  documents: LibraryDocumentSummary[];
}

/**
 * The serializable per-document facts the automation bridge exposes on a project
 * summary (see `librarySummaries.ts`). Note it deliberately carries NO rating /
 * flag / versions fields — those are asserted through the DOM (`data-project-doc-*`)
 * and the version popover, never the bridge, so the IMP9 culling specs read
 * editorial state exactly where a real user sees it.
 */
export interface LibraryDocumentSummary {
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  sourceKind: 'handle' | 'snapshot' | 'placeholder';
  readonly version?: never;
}

export interface LibraryProjectAnalytics {
  documentCount: number;
  layerCount: number;
  totalPixels: number;
  metadataBytes: number;
  snapshotBytes: number | null;
  lastOpenedAt: number | null;
  openCount: number;
}

/**
 * Page-scoped accessor for the Library automation methods. Every call re-derives
 * the bridge from `window` INSIDE `page.evaluate` — the callback is serialized and
 * runs in the browser, so it cannot close over any Node-scope value; the throw
 * turns a missing bridge into a clear failure rather than a `undefined` access.
 */
export function libraryApi(page: Page) {
  return {
    createProject: (name: string): Promise<LibraryProjectSummary> =>
      page.evaluate((projectName) => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.createProject(projectName);
      }, name),
    listProjects: (): Promise<LibraryProjectSummary[]> =>
      page.evaluate(() => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.listProjects();
      }),
    updateProjectMetadata: (projectId: string, patch: { notes?: string; colorTag?: string | null }): Promise<LibraryProjectSummary> =>
      page.evaluate((args) => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.updateProjectMetadata(args.projectId, args.patch);
      }, { patch, projectId }),
    getProjectAnalytics: (projectId: string): Promise<LibraryProjectAnalytics> =>
      page.evaluate((id) => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.getProjectAnalytics(id);
      }, projectId),
    runEditorCommand: (id: string) =>
      page.evaluate((commandId) => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.runEditorCommand({ id: commandId });
      }, id),
    /**
     * Mount a live blank document so the always-mounted `#canvas-workspace` has a
     * real GL document beneath the hub — needed both to make a document "live"
     * (so the cull overlay's pointer-capture seal is actually under test) and to
     * seed the ProjectPanel "Save version" flow.
     */
    createBlankDocument: (width: number, height: number, name?: string) =>
      page.evaluate((payload) => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.createBlankDocument(payload);
      }, { height, name, width }),
  };
}

/**
 * Build an in-page {@link DataTransfer} carrying `names.length` distinct real PNG
 * `File`s (each a tiny solid-color square painted through a throwaway 2D canvas —
 * pure decode-side IO, never GL compositing). Returned as a live `JSHandle` so it
 * can be handed straight to Playwright's `dispatchEvent`. Synthetic drops carry no
 * File System Access handle, so ingest deterministically takes the durable
 * snapshot path (`resolveDropSources` → `files.map(...)`), exactly like a
 * Safari/Firefox drop.
 */
export async function makeImagePngDataTransfer(page: Page, names: readonly string[]) {
  return page.evaluateHandle(async (fileNames) => {
    const dataTransfer = new DataTransfer();

    for (let index = 0; index < fileNames.length; index += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const context = canvas.getContext('2d');

      if (context) {
        context.fillStyle = `hsl(${((index * 71) % 360).toString()}, 70%, 50%)`;
        context.fillRect(0, 0, 16, 16);
      }

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/png');
      });

      if (blob) {
        dataTransfer.items.add(new File([blob], fileNames[index], { type: 'image/png' }));
      }
    }

    return dataTransfer;
  }, names as string[]);
}

/**
 * Dispatch a real `drop` of `names.length` PNG files onto `target` (the CPU-only
 * bulk-ingest drop pane, `data-project-ingest-drop`). Synthetic DataTransfer is
 * acceptable for the drop gesture itself — the IMP8 real-click rule governs
 * BUTTONS (pointer-capture swallowing), not drag payloads, which cannot be
 * delivered any other way from a test.
 */
export async function dropImagePngsOnto(page: Page, target: Locator, names: readonly string[]): Promise<void> {
  const dataTransfer = await makeImagePngDataTransfer(page, names);
  await target.dispatchEvent('dragover', { dataTransfer });
  await target.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
}

export async function assertNoViewportOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    body: document.body.scrollWidth - window.innerWidth,
    root: document.documentElement.scrollWidth - window.innerWidth,
  }));

  expect(overflow.body).toBeLessThanOrEqual(0);
  expect(overflow.root).toBeLessThanOrEqual(0);
}

/**
 * Positive actionability proof for a control: it is visible, enabled, and the
 * point at its own centre actually hits it. `toBeVisible()` alone passes for a
 * button that a fixed overlay (the phone peek strip, a canvas capture surface)
 * covers, and the click then lands on the overlay.
 */
export async function expectHitTarget(locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  await expect(locator).toBeEnabled();
  await expect.poll(() => locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return target !== null && (target === element || element.contains(target));
  })).toBe(true);
}

/**
 * The editor top bar's single Agent entry. Its accessible name is `Open Ask`
 * since the CP17 route migration; the old `Open Agent Run` name no longer
 * exists anywhere in the product, which is why every legacy opener that still
 * asked for it timed out at the suite's 120 s budget.
 *
 * Scope by the entry's own stable marker rather than by name: `Open Ask` also
 * names Ask's peek-strip return control, and `.first()` would silently pick
 * whichever happened to mount first.
 */
export function askEntryButton(page: Page): Locator {
  return page.locator('[data-agent-run-topbar-shortcut]');
}

/** The Ask host element; it stays mounted (hidden) behind the legacy workspace. */
export function askHost(page: Page): Locator {
  return page.locator('[data-creative-partner-host="true"]');
}

/** The specialized legacy Agent Run workspace's own region. */
export function legacyAgentRunWorkspace(page: Page): Locator {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

/** Click the public Ask entry without waiting for what it opens. */
export async function clickAskEntry(page: Page): Promise<Locator> {
  const entry = askEntryButton(page);
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await expectHitTarget(entry);
  await entry.click();
  return entry;
}

/** Ask is ready once its own composer is displayed, not merely mounted. */
export async function expectAskReady(page: Page): Promise<Locator> {
  const host = askHost(page);
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  return host;
}

export async function openAskFromTopBar(page: Page): Promise<Locator> {
  await clickAskEntry(page);
  return expectAskReady(page);
}

/**
 * The public route to the *specialized legacy* Agent Run workspace: Ask's own
 * explicit `End Ask & Open Agent Run` exit in the conversation. Returns once
 * the legacy workspace is displayed.
 *
 * The Ask host is NOT unmounted by that exit — since `524c2233`
 * AgentWorkspaceShell keeps it mounted behind `hidden` while the legacy surface
 * owns the visible workspace — so the contract asserted here is "Ask is no
 * longer displayed and the legacy workspace is", not "the host element is gone".
 */
/*
 * ── OAS M4 (ADR 0088, root's decision 16) — the one pace step ────────────────
 *
 * The one Agent Run intake has one seat and its label follows the rung. The
 * default pace is `dont-stop` (decision 8), so a freshly opened workspace
 * offers "Make It". A spec that exercises ADR 0004/0024's REVIEWED tempo —
 * Prepare Exact Preview, consent, Run, approve each mutation — is exercising
 * rung B, and rung B is exactly what this control selects. OAS M6 (decision
 * 18) gave the pace a third position, `plan` — ADR 0013's Plan Mode, which
 * used to be a checkbox — so a spec that armed Plan Mode selects that instead.
 *
 * So the step lives inside the shared openers below, after the one surface has
 * opened and before they return: every spec that reaches the workspace through
 * them keeps every assertion byte-identical and changes by zero lines. A spec
 * that wants a different rung calls this itself with the pace it wants.
 *
 * This is a person's click on a radio. There is no way to set the pace that a
 * person does not have, and the pace is session-only: it reaches no durable
 * trust memory (ADR 0065) and is never an `AgentTrustModeV1`.
 */
export async function selectAgentIntakePace(
  workspace: Locator,
  pace: 'dont-stop' | 'plan' | 'review',
): Promise<void> {
  const radio = workspace.locator(`[data-agent-run-pace="${pace}"]`);
  await expect(radio).toBeVisible();
  await radio.check();
  await expect(radio).toBeChecked();
  /*
    Hand focus back to the one prompt. Checking a radio focuses it, and the
    specs that follow this step assert what the workspace does on OPEN — that
    the goal field takes focus, that it is on the first screen beside the
    current next action, that the modal scope contains it. Leaving focus on a
    control this helper pressed would make those assertions about the helper
    rather than about the surface. It is where the surface itself puts focus
    when it opens, so nothing is being arranged that a person would not see.
  */
  await workspace.locator('#agent-run-goal').focus();
}

/**
 * ASK6: Ask has one **More Options** disclosure below the box. It carries both attributes below (it is what the header's
 * options and Advanced Details became) and holds the Agent Run exit and model controls in every state, plus the body
 * switcher and involvement before a first request. Opens it when present and closed; the second selector then finds
 * it open and does nothing.
 */
/**
 * UX10 E1: in the Essentials workspace the Color panel keeps its RGB and HSV fields, contrast, captured-color
 * comparison, pinned readouts and palettes inside one remembered **More** disclosure. Opens it when closed; the
 * Color panel must already be showing.
 */
export async function openColorPanelMore(page: Page): Promise<void> {
  const more = page.locator('[data-color-panel-more]');
  await expect(more).toHaveCount(1);
  if (await more.getAttribute('data-color-panel-more') === 'closed') {
    const toggle = more.getByRole('button', { exact: true, name: COLOR_PANEL_MORE_COPY.label });
    await expectHitTarget(toggle);
    await toggle.click();
  }
  await expect(more).toHaveAttribute('data-color-panel-more', 'open');
}

/** The Start screen's Quick Canvas button: a 1600 × 1000 px transparent document, created at once. */
export const QUICK_CANVAS_BUTTON_NAME = 'Create a quick 1600 by 1000 pixel transparent canvas';

/**
 * Opens the Start screen's **More starting options** disclosure when it is closed. Import Folder,
 * Quick Canvas, the marketplace and image-size flows, sample tours and canvas presets live inside
 * it; it is closed by default and remembered per device, so a test cannot assume either state.
 * The Start section must already be showing.
 */
export async function openStartMoreOptions(page: Page): Promise<void> {
  const toggle = page.locator('button[aria-controls="empty-start-more-options"]');
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Clicks a Start-screen action inside **More starting options**, opening the disclosure first. */
export async function clickStartMoreOption(page: Page, name: string = QUICK_CANVAS_BUTTON_NAME): Promise<void> {
  await openStartMoreOptions(page);
  await page.locator('#empty-start-more-options').getByRole('button', { exact: true, name }).click();
}

export async function revealAskOptions(host: Locator): Promise<void> {
  for (const selector of ['details[data-ask-header-options="true"]', 'details[data-ask-advanced="true"]']) {
    const details = host.locator(selector);
    if (await details.count() === 1 && await details.getAttribute('open') === null) await details.locator('summary').click();
  }
}

export async function endAskAndOpenLegacyAgentRun(page: Page): Promise<Locator> {
  const host = askHost(page);
  await revealAskOptions(host);
  const legacy = host.getByRole('button', { exact: true, name: CREATIVE_PARTNER_HOST_COPY.legacy });
  await expectHitTarget(legacy);
  await legacy.click();
  await expect(host).toBeHidden();
  const workspace = legacyAgentRunWorkspace(page);
  await expect(workspace).toHaveCount(1);
  await expect(workspace).toBeVisible();
  await selectAgentIntakePace(workspace, 'review');
  return workspace;
}

/**
 * One hop from the editor to the legacy Agent Run workspace through the public
 * route. Every legacy Agent Run spec opens the workspace through this helper;
 * no build exposes a direct opener any more.
 */
export async function openLegacyAgentRunWorkspace(page: Page): Promise<Locator> {
  await openAskFromTopBar(page);
  return endAskAndOpenLegacyAgentRun(page);
}
