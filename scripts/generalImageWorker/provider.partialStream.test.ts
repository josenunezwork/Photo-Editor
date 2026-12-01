import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { compositeWithInwardMaskLock } from '@/lib/automation/generalImage/pixelLock';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePartialPreview, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageProviderBackend } from './provider';
// Fix the input estimate so stream tests isolate event parsing and partial-frame handling.
vi.mock('./imagePrices', async original => ({ ...await original<typeof import('./imagePrices')>(), openAIImageInputTokenBound: () => 100 }));

function carrierPng(width: number, height: number, pixel: readonly [number, number, number, number], innerWidth = 1, innerHeight = 1): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  const x0 = Math.floor((width - innerWidth) / 2);
  const y0 = Math.floor((height - innerHeight) / 2);
  for (let row = 0; row < innerHeight; row += 1) {
    for (let col = 0; col < innerWidth; col += 1) {
      data.set(pixel, ((row + y0) * width + col + x0) * 4);
    }
  }
  return encodeRgba8Png({ width, height, data });
}

function sseResponse(events: readonly Record<string, unknown>[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

describe('OpenAI imageEdit SSE partial image streaming', () => {
  it('requests partial_images when a listener is supplied, restores protected mask pixels on each partial, and returns the completed image', async () => {
    const original = Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80]);
    const maskedSource = { id: 'source', name: 'source', role: 'source' as const, width: 2, height: 1, rgbaBase64: Buffer.from(original).toString('base64') };
    const mask = { id: 'mask', name: 'mask', role: 'mask' as const, width: 2, height: 1, rgbaBase64: Buffer.from([0, 0, 0, 255, 0, 0, 0, 0]).toString('base64') };
    const partialFrame0 = Buffer.from(carrierPng(1024, 1024, [120, 60, 60, 255], 2, 1)).toString('base64');
    const partialFrame1 = Buffer.from(carrierPng(1024, 1024, [180, 70, 70, 255], 2, 1)).toString('base64');
    const finalFrame = Buffer.from(carrierPng(1024, 1024, [240, 80, 80, 255], 2, 1)).toString('base64');

    const fetcher = vi.fn<typeof fetch>(async () => sseResponse([
      { type: 'image_edit.partial_image', partial_image_index: 0, b64_json: partialFrame0 },
      { type: 'image_edit.partial_image', partial_image_index: 1, b64_json: partialFrame1 },
      { type: 'image_edit.completed', b64_json: finalFrame, usage: { input_tokens: 1500, output_tokens: 1000, input_tokens_details: { text_tokens: 500, image_tokens: 1000 } } },
    ]));
    const backend = createGeneralImageProviderBackend({
      environment: { OPENAI_API_KEY: 'sk-test' },
      fetcher: async (url, init) => String(url).endsWith('/input_tokens') ? new Response(JSON.stringify({ input_tokens: 100 })) : fetcher(url, init),
      imageService: { maxCostMicrosPerCall: 250_000, model: 'gpt-image-2.5-sunburst' },
      workerId: 'worker-1',
    });
    const partials: GeneralImagePartialPreview[] = [];
    const request: GeneralImageServiceRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-1',
      intentEpoch: 0,
      prompt: 'Add a red balloon.',
      source: maskedSource,
      mask,
      maxCostMicros: 250_000,
    };

    const result = await backend.imageEdit(request, new AbortController().signal, partial => partials.push(partial));
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    expect(result).toMatchObject({costStatus:'actual',chargedMicros:46500,reservedMicros:250000,usage:{textInputTokens:500,imageInputTokens:1000,imageOutputTokens:1200}});
    expect(form.get('stream')).toBe('true');
    expect(form.get('partial_images')).toBe('2');
    expect(partials).toHaveLength(2);
    expect(partials.map(item => ({ index: item.index, total: item.total }))).toEqual([
      { index: 0, total: 2 },
      { index: 1, total: 2 },
    ]);
    // Second pixel (alpha 0 in local mask) stays strictly protected in every partial and in the final result.
    const expected = (r: number, g: number) => compositeWithInwardMaskLock(
      original, Uint8Array.from([r, g, g, 255, r, g, g, 255]), Uint8Array.of(255, 0), 2, 1,
    ).pixels;
    expect(decodeGeneralImagePixels(partials[0]!.pixels)).toEqual(expected(120, 60));
    expect(decodeGeneralImagePixels(partials[1]!.pixels)).toEqual(expected(180, 70));
    expect(decodeGeneralImagePixels(result.pixels)).toEqual(expected(240, 80));
  });

  it('uses OpenAI native n=3 batch JSON without SSE stream flags on multi-candidate requests', async () => {
    const source = { id: 'source', name: 'source', role: 'source' as const, width: 2, height: 1, rgbaBase64: Buffer.from([10, 20, 30, 255, 40, 50, 60, 255]).toString('base64') };
    const optionA = Buffer.from(carrierPng(1024, 1024, [120, 40, 40, 255], 2, 1)).toString('base64');
    const optionB = Buffer.from(carrierPng(1024, 1024, [160, 50, 50, 255], 2, 1)).toString('base64');
    const optionC = Buffer.from(carrierPng(1024, 1024, [200, 60, 60, 255], 2, 1)).toString('base64');
    const fetcher = vi.fn<typeof fetch>(async () => new Response(
      JSON.stringify({ data: [{ b64_json: optionA }, { b64_json: optionB }, { b64_json: optionC }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    const backend = createGeneralImageProviderBackend({
      environment: { OPENAI_API_KEY: 'sk-test' },
      fetcher: async (url, init) => String(url).endsWith('/input_tokens') ? new Response(JSON.stringify({ input_tokens: 100 })) : fetcher(url, init),
      imageService: { maxCostMicrosPerCall: 250_000, model: 'gpt-image-2.5-sunburst' },
      workerId: 'worker-1',
    });
    const partials: GeneralImagePartialPreview[] = [];
    const results = await backend.imageEditMany!({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-3',
      intentEpoch: 0,
      prompt: 'Warm the light.',
      source,
      mask: null,
      maxCostMicros: 250_000,
    }, 3, new AbortController().signal, partial => partials.push(partial));
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('n')).toBe('3');
    expect(form.get('stream')).toBeNull();
    expect(form.get('partial_images')).toBeNull();
    expect(partials).toEqual([]);
    expect(results).toHaveLength(3);
  });
});

it('retains the completed stream receipt without charging absent partials before validating final pixels',async()=>{
 const fetcher=vi.fn<typeof fetch>(async()=>sseResponse([{type:'image_edit.completed',b64_json:'invalid',usage:{input_tokens:1500,output_tokens:10000,input_tokens_details:{text_tokens:500,image_tokens:1000}}}]));
 const backend=createGeneralImageProviderBackend({workerId:'worker',environment:{OPENAI_API_KEY:'fixture'},fetcher,imageService:{maxCostMicrosPerCall:250000}});
 const source={id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'ChQe/w=='};
 const request:GeneralImageServiceRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint',source,mask:null,maxCostMicros:250000};
 await expect(backend.imageEdit(request,new AbortController().signal,()=>{})).rejects.toMatchObject({kind:'invalid',receipt:{chargedMicros:310500,reservedMicros:250000,costStatus:'actual',usage:{imageOutputTokens:10000}}});
 await expect(backend.imageEdit(request,new AbortController().signal)).rejects.toMatchObject({kind:'billing',dispatch:'notSent'});
 expect(fetcher).toHaveBeenCalledOnce();
});

it('keeps source geometry in partial tone previews as well as the completed image', async () => {
  const width = 128, height = 128, source = new Uint8Array(width * height * 4), carrier = new Uint8Array(1024 * 1024 * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const s = x < 64 ? 70 : 170, c = x < 75 ? 90 : 190;
    source.set([s, s, s, 255], (y * width + x) * 4);
    carrier.set([c, c, c, 255], ((y + 448) * 1024 + x + 448) * 4);
  }
  const b64_json = Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data: carrier })).toString('base64');
  const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, imageService: { maxCostMicrosPerCall: 250_000 }, workerId: 'test', fetcher: async () => sseResponse([
    { type: 'image_edit.partial_image', partial_image_index: 0, b64_json },
    { type: 'image_edit.completed', b64_json },
  ]) });
  const partials: GeneralImagePartialPreview[] = [];
  const result = await backend.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'tone', intentEpoch: 0, source: { id: 'source', role: 'source', name: 'source', width, height, rgbaBase64: Buffer.from(source).toString('base64') }, mask: null, prompt: 'TONE EDIT: Add morning light, preserve geometry.', maxCostMicros: 250_000 }, new AbortController().signal, frame => partials.push(frame));
  expect(partials).toHaveLength(1);
  for (const pixels of [partials[0]!.pixels, result.pixels]) {
    const bytes = decodeGeneralImagePixels(pixels)!, at = (64 * width + 64) * 4, displaced = (64 * width + 75) * 4;
    expect(bytes[at]! - bytes[at - 4]!).toBeGreaterThan(50);
    expect(Math.abs(bytes[displaced]! - bytes[displaced - 4]!)).toBeLessThan(5);
  }
});
