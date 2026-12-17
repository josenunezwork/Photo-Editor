// The MozJPEG glue must never ride in a chunk the service worker installs up front or the export worker loads eagerly.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';
import { offlineTier } from './offline-plan';
import { buildPrecacheManifest } from './sw-build';

const root = resolve(import.meta.dirname, '..');
const GLUE_SOURCES = ['src/lib/export/mozjpegEncode.ts', 'src/lib/export/mozjpegRegister.ts'] as const;

describe('MozJPEG glue chunk placement', () => {
  it.each(GLUE_SOURCES)('%s is not pinned into a precached or eagerly loaded chunk', (source) => {
    const chunk = manualChunkForPinnedSource(`${root}/${source}`, 'standalone');
    expect(chunk).toBeDefined();
    expect(chunk).not.toBe('image-codecs');
    const emitted = emittedChunkFileName(chunk!).replace('[name]-[hash]', `${chunk}-AbCd1234`);
    expect(offlineTier(emitted)).not.toBe('install');
    expect(JSON.parse(buildPrecacheManifest([emitted])) as string[]).not.toContain(`./${emitted}`);
  });

  it('both glue sources share one lazy chunk', () => {
    const chunks = new Set(GLUE_SOURCES.map((source) => manualChunkForPinnedSource(`${root}/${source}`, 'standalone')));
    expect(chunks.size).toBe(1);
  });

  it('the export worker loads the glue by dynamic import only, never statically', () => {
    const worker = readFileSync(resolve(root, 'src/lib/export/exportEncode.worker.ts'), 'utf8');
    expect(worker).not.toMatch(/^import\s+['"]\.\/mozjpegRegister['"]/mu);
    expect(worker).toMatch(/await import\('\.\/mozjpegRegister'\)/u);
  });
});
