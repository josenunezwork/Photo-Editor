import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { PNG } from 'pngjs';
import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';
import { creativeRegionPixelFixtureV1 } from '../../tests/e2e/creative-region-fixtures';
import { CC_INITIAL_REQUEST, drawCcRegion, expectCcHitTarget, openCcLocalWorkspace } from '../../tests/e2e/cc-fixtures';
import { collectBrowserErrors, getStatus, mainCanvas, openFreshEditor } from '../../tests/e2e/helpers';

async function importSource(page: Page, width: number, height: number) {
  const source = creativeRegionPixelFixtureV1();
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const offset = (Math.floor(y * source.height / height) * source.width + Math.floor(x * source.width / width)) * 4;
    png.data.set(source.opaqueRgba8.subarray(offset, offset + 4), (y * width + x) * 4);
  }
  const expectedHash = createHash('sha256').update(png.data).digest('hex');
  const transfer = await page.evaluateHandle(bytes => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], 'CC quiet timing.png', { type: 'image/png' }));
    return data;
  }, Array.from(PNG.sync.write(png)));
  try {
    await page.locator('#canvas-workspace').dispatchEvent('dragover', { dataTransfer: transfer });
    await page.locator('#canvas-workspace').dispatchEvent('drop', { dataTransfer: transfer });
  } finally { await transfer.dispose(); }
  await expect.poll(async () => {
    const status = await getStatus(page);
    return status.document && [status.document.width, status.document.height];
  }).toEqual([width, height]);
  const hash = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const data = state.resourceBridge?.readLayerPixels?.(state.document!.layers[0]!)?.data;
    if (!data) throw new Error('Missing actual source pixels');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data).buffer)))
      .map(value => value.toString(16).padStart(2, '0')).join('');
  });
  expect(hash).toBe(expectedHash);
  return hash;
}

/** Pass-through timing only: no replacement frames, clones, proof values or extra calls. */
async function installProbes(page: Page) {
  await page.evaluate(async () => {
    type Probe = { name: string; start: number; elapsedMs: number; inputBytes: number | null; outputBytes: number | null; width: number | null; height: number | null; storage: string | null };
    type Measurement = { start: number | null; end: number | null; probes: Probe[] };
    const root = window as unknown as { __cp10Timing?: Measurement; __cp10ProbeRestore?: () => void };
    const restores: Array<() => void> = [];
    function wrap(target: object, name: string, label: string) {
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      const inherited = (target as Record<string, unknown>)[name];
      if (typeof inherited !== 'function') throw new Error(`Missing probe target ${label}`);
      const original = inherited as (...args: unknown[]) => unknown;
      Object.defineProperty(target, name, { configurable: true, writable: true, value: function (this: object, ...args: unknown[]) {
        const measurement = root.__cp10Timing;
        if (!measurement || measurement.start === null || measurement.end !== null || measurement.probes.length >= 2048) return Reflect.apply(original, this, args);
        const start = performance.now();
        let result: unknown;
        try { result = Reflect.apply(original, this, args); return result; }
        finally {
          const record = result as { data?: { byteLength?: number }; width?: number; height?: number; storage?: string } | null;
          measurement.probes.push({ name: label, start, elapsedMs: performance.now() - start,
            inputBytes: ArrayBuffer.isView(this) ? this.byteLength : null,
            outputBytes: ArrayBuffer.isView(result) ? result.byteLength : record?.data?.byteLength ?? null,
            width: typeof record?.width === 'number' ? record.width : null,
            height: typeof record?.height === 'number' ? record.height : null,
            storage: typeof record?.storage === 'string' ? record.storage : null });
        }
      } });
      restores.push(() => { if (descriptor) Object.defineProperty(target, name, descriptor); else Reflect.deleteProperty(target, name); });
    }
    const { Compositor } = await import('/src/engine/Compositor.ts');
    wrap(Compositor.prototype, 'captureCreativeNativeSnapshot', 'native-capture');
    wrap(WebGL2RenderingContext.prototype, 'readPixels', 'readPixels');
    for (const [name, prototype] of [['Float32', Float32Array.prototype], ['Uint8', Uint8Array.prototype]] as const) {
      for (const operation of ['slice', 'every', 'some']) wrap(prototype, operation, `${name}.${operation}`);
    }
    root.__cp10ProbeRestore = () => { for (const restore of restores.reverse()) restore(); delete root.__cp10ProbeRestore; };
  });
}

