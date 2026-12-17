import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { loopbackOnlyProxy, startEgressSink } from '../cli/loopbackEgress';
import { editorOutputTransferStats, startCatalogueEditorSession } from './editorSession';

// CATALOGUE_TEST_LOAD_SCALE stretches every timeout when the machine is busy (default 1).
const loadScale = Number(process.env.CATALOGUE_TEST_LOAD_SCALE ?? 1);
const sha256 = (view: ArrayBufferView) => createHash('sha256').update(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)).digest('hex');
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** A 1000x1000 straight-alpha product (shaded box, soft edge) on a transparent ground: the deterministic alpha-input route. */
function syntheticProduct(): Uint8Array {
  const size = 1000, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const i = (y * size + x) * 4, d = Math.max(Math.abs(x - 500) / 300, Math.abs(y - 540) / 360);
    data[i] = 40 + (x % 97); data[i + 1] = 70 + (y % 89); data[i + 2] = 120 + ((x + y) % 61);
    data[i + 3] = d <= 0.97 ? 255 : d >= 1 ? 0 : Math.round(255 * (1 - d) / 0.03);
  }
  return encodeRgba8Png({ width: size, height: size, data });
}

// Recorded on main 99d72f346b (three ArrayBuffer POSTs per size) for this exact input and request.
const MAIN_SHA256 = {
  rgba: 'eafc704087a920da02ce1a2c8654b6f63c247a875763183c0ff080865a5307e7',
  alpha: '49f21b896a5706e192247ba4740b224afe732dcde6e1d3898638811ba633cf3c',
  footprint: 'd29751f2649b32ff572b5e0a9f541ea660a50f94ff0beedfb0b692b924cc8025',
};

/** Main's transfer, verbatim (putBinary x3 with ArrayBuffer copies), timed in the same headless setup against a bare loopback server. */
async function mainTransferMedianMs(runs: number): Promise<number> {
  const server = createServer((req, res) => {
    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => { Buffer.concat(chunks); res.end('ok'); });
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>main transfer</title>');
  });
  await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', () => resolveListen()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const origin = `http://127.0.0.1:${address.port.toString()}/`;
  const sink = await startEgressSink();
  const browser = await chromium.launch({ ...headlessLaunchOptions({ channel: 'chromium' }), proxy: loopbackOnlyProxy(origin, sink.port) });
  try {
    const page = await browser.newPage();
    await page.goto(origin);
    const times = await page.evaluate(async count => {
      async function putBinary(url: string, data: ArrayBufferView): Promise<void> {
        const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const copy = new Uint8Array(view.byteLength);
        copy.set(view);
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: copy });
        if (!res.ok) throw new Error(String(res.status));
      }
      const rgba = new Uint8Array(4_000_000), alpha = new Float32Array(1_000_000), footprint = new Uint8Array(1_000_000);
      const out: number[] = [];
      for (let run = 0; run < count; run += 1) {
        const t0 = performance.now();
        await Promise.all([putBinary('/rgba', rgba), putBinary('/alpha', alpha), putBinary('/footprint', footprint)]);
        out.push(performance.now() - t0);
      }
      return out;
    }, runs);
    return median(times);
  } finally {
    await browser.close();
    await sink.close();
    server.close();
  }
}

it('posts each rendered size once, with main\'s bytes, in under 40% of main\'s transfer time', async () => {
  const bytes = syntheticProduct();
  const session = await startCatalogueEditorSession();
  const before = editorOutputTransferStats();
  try {
    for (let run = 0; run < 5; run += 1) {
      const rendered = await session.renderCandidate({
        bytes, fileName: 'product.png', cacheKey: sha256(bytes), backgroundHex: '#ffffff', shadow: 'keep', margin: 0.075,
        sizes: [{ name: 'square', width: 1000, height: 1000 }], toneAdjustment: null, markBinding: null,
      });
      expect(rendered.cutoutMethod).toBe('alpha-input');
      const size = rendered.sizes[0]!;
      expect([size.rgba.byteLength, size.canvasAlpha.byteLength, size.shadowFootprint.byteLength]).toEqual([4_000_000, 4_000_000, 1_000_000]);
      expect({ rgba: sha256(size.rgba), alpha: sha256(size.canvasAlpha), footprint: sha256(size.shadowFootprint) }).toEqual(MAIN_SHA256);
    }
  } finally {
    await session.close();
  }
  const after = editorOutputTransferStats();
  // One combined POST per size per render reached the Node middleware.
  expect(after.renderedSizePosts - before.renderedSizePosts).toBe(5);
  const transferMs = after.transferMs.slice(before.transferMs.length);
  expect(transferMs).toHaveLength(5);
  const mainMs = await mainTransferMedianMs(5);
  const newMs = median(transferMs);
  console.info(`[outputTransfer] median transfer per 1000x1000 size: new ${newMs.toFixed(1)} ms, main ${mainMs.toFixed(1)} ms`);
  expect(newMs).toBeLessThan(0.4 * mainMs);
}, 180_000 * loadScale);
