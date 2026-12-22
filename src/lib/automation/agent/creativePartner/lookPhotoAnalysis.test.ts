import { describe, expect, it } from 'vitest';
import { bakeCurve } from '@/engine/ops/curveMath';
import { analyseLookPhoto, noirCurveEndpoints, subjectVignettePlacement } from './lookPhotoAnalysis';
import { analysePhotoStatistics } from './photoStatistics';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1, scaleCreativeAssignmentChangeV1 } from './intentCompiler';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { lookRequestsMood, scopeLightBackgroundLook } from './lightBackgroundProduct';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';

const empty: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
const request = (text: string, graph = empty) => ({ attempt: { ...creativeAssignmentAttemptFixtureV1(), origin: 'local' as const },
  brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] }, graph, currentDraft: null, scope: { kind: 'whole-photo' as const }, text });
function sample() {
  const width = 100, height = 80, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(x >= 10 && x < 30 && y >= 20 && y < 60 ? [30 + y, 20 + y, 10 + y, 255] : [255, 255, 255, 255], (y * width + x) * 4);
  return { width, height, data };
}

describe('photo-aware looks', () => {
  it('centres the ellipse on an off-centre subject with radii derived from its bounds', () => {
    expect(subjectVignettePlacement({ x: .1, y: .25, width: .2, height: .5 })).toEqual({ centerXPermille: 200, centerYPermille: 500, radiusXPermille: 300, radiusYPermille: 750 });
    expect(subjectVignettePlacement({ x: .6, y: .1, width: .3, height: .2 })).toEqual({ centerXPermille: 750, centerYPermille: 200, radiusXPermille: 450, radiusYPermille: 300 });
    const photo = sample();
    const statistics = analyseLookPhoto(photo, analysePhotoStatistics(photo.data, undefined, photo))!;
    expect(statistics.subjectBounds).toEqual({ x: .1, y: .25, width: .2, height: .5 });
    expect(statistics.subjectMedianLuminance).toBeDefined();
    expect(statistics.subjectMedianLuminance!).toBeLessThan(0.2);
    const result = interpretCreativeAssignmentLocallyV1({ ...request('cinematic'), photoStatistics: statistics });
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') return;
    const vignette = result.graph.operations.find(op => op.kind === 'vignette')!;
    expect(vignette).toMatchObject({ vignettePermille: -280, centerXPermille: 200, radiusXPermille: 300 });
    const { scope: _scope, instanceId: _id, ...value } = vignette;
    expect(result.brief.clauses.find(clause => clause.operation?.kind === 'vignette')?.operation).toEqual(value);
    expect(mapCreativeAssignmentTreatmentV1(value, 'v')?.params).toMatchObject({ centerX: .2, centerY: .5, radiusX: .3, radiusY: .75 });
    const half = scaleCreativeAssignmentChangeV1(request('cinematic', result.graph), { before: empty, reference: result.graph }, 50);
    expect(half).toMatchObject({ operations: expect.arrayContaining([expect.objectContaining({ kind: 'vignette', vignettePermille: -140, centerXPermille: 200, radiusXPermille: 300 })]) });
    const zero = scaleCreativeAssignmentChangeV1(request('cinematic', result.graph), { before: empty, reference: result.graph }, 0);
    expect(zero).toMatchObject({ operations: expect.arrayContaining([expect.objectContaining({ kind: 'vignette', vignettePermille: 0 })]) });
  });
  it('admits old vignette values and refuses partial or out-of-range placement', () => {
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'vignette', vignettePermille: -200 })).not.toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'vignette', vignettePermille: -200, centerXPermille: 300 })).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'vignette', vignettePermille: -200, ...subjectVignettePlacement({ x: 0, y: 0, width: 1, height: 1 }), radiusXPermille: 0 })).toBeNull();
  });
  it('allows explicit moods to grade the background while clean requests retain exact white protection', () => {
    expect(lookRequestsMood('cinematic')).toBe(true);
    expect(lookRequestsMood('clean catalogue with cinematic colour')).toBe(false);
    const result = interpretCreativeAssignmentLocallyV1(request('cinematic'));
    if (result.code !== 'interpreted') throw new Error('Missing look');
    const region = creativeAssignmentRegionFixtureV1();
    expect(scopeLightBackgroundLook(result, region, true)).toBe(result);
    const clean = { ...result, brief: { ...result.brief, clauses: result.brief.clauses.map(clause => ({ ...clause, wording: 'clean catalogue' })) } };
    expect(scopeLightBackgroundLook(clean, region, true).graph.operations.every(op => op.scope.kind === 'region')).toBe(true);
  });
  it('keeps fewer than 2% of subject samples black after native Noir curves and contrast, including already-black input', () => {
    const data = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) data.set([i, i, i, 255], i * 4);
    const statistics = { ...analysePhotoStatistics(data)!, subjectDarkFraction: .95, subjectLowLuminance: 0 };
    const existing = { ...empty, operations: [{ kind: 'brightness-contrast' as const, brightnessPermille: 0, contrastPermille: 300, instanceId: 'prior-contrast', scope: { kind: 'whole-photo' as const } }] };
    const result = interpretCreativeAssignmentLocallyV1({ ...request('noir', existing), photoStatistics: statistics });
    if (result.code !== 'interpreted') throw new Error('Missing Noir');
    const zero = scaleCreativeAssignmentChangeV1(request('noir', result.graph), { before: empty, reference: result.graph }, 0);
    expect(zero).toMatchObject({ operations: expect.arrayContaining([expect.objectContaining({ kind: 'curves', blackPermille: 0, whitePermille: 0 })]) });
    for (const percent of [50, 100, 150, 200]) {
      const graph = scaleCreativeAssignmentChangeV1(request('noir', result.graph), { before: empty, reference: result.graph }, percent);
      if ('code' in graph) throw new Error('Missing strength graph');
      const curve = graph.operations.find(op => op.kind === 'curves')!;
      const contrast = graph.operations.find(op => op.kind === 'brightness-contrast');
      if (!curve || contrast?.kind !== 'brightness-contrast') throw new Error('Missing adaptive tone stack');
      const { instanceId: _id, scope: _scope, ...value } = curve;
      const node = mapCreativeAssignmentTreatmentV1(value, 'curve')!;
      const points = (node.params.curves as { value: { x: number; y: number }[] }).value;
      const baked = bakeCurve(points);
      const slope = Math.tan((contrast.contrastPermille / 1000 + 1) * Math.PI / 4), brightness = contrast.brightnessPermille / 2000;
      const output = [...baked].map(v => ((v + (1 - v) * brightness) - .5) * slope + .5);
      expect(output.filter(v => v <= .5 / 255).length / output.length).toBeLessThanOrEqual(.02);
      expect(Math.min(...output)).toBeGreaterThan(.008);
      expect(Math.max(...output)).toBeLessThan(.995);
    }
    expect(result.graph.operations.find(op => op.kind === 'curves')).toMatchObject({ toePermille: 25 });
    const lowKey = interpretCreativeAssignmentLocallyV1({ ...request('low key'), photoStatistics: statistics });
    expect(lowKey).toMatchObject({ graph: { operations: [expect.objectContaining({ kind: 'curves', blackPermille: 12, midPermille: -28 })] } });
    expect(noirCurveEndpoints(60, 120).blackPermille).toBeGreaterThan(0);
  });
});
