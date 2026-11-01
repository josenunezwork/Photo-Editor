import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { CohortIntakeError, preflightCohortFiles } from './cohortAssetIntake';

function file(bytes: Uint8Array, name = 'photo.png', type = 'image/png'): File {
  return new File([Uint8Array.from(bytes).buffer], name, { type });
}
const original = new Uint8Array([255, 120, 3, 1, 111, 99, 88, 0]);
const png = () => encodeRgba8Png({ width: 2, height: 1, data: original });

describe('cohort input preparation', () => {
  it('retains straight low-alpha and transparent RGB in canonical output and thumbnail', async () => {
    const [result] = await preflightCohortFiles([file(png())]);
    expect(result).toMatchObject({ name: 'photo.png', width: 2, height: 1, sourcePixelDigest: await digestGeneralImagePixelBytes(original) });
    expect((await decodeRgba8Png(new Uint8Array(await result!.sourcePng.arrayBuffer()))).data).toEqual(original);
    expect((await decodeRgba8Png(new Uint8Array(await result!.thumbnail.arrayBuffer()))).data).toEqual(original);
  });
  it('rejects duplicate pixels and incorrect file signatures', async () => {
    await expect(preflightCohortFiles([file(png(), 'one.png'), file(png(), 'two.png')])).rejects.toMatchObject({ reason: 'duplicate', fileName: 'two.png' });
    await expect(preflightCohortFiles([file(png(), 'spoof.jpg', 'image/jpeg')])).rejects.toMatchObject({ reason: 'decode' });
  });
  it('rejects oversized encoded dimensions before decoding and bounds count', async () => {
    const bytes = png(); const header = new DataView(bytes.buffer); header.setUint32(16, 2001); header.setUint32(20, 1000);
    await expect(preflightCohortFiles([file(bytes)])).rejects.toMatchObject({ reason: 'dimensions' });
    await expect(preflightCohortFiles([])).rejects.toBeInstanceOf(CohortIntakeError);
    await expect(preflightCohortFiles(Array.from({ length: 13 }, () => file(png())))).rejects.toMatchObject({ reason: 'count' });
  });
  it('declines alpha-bearing WebP before canvas decoding', async () => {
    const bytes = new Uint8Array(30); const view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('RIFF'), 0); view.setUint32(4, 22, true); bytes.set(new TextEncoder().encode('WEBPVP8X'), 8); view.setUint32(16, 10, true); bytes[20] = 0x10;
    await expect(preflightCohortFiles([file(bytes, 'alpha.webp', 'image/webp')])).rejects.toMatchObject({ reason: 'unsupported-alpha' });
  });
  it('freezes the requested membership before asynchronous preparation', async () => {
    const files = [file(png())];
    const prepared = preflightCohortFiles(files);
    files.push(file(png(), 'late.png'));
    expect(await prepared).toHaveLength(1);
  });
  it('stops before reading files when cancelled', async () => {
    const abort = new AbortController(); abort.abort();
    await expect(preflightCohortFiles([file(png())], { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
