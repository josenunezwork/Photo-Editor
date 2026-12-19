import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  colorSettingsSummary,
  createDocumentColorSettings,
  embeddedColorProfileRetainedBytes,
  extractColorProfileFromBytes,
  MAX_EMBEDDED_ICC_PROFILE_BYTES,
  normalizeDocumentColorSettings,
  summarizeIccProfile,
  TIFF_PROFILE_NOT_APPLIED,
} from './colorProfile';

function u32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function text(value: string): number[] {
  return Array.from(value, (character) => character.charCodeAt(0));
}

function iccProfile(): Uint8Array {
  const bytes = new Uint8Array(128);
  bytes.set(u32(bytes.length), 0);
  bytes[8] = 4;
  bytes[9] = 0x30;
  bytes.set(text('RGB '), 16);
  bytes.set(text('XYZ '), 20);
  bytes.set(text('acsp'), 36);
  return bytes;
}

function pngWithCompressedIcc(profile: Uint8Array, name = 'Studio RGB'): Uint8Array {
  const compressed = zlibSync(profile);
  const nameBytes = new Uint8Array(text(name));
  const payload = new Uint8Array(nameBytes.byteLength + 2 + compressed.byteLength);
  payload.set(nameBytes, 0);
  payload[nameBytes.byteLength] = 0;
  payload[nameBytes.byteLength + 1] = 0;
  payload.set(compressed, nameBytes.byteLength + 2);
  const bytes = new Uint8Array(8 + 12 + payload.byteLength + 12);
  const view = new DataView(bytes.buffer);
  bytes.set([0x89, ...text('PNG\r\n\x1a\n')], 0);
  view.setUint32(8, payload.byteLength, false);
  bytes.set(text('iCCP'), 12);
  bytes.set(payload, 16);
  const iendOffset = 20 + payload.byteLength;
  view.setUint32(iendOffset, 0, false);
  bytes.set(text('IEND'), iendOffset + 4);
  return bytes;
}

function pngChunk(type: string, payload: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + payload.byteLength);
  new DataView(chunk.buffer).setUint32(0, payload.byteLength, false);
  chunk.set(text(type), 4);
  chunk.set(payload, 8);
  return chunk;
}

function pngWithChunks(...chunks: Uint8Array[]): Uint8Array {
  const length = 8 + chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const bytes = new Uint8Array(length);
  bytes.set([0x89, ...text('PNG\r\n\x1a\n')]);
  let offset = 8;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
}

function jpegIccSegment(sequence: number, count: number, payload: Uint8Array): number[] {
  const body = new Uint8Array([...text('ICC_PROFILE\0'), sequence, count, ...payload]);
  const length = body.byteLength + 2;
  return [0xff, 0xe2, (length >>> 8) & 0xff, length & 0xff, ...body];
}

function webpChunk(type: string, payload: Uint8Array): Uint8Array {
  const padding = payload.byteLength % 2;
  const chunk = new Uint8Array(8 + payload.byteLength + padding);
  chunk.set(text(type));
  chunk.set(u32le(payload.byteLength), 4);
  chunk.set(payload, 8);
  return chunk;
}

function webpWithChunks(...chunks: Uint8Array[]): Uint8Array {
  const payloadLength = 4 + chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const bytes = new Uint8Array(8 + payloadLength);
  bytes.set(text('RIFF'));
  bytes.set(u32le(payloadLength), 4);
  bytes.set(text('WEBP'), 8);
  let offset = 12;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
}

function iccProfileWithDescription(description: string): Uint8Array {
  const encoded = new Uint8Array([...text(description), 0]);
  const descriptionOffset = 144;
  const bytes = new Uint8Array(descriptionOffset + 12 + encoded.byteLength);
  bytes.set(iccProfile());
  bytes.set(u32(bytes.byteLength), 0);
  bytes.set(u32(1), 128);
  bytes.set(text('desc'), 132);
  bytes.set(u32(descriptionOffset), 136);
  bytes.set(u32(12 + encoded.byteLength), 140);
  bytes.set(text('desc'), descriptionOffset);
  bytes.set(u32(encoded.byteLength), descriptionOffset + 8);
  bytes.set(encoded, descriptionOffset + 12);
  return bytes;
}

