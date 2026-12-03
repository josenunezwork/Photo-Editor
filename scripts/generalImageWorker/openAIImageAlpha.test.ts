import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createOpenAIImageService } from './openAIImageService';
import { evaluateGeneralImageMinimumVisibleChange } from './modelContract';

const sourceBytes = Uint8Array.from([120, 140, 160, 127, 80, 100, 120, 255]);
const request: GeneralImageServiceRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'alpha', intentEpoch: 0,
  source: { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(2, 1, sourceBytes)! },
  mask: null, prompt: 'Change the lighting.', maxCostMicros: 500_000,
};

describe('OpenAI straight-alpha carrier decode', () => {
  it('flags an empty transparent addition using the existing measured critic check', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init!.body as FormData;
      const uploaded = await decodePngPixels(new Uint8Array(await (form.get('image[]') as Blob).arrayBuffer()));
      const mask = await decodePngPixels(new Uint8Array(await (form.get('mask') as Blob).arrayBuffer()));
      for (let i = 0; i < uploaded.data.length; i += 4) {
        if (mask.data[i + 3] === 0) uploaded.data.set([255, 0, 255, 0], i);
        else uploaded.data[i + 3] = 255;
      }
      return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png(uploaded)).toString('base64') }] });
    });
    const service = createOpenAIImageService({ apiKey: 'fixture', maxCostMicrosPerCall: 500_000, fetcher });
    const result = await service.imageEdit({ ...request, prompt: 'Add a badge inside the selected area.',
      mask: { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(2, 1, Uint8Array.from([0, 0, 0, 255, 0, 0, 0, 0]))! },
    }, new AbortController().signal);
    const output = decodeGeneralImagePixels(result.pixels)!;
    expect(output).toEqual(sourceBytes);
    expect(result.measurements.providerAlphaPixels).toBe(1);
    let changedPixels = 0, absoluteDelta = 0;
    for (let i = 0; i < output.length; i += 4) {
      let delta = 0;
      for (let c = 0; c < 3; c++) delta += Math.abs(output[i + c]! - sourceBytes[i + c]!);
      absoluteDelta += delta;
      if (delta > 0) changedPixels++;
    }
    const review: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'empty-addition', intentEpoch: 0, role: 'critic',
      routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 0,
      planAllowed: false, goal: 'Add a badge inside the selected area.', assets: [], journal: [], previews: [],
      feedback: '', shareEvidence: true, remainingInspections: 0, observations: [], userDirections: [], previousProgram: null,
      remainingExperiments: 0, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [], step: 1,
      browserMeasurement: { totalPixels: 2, changedPixels, meanAbsoluteDelta: absoluteDelta / 6, maxOutsideMaskDelta: 0, opaquePixels: 1 },
    };
    expect(evaluateGeneralImageMinimumVisibleChange(review)).toMatchObject({ belowMinimum: true, reason: 'zero changed pixels' });
    console.info('empty addition: 1 adapter normalization, 1 existing critic flag; no new refusal guard');
  });
  it.each([false, true])('flattens invisible RGB before composition, streaming=%s', async streaming => {
    const outputs: Uint8Array[] = [];
    const results = [];
    for (const transparent of [true, false]) {
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
        const form = init!.body as FormData;
        const uploaded = await decodePngPixels(new Uint8Array(await (form.get('image[]') as Blob).arrayBuffer()));
        for (let i = 0; i < uploaded.data.length; i += 4) {
          if (transparent) uploaded.data.set([255, 0, 255, 0], i);
          else uploaded.data[i + 3] = 255;
        }
        const b64_json = Buffer.from(encodeRgba8Png(uploaded)).toString('base64');
        return streaming ? new Response([
          { type: 'image_edit.partial_image', partial_image_index: 0, b64_json },
          { type: 'image_edit.completed', b64_json },
        ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
          : Response.json({ data: [{ b64_json }] });
      });
      const service = createOpenAIImageService({ apiKey: 'fixture', maxCostMicrosPerCall: 500_000, fetcher });
      const partial = vi.fn((frame: { pixels: Parameters<typeof decodeGeneralImagePixels>[0] }) => outputs.push(decodeGeneralImagePixels(frame.pixels)!));
      const result = await service.imageEdit(request, new AbortController().signal, streaming ? partial : undefined);
      expect(fetcher).toHaveBeenCalledOnce();
      if (streaming) expect(partial).toHaveBeenCalledOnce();
      expect(result.measurements.providerAlphaPixels).toBe(transparent ? 1024 * 1024 : 0);
      expect(decodeGeneralImagePixels(result.pixels)).toEqual(sourceBytes);
      results.push(result);
    }
    const withoutCount = (measurements: Readonly<Record<string, number>>) => {
      const { providerAlphaPixels: _count, ...rest } = measurements;
      return rest;
    };
    expect(results[0]!.pixels).toEqual(results[1]!.pixels);
    expect(withoutCount(results[0]!.measurements)).toEqual(withoutCount(results[1]!.measurements));
    if (streaming) expect(outputs).toEqual([sourceBytes, sourceBytes]);
    console.info(`alpha adapter path: ${streaming ? 4 : 2} decoded frames`);
  });
});
