import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('../CanvasView.tsx', import.meta.url)), 'utf8');
const INSPECTOR = readFileSync(fileURLToPath(new URL('./PixelProvenanceInspector.tsx', import.meta.url)), 'utf8');

describe('Pixel Provenance first-use boundary', () => {
  it('does not request evaluator or inspector modules before the human one-shot action', () => {
    expect(CANVAS_VIEW).toContain("void import('./overlay/PixelProvenanceInspector')");
    expect(CANVAS_VIEW).toContain("void import('@/lib/pixelOps/pixelProvenance').then");
    expect(CANVAS_VIEW).toContain('beginPixelProvenanceInspection');
  });

  it('contains a failed cold offline import without unmounting the editor', () => {
    expect(CANVAS_VIEW).toContain('setPixelProvenanceInspectorUnavailable(true)');
    expect(CANVAS_VIEW).toContain('Pixel provenance could not load. Your document is still open. Check your connection, then open it again.');
    expect(CANVAS_VIEW).toContain('pixelProvenanceInspectorUnavailable ? (');
    expect(INSPECTOR).toContain('class PixelProvenanceInspectorBoundary');
  });

  it('has deterministic loading and warm-cache copy around the scoped lazy boundary', () => {
    expect(CANVAS_VIEW).toContain('Loading pixel provenance inspector…');
    expect(CANVAS_VIEW).toContain('setPixelProvenanceInspector(() => module.PixelProvenanceInspector)');
  });
});
