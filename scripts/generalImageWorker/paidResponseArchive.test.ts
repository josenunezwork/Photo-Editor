import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';
import { archivePaidProviderResponse, paidCarrierDiagnostics, withPaidResponseArchive } from './paidResponseArchive';
import { createOpenAIImageService } from './openAIImageService';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import jpeg from 'jpeg-js';
import { createGeminiImageService } from './geminiImageService';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const request: GeneralImageServiceRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'fixture-task', intentEpoch: 0,
  source: { id: 'source', role: 'source', name: 'Photo', ...encodeGeneralImagePixels(2, 1, Uint8Array.of(12, 21, 43, 255, 48, 49, 50, 255))! },
  mask: null, prompt: 'fixture request prompt', maxCostMicros: 500_000,
};

it('archives an exact paid image before the adapter rejects its dimensions, without response text or credentials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const raw = Buffer.from(encodeRgba8Png({ width: 3, height: 2, data: new Uint8Array(24).fill(255) }));
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({
    data: [{ b64_json: raw.toString('base64'), revised_prompt: 'SECRET PROVIDER TEXT' }],
    usage: { input_tokens: 1500, output_tokens: 1000, input_tokens_details: { text_tokens: 500, image_tokens: 1000 } },
  }));
  const backend = createGeneralImageLauncherBackend(
    generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', '--image-cost-micros', '500000']),
    { OPENAI_API_KEY: 'SECRET KEY', GENERAL_IMAGE_EVAL_PAID_ARCHIVE: root }, 'worker', fetcher,
  );
  await expect(backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'sent', receipt: { costStatus: 'actual' } });
  expect(fetcher).toHaveBeenCalledOnce();
  const calls = await readdir(root);
  expect(calls).toHaveLength(1);
  const dir = join(root, calls[0]!);
  const receiptText = await readFile(join(dir, 'receipt.json'), 'utf8');
  const receipt = JSON.parse(receiptText);
  expect(receipt).toMatchObject({ provider: 'openai', outcome: 'failure', responses: 1,
    images: [{ file: 'response-0-0.png', format: 'png', width: 3, height: 2, bytes: raw.length, nonOpaquePixels: 0, minAlpha: 255 }] });
  expect(await readFile(join(dir, 'response-0-0.png'))).toEqual(raw);
  expect(receiptText).not.toContain('SECRET');
  expect(receiptText).not.toContain(request.prompt);
  const files = await readdir(dir);
  const contents = await Promise.all(files.map(file => readFile(join(dir, file))));
  expect(contents.some(bytes => bytes.includes(Buffer.from('SECRET')))).toBe(false);
  // The engine's own prompt is filed only in the replay request (a $0 replay needs it), never in the receipt.
  expect(files.filter((_, index) => contents[index]!.includes(Buffer.from(request.prompt)))).toEqual(['replay-request.json']);
  expect((await readdir(dir)).sort()).toEqual(['input-0.png', 'receipt.json', 'replay-request.json', 'replay-source.png', 'response-0-0.png']);
});

it.each([false, true])('preserves accepted adapter output and outbound bytes with streaming=%s', async streaming => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const sent: Uint8Array[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    const file = (init!.body as FormData).get('image[]') as File;
    const raw = new Uint8Array(await file.arrayBuffer()); sent.push(raw);
    const b64 = Buffer.from(raw).toString('base64');
    if (!streaming) return Response.json({ data: [{ b64_json: b64 }] });
    const frames = [
      { type: 'image_edit.partial_image', partial_image_index: 0, b64_json: b64 },
      { type: 'image_edit.completed', b64_json: b64 },
    ];
    return new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\r\n\r\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  });
  const base = createOpenAIImageService({ apiKey: 'fixture', maxCostMicrosPerCall: 500_000, fetcher });
  expect(withPaidResponseArchive(base, undefined, 'openai')).toBe(base);
  const signal = new AbortController().signal;
  const partial = streaming ? vi.fn() : undefined;
  const original = await base.imageEdit(request, signal, partial);
  const archived = await withPaidResponseArchive(base, root, 'openai').imageEdit(request, signal, partial);
  expect(archived).toEqual(original);
  expect(sent[1]).toEqual(sent[0]);
  const [call] = await readdir(root);
  const receipt = JSON.parse(await readFile(join(root, call!, 'receipt.json'), 'utf8'));
  expect(receipt.outcome).toBe('success');
  expect(receipt.responses).toBe(streaming ? 2 : 1);
  expect(receipt.images).toHaveLength(streaming ? 2 : 1);
  expect(receipt.inputs).toHaveLength(1);
  expect(await readFile(join(root, call!, 'input-0.png'))).toEqual(Buffer.from(sent[0]!));
  for (const image of receipt.images) {
    const raw = await readFile(join(root, call!, image.file));
    expect(raw).toEqual(Buffer.from(sent[0]!));
    expect(await decodePngPixels(raw)).toMatchObject({ width: image.width, height: image.height });
  }
});

