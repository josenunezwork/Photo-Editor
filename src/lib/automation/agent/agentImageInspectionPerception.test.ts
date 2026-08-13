/**
 * ADR 0031/0033 perception metrics: luminance histogram, zone statistics,
 * gray-world white balance, saturation, and host-supplied selection coverage.
 * Everything stays inside the established bounded-sample/bp/digest discipline.
 */
import { describe, expect, it } from 'vitest';

import {
  captureAgentImageInspectionV1,
  inspectAgentImageV1,
} from './agentImageInspection';
import {
  parseAgentImageInspectionResultV1,
} from './agentRunProtocol';

function pixels(colors: readonly (readonly [number, number, number, number])[]): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(colors.length * 4);
  colors.forEach(([r, g, b, a], index) => {
    data[index * 4] = r; data[index * 4 + 1] = g; data[index * 4 + 2] = b; data[index * 4 + 3] = a;
  });
  return { width: colors.length, height: 1, data };
}

const OPAQUE_WHITE = [255, 255, 255, 255] as const;
const OPAQUE_BLACK = [0, 0, 0, 255] as const;
const OPAQUE_MID = [128, 128, 128, 255] as const;

describe('luminance-histogram', () => {
  it('reports 16 flat bp bins that cover the full weight', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['luminance-histogram'] },
      pixels([OPAQUE_BLACK, OPAQUE_BLACK, OPAQUE_WHITE, OPAQUE_WHITE]),
    );
    expect(result).not.toBeNull();
    const bins = result!.metrics['luminance-histogram'] as Record<string, number>;
    expect(Object.keys(bins).sort()).toHaveLength(16);
    expect(bins.bin00).toBe(5000);
    expect(bins.bin15).toBe(5000);
    const total = Object.values(bins).reduce((sum, bin) => sum + bin, 0);
    expect(total).toBe(10_000);
    // The bimodal-vs-flat distinction p01/p50/p99 cannot express (G-list).
    expect(bins.bin07 ?? 0).toBe(0);
  });
});

describe('zone-stats', () => {
  it('reports per-zone means and clip shares as a flat 9-key bp record', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['zone-stats'] },
      pixels([OPAQUE_BLACK, OPAQUE_MID, OPAQUE_WHITE]),
    );
    const zones = result!.metrics['zone-stats'] as Record<string, number>;
    expect(Object.keys(zones).sort()).toEqual([
      'highlightsClippedHi', 'highlightsClippedLo', 'highlightsMean',
      'midtonesClippedHi', 'midtonesClippedLo', 'midtonesMean',
      'shadowsClippedHi', 'shadowsClippedLo', 'shadowsMean',
    ]);
    expect(zones.shadowsMean).toBe(0);
    expect(zones.shadowsClippedLo).toBe(10_000);
    expect(zones.shadowsClippedHi).toBe(0);
    expect(zones.midtonesMean).toBe(5020); // encoded 128/255 in bp
    expect(zones.highlightsMean).toBe(10_000);
    expect(zones.highlightsClippedHi).toBe(10_000);
  });

  it('reports empty zones as zeros instead of guessing', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['zone-stats'] },
      pixels([OPAQUE_MID, OPAQUE_MID]),
    );
    const zones = result!.metrics['zone-stats'] as Record<string, number>;
    expect(zones.shadowsMean).toBe(0);
    expect(zones.highlightsMean).toBe(0);
    expect(zones.midtonesMean).toBe(5020);
  });
});

describe('white-balance', () => {
  it('reports gray-world channel ratios as bp of 2.0 with 5,000 = balanced', async () => {
    const neutral = await inspectAgentImageV1(
      { scope: 'document', metrics: ['white-balance'] },
      pixels([OPAQUE_MID, OPAQUE_WHITE]),
    );
    expect(neutral!.metrics['white-balance']).toEqual({ blueGreen: 5000, redGreen: 5000 });
    const warm = await inspectAgentImageV1(
      { scope: 'document', metrics: ['white-balance'] },
      pixels([[200, 100, 50, 255]]),
    );
    expect(warm!.metrics['white-balance']).toEqual({ blueGreen: 2500, redGreen: 10_000 });
  });

  it('clamps a zero-green denominator to the domain edge instead of guessing', async () => {
    const redOnly = await inspectAgentImageV1(
      { scope: 'document', metrics: ['white-balance'] },
      pixels([[255, 0, 0, 255]]),
    );
    expect(redOnly!.metrics['white-balance']).toEqual({ blueGreen: 5000, redGreen: 10_000 });
  });
});

