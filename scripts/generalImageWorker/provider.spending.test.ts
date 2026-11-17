import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageProviderBackend } from './provider';
import * as imagePrices from './imagePrices';

afterEach(() => vi.restoreAllMocks());

const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!, id: 'source', name: 'Photo', role: 'source' as const };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Warm the photo', source, mask: null, maxCostMicros: 250_000 };
function fixture(cap = 250_000, inputTokens = 1000, model?: string) {
  // Exercise allowance guards independently of the missing production input formula.
  vi.spyOn(imagePrices, 'openAIImageInputTokenBound').mockReturnValue(inputTokens < 0 ? null : inputTokens);
  const paid = vi.fn(async () => {
    const data = new Uint8Array(1024 * 1024 * 4); for (let i = 3; i < data.length; i += 4) data[i] = 255;
    const b64_json = Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data })).toString('base64');
    return new Response(JSON.stringify({ data: [{ b64_json }] }));
  });
  const fetcher = vi.fn<typeof fetch>(async (url) => String(url).endsWith('/input_tokens') ? new Response(JSON.stringify({ input_tokens: inputTokens })) : paid());
  const backend = createGeneralImageProviderBackend({ workerId: 'worker', environment: { OPENAI_API_KEY: 'fixture' }, fetcher, imageService: { maxCostMicrosPerCall: cap, ...(model ? { model } : {}) } });
  return { backend, paid, fetcher };
}
it('refuses an insufficient configured ceiling before any paid image dispatch', async () => {
  const f = fixture(1);
  await expect(f.backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});
it('refuses an insufficient remaining task allowance before any paid image dispatch', async () => {
  const f = fixture();
  await expect(f.backend.imageEdit({ ...request, maxCostMicros: 218719 }, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});
it('records the computed bound rather than the configured ceiling', async () => {
  const f = fixture();
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 218720, costStatus: 'upper-bound' });
  expect(f.paid).toHaveBeenCalledOnce();
});
it.each([[-1, undefined], [1000, 'unreviewed']] as const)('refuses unknown input pricing or model prices (%s, %s)', async (inputTokens, model) => {
  const f = fixture(250_000, inputTokens, model);
  await expect(f.backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});
it('prices the whole n=3 request and refuses all three arms together', async () => {
  const f = fixture(218719);
  await expect(f.backend.imageEditMany!(request, 3, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});

it('refuses unverified Sunburst input pricing locally without sending source, mask, prompt or credentials to any endpoint', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: { message: 'PRIVATE PROVIDER BODY', code: 'unsupported_model' } }), { status: 400 }));
  const backend = createGeneralImageProviderBackend({ workerId: 'worker', environment: { OPENAI_API_KEY: 'fixture' }, fetcher, imageService: { maxCostMicrosPerCall: 500_000 } });
  const error: unknown = await backend.imageEdit(request, new AbortController().signal).catch(value => value);
  expect(error).toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'price-unavailable' });
  expect(String(error)).toContain('no confirmed input-token formula');
  expect(String(error)).not.toContain('PRIVATE');
  expect(fetcher).not.toHaveBeenCalled();
  await expect(backend.imageEditMany!({ ...request, mask: { ...source, id: 'mask', role: 'mask' } }, 3, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'notSent', reason: 'price-unavailable' });
  expect(fetcher).not.toHaveBeenCalled();
});
