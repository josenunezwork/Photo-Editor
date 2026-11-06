import { inspectSource } from '../graphicsPack/decode';
import { BOUNDS, refuse, type Orientation } from './contract';
import { readAppearanceExif, type AppearanceExif } from './exif';
import { EntropyGuard } from './appearanceEntropy';
import { validateProfile, type ProfileEvidence } from './appearanceIcc';

export interface AppearanceAdmission {
  width: number; height: number; orientation: Orientation; progressive: boolean; scans: number;
  profile: ProfileEvidence | null; colourBasis: 'validated-rgb-icc' | 'exif-srgb' | 'operator-assumed-srgb';
  strictConsumerEligible: boolean;
}

/** Browser tolerance cannot grant admission. Original bytes reach it only after every guard passes. */
export function admitAppearance(bytes: Buffer, assumeSrgb: boolean, thumbnail = false): AppearanceAdmission {
  if (bytes.length < 12 || bytes.length > BOUNDS.sourceBytes || bytes[0] !== 255 || bytes[1] !== 216) refuse('malformed-jpeg-container');
  const guard = new EntropyGuard();
  let offset = 2, segments = 0, metadata = 0, ended = false, frame = false, jfif = false, adobe = false, scans = false;
  let exif: AppearanceExif | null = null, profile: ProfileEvidence | null = null, count = 0;
  const parts: Buffer[] = [];
  while (offset < bytes.length) {
    if (++segments > 4096 || bytes[offset++] !== 255) refuse('malformed-jpeg-container');
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) { if (offset !== bytes.length) refuse('jpeg-trailing-data'); ended = true; break; }
    if (marker === undefined || marker === 0 || marker === 0xd8 || marker >= 0xd0 && marker <= 0xd7 || offset + 2 > bytes.length) refuse('malformed-jpeg-container');
    const len = bytes.readUInt16BE(offset), next = offset + len;
    if (len < 2 || next > bytes.length) refuse('malformed-jpeg-container');
    const p = bytes.subarray(offset + 2, next);
    if (marker >= 0xe0 && marker <= 0xef || marker === 0xfe) {
      metadata += p.length;
      if (metadata > 1024 * 1024) refuse('jpeg-metadata-limit');
      if (frame || scans) refuse('late-app-metadata-unsupported');
      if (marker === 0xe0) {
        if (jfif || p.length < 14 || p.toString('latin1', 0, 5) !== 'JFIF\0' || p[5] !== 1 || p[6]! > 2 || p[7]! > 2
          || !p.readUInt16BE(8) || !p.readUInt16BE(10) || p.length !== 14 + p[12]! * p[13]! * 3) refuse('ambiguous-jfif-metadata');
        jfif = true;
      } else if (thumbnail && marker !== 0xfe) refuse('thumbnail-not-inert');
      else if (marker === 0xe1) {
        if (exif) refuse('duplicate-exif');
        exif = readAppearanceExif(p, thumb => {
          const info = admitAppearance(thumb, true, true);
          if (info.width * info.height > 1_000_000) refuse('thumbnail-pixel-limit');
        });
      } else if (marker === 0xe2) {
        if (p.length < 15 || p.toString('latin1', 0, 12) !== 'ICC_PROFILE\0') refuse('app2-unsupported');
        const part = p[12]!, total = p[13]!;
        if (!total || total > 8 || (count && count !== total) || part !== parts.length + 1 || part > total) refuse('icc-assembly-invalid');
        count = total; parts.push(p.subarray(14));
        if (parts.reduce((n, b) => n + b.length, 0) > 256 * 1024) refuse('icc-byte-limit');
      } else if (marker === 0xee) {
        if (adobe || p.length !== 12 || p.toString('latin1', 0, 5) !== 'Adobe' || p.readUInt16BE(5) !== 100
          || p.readUInt16BE(7) || p.readUInt16BE(9) || p[11] !== 1) refuse('adobe-colour-unsupported-or-conflicting');
        adobe = true;
      } else if (marker !== 0xfe) refuse('app-metadata-unsupported');
    } else if (marker === 0xc0 || marker === 0xc2) {
      guard.defineFrame(p, marker === 0xc2); frame = true;
    } else if (marker === 0xdb) guard.defineQuant(p);
    else if (marker === 0xc4) guard.defineHuffman(p);
    else if (marker === 0xda) {
      scans = true;
      let end = next;
      while (end < bytes.length) {
        if (bytes[end] !== 255) { end++; continue; }
        if (bytes[end + 1] === 0) { end += 2; continue; }
        break;
      }
      guard.scan(p, bytes.subarray(next, end)); offset = end; continue;
    } else if (marker === 0xdd) refuse('restart-jpeg-unsupported');
    else refuse('jpeg-marker-unsupported');
    offset = next;
  }
  if (!ended) refuse('jpeg-incomplete-container');
  const result = guard.finish();
  if (count) {
    if (parts.length !== count) refuse('icc-assembly-incomplete');
    profile = validateProfile(Buffer.concat(parts));
    if (exif?.srgb && !profile.agreesWithSrgb) refuse('exif-icc-colour-conflict');
  }
  if (!jfif && !adobe && !exif?.ycbcrEnvelope) refuse('jpeg-colour-model-unproven');
  if (!profile && exif?.uncalibrated) refuse('exif-uncalibrated-without-profile');
  if (!profile && !exif?.srgb && !assumeSrgb) refuse('operator-srgb-assertion-required');
  let strictConsumerEligible = false;
  try { inspectSource(bytes); strictConsumerEligible = true; } catch { /* This records the actual unchanged consumer's admission. */ }
  return { width: result.frame.width, height: result.frame.height, orientation: exif?.orientation ?? 1,
    progressive: result.frame.progressive, scans: result.scans, profile,
    colourBasis: profile ? 'validated-rgb-icc' : exif?.srgb ? 'exif-srgb' : 'operator-assumed-srgb', strictConsumerEligible };
}
