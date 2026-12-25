import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

async function runLiquifyInBrowser(page: Page) {
  return page.evaluate(async () => {
    const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const harness = await (0, eval)(
      'import("/src/test/rasterTileHistoryMatrixHarness.ts")',
    ) as typeof import('@/test/rasterTileHistoryMatrixHarness');
    // Non-square and above the 512-cell grid cap, so the grid is coarser than the
    // layer (512 x 320 cells) and the two axes cannot be confused for each other.
    const width = 1024;
    const height = 640;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    document.body.appendChild(canvas);
    const compositor = new Compositor(canvas);
    const backend = harness.createCompositorMatrixBackend(compositor, width, height);
    try {
      await harness.prepareRasterMatrix();
      const outcome = harness.runLiquifyStrokeSequence(backend);
      return { ...outcome, glError: canvas.getContext('webgl2')?.getError() ?? -1 };
    } finally {
      backend.dispose();
      canvas.remove();
    }
  });
}

describe('Liquify on a real WebGL2 layer', () => {
  it('warps the pixels under the brush along the drag, retains only touched tiles, and undoes bit-exactly', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await runLiquifyInBrowser(page);

        expect(result.toasts).toEqual([]);
        expect(result.firstStrokeChanged).toBe(true);
        expect(result.secondStrokeChanged).toBe(true);

        // The warp lands under the brush, already while dragging, and never in
        // the band mirrored about the horizontal centre line.
        expect(result.midDragUnderChanged).toBe(true);
        expect(result.midDragMirrorChanged).toBe(false);
        expect(result.underChanged).toBe(true);
        expect(result.mirrorChanged).toBe(false);

        // Push moves content with the cursor: dragging right brings in pixels
        // from the left (lower R) without shifting rows; dragging down brings in
        // pixels from above (lower G).
        const [r0, g0] = result.horizontalProbe.before;
        const [r1, g1] = result.horizontalProbe.after;
        expect(r1).toBeLessThan(r0! - 10);
        expect(Math.abs(g1! - g0!)).toBeLessThanOrEqual(1);
        expect(result.verticalProbe.after[1]).toBeLessThan(result.verticalProbe.before[1]! - 10);

        // Each stroke keeps the tiles it touched, not two whole-layer snapshots.
        expect(result.strokes.map((stroke) => stroke.label)).toEqual(['Liquify', 'Liquify']);
        for (const stroke of result.strokes) {
          expect(stroke.memoryBytes).toBeGreaterThan(0);
          expect(stroke.memoryBytes!).toBeLessThan(result.fullLayerBytes / 2);
        }

        expect(result.undoError).toBeNull();
        expect(result.undo1Exact).toBe(true);
        expect(result.undo2Detail).toBeNull();
        expect(result.undo2Exact).toBe(true);
        expect(result.redo1Exact).toBe(true);
        expect(result.redo2Exact).toBe(true);
        expect(result.glError).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 120_000);
});
