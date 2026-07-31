import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(import.meta.dirname, 'CanvasView.tsx'), 'utf8');

describe('CanvasView Agent capability bridge', () => {
  it('fences the estimator to the exact current object and all live WebGL prerequisites', () => {
    expect(source).toContain('const assessAgentCanvasCapability = useCallback(');
    expect(source).toContain('state.document !== expectedDocument');
    expect(source).toContain('!compositor || !state.resourceBridge || state.document !== expectedDocument || !renderPrecision');
    expect(source).toContain('compositor.gl.isContextLost()');
    expect(source).toContain('maxTextureSize: compositor.caps.maxTextureSize');
    expect(source).toContain('precision: renderPrecision');
  });

  it('maps only the two closed executor requests and publishes the synchronous callback', () => {
    expect(source).toContain("? { kind: 'resize-canvas', width: request.width, height: request.height }");
    expect(source).toContain("{ kind: 'add-text-layer', width: request.width, height: request.height }");
    expect(source).toContain('assessAgentCanvasCapability,');
    expect(source).not.toContain('JSON.stringify(estimate)');
  });

  it('publishes the checked Agent text installer through the current renderer bridge', () => {
    expect(source).toContain('installLayerPixelsChecked: (layer, width, height, pixels) => compositor.installLayerPixelsChecked(layer, width, height, pixels)');
  });

  it('uses one GPU-bounded document readback for a byte-bounded preview without changing other scopes', () => {
    expect(source).toContain("if (scope === 'document') {");
    expect(source).toContain('const boundedMaxEdge = Math.max(64, Math.floor(maxEdge ?? 768));');
    expect(source).toContain('const pixels = compositor.captureCompositeSample(currentDocument, boundedMaxEdge);');
    expect(source).toContain("checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');");
    expect(source).toContain('const pixels = scopedExportPixels(compositor, currentDocument, scope);');
    expect(source).toContain('Document changed during bounded preview readback.');
  });

  it('returns non-bounded snapshots through the exact null-prototype preview boundary', () => {
    expect(source).toContain("import { createExactCompositeSnapshot, encodeBoundedCompositeSnapshot } from './boundedCompositeSnapshot';");
    expect(source).toContain('return createExactCompositeSnapshot(blob, dataUrl, height, pixels.height, pixels.width, width);');
  });
});
