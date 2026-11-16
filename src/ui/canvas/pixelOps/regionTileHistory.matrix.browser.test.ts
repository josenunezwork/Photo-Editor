import { startModuleBrowser } from '@/test/moduleBrowser';
import { RASTER_MATRIX_TOOLS } from '@/test/rasterTileHistoryMatrixHarness';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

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
    const backend = harness.createCompositorMatrixBackend(compositor, width, height);
    try {
      const outcome = harness.runSmudgePencilLargePhotoSequence(backend);
      return { ...outcome, glError: canvas.getContext('webgl2')?.getError() ?? -1 };
    } finally {
      backend.dispose();
      canvas.remove();
    }
  });
}

async function runMatrixInBrowser(page: Page) {
  return page.evaluate(async () => {
    const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const harness = await (0, eval)(
      'import("/src/test/rasterTileHistoryMatrixHarness.ts")',
    ) as typeof import('@/test/rasterTileHistoryMatrixHarness');
    const width = 768;
    const height = 768;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    document.body.appendChild(canvas);
    const compositor = new Compositor(canvas);
    const backend = harness.createCompositorMatrixBackend(compositor, width, height);
    try {
      await harness.loadRasterMatrixFirstUseModules();
      const outcome = harness.executeOrderedToolPairMatrix(backend);
      return { ...outcome, glError: canvas.getContext('webgl2')?.getError() ?? -1 };
    } finally {
      backend.dispose();
      canvas.remove();
    }
  });
}

describe('raster tile history ordered overlapping tool matrix (native WebGL2)', () => {
  it('reproduces and verifies Smudge -> Pencil -> Undo -> Undo on a 17.9 MP photo', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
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
    } finally {
      await close();
    }
  }, 120_000);

  it('undoes and redoes every ordered overlapping pair across all 14 raster tools with bit-exact pixels', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await runMatrixInBrowser(page);
        expect(result.failures).toEqual([]);
        expect(result.passed).toBe(RASTER_MATRIX_TOOLS.length * RASTER_MATRIX_TOOLS.length);
        expect(result.glError).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 180_000);
});
