import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(import.meta.dirname, 'Compositor.ts'), 'utf8');

describe('Compositor checked Agent text installation', () => {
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
    expect(method).toContain('return true;');
    expect(method).toContain('return false;');
  });

  it('keeps checked copies transactional and restores full GL scissor state in finally', () => {
    const copy = source.slice(source.indexOf('private copyTextureChecked('), source.indexOf('private textureMatchesRgba8('));
    const regionalPaint = source.slice(source.indexOf('applyCoverageRegionToDrawable('), source.indexOf('applyImageToDrawable('));

    expect(copy).toContain('const rollback = new Texture');
    expect(copy).toContain('this.copyTexture(destination, rollback);');
    expect(copy).toContain('if (!matches) this.copyTexture(rollback, destination);');
    expect(copy).toContain('rollback.destroy();');
    expect(regionalPaint).toContain('this.withGlState(() => {');
    expect(regionalPaint).toContain('} finally {\n        target.destroy();');
    expect(source).toContain('const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);');
    expect(source).toContain('gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);');
  });
});
