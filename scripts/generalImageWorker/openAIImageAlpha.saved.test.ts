import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import * as pixelLock from '@/lib/automation/generalImage/pixelLock';
import * as alpha from './providerAlpha';
import { createOpenAIImageService } from './openAIImageService';

// Private photo bytes stay outside git; the operator supplies this explicit development archive, never a fixture root.
const root = process.env.OPENAI_ALPHA_DEV_ARCHIVE;
if (root && /holdout|heldout/i.test(root)) throw new Error('Development archive required.');

it.skipIf(!root)('normalizes the saved A02 carrier but still refuses its misaligned product edges', async () => {
  const call = join(root!, 'eval/paid-responses/call-fJ2TmH');
  const [source, matte, input, raw] = await Promise.all([
    readFile(join(root!, 'eval/runs/A02/source.png')).then(decodePngPixels),
    readFile(join(root!, 'eval/runs/A02/mattes/check-badge.png')).then(decodePngPixels),
    readFile(join(call, 'input-0.png')),
    readFile(join(call, 'response-0-0.png')),
  ]);
  const mask = new Uint8Array(source.data.length);
  for (let i = 0; i < matte.width * matte.height; i++) mask[i * 4 + 3] = matte.data[i * 4]!;
  const promptRecord = JSON.parse(await readFile(join(root!, 'eval/runs/A02.json'), 'utf8')) as { imageEdits: { prompt: string }[] };
  const flatten = vi.spyOn(alpha, 'flattenProviderAlpha');
  const align = vi.spyOn(pixelLock, 'alignCandidateToSourceOutsideMask');
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    expect(Buffer.from(await ((init!.body as FormData).get('image[]') as Blob).arrayBuffer())).toEqual(input);
    return Response.json({ data: [{ b64_json: raw.toString('base64') }] });
  });
  try {
    const adapter = createOpenAIImageService({ apiKey: 'offline', maxCostMicrosPerCall: 500_000, allowApprovedReferences: true, fetcher });
    await expect(adapter.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'saved-alpha', intentEpoch: 0,
      source: { id: 'source', role: 'source', name: 'Source', ...encodeGeneralImagePixels(source.width, source.height, source.data)! },
      mask: { id: 'mask', role: 'mask', name: 'Mask', ...encodeGeneralImagePixels(source.width, source.height, mask)! },
      prompt: promptRecord.imageEdits[0]!.prompt, maxCostMicros: 500_000,
    }, new AbortController().signal)).rejects.toMatchObject({ reason: 'misaligned-candidate' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(flatten).toHaveBeenCalledOnce();
    expect(flatten.mock.results[0]!.value).toBe(1024 * 1024);
    expect(align).toHaveBeenCalledOnce();
    const alignment = align.mock.results[0]!.value as pixelLock.MaskRegistrationAlignment;
    expect(alignment.bandMeanResidual).toBeLessThanOrEqual(3);
    expect(alignment.texturedMeanResidual).toBeGreaterThan(pixelLock.REGISTRATION_MAX_TEXTURED_RESIDUAL);
    expect(alignment.ok).toBe(false);
    console.info(JSON.stringify({ savedAdapterCalls: 1, flattenCalls: flatten.mock.calls.length, registrationCalls: align.mock.calls.length,
      providerAlphaPixels: flatten.mock.results[0]!.value, reason: 'misaligned-candidate',
      bandMeanResidual: alignment.bandMeanResidual, texturedMeanResidual: alignment.texturedMeanResidual }));
  } finally { flatten.mockRestore(); align.mockRestore(); }
}, 30_000);
