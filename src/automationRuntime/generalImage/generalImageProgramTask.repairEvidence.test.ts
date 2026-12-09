import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Doubt, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageModelRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { buildVerificationDossier } from '@/lib/automation/generalImage/verificationDossier';
import type { RemovalDraftDefectScores } from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { buildRepairFindingEvidence, REPAIR_FINDING_PANEL_EDGE, REPAIR_FINDING_STRIP_ID, repairFindingNote } from './generalImageProgramTask';
import { layerEffectMeasurementLine } from './layerProgramFlow';
import { createGeneralImageTaskController } from './generalImageTaskController';

// A 256 px photo with a unique colour at every pixel, so a crop at the wrong place or scale cannot match by accident.
const size = { width: 256, height: 256 };
const badge = { x0: 160, y0: 160, x1: 192, y1: 192 };
const badgeBox = { left: 6250, top: 6250, right: 7500, bottom: 7500 };
const photo = new Uint8Array(size.width * size.height * 4);
for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
  const inBadge = x >= badge.x0 && x < badge.x1 && y >= badge.y0 && y < badge.y1;
  photo.set(inBadge ? [220, 30, 30, 255] : [x, y, 100, 255], (y * size.width + x) * 4);
}
const sourceRaster: Raster = { ...size, data: photo };
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: badgeBox, reliable: true }],
};
const badgeMask = new Uint8Array(size.width * size.height);
for (let y = badge.y0; y < badge.y1; y++) badgeMask.fill(255, y * size.width + badge.x0, y * size.width + badge.x1);
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => badgeMask,
  isReliable: () => true, listPicks: () => [2], listParts: () => ['badge'],
};

const pixelAt = (raster: Raster, x: number, y: number) => [...raster.data.subarray((y * raster.width + x) * 4, (y * raster.width + x) * 4 + 4)];

async function decodeStrip(dataUrl: string): Promise<Raster> {
  const decoded = await decodePngPixels(Buffer.from(dataUrl.split(',')[1]!, 'base64'));
  return { width: decoded!.width, height: decoded!.height, data: decoded!.data };
}

async function repairRequest(box: Doubt['box']): Promise<GeneralImageModelRequest> {
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request,
    request.layerProgram?.mode === 'repair'
      ? { kind: 'layer-program-cannot-meet', layerId: 'remove', reason: 'Texture is unavailable.', deliverBestDraft: true, summary: 'Incomplete.' }
      : {
          kind: 'layer-program-plan', intent: [{ id: 'i-remove', say: 'Remove the badge.', layerId: 'remove' }], queries: [],
          pre: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [240, 240, 240] }, detail: 'none' }],
          reframe: null, post: [], summary: 'Remove the badge.',
        }));
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }),
      review: async () => ({ state: 'look', doubts: [{
        layerId: 'remove', primitive: 'intent', about: 'intent', box, from: 'review', gating: true, note: 'A pale rim remains.',
      }] }),
    },
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal: 'Remove the badge.', assets: [{ id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! }],
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  const repair = propose.mock.calls.map(call => call[0]).find(request => request.layerProgram?.mode === 'repair');
  expect(repair, controller.getSnapshot().summary).toBeDefined();
  return repair!;
}

it('attaches a 1:1 BEFORE | AFTER | 4x DIFF strip of the finding box to the repair turn', async () => {
  const request = await repairRequest(badgeBox);
  const strip = request.previews.find(preview => preview.assetId === REPAIR_FINDING_STRIP_ID);
  // The badge box (160..192) padded by 24 px is 136..216: three 80 px panels, so every panel pixel is a source pixel.
  expect(strip).toMatchObject({ role: 'candidate', width: 240, height: 80 });
  expect(request.previews.map(preview => preview.assetId)).toEqual(['source', 'candidate-draft', REPAIR_FINDING_STRIP_ID]);
  const note = request.layerProgram!.repair!.doubt.note;
  expect(note).toMatch(/^A pale rim remains\. Strip repair-finding-before-after-diff4x: BEFORE \| AFTER \| 4x DIFF of draft px x136 y136 80x80 at 1:1;/);
  expect(note).toContain('[remove] ');
  expect(note.length).toBeLessThanOrEqual(400);
  expect(parseGeneralImageModelRequest(request)).not.toBeNull();

  const pixels = await decodeStrip(strip!.dataUrl);
  let changed = 0, outline = 0;
  for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
    const original = pixelAt(sourceRaster, 136 + x, 136 + y);
    const before = pixelAt(pixels, x, y), after = pixelAt(pixels, 80 + x, y), diff = pixelAt(pixels, 160 + x, y);
    const delta = [0, 1, 2].map(c => Math.min(255, 4 * Math.abs(after[c]! - original[c]!)));
    expect(diff).toEqual([...delta, 255]);
    if (after.every((value, c) => value === original[c])) {
      expect(before).toEqual(original);
      continue;
    }
    changed += 1;
    if (before.join() === '255,0,255,255') outline += 1;
    else expect(before).toEqual(original);
  }
  // The fill wrote the 32x32 badge; its one-pixel ring is outlined on BEFORE.
  expect(changed).toBe(32 * 32);
  expect(outline).toBe(4 * 32 - 4);
  console.info(`repair strip: panels=3x${80} panelEdge=${REPAIR_FINDING_PANEL_EDGE} changed=${changed} outline=${outline} noteChars=${note.length} dataUrlChars=${strip!.dataUrl.length}`);
});

