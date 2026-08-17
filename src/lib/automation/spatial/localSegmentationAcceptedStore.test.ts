import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = resolve(import.meta.dirname, '../../..');

describe('accepted local-segmentation store issuer boundary', () => {
  it('allows only localSegmentation.ts to register an opaque accepted handle', () => {
    const mentions = (readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' }) as string[])
      .filter((entry) => /\.(?:ts|tsx)$/.test(entry) && !entry.endsWith('.test.ts') && !entry.endsWith('.test.tsx'))
      .map((entry) => ({
        path: entry.replace(/\\/g, '/'),
        source: readFileSync(resolve(sourceRoot, entry), 'utf8'),
      }))
      .filter(({ source }) => source.includes('registerAcceptedLocalSegmentationMask'))
      .map(({ path }) => path);
    expect(mentions).toEqual([
      'lib/automation/spatial/localSegmentation.ts',
      'lib/automation/spatial/localSegmentationAcceptedStore.ts',
    ]);
  });
});
