import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { decodeSource } from '../graphicsPack/decode';
import { runPresentationFrame } from './presentationFrameProgram';

it('binds the subject and runs the compiled frame with the existing product kernel', async () => {
  const photo = await decodeSource(await readFile('scripts/catalogue/fixtures/inputs/SKU-005__01.png'));
  const source = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
  for (let y = 0; y < source.height; y++) {
    source.data.set(photo.data.subarray(y * photo.width * 4, (y * photo.width + source.width) * 4), y * source.width * 4);
  }
  const subject = new Uint8Array(source.width * source.height);
  for (let y = 48; y < 210; y++) subject.fill(255, y * source.width + 64, y * source.width + 190);
  const before = source.data.slice();
  const expected = frameSubjectOnBackground({
    ...source, rgba: source.data, subjectAlpha: subject, background: [242, 246, 248],
    shadow: 'none', targetSize: { width: 180, height: 140 }, targetFill: 0.8,
  });
  const result = await runPresentationFrame({
    source, sourceSha256: '1'.repeat(64), subject, width: 180, height: 140,
    margin: 0.1, background: [242, 246, 248], shadow: 'remove', toneSync: 'preserve',
    render(raster, frame, policies) {
      expect(frame).toMatchObject({ width: 180, height: 140, margin: 0.1, padding: [242, 246, 248] });
      expect(policies.shadow).toBe('remove');
      const background = frame.padding;
      if (typeof background === 'string') throw new Error('Expected a colour.');
      const evidence = frameSubjectOnBackground({
        ...raster, rgba: raster.data, subjectAlpha: subject, background,
        shadow: 'none', targetSize: { width: frame.width, height: frame.height },
        targetFill: 1 - 2 * (frame.margin ?? 0),
      });
      return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
    },
  });
  expect(result.raster.data).toEqual(expected.rgba);
  expect(result.evidence.alpha).toEqual(expected.alpha);
  expect(result.evidence.shadowFootprint).toEqual(expected.shadowFootprint);
  expect(source.data).toEqual(before);
});
