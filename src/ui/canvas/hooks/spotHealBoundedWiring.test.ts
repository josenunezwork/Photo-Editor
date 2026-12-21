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

import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'), 'utf8');
const canvasSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../CanvasView.tsx'), 'utf8');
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
    expect(boundedSpot).toContain('rects: healStrokeTileRects(targetRect, target.width, target.height)');
  });

  it('collects dabs before publishing one History command', () => {
    expect(boundedSpot).toContain('session.tiles.append(diff)');
    expect(boundedSpot).not.toContain("commitRegionTileCommand('Healing brush'");
    expect(source).toContain("commitRegionTileCommand('Healing brush', healing.target, diff");
    expect(source).toContain('healing.spacing.extend(docPoint, (point) => healing.dabs.append(point))');
    expect(source).toContain('healing.dabs.release(complete)');
    expect(source).toContain('healStrokeRef.current?.pointerId === event.pointerId) cancelHealStroke()');
  });

  it('blocks document transitions and competing raster operations during healing', () => {
    expect(canvasSource).toContain('|| healStrokeRef.current !== null');
    expect(canvasSource.match(/healStrokeRef.current\?\.layerId === layerId/g)).toHaveLength(6);
    expect(canvasSource).toContain('healStrokeRef.current?.cancel()');
  });

  it('keeps automatic source selection to a 96px brush footprint', () => {
    expect(boundedSpot).toContain('healEffectiveDiameter(toolOptions.brushSize, toolOptions.healAutomatic === true)');
    expect(boundedSpot).toContain('const radius = diameter / 2');
    expect(boundedSpot).toContain('!spotHealAutomaticSearchPlan(radius)');
    // The refusal above the cliff is the copy module's, not a second sentence
    // written here: the constant is what states the 96 px boundary, and it has
    // to state a route a device without an Alt key can take.
    expect(boundedSpot).toContain('toolOptionsBarCopy.healCheckedSourceRefusal');
    expect(toolOptionsBarCopy.healCheckedSourceRefusal).toContain('96 px');
    expect(toolOptionsBarCopy.healCheckedSourceRefusal).toContain(toolOptionsBarCopy.cloneSourceArm);
  });
});

describe('Healing source overlay', () => {
  const overlaySource = canvasSource.slice(
    canvasSource.indexOf('const pickedSource = cloneSourcePoint('),
    canvasSource.indexOf('const tracksCursor = overlayUsesLiveCursor('),
  );

  it('draws no Clone source marker, badge, connector or swatch in Automatic healing', () => {
    // `sourcePoint` gates the marker block, its swatch and the repaint signature
    // together; null sends the draw to the branch that resets the swatch cache.
    expect(overlaySource).toContain("(activeTool === 'heal' && toolOptions.healAutomatic !== false)");
    expect(overlaySource).toMatch(/healAutomatic !== false\)\n\s+\|\| \(activeTool === 'clone'/);
    expect(canvasSource).toContain("if ((activeTool === 'clone' || activeTool === 'heal') && sourcePoint && document) {");
  });
});
