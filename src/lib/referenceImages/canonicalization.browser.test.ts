import { resolve } from 'node:path';

import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';

import {
  PNG_PALETTE_SENTINEL,
  pngWithPaletteSentinelFixture,
} from './testFixtures';

describe('generated-reference browser pixel canonicalization', () => {
  let server: ViteDevServer;
  let origin: string;

  beforeAll(async () => {
    server = await createServer({
      configFile: false,
      root: process.cwd(),
      logLevel: 'silent',
      // Config-free on purpose (no plugins, no service worker), so the repo's
      // `@/` alias must be mirrored here: NAV3 lane G made `@/` the only legal
      // spelling for imports that leave a directory, and the browser resolves
      // this module graph through this server, not through vite.config.ts.
      resolve: { alias: { '@': resolve(process.cwd(), 'src') } },
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    const localUrl = server.resolvedUrls?.local[0];
    if (!localUrl) throw new Error('Vite did not expose a local browser-test URL.');
    origin = localUrl;
  });

  afterAll(async () => {
    await server?.close();
  });

  it('stores only fresh PNG pixels and strips a valid non-text PLTE sentinel', async () => {
    const source = pngWithPaletteSentinelFixture();
    const sourceBytes = [...new Uint8Array(await source.arrayBuffer())];
    expect(new TextDecoder().decode(new Uint8Array(sourceBytes)))
      .toContain(PNG_PALETTE_SENTINEL);

    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(origin);
      const result = await page.evaluate(async ({ bytes, sentinel }) => {
        // Keep the import browser-native; Vitest otherwise rewrites a dynamic
        // import inside this serialized callback into an SSR-only helper.
        const module = await (0, eval)(
          'import("/src/lib/referenceImages/index.ts")',
        ) as typeof import('./index');
        const sourceBlob = new Blob([Uint8Array.from(bytes)], { type: 'image/png' });
        const databaseName = `canonical-browser-${crypto.randomUUID()}`;
        const repository = new module.GeneratedReferenceRepository({ databaseName });
        const binding = {
          schemaVersion: 1 as const,
          capability: 'image-edit' as const,
          provider: 'openai',
          model: 'gpt-image-1',
          promptSha256: 'a'.repeat(64),
          sources: [{
            role: 'source-image' as const,
            sha256: 'b'.repeat(64),
            mime: 'image/png' as const,
            byteLength: sourceBlob.size,
          }],
          output: {
            schemaVersion: 1 as const,
            mime: 'image/png' as const,
            width: 2,
            height: 2,
            quality: 'auto' as const,
            style: 'auto' as const,
            background: 'auto' as const,
            colorSpace: 'srgb' as const,
            seed: null,
          },
        };
        await repository.prepareReceipt({
          id: 'receipt-browser',
          idempotencyKey: 'action-browser',
          candidateId: 'candidate-browser',
          projectId: 'project-browser',
          binding,
        });
        const claim = await repository.claimDispatch('receipt-browser', Date.now() + 60_000);
        if (claim.status !== 'claimed') throw new Error('Browser receipt was not claimed.');
        const correlated = await repository.recordProviderRequestId(
          'receipt-browser',
          claim.attemptToken,
          'provider-request-browser',
        );
        const staged = await repository.stageSucceeded({
          receiptId: 'receipt-browser',
          attemptToken: claim.attemptToken,
          blob: sourceBlob,
          mime: 'image/png',
          candidate: {
            id: 'candidate-browser',
            projectId: 'project-browser',
            displayName: 'Browser canonical reference',
            expiresAt: null,
            provenance: {
              schemaVersion: 1,
              receiptId: correlated.id,
              requestFingerprint: correlated.requestFingerprint,
              providerRequestId: correlated.providerRequestId,
              binding: correlated.binding,
              generatedAt: Date.now(),
              canonicalization: module.GENERATED_REFERENCE_CANONICALIZATION,
            },
          },
        });
        const stored = await repository.getObject(staged.object.sha256);
        if (!stored) throw new Error('Canonical browser object was not persisted.');

        const pixels = async (blob: Blob) => {
          const bitmap = await createImageBitmap(blob);
          try {
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Browser pixel readback is unavailable.');
            context.drawImage(bitmap, 0, 0);
            return {
              width: bitmap.width,
              height: bitmap.height,
              rgba: [...context.getImageData(0, 0, bitmap.width, bitmap.height).data],
            };
          } finally {
            bitmap.close();
          }
        };

        const storedBytes = new Uint8Array(await stored.blob.arrayBuffer());
        const decodedText = new TextDecoder().decode(storedBytes);
        const sourcePixels = await pixels(sourceBlob);
        const storedPixels = await pixels(stored.blob);
        indexedDB.deleteDatabase(databaseName);
        return {
          sourcePixels,
          storedPixels,
          storedMime: stored.mime,
          storedBlobType: stored.blob.type,
          storedByteLength: stored.byteLength,
          actualByteLength: storedBytes.byteLength,
          containsSentinel: decodedText.includes(sentinel),
        };
      }, { bytes: sourceBytes, sentinel: PNG_PALETTE_SENTINEL });

      expect(result.containsSentinel).toBe(false);
      expect(result.storedMime).toBe('image/png');
      expect(result.storedBlobType).toBe('image/png');
      expect(result.storedByteLength).toBe(result.actualByteLength);
      expect(result.storedPixels).toEqual(result.sourcePixels);
      expect(result.storedPixels).toMatchObject({ width: 2, height: 2 });
    } finally {
      await browser.close();
    }
  }, 30_000);
});
