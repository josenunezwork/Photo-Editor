import { decodeSource, inspectSource } from '../../graphicsPack/decode';
import { LIMITS, sha256 } from '../../graphicsPack/contract';
import { checkDiskPixels, decodedOutput, oraclePixel } from '../../graphicsPack/render';
import type { ArtifactCapsule } from '../core/artifacts';
import type { ChannelEvidence } from '../core/contract';
import { checkDetail, type planPhoto } from './photo';
import { invariant, overlaps, type Box } from './policy';
import type { Design } from './design';
import type { RenderedChannel } from '../types';
import { stopped } from '../core/producerRuntime';

/** Recheck current geometry, opaque output, padding, visible detail and the ordinary nine source samples. */
export function openReuseChecker(maxBytes = 32 * 1024 ** 2) {
  invariant(Number.isSafeInteger(maxBytes) && maxBytes >= 0 && maxBytes <= 32 * 1024 ** 2, 'source memo limit');
  // One imported decoder and its runtime domain are fixed for this session; LIMITS and inspected metadata enter each key.
  const decode = decodeSource;
  let latest: { key: string; source: Awaited<ReturnType<typeof decodeSource>> } | undefined;
  let sourceDecodes = 0, sourceMemoReuses = 0, peakSourceMemoBytes = 0, generation = 0, closed = false;
  const clear = () => { generation++; latest = undefined; };
  return {
    clear,
    close() { closed = true; clear(); },
    counters() { return { oracleSourceDecodes: sourceDecodes, validatedSourceMemoReuses: sourceMemoReuses,
      sourceMemoBytes: latest?.source.data.byteLength ?? 0, sourceMemoEntries: latest ? 1 : 0, peakSourceMemoBytes }; },
    async check(bytes: Buffer, photo: Buffer, design: Design, fit: ReturnType<typeof planPhoto>,
      photoBox: Box, textBoxes: Record<string, Box>, previous: Pick<RenderedChannel, 'photoBox' | 'textBoxes'>,
      proof?: { capsule: ArtifactCapsule; file: ChannelEvidence }): Promise<void> {
      try {
        invariant(!closed, 'reuse checker closed'); stopped();
        invariant(JSON.stringify(previous.photoBox) === JSON.stringify(photoBox)
          && Object.keys(previous.textBoxes).sort().join(',') === Object.keys(textBoxes).sort().join(',')
          && Object.entries(textBoxes).every(([name, box]) => JSON.stringify(previous.textBoxes[name]) === JSON.stringify(box)), 'reused geometry differs from current fit');
        const all = [photoBox, ...Object.values(textBoxes)];
        for (const [i, box] of all.entries()) invariant(!all.slice(i + 1).some(other => overlaps(box, other)), 'actual ink overlap');
        const well = design.photo;
        const pixels = proof ? proof.capsule.copyWell(bytes, proof.file, well) : (() => {
          const decoded = decodedOutput(bytes, { id: 'reused', width: design.width, height: design.height, background: 'white' });
          const copy = Buffer.allocUnsafe(well.width * well.height * 4);
          for (let y = 0; y < well.height; y++) {
            const start = ((well.y + y) * design.width + well.x) * 4;
            decoded.copy(copy, y * well.width * 4, start, start + well.width * 4);
          }
          return copy;
        })();
        checkDiskPixels(pixels, { id: 'photo', width: well.width, height: well.height, background: 'white' }, fit);
        checkDetail(pixels, fit);
        invariant(sha256(photo) === fit.sourceSha256, 'photo SHA-256 mismatch');
        const info = inspectSource(photo);
        const key = JSON.stringify([fit.sourceSha256, info, LIMITS]);
        if (latest?.key !== key) clear();
        let source = latest?.source;
        if (source) sourceMemoReuses++;
        else {
          const before = generation;
          sourceDecodes++; source = await decode(photo);
          stopped(); invariant(!closed && before === generation, 'reuse checker closed or changed');
          if (source.data.byteLength <= maxBytes) {
            latest = { key, source }; peakSourceMemoBytes = Math.max(peakSourceMemoBytes, source.data.byteLength);
          }
        }
        const box = fit.transform.placedBox;
        const xs = [Math.ceil(box.left), Math.floor((box.left + box.right) / 2), Math.max(0, Math.ceil(box.right - 0.5) - 1)];
        const ys = [Math.ceil(box.top), Math.floor((box.top + box.bottom) / 2), Math.max(0, Math.ceil(box.bottom - 0.5) - 1)];
        for (const y of ys) for (const x of xs) {
          const expected = oraclePixel(source, fit.transform, x, y), offset = (y * well.width + x) * 4;
          for (let c = 0; c < 3; c++) invariant(Math.abs(pixels[offset + c]! - expected[c]!) <= 1, 'reused photo oracle mismatch');
        }
      } catch (error) { clear(); throw error; }
    },
  };
}