async function measure(page: Page, target: Locator, action: 'submit' | 'click') {
  await target.evaluate((element, actionKind) => {
    type Measurement = { start: number | null; end: number | null; elapsedMs: number | null; trusted: boolean; sawPending: boolean; phases: string[]; proof: string | null; probes: Array<{ name: string; start: number; elapsedMs: number; inputBytes: number | null; outputBytes: number | null; width: number | null; height: number | null; storage: string | null }>; firstPendingAt: number | null; readyObservedAt: number | null };
    const root = window as unknown as { __cp10Timing: Measurement; __cp10TimingCleanup?: () => void };
    root.__cp10TimingCleanup?.();
    const result: Measurement = { start: null, end: null, elapsedMs: null, trusted: false, sawPending: !document.querySelector('[data-testid="creative-session-experience"]'), phases: [], proof: null, probes: [], firstPendingAt: null, readyObservedAt: null };
    root.__cp10Timing = result;
    const inspect = () => {
      if (result.start === null || result.end !== null) return;
      const experience = document.querySelector('[data-testid="creative-session-experience"]');
      const phase = experience?.getAttribute('data-phase') ?? 'unmounted';
      if (result.phases.at(-1) !== phase) result.phases.push(phase);
      if (phase !== 'preview-ready') { result.sawPending = true; result.firstPendingAt ??= performance.now(); }
      const proven = experience?.querySelector('[data-creative-proof-status="proven"]');
      if (result.sawPending && phase === 'preview-ready' && proven) {
        result.end = performance.now(); result.readyObservedAt = result.end; result.elapsedMs = result.end - result.start;
        result.proof = proven.getAttribute('data-creative-proof-kind');
      }
    };
    const eventName = actionKind === 'submit' ? 'keydown' : 'click';
    const onInput = (event: Event) => {
      if (actionKind === 'submit' && (!(event instanceof KeyboardEvent) || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey))) return;
      if (result.start !== null) return;
      result.start = performance.now(); result.trusted = event.isTrusted;
    };
    element.addEventListener(eventName, onInput, { capture: true });
    const observer = new MutationObserver(inspect);
    observer.observe(document.body, { subtree: true, attributes: true, childList: true });
    root.__cp10TimingCleanup = () => { observer.disconnect(); element.removeEventListener(eventName, onInput, { capture: true }); };
  }, action);
  if (action === 'submit') await target.press('ControlOrMeta+Enter'); else await target.click();
  await page.waitForFunction(() => (window as unknown as { __cp10Timing?: { end: number | null } }).__cp10Timing?.end != null, null, { timeout: 120_000 });
  return page.evaluate(() => (window as unknown as { __cp10Timing: unknown }).__cp10Timing);
}

for (const instrumented of [false, true]) for (const [width, height] of [[384, 240], [2000, 1500]] as const) {
  test(`CP10 ${instrumented ? 'instrumented' : 'plain'} UI timing ${width}x${height}`, async ({ page, browser }) => {
    test.setTimeout(600_000);
    const errors = collectBrowserErrors(page);
    const report: Record<string, unknown> = { sourceSha: '3e291cfe', width, height, browser: browser.version(), instrumented, warm: [], startedAt: new Date().toISOString() };
    try {
      await openFreshEditor(page);
      report.sourceHash = await importSource(page, width, height);
      report.backend = await mainCanvas(page).evaluate(canvas => {
        const gl = (canvas as HTMLCanvasElement).getContext('webgl2');
        if (!gl) throw new Error('Missing WebGL2');
        const extension = gl.getExtension('WEBGL_debug_renderer_info');
        return { userAgent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency, renderer: gl.getParameter(gl.RENDERER), vendor: gl.getParameter(gl.VENDOR), version: gl.getParameter(gl.VERSION), unmaskedRenderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : null, unmaskedVendor: extension ? gl.getParameter(extension.UNMASKED_VENDOR_WEBGL) : null, floatRenderable: !!gl.getExtension('EXT_color_buffer_float') };
      });
      await openCcLocalWorkspace(page);
      const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
      await goal.fill(CC_INITIAL_REQUEST);
      if (instrumented) await installProbes(page);
      report.cold = await measure(page, goal, 'submit');
      const experience = page.getByTestId('creative-session-experience');
      const mark = experience.getByRole('button', { name: COPY.requestRegion, exact: true });
      await expectCcHitTarget(mark); await mark.click();
      await drawCcRegion(page);
      const accept = experience.getByRole('button', { name: COPY.acceptRegion, exact: true });
      await expectCcHitTarget(accept); await accept.click();
      await expect(experience.getByText(COPY.regionAccepted, { exact: true })).toBeVisible();
      const warm = report.warm as unknown[];
      for (let i = 0; i < 5; i += 1) {
        const less = experience.getByRole('button', { name: COPY.less, exact: true });
        await expectCcHitTarget(less);
        warm.push(await measure(page, less, 'click'));
        await expect(experience.locator('[data-creative-proof-kind="preserve-complement"][data-creative-proof-status="proven"]')).toBeVisible();
      }
      if (instrumented) {
        const profiler = await page.context().newCDPSession(page);
        await profiler.send('Profiler.enable');
        await profiler.send('Profiler.setSamplingInterval', { interval: 1000 });
        await profiler.send('Profiler.start');
        report.profiledAction = await measure(page, experience.getByRole('button', { name: COPY.less, exact: true }), 'click');
        const profile = await profiler.send('Profiler.stop');
        await writeFile(`/private/tmp/cp10-evidence/cpu-${width}x${height}-3e291cfe.json`, JSON.stringify(profile, null, 2));
        await profiler.detach();
      }
      const status = await getStatus(page);
      report.history = status.history;
      expect(status.history.undoCount).toBe(0);
      errors.assertClean();
      report.outcome = 'passed';
    } catch (error) {
      report.outcome = 'failed'; report.failure = String(error);
      report.lastMeasurement = await page.evaluate(() => (window as unknown as { __cp10Timing?: unknown }).__cp10Timing ?? null).catch(() => null);
      report.lastPhase = await page.getByTestId('creative-session-experience').getAttribute('data-phase').catch(() => null);
      throw error;
    } finally {
      report.finishedAt = new Date().toISOString();
      await writeFile(`/private/tmp/cp10-evidence/${instrumented ? 'instrumented' : 'plain'}-${width}x${height}-3e291cfe.json`, JSON.stringify(report, null, 2));
      await page.evaluate(() => {
        (window as unknown as { __cp10TimingCleanup?: () => void }).__cp10TimingCleanup?.();
        (window as unknown as { __cp10ProbeRestore?: () => void }).__cp10ProbeRestore?.();
      }).catch(() => undefined);
    }
  });
}
