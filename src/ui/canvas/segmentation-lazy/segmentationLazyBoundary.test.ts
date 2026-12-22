import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../../..');

describe('local segmentation first-use source boundary', () => {
  it('keeps CanvasView at an explicit retryable first-use import and the LiteRT runtime inside the bounded directory', async () => {
    const [canvas, host, runtime, config] = await Promise.all([
      readFile(resolve(root, 'src/ui/canvas/CanvasView.tsx'), 'utf8'),
      readFile(resolve(root, 'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx'), 'utf8'),
      readFile(resolve(root, 'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts'), 'utf8'),
      readFile(resolve(root, 'vite.config.ts'), 'utf8'),
    ]);
    expect(canvas).toContain("import('./segmentation-lazy/LocalSegmentationSelectionHost')");
    expect(canvas).not.toContain("import('./LocalSegmentationSelectionDialog')");
    expect(canvas).not.toContain('localSegmentationRuntime');
    expect(host).toContain("from './LocalSegmentationSelectionDialog'");
    expect(host).toContain("domain: 'gimpshop-web:local-selection-source:v1'");
    expect(host).toContain('runtime.initialize(controller.signal)');
    expect(runtime).toContain("import('@litertjs/core')");
    expect(config).toContain('LocalSegmentationSelectionDialog.tsx');
    expect(config).toContain('automation/spatial/localSegmentation.ts');
  });

  it('records the honest cold-offline failure copy before the host can request a composite readback', async () => {
    const canvas = await readFile(resolve(root, 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const failure = canvas.indexOf('This feature needs to load once while you’re online.');
    const capture = canvas.indexOf('captureSource={captureLocalSegmentationSource}');
    expect(failure).toBeGreaterThan(-1);
    expect(capture).toBeGreaterThan(failure);
    // The boundary also catches a render error after the photo was read.
    expect(canvas).not.toContain('Your photo was not read or changed.');
    expect(canvas).toContain('while you’re online. Your photo is unchanged.');
    expect(canvas).toContain('Try Again');
  });
});
