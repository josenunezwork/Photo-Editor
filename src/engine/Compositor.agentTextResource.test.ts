import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { Compositor } from './Compositor';
import { createRasterLayer } from '@/model/Layer';

const source = readFileSync(resolve(import.meta.dirname, 'Compositor.ts'), 'utf8');

describe('Compositor checked Agent text installation', () => {
  it('keeps the raw WebGL context outside ordinary compositor callers', () => {
    const readRawContext = (compositor: Compositor) => {
      // @ts-expect-error The raw context is private; callers use checked Compositor methods.
      void compositor.gl;
    };
    void readRawContext;
    expect(source).toContain('private readonly gl: WebGL2RenderingContext;');
  });
  it('fails closed for unavailable context, invalid exact bytes, stale resources, and cleans partial work', () => {
    const method = source.slice(source.indexOf('installLayerPixelsChecked('), source.indexOf('duplicateLayerTexture('));
    expect(method).toContain('this.gl.isContextLost()');
    expect(method).toContain("layer.type !== 'raster'");
    expect(method).toContain('expected.w !== width || expected.h !== height');
    expect(method).toContain('pixels.byteLength !== expectedBytes');
    expect(method).toContain('this.resources.getTexture(layer.id) !== null');
    expect(method).toContain('this.disposeLayerResource(layer.id);');
  });

  it('requires allocation, upload, conversion, and final exact resource residency before success', () => {
    const method = source.slice(source.indexOf('installLayerPixelsChecked('), source.indexOf('duplicateLayerTexture('));
    expect(method).toContain('this.resources.createLayerSourceTexture(layer)');
    expect(method).toContain('upload.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE)');
    expect(method).toContain('this.convertProgram.use()');
    expect(method).toContain('installed !== destination || installed.width !== width || installed.height !== height');
    expect(method).toContain('this.textureMatchesRgba8(installed, width, height, pixels)');
    // Every texel is still compared, on the GPU, before the upload texture is destroyed.
    expect(method).toContain('this.readback.verifyInstalledMatchesUploadRgba8Sync(installed, upload, width, height)');
    expect(method.indexOf('verifyInstalledMatchesUploadRgba8Sync')).toBeLessThan(method.indexOf('upload.destroy()'));
    expect(method).toContain('return true;');
    expect(method).toContain('return false;');
  });

  it('stages checked text replacements before publishing over a live source', () => {
    const method = source.slice(source.indexOf('replaceLayerPixelsChecked('), source.indexOf('layerResourceMatches('));
    expect(method).toContain("const stageId = '__text-stage-'");
    expect(method).toContain('this.installLayerPixelsChecked(stage, width, height, pixels)');
    expect(method).toContain('this.resources.replaceLayerSourceFromStage(layer.id, stageId)');
    expect(method).toContain('let transferred = false;');
    expect(method).toContain('} finally {\n      if (!transferred) this.disposeLayerResource(stageId);');
    expect(method).toContain('this.disposeLayerResource(stageId);');
    expect(method).not.toContain('this.ops.invalidateLayer(layer.id);');
    expect(method).not.toContain('this.invalidate();');
    expect(method.indexOf('this.bumpLayerSourceRevision(layer.id);')).toBeLessThan(
      method.indexOf('this.resources.replaceLayerSourceFromStage(layer.id, stageId)'),
    );
  });

  it('releases an admitted stage when the final resource-map swap throws', () => {
    const disposeLayerResource = vi.fn();
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      disposeLayerResource,
      installLayerPixelsChecked: vi.fn(() => true),
      nextAtomicTextStageId: 0,
      resources: { replaceLayerSourceFromStage: () => { throw new Error('out of memory'); } },
    }) as unknown as Compositor;
    const layer = createRasterLayer({ id: 'text-layer', name: 'Text', width: 1, height: 1 });

    expect(compositor.replaceLayerPixelsChecked(layer, 1, 1, new Uint8Array(4))).toBe(false);
    expect(disposeLayerResource).toHaveBeenCalledWith('__text-stage-text-layer-0');
  });

  it('does not transfer an admitted stage when target revision bookkeeping throws', () => {
    const disposeLayerResource = vi.fn();
    const replaceLayerSourceFromStage = vi.fn(() => true);
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      bumpLayerSourceRevision: () => { throw new Error('out of memory'); },
      disposeLayerResource,
      installLayerPixelsChecked: vi.fn(() => true),
      nextAtomicTextStageId: 0,
      resources: { replaceLayerSourceFromStage },
      sourceRevisions: new Map<string, number>(),
    }) as unknown as Compositor;
    const layer = createRasterLayer({ id: 'text-layer', name: 'Text', width: 1, height: 1 });

    expect(compositor.replaceLayerPixelsChecked(layer, 1, 1, new Uint8Array(4))).toBe(false);
    expect(replaceLayerSourceFromStage).not.toHaveBeenCalled();
    expect(disposeLayerResource).toHaveBeenCalledWith('__text-stage-text-layer-0');
  });

  it('exposes only a bounded read-only residency witness', () => {
    const witness = source.slice(source.indexOf('layerResourceMatches('), source.indexOf('duplicateLayerTexture('));
    expect(witness).toContain('this.resources.getTexture(layerId)');
    expect(witness).toContain('texture.width === width');
    expect(witness).toContain('texture.height === height');
    expect(witness).toContain('this.gl.isContextLost()');
    expect(witness).toContain('texture === record.texture');
    expect(witness).toContain('texture.storageMutationGeneration === record.textureStorageMutationGeneration');
    expect(witness).toContain('(record.mask?.storageMutationGeneration ?? null) === record.maskStorageMutationGeneration');
    expect(witness).toContain('(this.sourceRevisions.get(record.layerId) ?? 0) === record.sourceRevision');
    expect(witness).toContain('return this.resources.getTexture(layerId) === null');
    expect(witness).toContain('captureDocumentResourceWitness(document: Document)');
    expect(witness).toContain('this.resources.getMask(layer.id)');
    expect(witness).toContain('this.resources.getMaskGeneration(layer.id)');
    expect(witness).toContain('textureStorageMutationGeneration: this.resources.getTexture(layer.id)?.storageMutationGeneration ?? null');
    expect(witness).toContain('maskStorageMutationGeneration: this.resources.getMask(layer.id)?.storageMutationGeneration ?? null');
    expect(witness).toContain('The paired exact model witness binds selection id and bytes.');
    expect(witness).not.toContain('this.resources.getSelectionTexture()');
    expect(witness).toContain('documentResourceWitnessMatches(witness: DocumentResourceResidencyWitnessV1)');
  });

  it('keeps checked copies transactional and restores full GL scissor state in finally', () => {
    const copy = source.slice(source.indexOf('private copyTextureChecked('), source.indexOf('private textureMatchesRgba8('));
    const regionalPaint = source.slice(source.indexOf('applyCoverageRegionToDrawable('), source.indexOf('applyImageToDrawable('));

    expect(copy).toContain('rollback ??= new Texture');
    expect(copy).toContain('this.copyTexture(destination, rollback);');
    expect(copy).toContain('if (!matches) this.copyTexture(rollback, destination);');
    expect(copy).toContain('if (lease) this.pool.release(lease);');
    expect(copy).toContain('else rollback?.destroy();');
    expect(regionalPaint).toContain('this.withGlState(() => {');
    expect(regionalPaint).toContain('} finally {\n        target.destroy();');
    expect(source).toContain('const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);');
    expect(source).toContain('gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);');
  });
});
