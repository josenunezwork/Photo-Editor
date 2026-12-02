import { afterEach, describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';
import { prepareCatalogueMethod } from './localMethod';
import { decodeSource } from '../marketplaceBatch/decode';
import * as decoder from '../marketplaceBatch/decode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import * as runner from '@/lib/automation/generalImage/methodLocalRunner';

function cmykWithProfile(): Uint8Array {
  const raw = Buffer.from(jpeg.encode({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255) }, 100).data);
  const icc = Buffer.alloc(132);
  icc.writeUInt32BE(132, 0); icc[8] = 2; icc.write('mntr', 12); icc.write('CMYK', 16); icc.write('Lab ', 20); icc.write('acsp', 36);
  const payload = Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'binary'), icc]);
  const segment = Buffer.alloc(4 + payload.length); segment[0] = 0xff; segment[1] = 0xe2; segment.writeUInt16BE(2 + payload.length, 2); payload.copy(segment, 4);
  const bytes = Buffer.concat([raw.subarray(0, 2), segment, raw.subarray(2)]);
  const sof = bytes.findIndex((value, i) => value === 0xff && bytes[i + 1] === 0xc0); bytes[sof + 9] = 4;
  return bytes;
}
describe('catalogue local method intake', () => {
  afterEach(() => vi.restoreAllMocks());
  it('returns a clean needs-check when local colour-managed intake is unavailable', async () => {
    const managed = vi.spyOn(decoder, 'decodeSourceSrgb').mockRejectedValueOnce(new decoder.BrowserColorDecoderUnavailableError());
    const bytes = cmykWithProfile(), original = bytes.slice();
    expect(decodeSource(bytes)).toMatchObject({ ok: false, reason: expect.stringMatching(/^cmyk-icc-requires-browser/) });
    const result = await prepareCatalogueMethod({ method: {}, bytes });
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['colour-managed-intake-unavailable'] } });
    expect(result).not.toHaveProperty('candidate'); expect(bytes).toEqual(original);
    expect(managed).toHaveBeenCalledOnce(); managed.mockRestore();
  });
  it('automatically tries the installed colour-managed decoder for embedded CMYK profiles', async () => {
    const managed = vi.spyOn(decoder, 'decodeSourceSrgb').mockResolvedValueOnce({ ok: true, source: { format: 'jpeg', width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(255), orientation: 1, alphaInput: false, colorProfile: 'Embedded CMYK' } });
    const bytes = cmykWithProfile();
    const result = await prepareCatalogueMethod({ method: {}, bytes });
    expect(managed).toHaveBeenCalledWith(bytes, undefined);
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['invalid-local-method'] } });
    managed.mockRestore();
  });
  it('lets unexpected colour-managed decoding errors reach the method run boundary', async () => {
    const fault = new TypeError('decoder programming error');
    const decodeToSrgb = vi.fn(async () => { throw fault; });
    const close = vi.fn();
    await expect(prepareCatalogueMethod({ method: {}, bytes: cmykWithProfile(), colorDecoder: async () => ({ decodeToSrgb, close }) })).rejects.toBe(fault);
    expect(decodeToSrgb).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
  });
});

describe('catalogue enlargement fallback', () => {
  afterEach(() => vi.restoreAllMocks());
  it.each([
    { edge: 1000, product: 590, expected: 'keep-size' },
    { edge: 1000, product: 300, expected: null },
    { edge: 320, product: 230, expected: 'smaller-frame' },
    { edge: 1000, product: 800, expected: null },
  ])('checks a $product px product on a $edge px source', async ({ edge, product, expected }) => {
    const data = new Uint8Array(edge * edge * 4).fill(255);
    const start = (edge - product) / 2;
    for (let y = start; y < start + product; y++) {
      for (let x = start; x < start + product; x++) data.set([70, 90, 110, 255], 4 * (y * edge + x));
    }
    const bytes = encodeRgba8Png({ width: edge, height: edge, data });
    const { definition: method } = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS, name: 'Square studio', request: '', size: { width: 1000, height: 1000 }, margin: 0.075,
    });
    const input = { method, bytes };
    const strict = await prepareCatalogueMethod(input);
    if (product < 800) {
      expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'] } });
    } else {
      expect(strict.status).toBe('checks-passed');
    }
    const run = vi.spyOn(runner, 'runLocalMethod');
    const result = await prepareCatalogueMethod({ ...input, allowSmaller: true });
    expect(run).toHaveBeenCalledTimes(expected === null ? 1 : 2);
    if (expected === null) {
      expect(result).toEqual(strict);
      if (product === 300) expect(result.receipt).toHaveProperty('keepSizeEligible', false);
      return;
    }
    expect(result).toMatchObject({
      status: 'checks-passed',
      framingFallback: { kind: expected },
      candidate: { width: edge, height: edge },
    });
    if (result.status !== 'checks-passed') throw new Error('Missing fallback candidate.');
    if (expected === 'keep-size') {
      expect(strict.receipt).toHaveProperty('keepSizeEligible', true);
      expect(result.candidate.transform.scale).toBeLessThanOrEqual(1);
    } else {
      if (method.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
      const control = await prepareCatalogueMethod({
        bytes, method: { ...method, artifact: { ...method.artifact, targetProfile: { ...method.artifact.targetProfile, width: edge, height: edge } } },
      });
      expect(result.candidate).toEqual(control.status === 'checks-passed' ? control.candidate : undefined);
      expect(result.receipt).toEqual(control.receipt);
    }
  });
});
