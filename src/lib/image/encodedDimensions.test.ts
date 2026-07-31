import { describe, expect, it } from 'vitest';

import {
  MAX_AI_EXAMPLE_ENCODED_DIMENSION,
  MAX_AI_EXAMPLE_ENCODED_PIXELS,
  MAX_AI_EXAMPLE_HEADER_BYTES,
  probeAiExampleEncodedDimensions,
} from './encodedDimensions';

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function pngHeader(width: number, height: number): Blob {
  return new Blob([new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    ...u32be(width), ...u32be(height), 8, 6, 0, 0, 0,
  ])], { type: 'image/png' });
}

function jpegSegment(marker: number, payload: readonly number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, (length >>> 8) & 0xff, length & 0xff, ...payload];
}

function jpegHeader(width: number, height: number, metadataBytes = 0): Blob {
  const metadataSegments: number[] = [];
  let remainingMetadataBytes = metadataBytes;
  while (remainingMetadataBytes > 0) {
    const segmentPayloadBytes = Math.min(remainingMetadataBytes, 65_533);
    metadataSegments.push(...jpegSegment(0xe1, new Array<number>(segmentPayloadBytes).fill(0x61)));
    remainingMetadataBytes -= segmentPayloadBytes;
  }
  return new Blob([new Uint8Array([
    0xff, 0xd8,
    ...metadataSegments,
    ...jpegSegment(0xc0, [8, (height >>> 8) & 0xff, height & 0xff, (width >>> 8) & 0xff, width & 0xff, 1, 1, 0x11, 0]),
  ])], { type: 'image/jpeg' });
}

function webpChunk(type: string, payload: readonly number[]): number[] {
  const padded = payload.length % 2 === 0 ? payload : [...payload, 0];
  return [...type].map((char) => char.charCodeAt(0)).concat(u32le(payload.length), padded);
}

function webpVp8x(width: number, height: number, metadataBytes = 0): Blob {
  const metadata = metadataBytes > 0 ? webpChunk('EXIF', new Array<number>(metadataBytes).fill(0x62)) : [];
  const payload = [0, 0, 0, 0, width - 1, (width - 1) >>> 8, (width - 1) >>> 16, height - 1, (height - 1) >>> 8, (height - 1) >>> 16];
  const body = [...metadata, ...webpChunk('VP8X', payload)];
  return webpContainer(body);
}

function webpContainer(body: readonly number[]): Blob {
  return new Blob([new Uint8Array([
    ...'RIFF'.split('').map((char) => char.charCodeAt(0)), ...u32le(body.length + 4),
    ...'WEBP'.split('').map((char) => char.charCodeAt(0)), ...body,
  ])], { type: 'image/webp' });
}

function webpVp8(width: number, height: number, payloadBytes = 10): Blob {
  const header = [
    0, 0, 0, 0x9d, 0x01, 0x2a,
    width & 0xff, width >>> 8,
    height & 0xff, height >>> 8,
  ];
  return webpContainer(webpChunk('VP8 ', [
    ...header,
    ...new Array<number>(Math.max(0, payloadBytes - header.length)).fill(0),
  ]));
}

function webpVp8l(width: number, height: number, payloadBytes = 5): Blob {
  const encodedWidth = width - 1;
  const encodedHeight = height - 1;
  const header = [
    0x2f,
    encodedWidth & 0xff,
    ((encodedWidth >>> 8) & 0x3f) | ((encodedHeight & 0x03) << 6),
    (encodedHeight >>> 2) & 0xff,
    (encodedHeight >>> 10) & 0x0f,
  ];
  return webpContainer(webpChunk('VP8L', [
    ...header,
    ...new Array<number>(Math.max(0, payloadBytes - header.length)).fill(0),
  ]));
}

