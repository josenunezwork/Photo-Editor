import { describe, expect, it } from 'vitest';
import { analysePhotoStatistics } from './photoStatistics';
import {
  appendSetPhotoFollowUpWords,
  compileSetPhotoOperations,
} from './setPhotoOperations';
import { readAskSetRequest } from './setRequestCompiler';

function uniformStats(rgb: readonly [number, number, number], highlightRgb?: readonly [number, number, number]) {
  const width = 64, height = 64;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    const isHi = highlightRgb !== undefined && i < 64;
    const c = isHi ? highlightRgb! : rgb;
    rgba[p] = c[0]; rgba[p + 1] = c[1]; rgba[p + 2] = c[2]; rgba[p + 3] = 255;
  }
  return analysePhotoStatistics(rgba, undefined, { width, height })!;
}

describe('setRequestCompiler', () => {
  it('compiles all canonical whole-set prompts and leaves single-photo requests to the single-photo compiler', () => {
    const consistent = readAskSetRequest('make all of these consistent: white background, same brightness', {
      hasOpenDocument: true,
      availableSetCount: 15,
    });
    expect(consistent).toMatchObject({
      scope: 'auto',
      subjectFilter: 'all',
      toneMatch: 'full',
      backgroundFill: {
        rgb: [255, 255, 255],
        hex: '#ffffff',
        frameSubject: true,
        shadow: 'keep',
      },
    });

    const products = readAskSetRequest('put every product on white', {
      hasOpenDocument: true,
      availableSetCount: 15,
    });
    expect(products).toMatchObject({
      subjectFilter: 'product',
      toneMatch: 'none',
      backgroundFill: {
        rgb: [255, 255, 255],
        frameSubject: true,
      },
    });

    const portraits = readAskSetRequest('give every portrait the same warm look as this one', {
      hasOpenDocument: true,
      availableSetCount: 15,
    });
    expect(portraits).toMatchObject({
      subjectFilter: 'portrait',
      referenceLook: {
        target: 'current',
        extraWords: 'warm look',
      },
    });

    const matchFirst = readAskSetRequest('match these to the first photo', {
      hasOpenDocument: false,
      availableSetCount: 15,
    });
    expect(matchFirst).toMatchObject({
      subjectFilter: 'all',
      referenceLook: {
        target: 'first',
        extraWords: null,
      },
    });

    const brighter = readAskSetRequest('make them all a bit brighter', {
      hasOpenDocument: true,
      availableSetCount: 6,
    });
    expect(brighter).toMatchObject({
      subjectFilter: 'all',
      directAdjustmentWords: 'make it a bit brighter',
      engineStepWords: null,
    });

    // Single-photo requests with an open document return null so single-photo Ask runs untouched.
    expect(readAskSetRequest('make it warmer', { hasOpenDocument: true, availableSetCount: 15 })).toBeNull();
    expect(readAskSetRequest('put this on white', { hasOpenDocument: true, availableSetCount: 15 })).toBeNull();
  });

  it('flags engine-only steps cleanly so cost can be shown before sending', () => {
    const engineSet = readAskSetRequest('put every product on a marble cafe table', {
      hasOpenDocument: true,
      availableSetCount: 8,
    });
    expect(engineSet).not.toBeNull();
    expect(engineSet!.engineStepWords).toContain('marble cafe table');
  });

  it('adapts per-photo brightness ceilings by measurement rather than applying one fixed scalar', () => {
    const intent = readAskSetRequest('make them all brighter', {
      hasOpenDocument: false,
      availableSetCount: 4,
    })!;
    const headroomStats = uniformStats([90, 90, 90], [160, 160, 160]);
    const nearClippedStats = uniformStats([150, 150, 150], [251, 251, 251]);

    const headroomOps = compileSetPhotoOperations({
      intent,
      size: { width: 2000, height: 1500 },
      statistics: headroomStats,
    });
    const nearClippedOps = compileSetPhotoOperations({
      intent,
      size: { width: 2000, height: 1500 },
      statistics: nearClippedStats,
    });

    const expA = headroomOps.find(op => op.kind === 'exposure');
    const expB = nearClippedOps.find(op => op.kind === 'exposure');
    expect(expA?.kind === 'exposure' && expA.exposureMilliEv).toBeGreaterThan(
      expB?.kind === 'exposure' ? expB.exposureMilliEv : 0,
    );

    // Follow-up complaint "too warm" cools only that photo's operation list.
    const cooled = appendSetPhotoFollowUpWords(
      headroomOps,
      'too warm',
      { width: 2000, height: 1500 },
      headroomStats,
    );
    const temp = cooled.find(op => op.kind === 'temperature');
    expect(temp?.kind === 'temperature' && temp.temperaturePermille).toBeLessThan(0);
  });
});
