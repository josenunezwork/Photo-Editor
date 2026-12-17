import { encodeOutput } from '../marketplaceBatch/exportImage';
import { decodeSource, inspectSource, type InspectSourceOptions, type Raster } from '../graphicsPack/decode';
import { outputIdentity } from '../graphicsPack/files';
import { accuracy } from './quality';
import {
  LIMIT, POLICY, allowsProgressiveJpeg, mozjpegModeFor, optimizesHuffman, policyFor, profilesFor,
  geometry, need, sha256, type Policy, type Result, type Row, type Trial,
} from './contract';
import { readFile, inventory, writeExclusive, running } from './io';
import { join, dirname } from 'node:path';

export const measures: { file: string; encodeSeconds: number; decodeSeconds: number }[] = [];
export function sampling444(bytes: Buffer, options: InspectSourceOptions = {}): '4:4:4' {
  need(inspectSource(bytes, options).format === 'jpeg', 'expected-jpeg');
  const allowProgressive = options.allowProgressive === true;
  for (let p = 2; p + 4 < bytes.length;) {
    need(bytes[p] === 255, 'jpeg-marker'); const marker = bytes[p + 1]!; const length = bytes.readUInt16BE(p + 2);
    if (marker === 0xc0 || (allowProgressive && marker === 0xc2)) {
      need(bytes[p + 9] === 3 && [11, 14, 17].every(o => bytes[p + o] === 0x11), 'jpeg-sampling-not-444'); return '4:4:4';
    }
    p += length + 2;
  }
  throw new Error('jpeg-frame-missing');
}
function memory(): void { need(process.memoryUsage().rss <= LIMIT.working, 'worker-working-set-ceiling'); }
export async function runRow(row: Row, folder: string, mode: 'prepare' | 'verify', policy: Policy = policyFor('first-passing')): Promise<Result> {
  await running([dirname(row.path), folder]);
  const input = await readFile(row.path, LIMIT.image);
  need(sha256(input) === row.sha256, 'approved-source-sha256-changed');
  const result: Result = { id: row.id, sourceBytes: input.length, width: null, height: null, pixelSha256: null,
    opaque: null, status: 'held', reason: null, selected: null, trials: [] };
  if (policy.version !== 'web-delivery-v1') result.notAttempted = [];
  let source: Raster;
  try {
    const info = inspectSource(input); need(info.format === 'png', 'source-extension-format-mismatch');
    geometry(info.width, info.height);
    for (const roi of row.rois) need(roi.x + roi.width <= info.width && roi.y + roi.height <= info.height, 'roi-outside-native-source');
    source = await decodeSource(input); memory();
  } catch (error) {
    result.reason = error instanceof Error ? error.message : 'source-decode-failed';
    if (mode === 'verify') await inventory(folder, []);
    return result;
  }
  result.width = source.width; result.height = source.height; result.pixelSha256 = sha256(source.data);
  result.opaque = true;
  for (let i = 3; i < source.data.length; i += 4) if (source.data[i] !== 255) { result.opaque = false; break; }
  const out = await outputIdentity(folder);
  const files = ['source.png'];
  if (mode === 'prepare') await writeExclusive(out, 'source.png', input);
  else need((await readFile(join(folder, 'source.png'), LIMIT.image)).equals(input), 'private-source-copy-mismatch');
  if (!result.opaque && row.role === 'photo') result.reason = 'transparent-photo-requires-lossless-artwork';
  else if (input.length <= row.maxBytes) {
    const metrics = accuracy(source, source, row.rois);
    result.trials.push({ file: 'source.png', sha256: row.sha256, bytes: input.length, quality: null, sampling: 'original', accuracy: metrics, failures: [] });
    result.selected = 'source.png'; result.status = 'ready';
  } else if (row.role === 'lossless-artwork') result.reason = 'exact-original-png-exceeds-cap';
  else {
    for (const quality of POLICY.qualities) {
      await running([dirname(row.path), folder]); memory();
      const file = 'q' + quality + '.jpg'; files.push(file);
      const encodeStart = performance.now();
      const mozjpeg = mozjpegModeFor(policy);
      const inspectOptions: InspectSourceOptions = allowsProgressiveJpeg(policy) ? { allowProgressive: true } : {};
      const encoded = mode === 'prepare' ? encodeOutput(source.data, source.width, source.height, 'jpeg', quality, undefined, {
        optimizeHuffman: optimizesHuffman(policy),
        ...(mozjpeg ? { mozjpeg } : {}),
      }).bytes
        : await readFile(join(folder, file), LIMIT.image);
      const bytes = Buffer.from(encoded.buffer, encoded.byteOffset, encoded.byteLength);
      need(bytes.length > 0 && bytes.length <= LIMIT.image, 'encoded-buffer-ceiling');
      const encodeSeconds = mode === 'prepare' ? (performance.now() - encodeStart) / 1000 : 0;
      const decodeStart = performance.now(), sampling = sampling444(bytes, inspectOptions), info = inspectSource(bytes, inspectOptions);
      geometry(info.width, info.height); need(info.width === source.width && info.height === source.height, 'candidate-native-dimensions-mismatch');
      const decoded = await decodeSource(bytes, inspectOptions); memory();
      measures.push({ file, encodeSeconds, decodeSeconds: (performance.now() - decodeStart) / 1000 });
      const metrics = accuracy(source, decoded, row.rois), failures = [...metrics.failures];
      if (bytes.length > row.maxBytes) failures.unshift('actual-bytes-exceed-cap');
      for (let p = 3; p < decoded.data.length; p += 4) need(decoded.data[p] === 255, 'jpeg-output-alpha');
      const trial: Trial = { file, sha256: sha256(bytes), bytes: bytes.length, quality, sampling, accuracy: metrics, failures };
      result.trials.push(trial);
      if (mode === 'prepare') await writeExclusive(out, file, bytes);
      if (!failures.length && result.selected === null) result.selected = file;
      if (result.selected && profilesFor(policy) === 'first-passing') {
        result.notAttempted = POLICY.qualities.filter(q => q < quality).map(q => ({ quality: q, reason: 'higher-passing-choice', selected: file }));
        break;
      }
    }
    result.status = result.selected ? 'ready' : 'held'; result.reason = result.selected ? null : 'no-profile-meets-byte-and-quality-floors';
  }
  if (mode === 'verify') await inventory(folder, files);
  await running([dirname(row.path), folder]); memory();
  need((await readFile(row.path, LIMIT.image)).equals(input), 'source-changed-during-row');
  return result;
}
