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
// The whole-layer jobs carry the same fence in the parts they load on first use.
const rasterFences = ['CanvasView.tsx', 'pixelOps/wholeLayerPixelOpRun.ts', 'pixelOps/matchColorRun.ts']
  .map((path) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', path), 'utf8')).join('\n');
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
    expect(source).toContain('healing.spacing.extend(healing.endpoint, (point) => healing.dabs.append(point))');
    expect(source).toContain('healing.dabs.release(complete)');
    expect(source).toContain('healStrokeRef.current?.pointerId === event.pointerId) cancelHealStroke()');
  });

  it('blocks document transitions and competing raster operations during healing', () => {
    expect(canvasSource).toContain('|| healStrokeRef.current !== null');
    expect(rasterFences.match(/healStrokeRef.current\?\.layerId === layerId/g)).toHaveLength(6);
    expect(canvasSource).toContain('healStrokeRef.current?.cancel()');
  });

  it('keeps automatic source selection to a 96px brush footprint', () => {
    expect(boundedSpot).toContain('healEffectiveDiameter(toolOptions.brushSize, toolOptions.healAutomatic === true)');
    expect(boundedSpot).toContain('const radius = diameter / 2');
    expect(boundedSpot).toContain('!spotHealAutomaticSearchPlan(radius)');
    // The refusal above the cliff is the copy module's, not a second sentence
    // written here: the constant is what states the 96 px boundary, and it has
    // to state a route a device without an Alt key can take.
    expect(boundedSpot).toContain('paintStrokeCopy.healCheckedSourceRefusal');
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

describe('Sampled healing Aligned / Fixed', () => {
  const typesSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'interactionTypes.ts'), 'utf8');
  const healEntry = source.slice(source.indexOf("if (mode === 'heal') {", source.indexOf('const beginClone')), source.indexOf('return cloneSessionMachine.begin('));

  it('keeps one source offset per stroke instead of a picked point and press origin', () => {
    const healSession = typesSource.slice(typesSource.indexOf('export interface HealSession'), typesSource.indexOf('export interface CloneSession'));
    expect(healSession).toContain('sourceOffset: LocalPoint | null;');
    expect(healSession).not.toMatch(/\n\s+origin: LocalPoint;/);
    expect(boundedSpot).toContain('const sourcePoint = session.sourceOffset ? {');
    expect(boundedSpot).toContain('x: docPoint.x + session.sourceOffset.x');
    expect(boundedSpot).not.toContain('session.origin');
  });

  it("takes Clone's Aligned offset and moves it only after the first dab lands", () => {
    expect(healEntry).toContain('cloneSampleOffset(source, docPoint, cloneAlignedOffsetRef.current, toolOptions.cloneAligned)');
    const firstDab = healEntry.indexOf('if (!applyBoundedSpotHeal(docPoint))');
    const write = healEntry.indexOf('cloneAlignedOffsetRef.current = sampled.nextAlignedOffset');
    expect(firstDab).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(firstDab);
  });
});

describe('Sampled healing preview shows the pixels the stroke uses', () => {
  it('the hover swatch follows a Healing stroke in progress, Fixed or Aligned', () => {
    const preview = canvasSource.slice(canvasSource.indexOf('const previewSource = clonePreviewSourcePoint('), canvasSource.indexOf('const sourceIsValid ='));
    expect(preview).toContain("activeStrokeOffset: strokeSamples ? stroke.sampleOffset : activeTool === 'heal' ? healStrokeRef.current?.sourceOffset ?? null : null,");
  });

  it('the edge readout measures the source the next press would sample', () => {
    const readout = source.slice(source.indexOf('const updateHealEdgeReadout'), source.indexOf('const clearHealEdgeReadout'));
    expect(readout).toContain('cloneSampleOffset(picked, docPoint, cloneAlignedOffsetRef.current, options.cloneAligned)');
  });
});