it('leaves a repair turn without a finding box as it was', async () => {
  const request = await repairRequest(null);
  expect(request.previews.map(preview => preview.assetId)).toEqual(['source', 'candidate-draft']);
  expect(request.layerProgram!.repair!.doubt.note).toBe('A pale rim remains.');
});

it('builds no strip for a box over a quarter of the frame, or on a different grid', () => {
  const after: Raster = { ...size, data: photo.slice() };
  const doubt = { layerId: 'remove', box: { left: 1000, top: 1000, right: 8000, bottom: 8000 }, note: 'Wide.' };
  expect(buildRepairFindingEvidence({ doubt, before: sourceRaster, after })).toBeNull();
  const small = { ...doubt, box: badgeBox };
  expect(buildRepairFindingEvidence({ doubt: small, before: sourceRaster, after })).not.toBeNull();
  expect(buildRepairFindingEvidence({ doubt: small, before: sourceRaster, after: { width: 128, height: 128, data: new Uint8Array(128 * 128 * 4) } })).toBeNull();
});

it('area-averages a box too large for 1:1 to the planner preview edge', () => {
  const big = 1600;
  const raster: Raster = { width: big, height: big, data: new Uint8Array(big * big * 4).fill(200) };
  const evidence = buildRepairFindingEvidence({
    doubt: { layerId: 'remove', box: { left: 1000, top: 1000, right: 5000, bottom: 5000 }, note: 'Large.' },
    before: raster, after: raster,
  })!;
  expect(evidence.rect).toEqual({ x: 136, y: 136, width: 688, height: 688 });
  expect(evidence.preview).toMatchObject({ width: 3 * REPAIR_FINDING_PANEL_EDGE, height: REPAIR_FINDING_PANEL_EDGE });
  expect(evidence.note).toContain('at 0.37x');
});

it('shortens a long critic note so the strip line and the witness line still fit the 400-char wire limit', () => {
  const after: Raster = { ...size, data: photo.slice() };
  for (let y = badge.y0; y < badge.y1; y++) for (let x = badge.x0; x < badge.x1; x++) after.data.set([240, 240, 240, 255], (y * size.width + x) * 4);
  const longNote = `${'The pale rim along the lower badge edge still shows the old red outline and a soft grey smear. '.repeat(4)}`.slice(0, 320);
  expect(longNote).toHaveLength(320);
  const witnessLine = '[remove] Inside the matte: 1024 changed px, residual chroma 0.4 dE, ring seam 1.2 dE.';
  const evidence = buildRepairFindingEvidence({
    doubt: { layerId: 'remove', box: badgeBox, note: longNote }, before: sourceRaster, after,
    measurements: [witnessLine, '[other] Not this layer.'],
  })!;
  const note = evidence.note;
  expect(note.length).toBeLessThanOrEqual(400);
  expect(note).toContain(`Strip ${REPAIR_FINDING_STRIP_ID}: BEFORE | AFTER | 4x DIFF of draft px x136 y136 80x80 at 1:1; magenta on BEFORE outlines pixels this draft changed.`);
  expect(note.endsWith(` ${witnessLine}`)).toBe(true);
  expect(note).not.toContain('[other]');
  expect(note.startsWith('The pale rim along the lower badge edge')).toBe(true);
  expect(note).toMatch(/\.\.\. Strip /);
  console.info(`long note: in=${longNote.length} out=${note.length} kept=${note.indexOf('... Strip')}`);
});

it('outlines the resolved matte on BEFORE when one is passed, and falls back to the changed pixels without it', async () => {
  const after: Raster = { ...size, data: photo.slice() };
  for (let y = badge.y0; y < badge.y1; y++) for (let x = badge.x0; x < badge.x1; x++) after.data.set([240, 240, 240, 255], (y * size.width + x) * 4);
  // The matte is 8 px wider than the write on every side, so its edge lies where nothing changed.
  const matteAlpha = new Uint8Array(size.width * size.height);
  for (let y = badge.y0 - 8; y < badge.y1 + 8; y++) matteAlpha.fill(255, y * size.width + badge.x0 - 8, y * size.width + badge.x1 + 8);
  const doubt = { layerId: 'remove', box: badgeBox, note: 'A pale rim remains.' };
  const outlineOf = async (evidence: ReturnType<typeof buildRepairFindingEvidence>) => {
    const strip = await decodeStrip(evidence!.preview.dataUrl);
    const at: string[] = [];
    for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) if (pixelAt(strip, x, y).join() === '255,0,255,255') at.push(`${136 + x},${136 + y}`);
    return at;
  };
  const withMatte = buildRepairFindingEvidence({ doubt, before: sourceRaster, after, matteAlpha });
  const matteOutline = await outlineOf(withMatte);
  expect(matteOutline).toHaveLength(4 * 48 - 4);
  expect(matteOutline).toContain(`${badge.x0 - 8},${badge.y0 - 8}`);
  expect(matteOutline).not.toContain(`${badge.x0},${badge.y0}`);
  expect(withMatte!.note).toContain('magenta on BEFORE outlines the edit matte.');
  const without = buildRepairFindingEvidence({ doubt, before: sourceRaster, after });
  expect(await outlineOf(without)).toHaveLength(4 * 32 - 4);
  expect(without!.note).toContain('magenta on BEFORE outlines pixels this draft changed.');
  // A matte on another grid is ignored rather than misread.
  const wrongGrid = buildRepairFindingEvidence({ doubt, before: sourceRaster, after, matteAlpha: new Uint8Array(16) });
  expect(wrongGrid!.preview.dataUrl).toBe(without!.preview.dataUrl);
  expect(wrongGrid!.note).toBe(without!.note);
});

