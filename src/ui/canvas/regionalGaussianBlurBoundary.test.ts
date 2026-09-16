import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');

// `CanvasView`'s eager import of `spatialRegionalGaussianBlur.ts` was the last
// boot-path edge to it and, through it, to `regionalBlurSourceBound.ts`:
// measured 524.75 → 523.45 kB gzip boot when it became an awaited first-use
// import (entry 202.15 → 200.85; install-precache 1067.87 → 1069.09 for the two
// new `assets/` chunks of framing — the graph stays precached and offline-safe).
// The byte fences cannot see the eager edge come back while the total stays
// under a cap, so the source shape is guarded here.
describe('regional Gaussian blur first-use boundary', () => {
  it('reaches the blur module from CanvasView only through an awaited first-use import', async () => {
    const canvas = await readFile(resolve(root, 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    expect(canvas).not.toMatch(
      /import\s+\{[^}]*\}\s+from\s+'\.\/pixelOps\/spatialRegionalGaussianBlur'/,
    );
    expect(canvas).toMatch(
      /import\s+type\s+\{[^}]*\}\s+from\s+'\.\/pixelOps\/spatialRegionalGaussianBlur'/,
    );
    const loaded = canvas.indexOf("await import('./pixelOps/spatialRegionalGaussianBlur')");
    const validated = canvas.indexOf('validateRegionalGaussianBlurMask(snapshot)');
    expect(loaded).toBeGreaterThan(-1);
    expect(validated).toBeGreaterThan(loaded);
  });

  it('keeps the fixed source bound off the boot path by leaving the blur module its only eager importer there', async () => {
    const [blur, workspace] = await Promise.all([
      readFile(resolve(root, 'src/ui/canvas/pixelOps/spatialRegionalGaussianBlur.ts'), 'utf8'),
      readFile(resolve(root, 'src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx'), 'utf8'),
    ]);
    expect(blur).toContain("from '@/lib/automation/spatial/regionalBlurSourceBound'");
    expect(workspace).toContain("from '@/lib/automation/spatial/regionalBlurSourceBound'");
  });
});
