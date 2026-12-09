import { describe, expect, it } from 'vitest';
import type { ProductReviewFact } from './productReviewMeasurements';
import type { RemovalDraftDefectScores, RemovalDraftDefectWitness, RemovalDraftHotspot } from './sources/removalFloorTrigger';
import {
  buildVerificationDossier,
  isVerificationDossierLine,
  VERIFICATION_DOSSIER_HEADER,
  VERIFICATION_DOSSIER_MAX_CHARS,
  VERIFICATION_DOSSIER_MAX_LISTED_HOTSPOTS,
  verificationDossierChars,
  verificationDossierLineLayerId,
} from './verificationDossier';

const scores: RemovalDraftDefectScores = {
  maskPixels: 400, maxInscribedRadius: 5, thinRegion: false, retainedContour: 0.1, haloFraction: 0.12, haloPixels: 30,
  seamStep: 4.25, surroundStep: 1.5, interiorHighPassStd: 1, surroundHighPassStd: 3, textureRatio: 0.333, invertedContour: null,
  chromaHaloFraction: 0, chromaHaloPixels: 0, labSeamStep: 3, labSeamFloor: 1, chromaSeamStep: 1, chromaSeamFloor: 1,
  coherentSeamStep: 2, interiorDeparture: 5.24, interiorBlotchShare: 0, surroundPlaneSpread: 1, castShadowFraction: 0,
  tonalRingFraction: 0, tonalRingNullFraction: 0, tonalRingDepth: 0,
};
const spot = (kind: RemovalDraftHotspot['kind'], x: number, advisory: boolean): RemovalDraftHotspot =>
  ({ kind, box: { x, y: 10, width: 20, height: 20 }, score: 0.8, threshold: 0.45, advisory });
const witness = (defect: boolean, localHotspots?: RemovalDraftHotspot[]): RemovalDraftDefectWitness =>
  ({ defect, kinds: defect ? ['seam', 'texture-collapse'] : [], scores, ...(localHotspots ? { localHotspots } : {}) });
const fact = (concern: boolean, note = 'The buckle moved 3 px.'): ProductReviewFact => ({ measurement: 'hardware', layerId: 'l1',
  primitive: 'protected-detail', about: 'what', box: { left: 1000, top: 1000, right: 2000, bottom: 2000 }, note, concern });

describe('buildVerificationDossier', () => {
  it('is empty for a clean witness with no hotspot and no product concern', () => {
    const dossier = buildVerificationDossier({ width: 200, height: 100,
      witnesses: [{ layerId: 'l1', witness: witness(false) }], productFacts: [fact(false)] });
    expect(dossier.lines).toEqual([]);
    expect(dossier.hotspots).toEqual([]);
  });

  it('names kinds, seam/halo and colour/detail fidelity, and the hotspots, deciding before advisory', () => {
    const dossier = buildVerificationDossier({ width: 200, height: 100, witnesses: [{ layerId: 'l1',
      witness: witness(true, [spot('seam-local', 100, true), spot('contour-segment', 10, false)]) }] });
    expect(dossier.lines[0]).toMatch(/^Verification dossier/u);
    expect(dossier.lines[1]).toBe('[l1] Removal witness flagged (seam, texture-collapse); seam/halo: seam step 4.3 vs surround 1.5, halo 12%;'
      + ' colour/detail: texture 0.33x surround, interior shift 5.2 L*.');
    expect(dossier.lines[2]).toBe('[l1] Witness hotspot contour-segment at 500,1000,1500,3000 (score 0.8 vs 0.45).');
    expect(dossier.lines[3]).toBe('[l1] Witness hotspot seam-local at 5000,1000,6000,3000 (score 0.8 vs 0.45, advisory).');
    expect(dossier.hotspots.map(item => [item.source, item.layerId, item.box.x])).toEqual([['contour-segment', 'l1', 10], ['seam-local', 'l1', 100]]);
    expect(dossier.hotspots[0]!.score).toBeGreaterThan(dossier.hotspots[1]!.score!);
  });

  it('reports an advisory-only witness as not flagged, its hotspot marked advisory', () => {
    const dossier = buildVerificationDossier({ width: 200, height: 100,
      witnesses: [{ layerId: 'l1', witness: witness(false, [spot('blur-local', 40, true)]) }] });
    expect(dossier.lines[1]).toMatch(/^\[l1\] Removal witness not flagged; /u);
    expect(dossier.lines[2]).toMatch(/blur-local .*advisory\)\.$/u);
  });

  it('adds a product-protection concern as a line and a protected-detail crop seed', () => {
    const dossier = buildVerificationDossier({ width: 200, height: 100, witnesses: [], productFacts: [fact(true), fact(false, 'fine')] });
    expect(dossier.lines).toEqual([expect.stringMatching(/^Verification dossier/u),
      '[l1] Product hardware: The buckle moved 3 px. at 1000,1000,2000,2000']);
    expect(dossier.hotspots).toEqual([expect.objectContaining({ layerId: 'l1', reason: 'protected-detail', box: { x: 20, y: 10, width: 20, height: 10 } })]);
  });

  it('stays within the 250-token budget however much is flagged, dropping whole lines and listing at most 3 hotspots', () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ layerId: `layer-with-a-long-id-${index}`,
      witness: witness(true, [spot('seam-local', index, true), spot('contour-segment', index + 1, false), spot('blur-local', index + 2, true)]) }));
    const dossier = buildVerificationDossier({ width: 4000, height: 3000, witnesses: many,
      productFacts: [fact(true, 'x'.repeat(400)), fact(true)] });
    const chars = verificationDossierChars(dossier);
    console.log(`[dossier-budget] lines=${dossier.lines.length} chars=${chars} hotspots=${dossier.hotspots.length}`);
    expect(chars).toBeLessThanOrEqual(VERIFICATION_DOSSIER_MAX_CHARS);
    expect(Math.ceil(chars / 3)).toBeLessThanOrEqual(250);
    expect(dossier.lines.filter(line => line.includes('Witness hotspot')).length).toBeLessThanOrEqual(VERIFICATION_DOSSIER_MAX_LISTED_HOTSPOTS);
    expect(dossier.lines.every(line => !line.includes('xxxx'))).toBe(true);
    expect(dossier.hotspots).toHaveLength(8 * 3 + 2);
  });
});

describe('isVerificationDossierLine', () => {
  it('matches every layer line the dossier writes, and nothing else', () => {
    const dossier = buildVerificationDossier({ width: 200, height: 100, productFacts: [fact(true)],
      witnesses: [{ layerId: 'l1', witness: witness(true, [spot('contour-segment', 10, false)]) }] });
    expect(dossier.lines[0]).toBe(VERIFICATION_DOSSIER_HEADER);
    expect(dossier.lines.slice(1).map(line => [isVerificationDossierLine(line), verificationDossierLineLayerId(line)]))
      .toEqual([[true, 'l1'], [true, 'l1'], [true, 'l1']]);
    expect(dossier.lines.some(line => line.startsWith('[l1] Product '))).toBe(true);
    for (const other of [VERIFICATION_DOSSIER_HEADER, '[l1] 1019/1024 matte pixels changed at the measured threshold, mean delta 141.27/255.',
      '[l1] Measured leftover mark ink: 4 px before a local touch-up, 0 px after.', 'Outside the edit matte: 0 changed pixels (max channel delta 0/255).']) {
      expect(isVerificationDossierLine(other)).toBe(false);
      expect(verificationDossierLineLayerId(other)).toBeNull();
    }
  });
});