it('keeps the dossier witness or hotspot in the 400-char note when a long witness line does not fit (skips, never stops)', () => {
  const after: Raster = { ...size, data: photo.slice() };
  for (let y = badge.y0; y < badge.y1; y++) for (let x = badge.x0; x < badge.x1; x++) after.data.set([240, 240, 240, 255], (y * size.width + x) * 4);
  // The measurement lines exactly as the flow builds them: the per-layer effect line, then the dossier's lines.
  const scores: RemovalDraftDefectScores = {
    maskPixels: 1024, maxInscribedRadius: 16, thinRegion: false, retainedContour: 0.12, haloFraction: 0.31, haloPixels: 96,
    seamStep: 14.62, surroundStep: 2.18, interiorHighPassStd: 0.9, surroundHighPassStd: 3.4, textureRatio: 0.265, invertedContour: null,
    chromaHaloFraction: 0.27, chromaHaloPixels: 40, labSeamStep: 6, labSeamFloor: 1, chromaSeamStep: 3, chromaSeamFloor: 1,
    coherentSeamStep: 5, interiorDeparture: -18.44, interiorBlotchShare: 0.2, surroundPlaneSpread: 1, castShadowFraction: 0.14,
    tonalRingFraction: 0.33, tonalRingNullFraction: 0, tonalRingDepth: 4,
  };
  const dossier = buildVerificationDossier({ ...size, witnesses: [{ layerId: 'remove', witness: {
    defect: true, kinds: ['seam', 'halo', 'chroma-halo', 'texture-collapse', 'tonal-ring'], scores,
    localHotspots: [{ kind: 'contour-segment', box: { x: 164, y: 186, width: 24, height: 6 }, score: 0.52, threshold: 0.3, advisory: false }],
  } }] });
  const effect = layerEffectMeasurementLine('remove', { mattePixels: 1024, changedPixels: 1019, changedFraction: 0.995, meanDelta: 141.27, unchangedBox: null });
  const witnessLine = dossier.lines.find(line => line.startsWith('[remove] Removal witness'))!;
  const hotspotLine = dossier.lines.find(line => line.startsWith('[remove] Witness hotspot'))!;
  expect(witnessLine.length).toBeGreaterThan(200);
  const measurements = ['Outside the edit matte: 0 changed pixels (max channel delta 0/255).', effect, ...dossier.lines];
  const note = buildRepairFindingEvidence({
    doubt: { layerId: 'remove', box: badgeBox, note: 'A pale rim remains along the lower edge of the removed badge, with a grey smear.' },
    before: sourceRaster, after, measurements,
  })!.note;
  console.info(`dossier note: ${note.length} ${note}`);
  expect(note.length).toBeLessThanOrEqual(400);
  expect(note).toContain(`Strip ${REPAIR_FINDING_STRIP_ID}: BEFORE | AFTER | 4x DIFF`);
  expect(note.includes(witnessLine) || note.includes(hotspotLine)).toBe(true);
  expect(note).toContain(hotspotLine);
  // The critic note's floor still holds.
  expect(note.startsWith('A pale rim remains along the lower edge of the removed badge')).toBe(true);
});

it('ranks a product-protection dossier line ahead of the effect line when only one fits beside a long critic note', () => {
  const critic = 'The strap buckle looks softer than in the original and a faint pale halo hugs the removed tag along its lower edge, '
    + 'with a little grey smear spreading into the leather grain next to the stitching.';
  const strip = `Strip ${REPAIR_FINDING_STRIP_ID}: BEFORE | AFTER | 4x DIFF of draft px x140 y140 72x72 at 1:1; magenta on BEFORE outlines pixels this draft changed.`;
  const effect = layerEffectMeasurementLine('remove', { mattePixels: 1024, changedPixels: 1019, changedFraction: 0.995, meanDelta: 141.27, unchangedBox: null });
  const product = '[remove] Product hardware: The buckle edge moved 3 px against the source. at 6250,6250,7500,7500';
  const note = repairFindingNote(critic, strip, [effect, product]);
  console.info(`product note: ${note.length} ${note}`);
  expect(note.length).toBeLessThanOrEqual(400);
  expect(note).toContain(product);
  expect(note).not.toContain(effect);
  expect(note.startsWith('The strap buckle looks softer')).toBe(true);
});