it('archives Gemini JPEG parts, extra images and malformed metadata before an envelope refusal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const raw = jpeg.encode({ width: 3, height: 2, data: Buffer.alloc(24, 255) }).data;
  const failure = new Error('fixture refusal');
  const base = {
    status: vi.fn(), imageEdit: vi.fn(async () => {
      await archivePaidProviderResponse({ model: 'SECRET', steps: [{ type: 'model_output', content: [
        { type: 'text', text: 'SECRET' }, { type: 'image', data: raw.toString('base64'), mime_type: 'wrong/type' },
        { type: 'image', data: 'not base64 SECRET' },
      ] }], outputs: [{ type: 'image', data: raw.toString('base64') }] });
      throw failure;
    }),
  };
  await expect(withPaidResponseArchive(base, root, 'gemini').imageEdit(request, new AbortController().signal)).rejects.toBe(failure);
  const [call] = await readdir(root);
  const text = await readFile(join(root, call!, 'receipt.json'), 'utf8');
  const receipt = JSON.parse(text);
  expect(receipt).toMatchObject({ outcome: 'failure', responses: 1, invalidImages: 1 });
  expect(receipt.images).toHaveLength(2);
  for (const image of receipt.images) {
    expect(image).toMatchObject({ format: 'jpeg', width: 3, height: 2 });
    expect(await readFile(join(root, call!, image.file))).toEqual(raw);
  }
  expect(text).not.toContain('SECRET');
});

it('captures a real Gemini adapter refusal after the paid response and input are received', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const raw = jpeg.encode({ width: 3, height: 2, data: Buffer.alloc(24, 255) }).data;
  const model = 'gemini-nano-banana-2.1';
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method !== 'POST'
    ? Response.json({ models: [{ name: `models/${model}` }] })
    : Response.json({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: raw.toString('base64') }] }] }));
  const base = createGeminiImageService({ model, apiKey: 'fixture', maxCostMicrosPerCall: 1_500_000, fetcher });
  const imageService = await base.status(new AbortController().signal);
  await expect(withPaidResponseArchive(base, root, 'gemini').imageEdit({ ...request, imageService, maxCostMicros: 1_500_000 }, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'sent' });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const [call] = await readdir(root);
  const receipt = JSON.parse(await readFile(join(root, call!, 'receipt.json'), 'utf8'));
  expect(receipt.responses).toBe(1);
  expect(receipt.images).toHaveLength(1);
  expect(receipt.inputs).toHaveLength(1);
  expect(await readFile(join(root, call!, 'response-0-0.jpeg'))).toEqual(raw);
});

it('rejects held-out paths before dispatch and isolates concurrent paid calls', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const base = { status: vi.fn(), imageEdit: vi.fn(async () => {
    await archivePaidProviderResponse({ data: [] });
    throw new Error('fixture refusal');
  }) };
  expect(() => withPaidResponseArchive(base, join(root, 'heldout'), 'openai')).toThrow('development archive');
  expect(base.imageEdit).not.toHaveBeenCalled();
  const wrapped = withPaidResponseArchive(base, root, 'openai');
  await Promise.allSettled([wrapped.imageEdit(request, new AbortController().signal), wrapped.imageEdit({ ...request, taskId: 'second' }, new AbortController().signal)]);
  const calls = await readdir(root);
  expect(calls).toHaveLength(2);
  const receipts = await Promise.all(calls.map(async call => JSON.parse(await readFile(join(root, call, 'receipt.json'), 'utf8'))));
  expect(new Set(receipts.map(row => row.taskSha256)).size).toBe(2);
  expect(receipts.every(row => row.responses === 1 && row.outcome === 'failure')).toBe(true);
});

it('records alpha on exact archived PNG bytes, including masks, without losing malformed returns', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-alpha-archive-')); roots.push(root);
  const raw = Buffer.from(encodeRgba8Png({ width: 3, height: 1, data: Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 0, 7, 8, 9, 128) }));
  const base = { status: vi.fn(), imageEdit: vi.fn(async () => {
    await archivePaidProviderResponse({ data: [{ b64_json: raw.toString('base64') }, { b64_json: Buffer.from('bad image').toString('base64') }] });
    throw new Error('fixture refusal');
  }) };
  await expect(withPaidResponseArchive(base, root, 'openai').imageEdit(request, new AbortController().signal)).rejects.toThrow('fixture refusal');
  const [call] = await readdir(root);
  const receipt = JSON.parse(await readFile(join(root, call!, 'receipt.json'), 'utf8'));
  expect(receipt.images).toMatchObject([{ nonOpaquePixels: 2, minAlpha: 0 }, { nonOpaquePixels: null, minAlpha: null }]);
  expect(await readFile(join(root, call!, 'response-0-0.png'))).toEqual(raw);
});

it('files carrier planes and check measurements beside the paid response, and does nothing outside an archive', async () => {
  expect(paidCarrierDiagnostics()).toBeNull();
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const plane = Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 255);
  const service = withPaidResponseArchive({ status: async () => ({ available: true }), imageEdit: async () => {
    const diagnostics = paidCarrierDiagnostics()!;
    diagnostics.plane('frame', 2, 1, plane);
    plane.fill(0); // the composition zeroes its frame after the copy is taken
    diagnostics.checks({ outcome: 'refused', checks: { exteriorResidual: 12.8, rejectedCheck: 'exterior-residual' } });
    await diagnostics.flush();
    throw new Error('refused');
  } } as never, root, 'gemini');
  await expect(service.imageEdit(request, new AbortController().signal)).rejects.toThrow('refused');
  const [call] = await readdir(root);
  const dir = join(root, call!);
  expect((await readdir(dir)).sort()).toEqual(['checks-0.json', 'plane-frame.png', 'receipt.json', 'replay-request.json', 'replay-source.png']);
  expect(JSON.parse(await readFile(join(dir, 'checks-0.json'), 'utf8'))).toEqual({ outcome: 'refused', checks: { exteriorResidual: 12.8, rejectedCheck: 'exterior-residual' } });
  expect(Array.from((await decodePngPixels(await readFile(join(dir, 'plane-frame.png')))).data)).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
});
