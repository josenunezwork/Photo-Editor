import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { PartAtlas, PartAtlasPartMeta } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildRecordedStepContextV1, type RecordedContextDocumentV1 } from './recordedStepContext';

type Rect = readonly [number, number, number, number];

function rectMask(size: number, rects: readonly Rect[]): Uint8Array {
  const mask = new Uint8Array(size * size);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
  return mask;
}

function syntheticAtlas(size: number, parts: Readonly<Record<string, readonly Rect[]>>, kinds: Readonly<Record<string, string>> = {}, unreliable: readonly string[] = []): PartAtlas {
  const masks = new Map(Object.entries(parts).map(([id, rects]) => [id, rectMask(size, rects)] as const));
  const ids = [...masks.keys()];
  return {
    workingSize: { width: size, height: size },
    nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: (ref) => 'part' in ref && !unreliable.includes(ref.part),
    listPicks: () => ids.map((_, index) => index + 1),
    listParts: () => ids,
    getPartMeta: (ref) => ('part' in ref && kinds[ref.part]
      ? { id: ref.part, kind: kinds[ref.part]!, label: ref.part, box: { left: 0, top: 0, right: 1, bottom: 1 }, coverage: 0, dominantRgb: [0, 0, 0], reliable: true } satisfies PartAtlasPartMeta
      : null),
  };
}

function syntheticSelection(size: number, rects: readonly Rect[], invert = false) {
  const data = new Float32Array(size * size);
  const mask = rectMask(size, rects);
  for (let i = 0; i < data.length; i++) data[i] = (mask[i]! > 0) !== invert ? 1 : 0;
  return { width: size, height: size, data };
}

function syntheticDocument(size: number): RecordedContextDocumentV1 {
  return { width: size, height: size, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
}

describe('buildRecordedStepContextV1', () => {
  const atlas = syntheticAtlas(128, {
    subject: [[32, 32, 96, 96]],
    backdrop: [[0, 0, 128, 32], [0, 96, 128, 128], [0, 32, 32, 96], [96, 32, 128, 96]],
    'corner-mark:br': [[112, 112, 128, 128]],
  });

  it('summarizes roles, selection IoU and scene flags in canvas fractions', () => {
    const context = buildRecordedStepContextV1(syntheticDocument(128), syntheticSelection(128, [[32, 32, 96, 96]]), atlas);
    expect(context.size).toEqual({ width: 128, height: 128 });
    expect(context.roles.find((role) => role.role === 'subject')).toEqual({ role: 'subject', instances: 1, bbox: { x0: 0.25, y0: 0.25, x1: 0.75, y1: 0.75 }, area: 0.25, confidence: 1 });
    expect(context.selection?.iou.subject).toBe(1);
    expect(context.selection?.inverseIou.subject).toBe(0);
    expect(context.selection?.inverseIou.backdrop).toBe(1);
    expect(context.selection?.bbox).toEqual({ x0: 0.25, y0: 0.25, x1: 0.75, y1: 0.75 });
    expect(context.backdrop).toBe('separable');
    expect(context.person).toBe(false);
    expect(context.brandMarkCorners).toEqual(['bottom-right']);
  });

  it('flags a person and an unreliable backdrop', () => {
    const withPerson = syntheticAtlas(64, { subject: [[8, 8, 24, 24]], backdrop: [[30, 30, 64, 64]], person: [[40, 40, 50, 60]] }, {}, ['backdrop']);
    const context = buildRecordedStepContextV1(syntheticDocument(64), null, withPerson);
    expect(context.person).toBe(true);
    expect(context.backdrop).toBe('uncertain');
    expect(context.selection).toBeNull();
  });

  it('replaces layer names with L1..Ln, describes at most 12 layers and counts the rest', () => {
    const layers = Array.from({ length: 14 }, (_, index) => ({
      name: 'Private client layer ' + index.toString(), type: index === 0 ? 'raster' : 'text', visible: index % 2 === 0, opacity: 0.5,
      blendMode: 'multiply', offset: { x: 32, y: 0 }, size: { width: 64, height: 128 },
    }));
    const context = buildRecordedStepContextV1({ width: 128, height: 128, layers }, null, null);
    expect(context.layers).toHaveLength(12);
    expect(context.moreLayers).toBe(2);
    expect(context.layers[0]).toEqual({ handle: 'L1', type: 'raster', visible: true, opacity: 0.5, blend: 'multiply', bbox: { x0: 0.25, y0: 0, x1: 0.75, y1: 1 } });
    expect(context.layers[11]?.handle).toBe('L12');
    expect(JSON.stringify(context)).not.toContain('Private client layer');
  });

  it('reads no provider-forbidden producer (ADR 0103)', () => {
    const source = readFileSync(new URL('./recordedStepContext.ts', import.meta.url), 'utf8');
    const imports = source.split('\n').filter((line) => line.startsWith('import'));
    expect(imports.join('\n')).not.toMatch(/photoStatistics|PhotoStatistics|creativePartner/);
  });
});
