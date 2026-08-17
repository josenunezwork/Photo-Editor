/**
 * Healing is a safety/performance boundary: a small Spot Heal dab must never
 * regress to a document-sized CPU readback just because Sample Merged is on.
 * This pins the UI wiring while the transaction and pixel maths have their own
 * behavioural tests.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'), 'utf8');
const boundedSpot = source.slice(source.indexOf('const applyBoundedSpotHeal'), source.indexOf('const beginClone'));

describe('bounded Spot Heal wiring', () => {
  it('uses only regional source and target readbacks for a small dab', () => {
    expect(boundedSpot).toContain('readLayerRegionPixelsSrgb');
    expect(boundedSpot).toContain('readCompositeRegionPixelsSrgb');
    expect(boundedSpot).not.toContain('readLayerPixelsSrgb');
    expect(boundedSpot).not.toContain('readCompositePixelsSrgb');
  });

  it('pins the checked regional transaction and stale identity fence', () => {
    expect(boundedSpot).toContain('commitBoundedRegionPixelOpTransaction');
    expect(boundedSpot).toContain('live.document !== currentDocument');
    expect(boundedSpot).toContain('live.document.revision !== currentDocument.revision');
    expect(boundedSpot).toContain('bridge.applyImageRegion');
    expect(boundedSpot).toContain('restoreDrawableTilesChecked');
  });

  it('keeps automatic source selection to a 32px brush footprint', () => {
    expect(boundedSpot).toContain('toolOptions.brushSize / 2');
    expect(boundedSpot).toContain('For healing brushes above 32 px, Alt-click to set a checked source.');
  });
});