describe('extractColorProfileFromBytes', () => {
  it('extracts and describes a compressed PNG iCCP profile', () => {
    const profile = iccProfile();
    const png = pngWithCompressedIcc(profile);
    const extracted = extractColorProfileFromBytes(png);

    expect(extracted.container).toBe('png');
    expect(extracted.data).toEqual(profile);
    expect(extracted.summary).toMatchObject({
      byteLength: 128,
      colorSpace: 'RGB',
      name: 'Studio RGB',
      pcs: 'XYZ',
      source: 'embedded',
      version: '4.3.0',
    });
    expect(extracted.summary.fingerprint).toMatch(/^[0-9a-f]{8}$/);
  });

  it('caps PNG iCCP inflation and refuses a profile larger than 16 MiB', () => {
    const oversizedProfile = new Uint8Array(MAX_EMBEDDED_ICC_PROFILE_BYTES + 1);
    const extracted = extractColorProfileFromBytes(pngWithCompressedIcc(oversizedProfile, 'Profile bomb'));

    expect(extracted.container).toBe('png');
    expect(extracted.data).toBeNull();
    expect(extracted.summary).toMatchObject({
      byteLength: 0,
      source: 'unmanaged',
    });
  });

  it('bounds a forged ICC tag count to entries present in the profile', () => {
    const profile = new Uint8Array(132);
    profile.set(iccProfile());
    profile.set([0xff, 0xff, 0xff, 0xff], 128);

    const extracted = extractColorProfileFromBytes(pngWithCompressedIcc(profile, 'Bounded profile'));

    expect(extracted.data).toEqual(profile);
    expect(extracted.summary).toMatchObject({
      name: 'Bounded profile',
      source: 'embedded',
    });
  });

  it('recognizes a PNG sRGB declaration without an embedded profile', () => {
    const png = new Uint8Array([
      0x89, ...text('PNG\r\n\x1a\n'),
      ...u32(1), ...text('sRGB'), 0, 0, 0, 0, 0,
      ...u32(0), ...text('IEND'), 0, 0, 0, 0,
    ]);

    expect(extractColorProfileFromBytes(png).summary).toMatchObject({
      name: 'sRGB IEC61966-2.1',
      source: 'declared-srgb',
    });
  });

  it('reassembles multi-segment JPEG ICC payloads in sequence order', () => {
    const profile = iccProfile();
    const first = profile.slice(0, 60);
    const second = profile.slice(60);
    const segment = (sequence: number, payload: Uint8Array) => {
      const body = new Uint8Array([...text('ICC_PROFILE\0'), sequence, 2, ...payload]);
      const length = body.length + 2;
      return [0xff, 0xe2, (length >>> 8) & 0xff, length & 0xff, ...body];
    };
    const jpeg = new Uint8Array([0xff, 0xd8, ...segment(2, second), ...segment(1, first), 0xff, 0xd9]);
    const extracted = extractColorProfileFromBytes(jpeg);

    expect(extracted.container).toBe('jpeg');
    expect(extracted.data).toEqual(profile);
    expect(extracted.summary.source).toBe('embedded');
  });

  it('extracts a WebP ICCP chunk including odd-byte padding', () => {
    const profile = iccProfile();
    const chunk = [...text('ICCP'), ...u32le(profile.length), ...profile];
    const webp = new Uint8Array([...text('RIFF'), ...u32le(4 + chunk.length), ...text('WEBP'), ...chunk]);
    const extracted = extractColorProfileFromBytes(webp);

    expect(extracted.container).toBe('webp');
    expect(extracted.data).toEqual(profile);
  });

  it('walks odd-sized WebP chunks and ignores a truncated chunk safely', () => {
    const profile = iccProfile();
    const withOddPrefix = webpWithChunks(
      webpChunk('JUNK', new Uint8Array([7])),
      webpChunk('ICCP', profile),
    );
    const truncated = new Uint8Array([
      ...text('RIFF'), ...u32le(20), ...text('WEBP'),
      ...text('ICCP'), ...u32le(20), 1, 2,
    ]);

    expect(extractColorProfileFromBytes(withOddPrefix).data).toEqual(profile);
    expect(extractColorProfileFromBytes(truncated)).toMatchObject({
      container: 'webp',
      data: null,
      summary: { source: 'unmanaged' },
    });
  });

  it('refuses oversized compressed PNG and WebP profile payloads', () => {
    const compressedPayload = new Uint8Array(MAX_EMBEDDED_ICC_PROFILE_BYTES + 64 * 1024 + 6);
    compressedPayload.set([...text('ICC'), 0, 0]);
    const oversizedWebpProfile = new Uint8Array(MAX_EMBEDDED_ICC_PROFILE_BYTES + 1);

    expect(extractColorProfileFromBytes(pngWithChunks(
      pngChunk('iCCP', compressedPayload),
      pngChunk('IEND', new Uint8Array()),
    )).summary.source).toBe('unmanaged');
    expect(extractColorProfileFromBytes(webpWithChunks(
      webpChunk('ICCP', oversizedWebpProfile),
    )).summary.source).toBe('unmanaged');
  });

  it('keeps an earlier sRGB declaration when a following iCCP chunk is malformed', () => {
    const malformedProfile = new Uint8Array([...text('No terminator or compression method')]);
    const png = pngWithChunks(
      pngChunk('sRGB', new Uint8Array([0])),
      pngChunk('iCCP', malformedProfile),
      pngChunk('IEND', new Uint8Array()),
    );
    const truncatedChunk = new Uint8Array([
      0x89, ...text('PNG\r\n\x1a\n'),
      ...u32(50), ...text('iCCP'), 1, 2, 3, 4,
    ]);

    expect(extractColorProfileFromBytes(png).summary.source).toBe('declared-srgb');
    expect(extractColorProfileFromBytes(truncatedChunk).summary.source).toBe('unmanaged');
  });

  it('ignores JPEG marker noise, incomplete sets, and invalid sequence metadata', () => {
    const incomplete = new Uint8Array([
      0xff, 0xd8,
      0x12,
      0xff, 0x01,
      0xff, 0xd0,
      ...jpegIccSegment(0, 2, new Uint8Array([1])),
      ...jpegIccSegment(1, 2, new Uint8Array([2])),
      0xff, 0xda, 0, 0,
    ]);
    const invalidLength = new Uint8Array([0xff, 0xd8, 0xff, 0xe2, 0, 1, 0, 0]);

    expect(extractColorProfileFromBytes(incomplete)).toMatchObject({
      container: 'jpeg',
      data: null,
      summary: { source: 'unmanaged' },
    });
    expect(extractColorProfileFromBytes(invalidLength).summary.source).toBe('unmanaged');
  });

  it('rejects sparse JPEG chunk indexes even when the chunk count matches', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      ...jpegIccSegment(2, 2, new Uint8Array([2])),
      ...jpegIccSegment(3, 2, new Uint8Array([3])),
      0xff, 0xd9, 0, 0,
    ]);

    expect(extractColorProfileFromBytes(jpeg).summary.source).toBe('unmanaged');
  });

  it('uses the last duplicate JPEG segment without double-counting its bytes', () => {
    const replacement = new Uint8Array([9, 8, 7]);
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      ...jpegIccSegment(1, 1, new Uint8Array([1])),
      ...jpegIccSegment(1, 1, replacement),
      0xff, 0xd9, 0, 0,
    ]);
    const extracted = extractColorProfileFromBytes(jpeg);

    expect(extracted.data).toEqual(replacement);
    expect(extracted.summary).toMatchObject({
      colorSpace: null,
      name: 'Embedded ICC profile',
      pcs: null,
      source: 'embedded',
      version: null,
    });
  });

  it('prefers a valid ICC description and falls back when it is blank', () => {
    const described = extractColorProfileFromBytes(pngWithCompressedIcc(
      iccProfileWithDescription('Print Room RGB'),
      'Container name',
    ));
    const blank = extractColorProfileFromBytes(pngWithCompressedIcc(
      iccProfileWithDescription('   '),
      'Container fallback',
    ));

    expect(described.summary.name).toBe('Print Room RGB');
    expect(blank.summary.name).toBe('Container fallback');
  });

  it('normalizes blank ICC header signatures and skips non-description tags', () => {
    const blankSignatures = iccProfile();
    blankSignatures.fill(0x20, 16, 24);
    const nonDescriptionTag = iccProfileWithDescription('Ignored name');
    nonDescriptionTag.set(text('junk'), 132);

    expect(extractColorProfileFromBytes(pngWithCompressedIcc(blankSignatures)).summary).toMatchObject({
      colorSpace: null,
      pcs: null,
    });
    expect(extractColorProfileFromBytes(pngWithCompressedIcc(nonDescriptionTag, 'Container fallback')).summary.name)
      .toBe('Container fallback');
  });

  it('falls back to explicit unmanaged-as-sRGB metadata for unknown bytes', () => {
    const extracted = extractColorProfileFromBytes(new Uint8Array([1, 2, 3]));

    expect(extracted.container).toBe('unknown');
    expect(extracted.data).toBeNull();
    expect(extracted.summary.source).toBe('unmanaged');
  });

  function isoBox(type: string, body: Uint8Array): Uint8Array {
    const out = new Uint8Array(8 + body.byteLength);
    new DataView(out.buffer).setUint32(0, out.byteLength, false);
    out.set(text(type), 4);
    out.set(body, 8);
    return out;
  }

  function concatAll(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.byteLength;
    }
    return out;
  }

  function avifWithColr(colrBody: Uint8Array, brands: { major: string; compatible?: string[] } = { major: 'avif', compatible: ['mif1'] }): Uint8Array {
    const ftypBody = new Uint8Array([
      ...text(brands.major), 0, 0, 0, 0,
      ...(brands.compatible ?? []).flatMap(brand => text(brand)),
    ]);
    const pitmBody = new Uint8Array([0, 0, 0, 0, 0, 1]);
    const ipco = isoBox('ipco', isoBox('colr', colrBody));
    const ipmaBody = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1]);
    const iprp = isoBox('iprp', concatAll(ipco, isoBox('ipma', ipmaBody)));
    const meta = isoBox('meta', concatAll(new Uint8Array(4), isoBox('pitm', pitmBody), iprp));
    return concatAll(isoBox('ftyp', ftypBody), meta);
  }

  it('detects Display P3 and BT.2020 profiles from AVIF colr nclx and prof/rICC boxes', () => {
    const nclxP3 = new Uint8Array([...text('nclx'), 0, 12, 0, 13, 0, 0, 0x80]);
    const avifNclx = extractColorProfileFromBytes(avifWithColr(nclxP3));
    expect(avifNclx.summary).toMatchObject({ name: 'Display P3', source: 'embedded', colorSpace: 'RGB' });
    expect(avifNclx.data).not.toBeNull();
    expect(embeddedColorProfileRetainedBytes(avifNclx.data)).toBe(avifNclx.data!.byteLength);

    // Generic major brand mif1 with avif in compatible brands.
    const mif1Avif = extractColorProfileFromBytes(avifWithColr(
      new Uint8Array([...text('nclx'), 0, 9, 0, 1, 0, 0, 0x80]),
      { major: 'mif1', compatible: ['mif1', 'avif'] },
    ));
    expect(mif1Avif.summary).toMatchObject({ name: 'BT.2020 (BT.709 curve)', source: 'embedded', colorSpace: 'RGB' });

    // Embedded prof ICC profile.
    const profile = iccProfileWithDescription('Display P3');
    const avifProf = extractColorProfileFromBytes(avifWithColr(concatAll(new Uint8Array(text('prof')), profile)));
    expect(avifProf.data).toEqual(profile);
    expect(avifProf.summary).toMatchObject({ name: 'Display P3', source: 'embedded', colorSpace: 'RGB' });

    // Malformed / truncated AVIF fails closed to unmanaged without throwing.
    const truncated = avifWithColr(nclxP3).subarray(0, 32);
    expect(extractColorProfileFromBytes(truncated)).toMatchObject({ data: null, summary: { source: 'unmanaged' } });

    // Non-AVIF ISO-BMFF (e.g. heic brand) is not claimed as AVIF here.
    const nonAvif = avifWithColr(nclxP3, { major: 'heic', compatible: ['mif1'] });
    expect(extractColorProfileFromBytes(nonAvif)).toMatchObject({ data: null, summary: { source: 'unmanaged' } });
  });

  it('detects Display P3, BT.2020, and sRGB from PNG cICP chunks, with iCCP taking precedence', () => {
    const p3Png = pngWithChunks(
      pngChunk('cICP', new Uint8Array([12, 13, 0, 1])),
      pngChunk('IEND', new Uint8Array()),
    );
    const extractedP3 = extractColorProfileFromBytes(p3Png);
    expect(extractedP3.container).toBe('png');
    expect(extractedP3.data).not.toBeNull();
    expect(embeddedColorProfileRetainedBytes(extractedP3.data)).toBe(extractedP3.data!.byteLength);
    expect(extractedP3.summary).toMatchObject({ name: 'Display P3', source: 'embedded', colorSpace: 'RGB' });

    const srgbPng = pngWithChunks(
      pngChunk('cICP', new Uint8Array([1, 13, 0, 1])),
      pngChunk('IEND', new Uint8Array()),
    );
    expect(extractColorProfileFromBytes(srgbPng)).toMatchObject({
      container: 'png',
      data: null,
      summary: { name: 'sRGB IEC61966-2.1', source: 'declared-srgb' },
    });

    // Malformed / non-RGB / HDR cICP fails closed to unmanaged.
    for (const bad of [
      new Uint8Array([12, 13, 0]),       // truncated
      new Uint8Array([12, 13, 1, 1]),    // non-RGB matrix
      new Uint8Array([12, 13, 0, 0]),    // narrow range
      new Uint8Array([12, 16, 0, 1]),    // HDR PQ
    ]) {
      const png = pngWithChunks(pngChunk('cICP', bad), pngChunk('IEND', new Uint8Array()));
      expect(extractColorProfileFromBytes(png)).toMatchObject({ data: null, summary: { source: 'unmanaged' } });
    }

    // iCCP takes precedence over cICP when both appear.
    const profile = iccProfileWithDescription('Studio RGB');
    const both = pngWithChunks(
      pngChunk('cICP', new Uint8Array([12, 13, 0, 1])),
      pngWithCompressedIcc(profile, 'Studio RGB').subarray(8),
    );
    expect(extractColorProfileFromBytes(both).summary.name).toBe('Studio RGB');

    // Exported helpers stay consistent with extractColorProfileFromBytes.
    expect(summarizeIccProfile(profile).name).toBe('Studio RGB');
    expect(TIFF_PROFILE_NOT_APPLIED).toBe('Embedded profile not applied (treated as sRGB)');
  });
});