describe('probeAiExampleEncodedDimensions', () => {
  it('reads safe PNG, JPEG, and WebP dimensions without invoking a pixel decoder', async () => {
    await expect(probeAiExampleEncodedDimensions(pngHeader(1200, 800), 'image/png'))
      .resolves.toEqual({ width: 1200, height: 800 });
    await expect(probeAiExampleEncodedDimensions(jpegHeader(640, 480, 20), 'image/jpeg'))
      .resolves.toEqual({ width: 640, height: 480 });
    await expect(probeAiExampleEncodedDimensions(webpVp8x(1024, 768, 24), 'image/webp'))
      .resolves.toEqual({ width: 1024, height: 768 });
    await expect(probeAiExampleEncodedDimensions(webpVp8(320, 240), 'image/webp'))
      .resolves.toEqual({ width: 320, height: 240 });
    await expect(probeAiExampleEncodedDimensions(webpVp8l(321, 241), 'image/webp'))
      .resolves.toEqual({ width: 321, height: 241 });
  });

  it('permits ordinary EXIF/ICC-like metadata before a JPEG/WebP frame header within the bounded scan', async () => {
    await expect(probeAiExampleEncodedDimensions(jpegHeader(2, 3, 256), 'image/jpeg'))
      .resolves.toEqual({ width: 2, height: 3 });
    await expect(probeAiExampleEncodedDimensions(webpVp8x(3, 2, 256), 'image/webp'))
      .resolves.toEqual({ width: 3, height: 2 });
  });

  it('reads primary WebP dimension headers without buffering their full compressed payload', async () => {
    const payloadBytes = MAX_AI_EXAMPLE_HEADER_BYTES + 32;
    await expect(probeAiExampleEncodedDimensions(webpVp8(640, 480, payloadBytes), 'image/webp'))
      .resolves.toEqual({ width: 640, height: 480 });
    await expect(probeAiExampleEncodedDimensions(webpVp8l(641, 481, payloadBytes), 'image/webp'))
      .resolves.toEqual({ width: 641, height: 481 });
  });

  it('rejects declared-MIME magic disagreement and malformed or truncated headers', async () => {
    await expect(probeAiExampleEncodedDimensions(pngHeader(2, 2), 'image/jpeg')).rejects.toThrow('magic');
    await expect(probeAiExampleEncodedDimensions(
      new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }),
      'image/png',
    )).rejects.toThrow(/truncated|bounded/);
    await expect(probeAiExampleEncodedDimensions(
      new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 16, 1])], { type: 'image/jpeg' }),
      'image/jpeg',
    )).rejects.toThrow(/truncated|bounded/);
    await expect(probeAiExampleEncodedDimensions(
      new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])], { type: 'image/webp' }),
      'image/webp',
    )).rejects.toThrow(/length|missing/);
  });

  it('rejects per-side and total-pixel image bombs before decode', async () => {
    await expect(probeAiExampleEncodedDimensions(
      pngHeader(MAX_AI_EXAMPLE_ENCODED_DIMENSION + 1, 1),
      'image/png',
    )).rejects.toThrow('dimensions');
    const width = 10_000;
    const height = Math.floor(MAX_AI_EXAMPLE_ENCODED_PIXELS / width) + 1;
    await expect(probeAiExampleEncodedDimensions(pngHeader(width, height), 'image/png'))
      .rejects.toThrow('dimensions');
  });

  it('fails closed when JPEG metadata pushes its frame header beyond the bounded prefix', async () => {
    const oversizedMetadata = MAX_AI_EXAMPLE_HEADER_BYTES;
    await expect(probeAiExampleEncodedDimensions(
      jpegHeader(2, 2, oversizedMetadata),
      'image/jpeg',
    )).rejects.toThrow(/truncated|bounded/);
  });

  it('rejects unsupported declared MIME values and non-image blobs', async () => {
    await expect(probeAiExampleEncodedDimensions(new Blob(['not an image']), 'image/gif'))
      .rejects.toThrow('MIME');
    await expect(probeAiExampleEncodedDimensions(new Blob(['not an image']), 'image/png'))
      .rejects.toThrow(/truncated|magic/);
  });
});
