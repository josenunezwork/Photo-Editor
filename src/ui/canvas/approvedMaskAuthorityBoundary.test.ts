import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');

// `approvedMaskAuthority.ts` is the only boot-path edge to itself,
// `spatialMaskStore.ts` and `localSegmentationAcceptedStore.ts`: measured
// 536.83 → 530.94 kB gzip boot when CanvasView stopped importing it eagerly.
// Byte fences cannot see the edge come back while the total stays under a cap,
// so the source shape is guarded here.
describe('approved-mask authority first-use boundary', () => {
  it('reaches the approved-mask authority only through an awaited first-use import', async () => {
    const canvas = await readFile(resolve(root, 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    expect(canvas).not.toMatch(
      /import\s*(?:type\s*)?\{[^}]*\}\s*from\s*'@\/lib\/automation\/spatial\/approvedMaskAuthority'/,
    );
    const loaded = canvas.indexOf("await import('@/lib/automation/spatial/approvedMaskAuthority')");
    const consumed = canvas.indexOf('consumeApprovedMaskCapabilityV2(');
    expect(loaded).toBeGreaterThan(-1);
    expect(consumed).toBeGreaterThan(loaded);
  });

  it('keeps the mask stores off the boot path by leaving Local Region Cleanup their only eager importer', async () => {
    const [authority, workspace] = await Promise.all([
      readFile(resolve(root, 'src/lib/automation/spatial/approvedMaskAuthority.ts'), 'utf8'),
      readFile(resolve(root, 'src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx'), 'utf8'),
    ]);
    expect(authority).toContain("from './spatialMaskStore'");
    expect(authority).toContain("from './localSegmentationAcceptedStore'");
    expect(workspace).toContain("from '@/lib/automation/spatial/spatialMaskStore'");
  });
});
