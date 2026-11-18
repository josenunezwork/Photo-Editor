import { describe, expect, it } from 'vitest';

import {
  isAutomationPhotoActionId,
  openAiAutomationMockActionForInstruction,
  openAiAutomationMockSourceImagePayload,
  mockOpenAiAutomationSmokeFetcher,
  openAiAutomationSmokeInstruction,
  runOpenAiAutomationSmoke,
} from './openaiSmoke';
import { openAiNodeResponder } from './openaiNodeTransport';
import { automationSourceImageFileFromDataUrl } from '@/lib/automation/recipe/sourceImage';

interface PngChunkSummary {
  length: number;
  type: string;
}

interface PngSummary {
  bitDepth: number;
  chunks: PngChunkSummary[];
  colorType: number;
  height: number;
  width: number;
}

function bytesFromDataUrl(dataUrl: string): Uint8Array {
  const commaIndex = dataUrl.indexOf(',');

  if (commaIndex < 0) {
    throw new Error('Expected a base64 data URL.');
  }

  const binary = atob(dataUrl.slice(commaIndex + 1));
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return bytes[offset] * 0x1000000
    + bytes[offset + 1] * 0x10000
    + bytes[offset + 2] * 0x100
    + bytes[offset + 3];
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let value = '';

  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(bytes[offset + index]);
  }

  return value;
}

function summarizePng(bytes: Uint8Array): PngSummary {
  if (bytes.length < 33) {
    throw new Error('PNG is too small.');
  }

  let offset = 8;
  const chunks: PngChunkSummary[] = [];
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;

  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const type = readAscii(bytes, offset + 4, 4);
    const dataOffset = offset + 8;
    const nextOffset = dataOffset + length + 4;

    if (nextOffset > bytes.length) {
      throw new Error('PNG chunk exceeds byte length.');
    }

    chunks.push({ length, type });

    if (type === 'IHDR') {
      width = readUint32(bytes, dataOffset);
      height = readUint32(bytes, dataOffset + 4);
      bitDepth = bytes[dataOffset + 8];
      colorType = bytes[dataOffset + 9];
    }

    offset = nextOffset;

    if (type === 'IEND') {
      break;
    }
  }

  return { bitDepth, chunks, colorType, height, width };
}

