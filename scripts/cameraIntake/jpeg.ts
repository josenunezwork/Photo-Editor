import { inspectSource, type SourceInfo } from '../graphicsPack/decode';
import { BOUNDS, Refusal, refuse, type Orientation } from './contract';
import { readExif, type Exif } from './exif';

export interface Admission {
  info: SourceInfo; orientation: Orientation; colourBasis: 'exif-srgb' | 'operator-assumed-srgb';
  alreadyEligible: boolean; carrier: Buffer; metadataRemoved: string[]; carrierJfifInserted: boolean;
}
const JFIF = Buffer.from([255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);

/** No APP evidence reaches the decoder until its complete category has been admitted. */
export function admitJpeg(bytes: Buffer, assumeSrgb: boolean): Admission {
  if (bytes.length < 12 || bytes.length > BOUNDS.sourceBytes || bytes[0] !== 255 || bytes[1] !== 216) refuse('malformed-jpeg-container');
  let offset = 2, segments = 0, scans = 0, frame = false, ended = false, jfif = false, restart = false;
  let exif: Exif | null = null, policy: string | null = null;
  const parts: Buffer[] = [bytes.subarray(0, 2)], removed = new Set<string>();
  const hold = (code: string): void => { policy ??= code; };
  while (offset < bytes.length) {
    const start = offset;
    if (++segments > BOUNDS.segments || bytes[offset++] !== 255) refuse('malformed-jpeg-container');
    while (offset < bytes.length && bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      if (!scans || offset !== bytes.length) refuse('malformed-jpeg-container');
      parts.push(bytes.subarray(start, offset)); ended = true; break;
    }
    if (marker === undefined || marker === 0 || marker === 0xd8 || marker >= 0xd0 && marker <= 0xd7
      || offset + 2 > bytes.length) refuse('malformed-jpeg-container');
    const length = bytes.readUInt16BE(offset), next = offset + length;
    if (length < 2 || next > bytes.length) refuse('malformed-jpeg-container');
    const chunk = bytes.subarray(offset + 2, next);
    let keep = true;
    if (marker >= 0xe0 && marker <= 0xef) {
      if (frame || scans) hold('late-app-metadata-unsupported');
      keep = false;
      if (marker === 0xe0) {
        if (jfif || chunk.length < 14 || !chunk.subarray(0, 5).equals(Buffer.from('JFIF\0'))
          || chunk[5] !== 1 || chunk[6]! > 2 || chunk[7]! > 2 || !chunk.readUInt16BE(8) || !chunk.readUInt16BE(10)
          || chunk.length !== 14 + 3 * chunk[12]! * chunk[13]!) hold('ambiguous-jfif-metadata');
        else { jfif = true; parts.push(JFIF); removed.add('jfif-density-thumbnail'); }
      } else if (marker === 0xe1) {
        if (exif) hold('duplicate-exif');
        else if (!chunk.subarray(0, 6).equals(Buffer.from('Exif\0\0'))) hold('app1-metadata-unsupported');
        else {
          try { exif = readExif(chunk); removed.add('exif'); }
          catch (error) { if (!(error instanceof Refusal)) throw error; hold(error.category); }
        }
      } else if (marker === 0xe2) hold('embedded-icc-or-app2-unsupported');
      else if (marker === 0xed) hold('photoshop-app13-unsupported');
      else if (marker === 0xee) hold('adobe-app14-colour-unsupported');
      else hold('app-metadata-unsupported');
    } else if (marker === 0xfe) {
      keep = false; removed.add('comment');
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (frame || chunk.length < 6 || chunk.length !== 6 + 3 * chunk[5]!) refuse('malformed-jpeg-container');
      frame = true;
      if (marker === 0xc2) hold('progressive-jpeg-unsupported');
      else if (marker !== 0xc0) hold('jpeg-frame-format-unsupported');
      if (chunk[0] !== 8 || chunk[5] !== 3 || [chunk[6], chunk[9], chunk[12]].join(',') !== '1,2,3') hold('jpeg-colour-model-unsupported');
      let blocks = 0;
      for (let i = 0; i < chunk[5]!; i++) {
        const sampling = chunk[7 + 3 * i]!, h = sampling >> 4, v = sampling & 15;
        if (h < 1 || h > 4 || v < 1 || v > 4) refuse('malformed-jpeg-sampling');
        blocks += h * v;
      }
      if (marker === 0xc0 && blocks > 10) refuse('malformed-jpeg-sampling');
    } else if (marker === 0xda) {
      if (!frame || ++scans > 128 || chunk.length < 4) refuse('malformed-jpeg-scan');
      if (scans > 1) hold('multiscan-jpeg-unsupported');
      parts.push(bytes.subarray(start, next));
      offset = next;
      while (offset < bytes.length) {
        if (bytes[offset] !== 255) { offset++; continue; }
        const second = bytes[offset + 1];
        if (second === 0) { offset += 2; continue; }
        if (second !== undefined && second >= 0xd0 && second <= 0xd7) {
          if (!restart) refuse('malformed-jpeg-restart');
          offset += 2; continue;
        }
        break;
      }
      parts.push(bytes.subarray(next, offset));
      continue;
    } else if (marker === 0xdd) {
      if (restart || scans || length !== 4 || !chunk.readUInt16BE(0)) refuse('malformed-jpeg-restart');
      restart = true; hold('restart-jpeg-unsupported');
    } else if (marker !== 0xdb && marker !== 0xc4) hold('jpeg-marker-unsupported');
    if (keep) parts.push(bytes.subarray(start, next));
    offset = next;
  }
  if (!ended || !frame) refuse('malformed-jpeg-container');
  if (policy) refuse(policy);
  if (!jfif && !exif?.ycbcrEnvelope) refuse('jpeg-colour-model-unproven');
  if (!exif?.srgb && !assumeSrgb) refuse('operator-srgb-assertion-required');
  if (!jfif) parts.splice(1, 0, JFIF);
  const carrier = Buffer.concat(parts);
  let info: SourceInfo;
  try { info = inspectSource(carrier); }
  catch { refuse('malformed-or-unsupported-baseline-jpeg'); }
  let alreadyEligible = false;
  try { inspectSource(bytes); alreadyEligible = true; } catch { /* The original's admission is reported separately from the normalized carrier. */ }
  return { info, orientation: exif?.orientation ?? 1, colourBasis: exif?.srgb ? 'exif-srgb' : 'operator-assumed-srgb',
    alreadyEligible, carrier, metadataRemoved: [...removed].sort(), carrierJfifInserted: !jfif };
}
