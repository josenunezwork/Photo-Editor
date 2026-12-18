import { createServer } from 'vite';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/client';
import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { thumbnail } from './images';
import { ASK_MORE_BUTTON_SELECTOR, ASK_MORE_MOODS_TILES_SELECTOR, ASK_RECOMMENDED_TILES_SELECTOR } from './askStarterSelectors';
import { requireReply } from './observation';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
export const REQUESTS = [...ASK_STARTERS, ...ASK_MORE_MOODS].map(s => ({ id: s.id, label: s.label, text: s.text, starter: true }))
  .concat(['too dark', 'make the colours pop', 'blur the background', 'warmer', 'fix the white balance', 'make it look like the others']
    .map((text, i) => ({ id: `typed-${i + 1}`, label: text, text, starter: false })));
export function judgePort(): number {
  const raw = process.env.PHOTO_JUDGE_PORT;
  if (!raw) return 14300;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('PHOTO_JUDGE_PORT must be an integer in 1024–65535');
  return port;
}
export async function startJudge() {
  process.env.VITE_AGENTIC_BUILD = 'true';
  const port = judgePort(), origin = `http://127.0.0.1:${port}`;
  const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn' });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await server.listen();
    browser = await chromium.launch(headlessLaunchOptions({ channel: 'chromium', args: ['--enable-webgl', '--ignore-gpu-blocklist', '--disable-background-networking', '--disable-component-update'] }));
    const cdp = await browser.newBrowserCDPSession();
    const gpu = await cdp.send('SystemInfo.getInfo');
    await cdp.detach();
    const environment = { chromium: browser.version(), renderer: String(gpu.gpu.auxAttributes?.glRenderer ?? 'unknown'), node: process.version };
    return { browser, origin, environment, close: async () => { try { await browser!.close(); } finally { await server.close(); } } };
  } catch (error) { await browser?.close(); await server.close(); throw error; }
}
export async function createJudgeWorkerContext(browser: Awaited<ReturnType<typeof startJudge>>['browser'], origin = 'http://127.0.0.1:14300') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const blocked: string[] = [];
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin) return route.continue();
    if (req.method() === 'GET' && url.href === `${GENERAL_IMAGE_WORKER_ORIGIN}/v1/discover` && !req.postDataBuffer()) return route.abort();
    blocked.push(url.origin); return route.abort();
  });
  await context.routeWebSocket('**/*', ws => ws.close());
  return { context, takeBlocked: () => blocked.splice(0), close: () => context.close() };
}
export async function openPhoto(browser: Awaited<ReturnType<typeof startJudge>>['browser'], dataUrl: string, name: string, origin = 'http://127.0.0.1:14300', shared?: { context: BrowserContext; takeBlocked: () => string[] }) {
  const owned = shared ? null : await createJudgeWorkerContext(browser, origin);
  const active = shared ?? owned!;
  active.takeBlocked();
  const errors: string[] = [];
  let page: Page | undefined;
  try {
    page = await active.context.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-hub-open-ask]').click({ timeout: 60000 });
    await page.waitForFunction(() => window.gimpshopAutomation?.readiness.state === 'ready', undefined, { timeout: 60000 });
    await page.evaluate(async payload => { await window.gimpshopAutomation!.openImageDataUrl(payload); }, { dataUrl, name, mode: 'open' as const });
    await page.locator('[data-ask-composer="true"]').waitFor({ timeout: 60000 });
    const dimensions = await page.evaluate(async () => {
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
      const d = useEditorStore.getState().document!; return { width: d.width, height: d.height }; 
    });
    return { page, dimensions, blocked: active.takeBlocked, errors, close: async () => { await page?.close(); await owned?.close(); } };
  } catch (error) { await page?.close(); await owned?.close(); throw error; }
}
export async function canReusePhoto(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const { readAskResponse } = await (0, eval)('import("/scripts/photoJudge/observation.ts")') as typeof import('./observation');
    const composer = document.querySelector('[data-ask-composer="true"]') as HTMLTextAreaElement | null;
    return readAskResponse(document) === null
      && document.querySelector('[data-ask-draft-bar="true"]') === null
      && document.querySelector('[data-ask-starters]') !== null
      && composer !== null && composer.value === '';
  });
}
export async function capturePhoto(page: Page) {
  const bounds = () => page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const s = useEditorStore.getState(), d = s.document!, v = s.viewport;
    const c = document.querySelector('#canvas-workspace > canvas[data-effect-comparison-active]')!.getBoundingClientRect();
    const x = Math.round(c.x + v.panX), y = Math.round(c.y + v.panY), width = Math.round(d.width * v.zoom), height = Math.round(d.height * v.zoom);
    if (x < c.x || y < c.y || x + width > c.right || y + height > c.bottom) throw Error('Whole photo does not fit the canvas');
    return { x, y, width, height, sourceWidth: d.width, sourceHeight: d.height };
  });
  const screenshot = async () => {
    const { sourceWidth, sourceHeight, ...clip } = await bounds();
    const bytes = await page.screenshot({ clip, animations: 'disabled', style: '#canvas-workspace > :not(canvas[data-effect-comparison-active]) { visibility: hidden !important; }' });
    const { sourceWidth: _width, sourceHeight: _height, ...current } = await bounds();
    return { bytes, sourceWidth, sourceHeight, geometry: JSON.stringify(clip), current: JSON.stringify(current) };
  };
  let prior = await screenshot(); const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const next = await screenshot();
    if (prior.geometry === next.geometry && next.geometry === next.current && prior.bytes.equals(next.bytes)) return thumbnail(next.bytes, 512, { width: next.sourceWidth, height: next.sourceHeight });
    prior = next;
  }
  throw Error('Photo pixels did not settle within 15 s');
}
export async function requestLook(page: Page, request: typeof REQUESTS[number]) {
  const composer = page.locator('[data-ask-composer="true"]');
  if (request.starter) {
    // Only some leading starters and the extra moods sit behind the More button; expand it when this starter's tile is not in the recommended grid.
    const more = page.locator(ASK_MORE_BUTTON_SELECTOR);
    const onRecommended = page.locator(ASK_RECOMMENDED_TILES_SELECTOR).getByRole('button', { name: request.label, exact: true });
    if (await more.count() > 0 && await onRecommended.count() === 0 && await more.getAttribute('aria-expanded') === 'false') {
      await more.click({ timeout: 15000 });
    }
  }
  if (request.starter) {
    // The extension is nested inside the recommended grid, so look in the extension first.
    const inExtension = await page.locator(ASK_MORE_MOODS_TILES_SELECTOR).getByRole('button', { name: request.label, exact: true }).count() > 0;
    const group = inExtension ? ASK_MORE_MOODS_TILES_SELECTOR : ASK_RECOMMENDED_TILES_SELECTOR;
    await page.waitForFunction(
      sel => document.querySelectorAll(`${sel} [data-ask-starter-thumb="empty"], ${sel} [data-ask-starter-thumb="placeholder"]`).length === 0,
      group,
      { timeout: 15000 },
    );
  }
  const starterButton = page.locator('[data-ask-starters]').getByRole('button', { name: request.label, exact: true });
  const clickStarter = request.starter && await starterButton.count() > 0;
  if (!clickStarter) await composer.fill(request.text);
  await page.evaluate(async () => {
    const { readAskResponse } = await (0, eval)('import("/scripts/photoJudge/observation.ts")') as typeof import('./observation');
    type Observation = { started: number | null; draftAt: number | null; observer: MutationObserver };
    const target = window as Window & { __photoJudge?: Observation; __photoJudgeReadReply?: () => string | null };
    target.__photoJudgeReadReply = () => readAskResponse(document);
    const observation: Observation = { started: null, draftAt: null, observer: new MutationObserver(() => {
      if (observation.started !== null && observation.draftAt === null && document.querySelector('[data-ask-draft-bar="true"], [data-ask-draft-label="true"]')) {
        observation.observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => { observation.draftAt = performance.now(); }));
      }
    }) };
    const start = () => { if (observation.started === null) observation.started = performance.now(); };
    document.addEventListener('pointerdown', start, { once: true, capture: true });
    document.addEventListener('keydown', start, { once: true, capture: true });
    observation.observer.observe(document.body, { childList: true, subtree: true }); target.__photoJudge = observation;
  });
  const started = performance.now();
  if (clickStarter) await starterButton.click({ timeout: 15000 });
  else await composer.press('Enter');
  // A promise is truthy to waitForFunction; the asynchronous module load stays before input.
  const response = await page.waitForFunction(() =>
    (window as Window & { __photoJudgeReadReply?: () => string | null }).__photoJudgeReadReply?.() ?? null,
  undefined, { timeout: 90000 });
  const elapsed = performance.now() - started;
  const value = await response.jsonValue(); await response.dispose();
  const reply = requireReply(value);
  const draft = await page.locator('[data-ask-draft-bar="true"]').count() > 0;
  const observed = await page.evaluate(() => {
    const value = (window as Window & { __photoJudge?: { started: number | null; draftAt: number | null; observer: MutationObserver } }).__photoJudge;
    value?.observer.disconnect();
    return value?.started !== null && value?.started !== undefined && value.draftAt !== null ? Math.round(value.draftAt - value.started) : null;
  });
  return { draft, timeToDraftMs: draft ? observed ?? Math.round(elapsed) : null, responseMs: Math.round(elapsed), reply };
}
export async function discardLook(page: Page) {
  const discard = page.locator('[data-ask-draft-bar="true"]').getByRole('button', { name: ASK_COPY.discard, exact: true });
  if (await discard.count()) { await discard.click(); await page.locator('[data-ask-draft-bar="true"]').waitFor({ state: 'detached' }); }
}

export async function documentStamp(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const state = useEditorStore.getState(), d = state.document!;
    return JSON.stringify({ id: d.id, revision: d.revision, width: d.width, height: d.height, layers: d.layers,
      undo: state.history.undoStack.length, redo: state.history.redoStack.length }, (key, value: unknown) => key === 'source' ? undefined : value);
  });
}
