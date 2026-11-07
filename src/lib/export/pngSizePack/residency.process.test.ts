import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildPrecacheManifest, standalonePrecachePaths } from '@/../scripts/sw-build';
import { PRECACHE_ON_DEMAND_PATH_SEGMENTS, NON_AGENT_ON_DEMAND_JS_ROOTS } from '@/../scripts/check-bundle-budget';
it('routes optional UI and library separately from install precache and keeps workers first-use', () => {
  const vite = readFileSync('vite.config.ts', 'utf8');
  expect(vite).toContain("{ chunk: 'image-size-pack', match: 'prefix', path: 'src/ui/projects/image-size-pack-lazy/' }");
  expect(vite).toContain("{ chunk: 'image-size-pack', match: 'prefix', path: 'src/lib/export/pngSizePack/' }");
  expect(vite).toContain("if (chunkName === 'image-size-pack') return 'image-size-pack-lazy/[name]-[hash].js'");
  expect(PRECACHE_ON_DEMAND_PATH_SEGMENTS).toContain('image-size-pack-lazy/');
  expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain('image-size-pack-lazy');
  const paths = standalonePrecachePaths(['index.js'], [], [], { imageSizePack: ['image-size-pack-test.js'] });
  expect(paths).not.toContain('image-size-pack-lazy/');
  expect(buildPrecacheManifest(['image-size-pack-lazy/image-size-pack-test.js'])).not.toContain('image-size-pack-lazy/');
});
