import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from './client';
import { GeneralImageImageServiceError } from './errors';
import { encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImagePartialPreview, type GeneralImageServiceRequest, type GeneralImageServiceResult } from './types';

const token = 'b'.repeat(64);
const uri = `http://127.0.0.1:48732#${token}`;
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const partial0: GeneralImagePartialPreview = { index: 0, total: 2, pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(40, 50, 60, 255)) } };
const partial1: GeneralImagePartialPreview = { index: 1, total: 2, pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(70, 80, 90, 255)) } };
const completed: GeneralImageServiceResult = { pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(100, 110, 120, 255)) }, summary: 'Completed edit', measurements: {}, chargedMicros: 250_000, costStatus: 'upper-bound' };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Add a red balloon.', source, mask: null, maxCostMicros: 250_000 };

function streamResponse(chunks: readonly string[], contentType = 'application/x-ndjson; charset=utf-8'): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': contentType } });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('imageEdit progressive partial streaming', () => {
  it('classifies an oversized framed edit as unsent before any HTTP request', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const working = { width: 1930, height: 1448 };
    const output = { width: 2453, height: 1709 };
    const pixels = ({ width, height }: typeof working) =>
      encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4).fill(255))!;
    const original = { ...source, ...pixels(working) };
    const permission = { ...original, role: 'mask' as const, id: 'mask' };
    await expect(createGeneralImageWorkerClient(uri).imageEdit({
      ...request, source: original, mask: { ...permission, ...pixels(output) }, maskOrigin: 'person',
      imageService: { provider: 'openai', model: 'gpt-image-1', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 },
      maxCostMicros: 500_000,
      framedInput: {
        transform: { source: working, output, centerX: 1038.5, centerY: 724, scale: 1.18025, rotation: 0 },
        padding: [128, 128, 128], expandsCanvas: true, permission,
      },
    }, new AbortController().signal)).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('forwards NDJSON partial frames in order and resolves with the completed service result', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ kind: 'partial', ...partial0 })}\n`,
      `${JSON.stringify({ kind: 'partial', ...partial1 })}\n${JSON.stringify({ kind: 'result', result: completed })}\n`,
    ]));
    vi.stubGlobal('fetch', fetcher);
    const seen: GeneralImagePartialPreview[] = [];
    const result = await createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, partial => seen.push(partial));
    expect(seen).toEqual([partial0, partial1]);
    expect(result).toEqual(completed);
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ Accept: 'application/x-ndjson, application/json' });
  });

  it('keeps working with a general-image-v13 worker that replies with plain JSON instead of NDJSON', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response(JSON.stringify(completed), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } })));
    const seen: GeneralImagePartialPreview[] = [];
    const result = await createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, partial => seen.push(partial));
    expect(seen).toEqual([]);
    expect(result).toEqual(completed);
  });

  it('surfaces a mid-stream NDJSON service error through the closed image-service error path', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ kind: 'partial', ...partial0 })}\n`,
      `${JSON.stringify({ kind: 'error', status: 422, body: { code: 'image-service-failed', kind: 'content', dispatch: 'sent' } })}\n`,
    ])));
    const seen: GeneralImagePartialPreview[] = [];
    await expect(createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, partial => seen.push(partial))).rejects.toBeInstanceOf(GeneralImageImageServiceError);
    expect(seen).toEqual([partial0]);
  });

  it('rejects a partial frame whose dimensions do not match the source photo', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const mismatched = { index: 0, total: 2, pixels: { width: 2, height: 1, rgbaBase64: btoa(String.fromCharCode(1, 2, 3, 255, 4, 5, 6, 255)) } };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ kind: 'partial', ...mismatched })}\n`,
      `${JSON.stringify({ kind: 'result', result: completed })}\n`,
    ])));
    await expect(createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, () => undefined)).rejects.toThrow('invalid response');
  });

  it('does not expose any of the retired image variant transport methods', () => {
    const client = createGeneralImageWorkerClient(uri);
    expect(client.imageVariants).toBeUndefined();
    expect(client.selectImageVariants).toBeUndefined();
    expect(client.finishImageVariants).toBeUndefined();
    expect(client.revokeImageVariants).toBeUndefined();
  });
});
