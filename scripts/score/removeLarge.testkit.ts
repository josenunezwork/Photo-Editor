/**
 * The large fill model for `remove.ts --large`: it needs a graphics card, which Node has not, so one page of a browser
 * runs it (`--url`: the dev server), and the parts of the score ask that page. The weights are read from this computer.
 * With `--finder` the page also runs the object finder, as on a device where a person has once pointed at something.
 */
import { createReadStream, readdirSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import type { PromptMode, PromptPoint } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import type { LargeFillReply, LargeFillRequest } from '@/ui/canvas/segmentation-lazy/largeFillProtocol';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';

const WEIGHTS = join(homedir(), '.gimpshop-tools/models/big-lama/big-lama.safetensors');

const FINDER = join(homedir(), '.gimpshop-tools/models/sam2-tiny');
interface Find { readonly side: number; readonly rgba: string; readonly asks: readonly { readonly mode: PromptMode; readonly points: readonly PromptPoint[] }[]; readonly cells: number }

/** Opens the page and answers views on a port of its own. */
export async function serveModels(app: string, { large, finder }: { readonly large: boolean; readonly finder: boolean }): Promise<{ readonly port: number; readonly close: () => Promise<void> }> {
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--disable-features=LocalNetworkAccessChecks'] })), page = await browser.newPage();
  const server = createServer((asked, answer) => {
    answer.setHeader('access-control-allow-origin', '*');
    if (asked.method === 'GET') { createReadStream(WEIGHTS).pipe(answer); return; }
    const parts: Buffer[] = [];
    asked.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      if (asked.url === '/find') {
        page.evaluate(async (find) => (window as unknown as { find: (find: string) => Promise<string> }).find(find), Buffer.concat(parts).toString())
          .then((found) => answer.end(found), (error: unknown) => { console.error(String(error)); answer.statusCode = 500; answer.end(); });
        return;
      }
      page.evaluate(async (view) => (window as unknown as { draw: (view: string) => Promise<string> }).draw(view), Buffer.concat(parts).toString('base64'))
        .then((picture) => answer.end(Buffer.from(picture, 'base64')), (error: unknown) => { console.error(String(error)); answer.statusCode = 500; answer.end(); });
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address() as AddressInfo, origin = new URL(app).origin;
  await page.route(`${origin}/large-fill-score`, (route) => route.fulfill({ contentType: 'text/html', body: '<base href="/"><input type="file" multiple>' }));
  // No reload when the server makes a package ready.
  await page.route('**/@vite/client', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const createHotContext=()=>({accept(){},dispose(){},prune(){},on(){},off(){},send(){},invalidate(){},data:{}});export const updateStyle=()=>{};export const removeStyle=()=>{};export const injectQuery=u=>u;' }));
  await page.goto(`${origin}/large-fill-score`);
  // As text: what runs this file would rewrite an import in it.
  if (large) await page.evaluate(`(async () => {
    const { findLamaCard, openLamaNet } = await import('/src/lib/fill/bigLamaNet.ts'), { packLamaWeights } = await import('/src/lib/fill/bigLamaWeights.ts');
    const card = await findLamaCard();
    if (!card) throw new Error('No graphics card for the large fill.');
    const net = await openLamaNet(card, packLamaWeights(new Uint8Array(await (await fetch('http://127.0.0.1:${port}/')).arrayBuffer())));
    let last = Promise.resolve();
    window.draw = (view) => last = last.then(async () => {
      const picture = await net.fill(Uint8Array.from(atob(view), (letter) => letter.charCodeAt(0)));
      let text = '';
      for (let i = 0; i < picture.length; i += 32768) text += String.fromCharCode(...picture.subarray(i, i + 32768));
      return btoa(text);
    });
  })()`);
  if (finder) {
    await page.locator('input').setInputFiles(readdirSync(FINDER).map((name) => join(FINDER, name)));
    await page.evaluate(`(async () => {
      const { PROMPT_OBJECT_MODEL } = await import('/src/lib/segmentation/promptObjectModel.ts'), { promptSegmentationClient } = await import('/src/ui/canvas/segmentation-lazy/promptSegmentationClient.ts');
      const { LOCAL_MODEL_CACHE } = await import('/src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts'), kept = await caches.open(LOCAL_MODEL_CACHE);
      for (const file of document.querySelector('input').files) { const facts = Object.values(PROMPT_OBJECT_MODEL.files).find((one) => one.url.endsWith('/' + file.name)); if (facts) await kept.put(facts.url, new Response(file)); }
      const client = promptSegmentationClient(); let last = Promise.resolve(), n = 0;
      if (!await client.isCached()) throw new Error('The object finder is not in ${FINDER}.');
      window.find = (text) => last = last.then(async () => {
        const { side, rgba, asks, cells } = JSON.parse(text), sampleKey = 'score' + ++n, masks = [];
        const read = await client.encode({ sampleKey, frame: { width: side, height: side, rgba: Uint8Array.from(atob(rgba), (letter) => letter.charCodeAt(0)) }, mayDownload: false });
        if (!read.ok) return 'null';
        for (const { mode, points } of asks) { const got = await client.decode({ sampleKey, points, mode, output: { width: cells, height: cells } }); masks.push(got.ok ? Array.from(got.value.alpha, (v) => (v ? 1 : 0)).join('') : null); }
        return JSON.stringify(masks);
      });
    })()`);
  }
  return { port, close: async () => { server.close(); await browser.close(); } };
}

/** Stands in for the model's worker, so that the app's own client asks the page. */
export async function askLargeFillAt(port: number): Promise<void> {
  class PageWorker {
    onmessage: ((event: { readonly data: LargeFillReply }) => void) | null = null;
    onerror: (() => void) | null = null;
    terminate(): void { this.onmessage = null; }
    postMessage(asked: LargeFillRequest): void {
      if (asked.kind !== 'fill') { queueMicrotask(() => this.onmessage?.({ data: asked.kind === 'look' ? { kind: 'look', runs: true } : { kind: 'open' } })); return; }
      const call = request({ host: '127.0.0.1', port, method: 'POST' }, (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
          const bytes = Buffer.concat(parts);
          if (answer.statusCode === 200) this.onmessage?.({ data: { kind: 'fill', picture: new Uint8ClampedArray(bytes) } }); else this.onerror?.();
        });
      });
      call.on('error', () => this.onerror?.());
      call.end(Buffer.from(asked.view.buffer));
    }
  }
  Object.assign(globalThis, { Worker: PageWorker });
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
  const { largeFillYes } = await import('@/lib/segmentation/largeFillChoice');
  largeFillYes.remember();
}

/** Has the app's own look for the rest of a thing (restOfThing.ts) ask the page. */
export async function askFinderAt(port: number): Promise<void> {
  const { rememberPromptObjectModelYes } = await import('@/lib/segmentation/promptObjectModelChoice'), { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
  rememberPromptObjectModelYes();
  type Client = ReturnType<typeof promptSegmentationClient>;
  let picture = { side: 0, rgba: '' }, waiting: { readonly ask: Find['asks'][number]; readonly settle: (mask: Awaited<ReturnType<Client['decode']>>) => void }[] = [];
  // The page keeps one photo at a time for all parts of the score: the questions about it go there together with it.
  const send = (cells: number): void => {
    const asked = waiting;
    waiting = [];
    const call = request({ host: '127.0.0.1', port, method: 'POST', path: '/find' }, (answer) => {
      const parts: Buffer[] = [];
      answer.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
        const masks = JSON.parse(Buffer.concat(parts).toString() || 'null') as (string | null)[] | null;
        asked.forEach(({ settle }, k) => { const mask = masks?.[k]; settle((mask ? { ok: true, value: { alpha: Uint8Array.from(mask, (on) => (on === '1' ? 255 : 0)) } } : { ok: false, reason: 'failed' }) as Awaited<ReturnType<Client['decode']>>); });
      });
    });
    call.end(JSON.stringify({ ...picture, asks: asked.map(({ ask }) => ask), cells } satisfies Find));
  };
  const client: Pick<Client, 'isCached' | 'encode' | 'decode'> = {
    isCached: () => Promise.resolve(true),
    encode: ({ frame }) => { picture = { side: frame.width, rgba: Buffer.from(frame.rgba as Uint8Array).toString('base64') }; return Promise.resolve({ ok: true, value: { encodeMs: 0, reused: false } }); },
    decode: ({ points, mode, output }) => new Promise((settle) => { if (waiting.length === 0) queueMicrotask(() => { send(output.width); }); waiting.push({ ask: { mode, points }, settle }); }),
  };
  Object.assign(promptSegmentationClient(), client);
}