describe('saturation', () => {
  it('reports mean/p95 chroma and gamut clipping in bp', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['saturation'] },
      pixels([OPAQUE_MID, [255, 0, 0, 255]]),
    );
    const saturation = result!.metrics.saturation as Record<string, number>;
    // Chromas: 0 and 255 → mean 5,000 bp of 255; p95 lands on the saturated pixel.
    expect(saturation.meanChroma).toBe(5000);
    expect(saturation.p95Chroma).toBe(10_000);
    // The pure red pixel touches both channel bounds while chromatic.
    expect(saturation.gamutClipped).toBe(5000);
    const gray = await inspectAgentImageV1({ scope: 'document', metrics: ['saturation'] }, pixels([OPAQUE_MID]));
    expect(gray!.metrics.saturation).toEqual({ gamutClipped: 0, meanChroma: 0, p95Chroma: 0 });
  });
});

describe('selection-coverage', () => {
  const request = { scope: 'selection' as const, metrics: ['selection-coverage' as const] };
  const sample = pixels([OPAQUE_MID, OPAQUE_MID]);

  it('reports exactly the host-computed coverage pair', async () => {
    const result = await inspectAgentImageV1(request, sample, { coverageOfBoundsBp: 7250, coverageOfDocumentBp: 400 });
    expect(result!.metrics['selection-coverage']).toEqual({ coverageOfBounds: 7250, coverageOfDocument: 400 });
  });

  it('fails closed without host coverage — it is never derived from pixels', async () => {
    await expect(inspectAgentImageV1(request, sample)).resolves.toBeNull();
    await expect(inspectAgentImageV1(request, sample, null)).resolves.toBeNull();
    await expect(inspectAgentImageV1(request, sample, { coverageOfBoundsBp: 10_001, coverageOfDocumentBp: 0 } as never)).resolves.toBeNull();
    await expect(inspectAgentImageV1(request, sample, { coverageOfBoundsBp: 12.5, coverageOfDocumentBp: 0 } as never)).resolves.toBeNull();
    await expect(inspectAgentImageV1(request, sample, { coverageOfBoundsBp: 100 } as never)).resolves.toBeNull();
  });

  it('threads the capture seam callback and survives a throwing host', async () => {
    const fence = { isCurrent: () => true, readPixels: () => sample };
    const withCoverage = await captureAgentImageInspectionV1(request, {
      ...fence,
      readSelectionCoverage: () => ({ coverageOfBoundsBp: 5000, coverageOfDocumentBp: 250 }),
    });
    expect(withCoverage!.metrics['selection-coverage']).toEqual({ coverageOfBounds: 5000, coverageOfDocument: 250 });
    const throwing = await captureAgentImageInspectionV1(request, {
      ...fence,
      readSelectionCoverage: () => { throw new Error('selection unavailable'); },
    });
    expect(throwing).toBeNull();
  });
});

describe('protocol result parsing for the widened vocabulary', () => {
  it('round-trips every new metric through the strict V1 result parser', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['luminance-histogram', 'zone-stats', 'white-balance', 'saturation'] },
      pixels([OPAQUE_BLACK, OPAQUE_MID, OPAQUE_WHITE, [255, 0, 0, 255]]),
    );
    expect(result).not.toBeNull();
    const reparsed = parseAgentImageInspectionResultV1(JSON.parse(JSON.stringify(result)));
    expect(reparsed).toEqual(result);
  });

  it('rejects malformed new-metric values fail-closed', async () => {
    const base = await inspectAgentImageV1({ scope: 'document', metrics: ['white-balance'] }, pixels([OPAQUE_MID]));
    const plain = JSON.parse(JSON.stringify(base)) as { metrics: Record<string, unknown> };
    const mutate = (metrics: Record<string, unknown>) => ({ ...plain, metrics });
    expect(parseAgentImageInspectionResultV1(mutate({ 'white-balance': { redGreen: 5000 } }))).toBeNull();
    expect(parseAgentImageInspectionResultV1(mutate({ 'white-balance': { redGreen: 5000, blueGreen: 10_001 } }))).toBeNull();
    expect(parseAgentImageInspectionResultV1(mutate({ 'white-balance': { redGreen: 5000, blueGreen: 5000, extra: 1 } }))).toBeNull();
    expect(parseAgentImageInspectionResultV1(mutate({ 'zone-stats': { shadowsMean: 1 } }))).toBeNull();
    expect(parseAgentImageInspectionResultV1(mutate({ 'luminance-histogram': { bin00: 10_000 } }))).toBeNull();
    expect(parseAgentImageInspectionResultV1(mutate({ 'selection-coverage': { coverageOfBounds: -1, coverageOfDocument: 0 } }))).toBeNull();
    expect(parseAgentImageInspectionResultV1(mutate({ unknown: { value: 1 } }))).toBeNull();
  });
});
