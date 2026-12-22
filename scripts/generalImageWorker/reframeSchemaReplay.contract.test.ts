import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseGeneralImageLayerProgramReply, parseReframeSpec } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { PartAtlas, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { compactCodexOutputSchema } from './codexCliOutputSchema';
import { prepareGeneralImageModelContract } from './modelContract';

const archive = join(homedir(), '.gimpshop-tools/paid-receipts/catinvalid/catinvalid-live1/raw-planner-responses');
const savedReplies = [
  ['K01 first', 'caf0a567-e761-48d3-bc08-8aeb17f60fd9.json', false],
  ['K02 first', '3a282bd5-7ddf-4183-95b7-470f4a6b51ab.json', false],
  ['K01 retry', 'c7e41c07-881e-4695-8bb4-1814e5d3a8f9.json', true],
  ['K02 retry', '08fc06df-d564-409f-82e2-460085e25e8e.json', true],
] as const;

function savedReplyPath(filename: string): string {
  const path = join(archive, filename);
  if (/holdout|heldout/i.test(path)) throw new Error('Held-out paths cannot be replayed.');
  return path;
}

function readSavedReply(filename: string): { request: GeneralImageModelRequest; response: string } {
  return JSON.parse(readFileSync(savedReplyPath(filename), 'utf8')) as { request: GeneralImageModelRequest; response: string };
}

describe('catalogue framing planner replay', () => {
  for (const [name, filename, accepted] of savedReplies) {
    const missing = !existsSync(savedReplyPath(filename));
    if (missing) console.info(`Skipping ${name}: saved planner reply ${filename} is missing.`);
    it.skipIf(missing)(`validates ${name} against the compacted Codex schema`, () => {
      const { request, response } = readSavedReply(filename);
      const { schema } = prepareGeneralImageModelContract(request);
      const compacted = JSON.parse(compactCodexOutputSchema(schema, JSON.stringify(schema))) as object;
      const validate = new Ajv({ allErrors: true }).compile(compacted);
      const reply = JSON.parse(response) as { proposal?: Record<string, unknown> };
      // The device still reads the reply exactly as it was saved, with no account of the request.
      if (accepted) {
        const read = parseGeneralImageLayerProgramReply(JSON.parse(response).proposal);
        expect(read).toMatchObject({ kind: 'layer-program-plan' });
        expect(read).not.toHaveProperty('coverage');
      }
      // Saved before plans gained the optional `declined` and `coverage` lists; the strict schema spells an absent optional as null.
      if (reply.proposal?.kind === 'layer-program-plan') for (const key of ['declined', 'coverage']) if (!(key in reply.proposal)) reply.proposal[key] = null;
      // Saved before the frame reframe offered mirror and keepReadable (ag-mirrorplan); likewise spelled as null.
      const reframe = reply.proposal?.reframe as Record<string, unknown> | null | undefined;
      if (reframe?.kind === 'frame') for (const key of ['mirror', 'keepReadable']) if (!(key in reframe)) reframe[key] = null;
      const result = validate(reply);
      expect(result, JSON.stringify(validate.errors)).toBe(accepted);
      if (!accepted) expect(validate.errors?.some(error => error.dataPath.startsWith('.proposal.reframe'))).toBe(true);
      console.info(`Compacted framing replay: ${name} ${result ? 'admitted' : 'rejected'}`);
    });
  }

  it('keeps all logo pixels when framing the product and logo together', async () => {
    const size = { width: 200, height: 120 };
    const cabinet: PixelRect = { x: 10, y: 30, width: 70, height: 60 };
    const logo: PixelRect = { x: 146, y: 76, width: 14, height: 12 };
    const boxes = [cabinet, logo];
    const data = new Uint8Array(size.width * size.height * 4).fill(255);
    // A same-colour neighbour touches the logo at its right edge.
    for (const box of [cabinet, { ...logo, width: logo.width + 1 }]) {
      for (let y = box.y; y < box.y + box.height; y++) {
        for (let x = box.x; x < box.x + box.width; x++) {
          data.set([45 + y % 20, 60 + y % 12, 80 + y % 15, 255], (y * size.width + x) * 4);
        }
      }
    }
    const source: Raster = { ...size, data };
    const masks = boxes.map(box => {
      const mask = new Uint8Array(size.width * size.height);
      for (let y = box.y; y < box.y + box.height; y++) {
        const start = y * size.width + box.x;
        mask.fill(255, start, start + box.width);
      }
      return mask;
    });
    const atlas: PartAtlas = {
      workingSize: size, nativeSize: size,
      getMask: ref => 'pick' in ref ? masks[ref.pick - 1] ?? null : null,
      isReliable: ref => 'pick' in ref && masks[ref.pick - 1] !== undefined,
      listPicks: () => [1, 2],
      listParts: () => [],
    };
    const measure = async (subject: { pick: number } | { union: { pick: number }[] }) => {
      const reframe = parseReframeSpec({
        kind: 'frame', width: 0, height: 0, square: true, margin: 0.125, marginPixels: null,
        subject, expand: null, padding: [255, 255, 255],
      })!;
      const preview = await executeLayerProgram({
        program: {
          programId: 'frame-proof', sourceSha256: 'a'.repeat(64), steerEpoch: 0, reframe,
          intent: [], queries: [], attempts: [], pre: [], post: [],
        },
        atlas, workingSource: source, target: 'preview', cache: createLayerRenderCache(),
        resolveMatte: adaptResolveMatteForRunner(),
        runSource: async () => { throw new Error('A frame should not execute a patch source.'); },
      });
      const steps = buildLayerProgramOperationRaster(preview).programSteps!;
      const native = renderLayerProgramPublication(source, steps).after;
      const { centerX, centerY, scale, output } = preview.reframeFrame!.transform;
      const tx = output.width / 2 - centerX * scale;
      const ty = output.height / 2 - centerY * scale;
      const logoInside = logo.x * scale + tx >= 0 && logo.y * scale + ty >= 0
        && (logo.x + logo.width) * scale + tx <= output.width
        && (logo.y + logo.height) * scale + ty <= output.height;
      return { logoInside, preview: preview.raster, native, tx, ty, scale };
    };
    const cabinetOnly = await measure({ pick: 1 });
    const combined = await measure({ union: [{ pick: 1 }, { pick: 2 }] });
    expect(combined.logoInside).toBe(true);
    expect(combined.scale).toBe(1);
    expect(combined.preview).toMatchObject({ width: 200, height: 200 });
    expect(combined.native).toMatchObject({ width: 200, height: 200 });

    const counts = [combined.preview, combined.native].map(raster => {
      let productDetailDamage = 0;
      let outsideWrites = 0;
      for (let y = 0; y < raster.height; y++) {
        for (let x = 0; x < raster.width; x++) {
          const sx = x - combined.tx;
          const sy = y - combined.ty;
          const inSource = sx >= 0 && sx < size.width && sy >= 0 && sy < size.height;
          const oldPixel = inSource ? (sy * size.width + sx) * 4 : -1;
          const newPixel = (y * raster.width + x) * 4;
          const changed = [0, 1, 2, 3].some(channel =>
            raster.data[newPixel + channel] !== (inSource ? data[oldPixel + channel] : 255));
          if (!changed) continue;
          if (boxes.some(box => sx >= box.x && sx < box.x + box.width && sy >= box.y && sy < box.y + box.height)) {
            productDetailDamage++;
          } else {
            outsideWrites++;
          }
        }
      }
      return { productDetailDamage, outsideWrites };
    });
    console.info('Framing executor and native publication', JSON.stringify({
      cabinetOnlyLogoInside: cabinetOnly.logoInside, unionLogoInside: combined.logoInside, counts,
    }));
    expect(counts).toEqual([
      { productDetailDamage: 0, outsideWrites: 0 },
      { productDetailDamage: 0, outsideWrites: 0 },
    ]);
  });
});
