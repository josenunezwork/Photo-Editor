import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageProviderBackend } from './provider';
import * as imagePrices from './imagePrices';

afterEach(() => vi.restoreAllMocks());

const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!, id: 'source', name: 'Photo', role: 'source' as const };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Warm the photo', source, mask: null, maxCostMicros: 250_000 };
function fixture(cap = 250_000, inputTokens = 1000, model?: string, usage?: unknown) {
  // Fix the pre-check input estimate so guard boundaries are independent of geometry.
  vi.spyOn(imagePrices, 'openAIImageInputTokenBound').mockReturnValue(inputTokens < 0 ? null : inputTokens);
  const paid = vi.fn(async () => {
    const data = new Uint8Array(1024 * 1024 * 4); for (let i = 3; i < data.length; i += 4) data[i] = 255;
    const b64_json = Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data })).toString('base64');
    return new Response(JSON.stringify({ data: [{ b64_json }], ...(usage === undefined ? {} : { usage }) }));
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
it('retains the full configured ceiling when usage is absent', async () => {
  const f = fixture();
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 250000, reservedMicros: 250000, costStatus: 'upper-bound' });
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

it('admits an unknown exact input formula under the cap using the conservative pre-check', async () => {
  const f = fixture();
  vi.restoreAllMocks();
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 250_000, costStatus: 'upper-bound' });
  expect(f.paid).toHaveBeenCalledOnce();
});
const usage = { input_tokens: 1500, output_tokens: 1000, total_tokens: 2500, input_tokens_details: { text_tokens: 500, image_tokens: 1000, cached_tokens: 300, cached_tokens_details: { text_tokens: 100, image_tokens: 200 } } };
it('reconciles every token class including cached text and image input to actual spend', async () => {
  const f = fixture(250_000, 1000, undefined, usage);
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 38925, costStatus: 'actual', reservedMicros: 250_000, usage: { textInputTokens: 500, imageInputTokens: 1000, cachedTextInputTokens: 100, cachedImageInputTokens: 200, imageOutputTokens: 1000 } });
});
it.each([null, {}, { ...usage, output_tokens: -1 }, { ...usage, total_tokens: 1 }, { ...usage, input_tokens_details: { text_tokens: 500, image_tokens: 1000, cached_tokens: 10 } }])('retains the whole ceiling for malformed usage %j', async reported => {
  const f = fixture(250_000, 1000, undefined, reported);
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 250_000, costStatus: 'upper-bound' });
});
it('records an over-cap actual amount and stops further paid images in that task', async () => {
  const f = fixture(250_000, 1000, undefined, { ...usage, output_tokens: 10_000, total_tokens: 11_500 });
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 308925, costStatus: 'actual' });
  await expect(f.backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).toHaveBeenCalledOnce();
});
it('uses the lower in-app per-image cap for its reservation', async () => {
  const f = fixture(500_000);
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ reservedMicros: 250_000, chargedMicros: 250_000 });
});