describe('OpenAI automation smoke runner', () => {
  it('runs a mock Responses loop and proves an image-action command is produced', async () => {
    const report = await runOpenAiAutomationSmoke({ mode: 'mock' });

    expect(report).toMatchObject({
      appliedMutationCount: 0,
      errors: [],
      expectedAction: 'denoise',
      imageEditCommandCount: 1,
      model: 'gpt-6.2-sol',
      mode: 'mock',
      ok: true,
      responseIds: ['resp_mock_openai_smoke_1', 'resp_mock_openai_smoke_2'],
      rounds: 2,
      sourceImageName: '',
      toolCallCount: 1,
    });
    expect(report.agentCommandJsons[0]).toContain('"apply-photo-action"');
    expect(report.agentCommandJsons[0]).toContain('"denoise"');
    expect(report.mutationProofs[0]).toMatchObject({
      applied: false,
      command: 'run-recipe-json',
      mutationVerified: null,
      ranStepCount: 0,
      stepCount: 1,
      stepLabels: ['Apply photo action: Denoise'],
      tool: 'gimpshop_invoke_tool',
      validationOk: true,
    });
    expect(report.resultText).toContain('gimpshop_invoke_tool');
    expect(report.resultText).toContain('"mutationProofs"');
  });

  it('does not pretend live mode is verified without a Node-side responder', async () => {
    const report = await runOpenAiAutomationSmoke({ mode: 'live' });

    expect(report).toMatchObject({
      agentCommandJsons: [],
      appliedMutationCount: 0,
      errors: ['A Node-side responder is required for --live smoke mode.'],
      imageContextIncluded: false,
      imageEditCommandCount: 0,
      mode: 'live',
      mutationProofs: [],
      ok: false,
      rounds: 0,
      toolCallCount: 0,
    });
  });

  it('returns a structured failed report when the round ceiling is reached', async () => {
    const report = await runOpenAiAutomationSmoke({ maxRounds: 1, mode: 'mock' });

    expect(report).toMatchObject({
      appliedMutationCount: 0,
      expectedAction: 'denoise',
      imageEditCommandCount: 1,
      mode: 'mock',
      ok: false,
      responseIds: ['resp_mock_openai_smoke_1'],
      rounds: 1,
      toolCallCount: 1,
    });
    expect(report.errors.join('\n')).toContain('max round limit');
    expect(report.agentCommandJsons[0]).toContain('"apply-photo-action"');
    expect(report.resultText).toContain('gimpshop_invoke_tool');
    expect(report.mutationProofs[0]).toMatchObject({
      applied: false,
      command: 'run-recipe-json',
      mutationVerified: null,
      ranStepCount: 0,
      stepCount: 1,
      validationOk: true,
    });
  });

  it('redacts provider errors in structured smoke reports', async () => {
    const report = await runOpenAiAutomationSmoke({
      mode: 'live',
      responder: openAiNodeResponder({
        apiKey: 'sk-test',
        fetcher: async () => new Response('Provider rejected sk-live-secret-1234567890', {
          status: 401,
          statusText: 'Unauthorized',
        }),
      }),
    });

    expect(report).toMatchObject({
      agentCommandJsons: [],
      appliedMutationCount: 0,
      mode: 'live',
      mutationProofs: [],
      ok: false,
      rounds: 0,
      toolCallCount: 0,
    });
    expect(report.errors.join('\n')).toContain('OpenAI request failed: 401 Unauthorized');
    expect(report.errors.join('\n')).toContain('sk-...redacted');
    expect(report.errors.join('\n')).not.toContain('sk-live-secret-1234567890');
  });

  it('passes optional image context into the Responses smoke request', async () => {
    const requestBodies: unknown[] = [];
    let requestCount = 0;
    const fetcher: typeof fetch = async (_input, init) => {
      requestCount += 1;
      const body = typeof init?.body === 'string' ? init.body : '';

      requestBodies.push(JSON.parse(body) as unknown);

      if (requestCount === 1) {
        return new Response(JSON.stringify({
          id: 'resp_with_image_1',
          output: [
            {
              arguments: JSON.stringify({
                arguments: { action: 'denoise' },
                tool: 'gimpshop.apply_photo_action',
              }),
              call_id: 'call_with_image',
              name: 'gimpshop_invoke_tool',
              type: 'function_call',
            },
          ],
        }));
      }

      return new Response(JSON.stringify({
        id: 'resp_with_image_2',
        output: [],
        output_text: 'Applied denoise with image context.',
      }));
    };
    const report = await runOpenAiAutomationSmoke({
      imageContext: {
        detail: 'low',
        imageUrl: 'data:image/png;base64,c21va2U=',
        label: 'sample.png CLI image',
      },
      mode: 'mock',
      responder: openAiNodeResponder({ apiKey: 'sk-test', fetcher }),
      sourceImageName: 'sample.png',
    });

    expect(report).toMatchObject({
      imageContextIncluded: true,
      imageContextLabel: 'sample.png CLI image',
      ok: true,
      sourceImageName: 'sample.png',
    });
    expect(requestBodies[0]).toMatchObject({
      input: [
        {
          content: [
            { text: expect.stringContaining('Edit instruction:'), type: 'input_text' },
            { detail: 'low', image_url: 'data:image/png;base64,c21va2U=', type: 'input_image' },
          ],
          role: 'user',
        },
      ],
    });
  });

  it('provides a valid embedded PNG for browser source-image smoke runs', async () => {
    const payload = openAiAutomationMockSourceImagePayload();
    const file = await automationSourceImageFileFromDataUrl(payload);
    const bytes = bytesFromDataUrl(payload.dataUrl);
    const summary = summarizePng(bytes);

    expect(payload.mode).toBe('open');
    expect(file.name).toBe('openai-mock-source.png');
    expect(file.type).toBe('image/png');
    expect(file.size).toBe(84);
    expect(summary).toEqual({
      bitDepth: 8,
      chunks: [
        { length: 13, type: 'IHDR' },
        { length: 27, type: 'IDAT' },
        { length: 0, type: 'IEND' },
      ],
      colorType: 6,
      height: 2,
      width: 2,
    });
  });

  it('exports the deterministic mock fetcher used by browser smoke controls', async () => {
    const fetcher = mockOpenAiAutomationSmokeFetcher('denoise');
    const firstResponse = await fetcher('https://api.openai.test/v1/responses');
    const secondResponse = await fetcher('https://api.openai.test/v1/responses');
    const firstJson = await firstResponse.json() as { output?: Array<{ name?: string; arguments?: string }> };
    const secondJson = await secondResponse.json() as { output_text?: string };

    expect(openAiAutomationSmokeInstruction('denoise')).toContain('gimpshop_invoke_tool');
    expect(firstJson.output?.[0]?.name).toBe('gimpshop_invoke_tool');
    expect(firstJson.output?.[0]?.arguments).toBe(JSON.stringify({
      arguments: { action: 'denoise' },
      tool: 'gimpshop.apply_photo_action',
    }));
    expect(secondJson.output_text).toContain('Applied denoise');
  });

  it('chooses deterministic mock photo actions from instruction keywords', () => {
    expect(openAiAutomationMockActionForInstruction('Please dehaze the foggy landscape.')).toBe('dehaze');
    expect(openAiAutomationMockActionForInstruction('Make this product shot into pixel art.')).toBe('pixel-art');
    expect(openAiAutomationMockActionForInstruction('Give the portrait a painterly oil paint style.')).toBe('oil-paint');
    expect(openAiAutomationMockActionForInstruction('Extract a color palette from the source image.')).toBe('extract-palette');
    expect(openAiAutomationMockActionForInstruction('Improve this image.')).toBe('denoise');
  });

  it('validates supported photo action ids for CLI argument parsing', () => {
    expect(isAutomationPhotoActionId('denoise')).toBe(true);
    expect(isAutomationPhotoActionId('nope')).toBe(false);
  });
});
