import { Buffer } from 'node:buffer';

import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';

import { createGeneralImageProviderBackend } from './provider';

const source = { id: 'source', name: 'source', role: 'source' as const, width: 1, height: 1, rgbaBase64: Buffer.from([10, 20, 30, 255]).toString('base64') };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', role: 'planner', goal: 'replace the old logo',
  assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [],
  feedback: '', remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0,
};
const signal = new AbortController().signal;

function provider(fetcher: typeof fetch, imageService = false) {
  return createGeneralImageProviderBackend({
    environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker-1',
    imageService: imageService ? { maxCostMicrosPerCall: 250_000, model: 'gpt-image-2.5-sunburst' } : null,
  });
}

function proposalResponse(value: unknown): Response {
  return new Response(JSON.stringify({ output_text: JSON.stringify(value) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function outputPng(width: number, height: number, firstPixel: readonly number[]): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([1, 2, 3, 255], offset);
  pixels.set(firstPixel, 0);
  return encodeRgba8Png({ width, height, data: pixels });
}

describe('general image provider backend', () => {
  it('does not send pixels when preview sharing is omitted', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Need a reference.', unmet: ['replacement asset'] }));
    const result = await provider(fetcher).propose(request, signal);
    expect(result.kind).toBe('finish');
    const init = fetcher.mock.calls[0]?.[1];
    expect(JSON.stringify(init?.body)).not.toContain(source.rgbaBase64);
    expect(JSON.stringify(init?.body)).not.toContain('input_image');
  });

  it('sends only explicitly admitted preview pixels to the model provider', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'question', question: 'Which logo should be retained?', options: ['New logo', 'Old logo'] }));
    const preview = 'data:image/png;base64,' + Buffer.from('preview-only').toString('base64');
    await provider(fetcher).propose({ ...request, previews: [{ assetId: source.id, role: 'source', dataUrl: preview, width: 1, height: 1 }] }, signal);
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as { input: Array<{ content: Array<{ image_url?: string; type: string }> }> };
    const content = body.input[0]?.content ?? [];
    expect(content.filter(part => part.type === 'input_image')).toEqual([{ type: 'input_image', image_url: preview, detail: 'high' }]);
  });

  it('rejects malformed model output before it can become a proposal', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'experiment', program: 'x', explanation: 4 }));
    await expect(provider(fetcher).propose(request, signal)).rejects.toThrow('inadmissible proposal');
  });

  it('passes cancellation through to the outbound model request', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      expect(init?.signal).toBe(controller.signal);
      throw new DOMException('The operation was aborted.', 'AbortError');
    });
    await expect(provider(fetcher).propose(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('uses the disclosed service ceiling as an upper-bound receipt and sends only source plus mask', async () => {
    const resultPng = outputPng(16, 16, [20, 30, 40, 255]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(resultPng).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Replace the old logo.', source, mask: { ...source, id: 'mask', role: 'mask' }, maxCostMicros: 250_000 };
    const result = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(result).toMatchObject({ chargedMicros: 250_000, costStatus: 'upper-bound', pixels: { width: 1, height: 1 } });
    const form = fetcher.mock.calls[0]?.[1]?.body;
    expect(form).toBeInstanceOf(FormData);
    const entries = Array.from((form as FormData).entries()).map(([key]) => key);
    expect(entries).toEqual(expect.arrayContaining(['model', 'prompt', 'image[]', 'mask']));
    expect(entries).not.toContain('reference');
  });

  it('keeps the image service output in same-dimension straight RGBA form', async () => {
    const resultPng = outputPng(16, 16, [200, 100, 37, 1]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(resultPng).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Repair a small mark.', source, mask: null, maxCostMicros: 250_000 };
    const edited = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(decodeGeneralImagePixels(edited.pixels)).toEqual(Uint8Array.from([200, 100, 37, 1]));
  });

  it('rejects an image service result that changes source dimensions', async () => {
    const resultPng = outputPng(32, 16, [20, 30, 40, 255]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(resultPng).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Repair a small mark.', source, mask: null, maxCostMicros: 250_000 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toThrow('same-dimension PNG');
  });

  it('refuses an image edit when the remaining allowance cannot reserve the disclosed ceiling', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Replace the old logo.', source, mask: null, maxCostMicros: 249_999 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toThrow('cost ceiling');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses an image service geometry outside the supported output range before billing', async () => {
    const tallPixels = new Uint8Array(3000 * 4);
    const tallSource = { id: 'source', name: 'source', role: 'source' as const, width: 1, height: 3000, rgbaBase64: Buffer.from(tallPixels).toString('base64') };
    const fetcher = vi.fn<typeof fetch>();
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Repair a tall mark.', source: tallSource, mask: null, maxCostMicros: 250_000 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toThrow('cannot admit these source dimensions');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects a provider PNG before decompression when its header dimensions differ from the admitted source', async () => {
    const enormousHeader = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 64, 0, 0, 0, 64, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(enormousHeader).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Repair a small mark.', source, mask: null, maxCostMicros: 250_000 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toThrow('same-dimension PNG');
  });

  it('pads non-grid source dimensions, then crops the provider output to the original frame', async () => {
    const pixels = new Uint8Array(17 * 19 * 4);
    pixels.fill(7);
    const nonGridSource = { id: 'source', name: 'source', role: 'source' as const, width: 17, height: 19, rgbaBase64: Buffer.from(pixels).toString('base64') };
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(outputPng(32, 32, [90, 80, 70, 255])).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Repair a small mark.', source: nonGridSource, mask: null, maxCostMicros: 250_000 };
    const edited = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(edited.pixels).toMatchObject({ width: 17, height: 19 });
    expect(decodeGeneralImagePixels(edited.pixels)?.subarray(0, 4)).toEqual(Uint8Array.from([90, 80, 70, 255]));
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('size')).toBe('32x32');
    const uploaded = await (form.get('image[]') as File).arrayBuffer();
    await expect(decodePngPixels(new Uint8Array(uploaded))).resolves.toMatchObject({ width: 32, height: 32 });
  });

  it('inverts local mask direction and restores every protected local pixel exactly', async () => {
    const original = Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80]);
    const maskedSource = { id: 'source', name: 'source', role: 'source' as const, width: 2, height: 1, rgbaBase64: Buffer.from(original).toString('base64') };
    const mask = { id: 'mask', name: 'mask', role: 'mask' as const, width: 2, height: 1, rgbaBase64: Buffer.from([0, 0, 0, 255, 0, 0, 0, 0]).toString('base64') };
    const output = outputPng(16, 16, [90, 80, 70, 60]);
    const outputBytes = await decodePngPixels(output);
    outputBytes.data.set([9, 8, 7, 6], 4);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(encodeRgba8Png(outputBytes)).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', prompt: 'Repair a small mark.', source: maskedSource, mask, maxCostMicros: 250_000 };
    const edited = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(decodeGeneralImagePixels(edited.pixels)).toEqual(Uint8Array.from([90, 80, 70, 60, 50, 60, 70, 80]));
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    const uploadedMask = await (form.get('mask') as File).arrayBuffer();
    const decodedMask = await decodePngPixels(new Uint8Array(uploadedMask));
    expect(decodedMask.data[3]).toBe(0);
    expect(decodedMask.data[7]).toBe(255);
  });
});
