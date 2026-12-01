import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { decodeSource } from '../graphicsPack/decode';
import { runPresentationFrame } from './presentationFrameProgram';
import { alphaBoundingBox } from '@/lib/marketplace/layout';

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

it('applies the approved contact line through the compiled frame and reports a clamp before mark composition', async () => {
  const width = 240, height = 200;
  const source = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
  const subject = new Uint8Array(width * height);
  for (let y = 70; y < 120; y++) for (let x = 20; x < 220; x++) {
    subject[y * width + x] = 255;
    source.data.set([80, 100, 120, 255], (y * width + x) * 4);
  }
  const run = (baseline?: Parameters<typeof runPresentationFrame>[0]['baseline']) => runPresentationFrame({
    source, sourceSha256: '1'.repeat(64), subject, width: 240, height: 200, margin: 0.1,
    background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', ...(baseline ? { baseline } : {}),
    render(raster, frame, _policies, transform) {
      const evidence = frameSubjectOnBackground({ ...raster, rgba: raster.data, subjectAlpha: subject, shadow: 'none',
        targetSize: { width: frame.width, height: frame.height }, targetFill: 0.8, ...(transform ? { transform } : {}) });
      return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
    },
  });
  const centre = await run();
  const baseline = { fraction: 0.88, admitted: true, clipped: false };
  const aligned = await run(baseline);
  const clamped = await run({ ...baseline, markBox: { x: 172, y: 160, width: 48, height: 25 } });
  expect(aligned.baseline).toMatchObject({ status: 'aligned', actual: 0.88, sourceContactY: 120 });
  expect(clamped.baseline).toMatchObject({ status: 'clamped', actual: 0.78, sourceContactY: 120 });
  for (const [result, bottom] of [[centre, 124], [aligned, 176], [clamped, 156]] as const) {
    const box = alphaBoundingBox(result.evidence.alpha, result.raster)!;
    expect(box.y + box.height).toBe(bottom);
    expect(result.evidence.transform.scale).toBe(centre.evidence.transform.scale);
    expect(result.raster.data.subarray(((bottom - 12) * width + 120) * 4, ((bottom - 12) * width + 120) * 4 + 4)).toEqual(Uint8Array.of(80, 100, 120, 255));
  }
  for (let y = 160; y < 185; y++) {
    const start = (y * width + 172) * 4;
    expect(clamped.raster.data.subarray(start, start + 48 * 4).every(channel => channel === 255)).toBe(true);
  }
  const clipped = await run({ ...baseline, clipped: true });
  expect(clipped.baseline).toMatchObject({ status: 'unavailable', reason: 'source-clip', sourceContactY: null });
  expect(clipped.raster.data).toEqual(centre.raster.data);
});
