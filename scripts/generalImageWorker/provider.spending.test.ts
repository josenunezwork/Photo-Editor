import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageProviderBackend } from './provider';

const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!, id: 'source', name: 'Photo', role: 'source' as const };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Warm the photo', source, mask: null, maxCostMicros: 250_000 };
function fixture(cap = 250_000, inputTokens = 1000, model?: string) {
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
it('refuses when the input token count or image model price is unknown', async () => {
  for (const f of [fixture(250_000, -1), fixture(250_000, 1000, 'unreviewed')]) {
    await expect(f.backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(f.paid).not.toHaveBeenCalled();
  }
});
it('prices the whole n=3 request and refuses all three arms together', async () => {
  const f = fixture(218719);
  await expect(f.backend.imageEditMany!(request, 3, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});

it('reproduces the image model rejection at Responses token counting without dispatching generation or leaking the provider body', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: { message: 'PRIVATE PROVIDER BODY', code: 'unsupported_model' } }), { status: 400 }));
  const backend = createGeneralImageProviderBackend({ workerId: 'worker', environment: { OPENAI_API_KEY: 'fixture' }, fetcher, imageService: { maxCostMicrosPerCall: 500_000 } });
  const error: unknown = await backend.imageEdit(request, new AbortController().signal).catch(value => value);
  expect(error).toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'token-count-rejected' });
  expect(String(error)).not.toContain('PRIVATE');
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/responses/input_tokens');
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({ model: 'gpt-image-2.5-sunburst' });
});
