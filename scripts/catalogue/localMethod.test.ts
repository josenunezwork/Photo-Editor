import { afterEach, describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';
import { prepareCatalogueMethod } from './localMethod';
import { decodeSource } from '../marketplaceBatch/decode';
import * as decoder from '../marketplaceBatch/decode';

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
    const managed = vi.spyOn(decoder, 'decodeSourceSrgb').mockRejectedValueOnce(new Error('decoder unavailable'));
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
  it('uses the shared colour-managed path and handles a failed decoder without crashing', async () => {
    const decodeToSrgb = vi.fn(async () => { throw new Error('decoder unavailable'); });
    const close = vi.fn();
    const result = await prepareCatalogueMethod({ method: {}, bytes: cmykWithProfile(), colorDecoder: async () => ({ decodeToSrgb, close }) });
    expect(decodeToSrgb).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['colour-managed-intake-unavailable'] } });
    expect(close).not.toHaveBeenCalled();
  });
});