describe('document color settings', () => {
  it('describes the actual fixed linear-light float pipeline', () => {
    const settings = createDocumentColorSettings();

    expect(settings).toMatchObject({
      displaySpace: 'srgb',
      workingPrecision: 'float16',
      workingSpace: 'linear-srgb',
    });
    expect(colorSettingsSummary(settings)).toBe('Linear sRGB · 16-bit float · sRGB IEC61966-2.1');
  });

  it('migrates and bounds persisted metadata without accepting arbitrary pipeline modes', () => {
    expect(normalizeDocumentColorSettings({
      displaySpace: 'future-space',
      sourceProfile: {
        byteLength: -5,
        colorSpace: 'RGB',
        name: '  Studio RGB  ',
        source: 'embedded',
      },
      workingPrecision: 'float128',
    })).toMatchObject({
      displaySpace: 'srgb',
      importConversion: 'browser-managed-srgb',
      sourceProfile: { byteLength: 0, name: 'Studio RGB', source: 'embedded' },
      workingPrecision: 'float16',
      workingSpace: 'linear-srgb',
    });
  });

  it('normalizes unmanaged, missing, blank, fractional, and overlong persisted fields', () => {
    const normalized = normalizeDocumentColorSettings({
      importConversion: 'browser-managed-srgb',
      sourceProfile: {
        byteLength: 9.8,
        colorSpace: '   ',
        fingerprint: `  ${'a'.repeat(200)}  `,
        name: '   ',
        pcs: 42,
        source: 'unmanaged',
        version: '',
      },
    });
    const missingSource = normalizeDocumentColorSettings({ sourceProfile: 'not-an-object' });

    expect(normalized).toMatchObject({
      importConversion: 'browser-managed-srgb',
      sourceProfile: {
        byteLength: 9,
        colorSpace: null,
        name: 'sRGB IEC61966-2.1',
        pcs: null,
        source: 'unmanaged',
        version: null,
      },
    });
    expect(normalized.sourceProfile.fingerprint).toHaveLength(160);
    expect(missingSource.sourceProfile.source).toBe('declared-srgb');
  });

  it('labels retained embedded profiles in the pipeline summary', () => {
    const settings = createDocumentColorSettings({
      byteLength: 128,
      colorSpace: 'RGB',
      fingerprint: 'abc12345',
      name: 'Studio profile',
      pcs: 'XYZ',
      source: 'embedded',
      version: '4.3.0',
    });

    expect(colorSettingsSummary(settings)).toBe('Linear sRGB · 16-bit float · Studio profile embedded');
  });
});
