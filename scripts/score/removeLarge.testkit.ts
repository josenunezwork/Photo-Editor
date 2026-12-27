/**
 * The large fill model for `remove.ts --large`: it needs a graphics card, which Node has not, so one page of a browser
 * runs it (`--url`: the dev server), and the parts of the score ask that page. The weights are read from this computer.
 */
import { createReadStream } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import type { LargeFillReply, LargeFillRequest } from '@/ui/canvas/segmentation-lazy/largeFillProtocol';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';

const WEIGHTS = join(homedir(), '.gimpshop-tools/models/big-lama/big-lama.safetensors');

/** Opens the page and answers views on a port of its own. */
export async function serveLargeFill(app: string): Promise<{ readonly port: number; readonly close: () => Promise<void> }> {
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--disable-features=LocalNetworkAccessChecks'] })), page = await browser.newPage();
  const server = createServer((asked, answer) => {
    answer.setHeader('access-control-allow-origin', '*');
    if (asked.method === 'GET') { createReadStream(WEIGHTS).pipe(answer); return; }
    const parts: Buffer[] = [];
    asked.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      page.evaluate(async (view) => (window as unknown as { draw: (view: string) => Promise<string> }).draw(view), Buffer.concat(parts).toString('base64'))
        .then((picture) => answer.end(Buffer.from(picture, 'base64')), (error: unknown) => { console.error(String(error)); answer.statusCode = 500; answer.end(); });
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address() as AddressInfo, origin = new URL(app).origin;
  await page.route(`${origin}/large-fill-score`, (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto(`${origin}/large-fill-score`);
  // As text: what runs this file would rewrite an import in it.
  await page.evaluate(`(async () => {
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
