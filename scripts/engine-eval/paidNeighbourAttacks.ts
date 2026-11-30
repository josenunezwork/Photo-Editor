import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { completePaidMarkFootprint } from '@/lib/automation/generalImage/paidMarkFootprint';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { cropGeminiFocusWindow, prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import { createOpenAIImageService, planOpenAIFocusWindow } from '../generalImageWorker/openAIImageService';
import { attackGrid, auditNeighbourRung, sampleCell, type Grid, type NeighbourCase } from './neighbourAttackHarness';

const side = 590;
const working = { width: side, height: side };
const roi = { x: 0, y: 0, ...working };
const start = 277;
const end = 313;

export const paidNeighbourIds = ['paid-touching-hardware', 'paid-protected-hole', 'paid-permission-edge'] as const;

function attackFixture(id: typeof paidNeighbourIds[number]) {
  const source = new Uint8Array(side * side * 4);
  const fittedMark = new Uint8Array(side * side);
  const expectedWriteArea = new Uint8Array(side * side);
  const protect = new Uint8Array(side * side);
  const permission = new Uint8Array(side * side);
  const attackX = id === 'paid-protected-hole' ? 287 : id === 'paid-touching-hardware' ? start : start - 1;
  const attackY = 292;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const i = y * side + x;
    const inside = x >= start && x < end && y >= start && y < end;
    protect[i] = x === attackX && y === attackY && id !== 'paid-permission-edge' ? 255 : 0;
    permission[i] = x < start && id === 'paid-permission-edge' ? 0 : 255;
    const fringe = x === end && y >= start + 8 && y < end - 8;
    const wall = inside || fringe;
    expectedWriteArea[i] = wall && !protect[i] ? permission[i]! : 0;
    fittedMark[i] = inside && !protect[i] && (x !== 299 || y !== 292) ? 255 : 0;
    const tone = Math.round(116 + 24 * Math.sin(x * 0.62 + y * 0.52));
    const surface = [116, 108, 101, 255];
    const edge = y >= start + 8 && y < end - 8 && x >= end && x <= end + 4;
    source.set(inside ? [180, 32, 45, 255] : fringe ? [148, 70, 73, 255] : edge ? surface : [tone, tone - 8, tone - 15, 255], i * 4);
  }
  const completed = completePaidMarkFootprint({ ...working, fittedMark, source, permission, protectedPixels: protect });
  const { alpha } = completed;
  if (completed.clippedMarkPixels || completed.filledHolePixels !== 1 || !completed.collarPixels
    || alpha.some((value, i) => value > expectedWriteArea[i]!)) {
    throw new Error('The paid case did not complete a pinhole and collar inside its scope.');
  }
  const mask = new Uint8Array(source.length);
  for (let i = 0; i < alpha.length; i++) mask[i * 4 + 3] = alpha[i]!;
  const encode = (role: 'source' | 'mask', data: Uint8Array): GeneralImageAsset =>
    ({ id: role, name: role, role, ...encodeGeneralImagePixels(side, side, data)! });
  const run = async (): Promise<Raster> => {
    let sends = 0;
    const focus = planOpenAIFocusWindow(mask, side, side, { width: 1024, height: 1024 }, true);
    if (!focus) throw new Error('The paid fixture must admit a crop.');
    const fetcher: typeof fetch = async (_url, init) => {
      sends++;
      const form = init?.body as FormData;
      if (form.get('size') !== '1024x1024' || form.get('quality') !== 'low'
        || form.getAll('image[]').length !== 1 || !form.get('mask')) throw new Error('The paid fixture did not use its disclosed crop.');
      const tampered = source.slice();
      for (let y = start; y < end; y++) for (let x = start; x < end; x++) {
        if (alpha[y * side + x]) tampered.set([102, 96, 91, 255], (y * side + x) * 4);
      }
      tampered.set([209, 54, 73, 255], (attackY * side + attackX) * 4);
      const carrier = prepareGeminiFullFrame(cropGeminiFocusWindow(tampered, focus), focus.mapping);
      return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data: carrier })).toString('base64') }] });
    };
    const result = await createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 }).imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: id, intentEpoch: 0, source: encode('source', source), mask: encode('mask', mask),
      prompt: 'Remove the mark and continue the adjacent surface.', cropOnly: true, quality: 'low', maxCostMicros: 500_000,
    }, new AbortController().signal);
    const m = result.measurements;
    if (sends !== 1 || m.carrierRegistrationChecked !== 1 || m.boundarySpillChecked !== 1 || m.outsideFeatherMaxDelta !== 0
      || m.hallucinationChecksRun !== 1 || m.frameMappingVersion !== 2 || (m.driftCalibrationPixels ?? 0) < 1) throw new Error('The paid case did not reach every return guard.');
    return { ...working, data: decodeGeneralImagePixels(result.pixels)! };
  };
  const frame = (grid: Grid) => {
    const size = grid === 'keep-odd' ? { width: side * 2 + 1, height: side * 2 + 3 } : attackGrid(grid, working);
    const bytes = new Uint8Array(size.width * size.height * 4);
    const protectedPixels = new Uint8Array(size.width * size.height);
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      const from = sampleCell(y, size.height, side) * side + sampleCell(x, size.width, side);
      const i = y * size.width + x;
      bytes.set(source.subarray(from * 4, from * 4 + 4), i * 4);
      protectedPixels[i] = protect[from]!;
    }
    const nativeRoi = { x: 0, y: 0, ...size };
    return {
      before: { ...size, data: bytes },
      target: projectWriteScope(expectedWriteArea, working, size, nativeRoi),
      protected: protectedPixels,
      permission: projectWriteScope(permission, working, size, nativeRoi),
    };
  };
  return { case: { id, frame } satisfies NeighbourCase, source, alpha, run };
}

export async function auditPaidNeighbours(ids: readonly typeof paidNeighbourIds[number][]) {
  const fixtures = ids.map(attackFixture);
  const results = new Map(await Promise.all(fixtures.map(async fixture => [fixture.case.id, { fixture, paid: await fixture.run() }] as const)));
  const rows = await auditNeighbourRung(fixtures.map(fixture => fixture.case), (attack, grid) => {
    const { fixture, paid } = results.get(attack.id as typeof paidNeighbourIds[number])!;
    const frame = attack.frame(grid);
    const after = grid === 'preview' ? paid : renderLayerProgramPublication(frame.before, [{
      kind: 'masked-patch',
      patch: {
        sourceSize: working, roi, patch: paid, workingSource: { ...working, data: fixture.source }, mask: fixture.alpha,
        band: new Uint8Array(fixture.alpha.length), featherPx: 0, detail: 'none', preserveAlpha: true,
      },
    }], frame.target).after;
    return { after, route: 'paid-openai-crop-registered-ring-calibrated-spill-checked-locked' };
  });
  if (rows.some(row => row.counts.edited === 0)) throw new Error('A paid neighbour cell did not apply its target edit.');
  return rows;
}
