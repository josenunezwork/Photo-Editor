import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { Page } from '@playwright/test';

import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';

// Must stay equal to the Cache Storage bucket in src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts.
export const MODEL_CACHE = 'gimpshop-local-models-v1';

export interface LocalModelFile { readonly url: string; readonly file: string; readonly bytes: number }

export function localModelFiles(env: NodeJS.ProcessEnv = process.env, home = homedir()): LocalModelFile[] {
  const dir = env.GIMPSHOP_FILM_MODELS;
  const salient = dir ?? join(home, '.cache/gimpshop/models');
  const prompt = dir ?? join(home, '.gimpshop-tools/models/sam2-tiny');
  const { encoder, decoder, promptConst } = PROMPT_OBJECT_MODEL.files;
  return [
    { url: SALIENT_OBJECT_MODEL.url, file: join(salient, SALIENT_OBJECT_MODEL.fileName), bytes: SALIENT_OBJECT_MODEL.byteLength },
    ...[encoder, decoder, promptConst].map((part) => ({ url: part.url, file: join(prompt, part.url.split('/').at(-1)!), bytes: part.byteLength })),
  ];
}

// Must stay equal to the localStorage key in src/lib/segmentation/promptObjectModelChoice.ts.
const FINDER_YES = 'gimpshop.objectFinderAllowed.v1';

const CHUNK = 16 << 20;
const ROUTE = '/__film-model/';

export async function seedLocalModels(page: Page, origin: string, files: readonly LocalModelFile[] = localModelFiles()): Promise<void> {
  for (const { file, bytes } of files) {
    const size = await stat(file).then((info) => info.size, () => null);
    if (size !== bytes) throw new Error(`Model file ${size === null ? 'missing' : 'has the wrong size'}: ${file}. Set GIMPSHOP_FILM_MODELS to a folder that holds the model files.`);
  }
  const pattern = `${origin}${ROUTE}**`;
  await page.route(pattern, async (route) => {
    const [index, chunk] = new URL(route.request().url()).pathname.slice(ROUTE.length).split('/').map(Number);
    const entry = chunk === undefined ? undefined : files[index!];
    if (!entry) { await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }); return; }
    const start = chunk! * CHUNK;
    const body = Buffer.alloc(Math.min(CHUNK, entry.bytes - start));
    const handle = await open(entry.file);
    try { await handle.read(body, 0, body.length, start); } finally { await handle.close(); }
    await route.fulfill({ status: 200, contentType: 'application/octet-stream', body });
  });
  try {
    await page.goto(`${origin}${ROUTE}`);
    const stored = await page.evaluate(async ({ cacheName, route, entries }) => {
      const cache = await caches.open(cacheName);
      const sizes: number[] = [];
      for (const [index, entry] of entries.entries()) {
        const parts: Blob[] = [];
        for (let chunk = 0; chunk < entry.chunks; chunk += 1) parts.push(await (await fetch(`${route}${index.toString()}/${chunk.toString()}`)).blob());
        const file = new Blob(parts);
        sizes.push(file.size);
        await cache.put(entry.url, new Response(file, { headers: { 'content-type': 'application/octet-stream' } }));
      }
      return sizes;
    }, { cacheName: MODEL_CACHE, route: ROUTE, entries: files.map((entry) => ({ url: entry.url, chunks: Math.ceil(entry.bytes / CHUNK) })) });
    files.forEach((entry, index) => { if (stored[index] !== entry.bytes) throw new Error(`Only ${String(stored[index])} of ${entry.bytes.toString()} bytes reached the browser: ${entry.file}`); });
    await page.evaluate((key) => { localStorage.setItem(key, '1'); }, FINDER_YES);
  } finally {
    await page.unroute(pattern);
  }
}
