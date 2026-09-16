import { describe, expect, it, vi } from 'vitest';

import {
  MAX_AGENT_BRIEF_ATTACHMENT_HEADER_BYTES_V1,
  MAX_AGENT_BRIEF_ATTACHMENT_HEADER_SEGMENTS_V1,
  computeAgentBriefAttachmentFactsV1,
  describeAgentBriefAttachmentFactsV1,
  inspectAgentBriefAttachmentImageV1,
  probeAgentBriefAttachmentHeaderV1,
  summarizeAgentBriefAttachmentFactsV1,
  type AgentBriefAttachmentRgbaSampleV1,
} from './agentBriefAttachmentFacts';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function pngHeader(width: number, height: number): Blob {
  const bytes = new Uint8Array(24);
  bytes.set(PNG_SIGNATURE, 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return new Blob([bytes], { type: 'image/png' });
}

function jpegHeader(width: number, height: number): Blob {
  const bytes = new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x08,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
  ]);
  return new Blob([bytes], { type: 'image/jpeg' });
}

function webpHeader(width: number, height: number): Blob {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, bytes.length - 8, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x58], 12);
  view.setUint32(16, 10, true);
  const widthMinusOne = width - 1;
  const heightMinusOne = height - 1;
  bytes.set(
    [
      widthMinusOne & 0xff,
      (widthMinusOne >> 8) & 0xff,
      (widthMinusOne >> 16) & 0xff,
    ],
    24,
  );
  bytes.set(
    [
      heightMinusOne & 0xff,
      (heightMinusOne >> 8) & 0xff,
      (heightMinusOne >> 16) & 0xff,
    ],
    27,
  );
  return new Blob([bytes], { type: 'image/webp' });
}

function jpegPastScanLimit(): Blob {
  const bytes = new Uint8Array(
    MAX_AGENT_BRIEF_ATTACHMENT_HEADER_BYTES_V1 + 128,
  );
  bytes.set([0xff, 0xd8], 0);
  let offset = 2;
  while (offset + 4 < bytes.length) {
    const segmentLength = Math.min(65_535, bytes.length - offset - 2);
    if (segmentLength < 2) break;
    bytes.set(
      [0xff, 0xe0, (segmentLength >> 8) & 0xff, segmentLength & 0xff],
      offset,
    );
    offset += 2 + segmentLength;
  }
  return new Blob([bytes], { type: 'image/jpeg' });
}

function jpegPastSegmentLimit(): Blob {
  const bytes = new Uint8Array(
    2 + MAX_AGENT_BRIEF_ATTACHMENT_HEADER_SEGMENTS_V1 * 4 + 12,
  );
  bytes.set([0xff, 0xd8], 0);
  let offset = 2;
  for (
    let index = 0;
    index < MAX_AGENT_BRIEF_ATTACHMENT_HEADER_SEGMENTS_V1;
    index += 1
  ) {
    bytes.set([0xff, 0xe0, 0x00, 0x02], offset);
    offset += 4;
  }
  bytes.set(new Uint8Array(awaitableJpegFrame(10, 10)), offset);
  return new Blob([bytes], { type: 'image/jpeg' });
}

function awaitableJpegFrame(width: number, height: number): number[] {
  return [
    0xff,
    0xc0,
    0x00,
    0x08,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
  ];
}

describe('Agent brief local image header probe', () => {
  it.each([
    ['signature', new Blob([new Uint8Array(24)], { type: 'image/png' }), 'image/png', 'signature-mismatch'],
    ['edge', pngHeader(20_000, 20), 'image/png', 'edge-limit'],
    ['pixel count', pngHeader(10_000, 10_000), 'image/png', 'pixel-limit'],
    ['scan', jpegPastScanLimit(), 'image/jpeg', 'header-scan-limit'],
  ] as const)('refuses the %s limit before any decode', async (_name, blob, mime, code) => {
    const decode = vi.fn();
    const digest = vi.fn();
    const budget = vi.fn(() => null);

    const result = await inspectAgentBriefAttachmentImageV1(blob, mime, budget, {
      decode,
      digest,
    });

    expect(result).toMatchObject({ status: 'refused', code });
    expect(budget).not.toHaveBeenCalled();
    expect(digest).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  it('also fails closed at the 1,024-segment traversal bound', async () => {
    await expect(
      probeAgentBriefAttachmentHeaderV1(
        jpegPastSegmentLimit(),
        'image/jpeg',
      ),
    ).resolves.toMatchObject({ ok: false, code: 'header-segment-limit' });
  });

  it.each([
    [pngHeader(320, 240), 'image/png', 320, 240],
    [jpegHeader(640, 480), 'image/jpeg', 640, 480],
    [webpHeader(800, 600), 'image/webp', 800, 600],
  ] as const)('reads bounded %s dimensions locally', async (blob, mime, width, height) => {
    await expect(probeAgentBriefAttachmentHeaderV1(blob, mime)).resolves.toEqual({
      ok: true,
      mime,
      width,
      height,
    });
  });
});

describe('Agent brief local reference facts', () => {
  const sample: AgentBriefAttachmentRgbaSampleV1 = Object.freeze({
    width: 2,
    height: 2,
    rgba: new Uint8ClampedArray([
      255, 0, 0, 255,
      255, 0, 0, 255,
      0, 0, 255, 255,
      255, 255, 255, 255,
    ]),
  });

  it('is deterministic and gives every bounded number a unit legend', () => {
    const first = computeAgentBriefAttachmentFactsV1(
      { width: 400, height: 200 },
      sample,
    );
    const second = computeAgentBriefAttachmentFactsV1(
      { width: 400, height: 200 },
      sample,
    );

    expect(second).toEqual(first);
    expect(first).not.toBeNull();
    const text = describeAgentBriefAttachmentFactsV1(first!);
    expect(text).toContain('size=400 × 200 aspectBp=20000');
    expect(text).toContain('coverageBp=');
    expect(text).toContain('units: Bp values use 10000 as one full unit');
    expect(summarizeAgentBriefAttachmentFactsV1(first!)).toMatch(
      /landscape; (?:high|low|medium) contrast; .*leading sampled colours #[0-9a-f]{6} \d+%/u,
    );
  });

  it('uses oriented browser-display dimensions for the visible facts', async () => {
    const result = await inspectAgentBriefAttachmentImageV1(
      jpegHeader(640, 480),
      'image/jpeg',
      () => null,
      {
        digest: async () => 'a'.repeat(64),
        decode: async () => ({
          width: 1,
          height: 1,
          displayWidth: 480,
          displayHeight: 640,
          rgba: new Uint8ClampedArray([20, 30, 40, 255]),
        }),
      },
    );

    expect(result).toMatchObject({
      status: 'ready',
      width: 480,
      height: 640,
      facts: { width: 480, height: 640, aspectBp: 7_500 },
    });
  });

  it('refuses to describe an all-transparent sample', () => {
    expect(
      computeAgentBriefAttachmentFactsV1(
        { width: 1, height: 1 },
        {
          width: 1,
          height: 1,
          rgba: new Uint8ClampedArray([0, 0, 0, 0]),
        },
      ),
    ).toBeNull();
  });
});
