import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

async function runLargePhotoSmudgePencilInBrowser(page: Page) {
  return page.evaluate(async () => {
    const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const harness = await (0, eval)(
      'import("/src/test/rasterTileHistoryMatrixHarness.ts")',
    ) as typeof import('@/test/rasterTileHistoryMatrixHarness');
    const width = 5184;
    const height = 3456;
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    document.body.appendChild(canvas);
    const compositor = new Compositor(canvas);
    // Strokes use the GPU dab evaluator only once the editor's first-use fetch has finished.
    await compositor.loadGpuPaint();
    const backend = harness.createCompositorMatrixBackend(compositor, width, height);
    try {
      await harness.prepareRasterMatrix();
      const outcome = harness.runSmudgePencilLargePhotoSequence(backend);
      return { ...outcome, glError: canvas.getContext('webgl2')?.getError() ?? -1 };
    } finally {
      backend.dispose();
      canvas.remove();
    }
  });
}

describe('raster tile history ordered overlapping tool matrix (native WebGL2)', () => {
  // One browser and module server for the file; each test still gets its own page, so its own engine and GL context.
  let moduleBrowser: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { moduleBrowser = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await moduleBrowser?.close(); });

  it('reproduces and verifies Smudge -> Pencil -> Undo -> Undo on a 17.9 MP photo with async PBO settlement', async () => {
    const page = await moduleBrowser.browser.newPage();
    try {
      await page.goto(moduleBrowser.url);
      const result = await runLargePhotoSmudgePencilInBrowser(page);
      expect(result).toEqual({
        undoError: null,
        undoCountAfterUndo2: 0,
        redoCountAfterUndo2: 2,
        undoCount: 2,
        redoCount: 0,
        toasts: [],
        smudgeChanged: true,
        pencilChanged: true,
        undo1Exact: true,
        undo1Detail: null,
        undo2Exact: true,
        undo2Detail: null,
        redo1Exact: true,
        redo2Exact: true,
        glError: 0,
      });
    } finally {
      await page.close();
    }
  }, 120_000);
});
