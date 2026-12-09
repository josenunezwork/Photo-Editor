import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { extractSamePhotoCropRgba } from '@/lib/automation/generalImage/approvedReferences';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageSamePhotoReference,
  type GeneralImageServiceRequest,
} from '@/lib/automation/generalImage/types';
import {
  createExperimentalGeminiFullFrameImageService,
  createGeminiFullFrameImageService,
  createGeminiImageService,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap,
  GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS,
} from './geminiImageService';
import { geminiRegionalPromptBytes } from './geminiEditInput';
import { GEMINI_SAME_PHOTO_REFERENCE_LABEL } from './geminiSelectedReferenceContext';
import { geminiRegionalLowCostBound } from './imagePrices';
import { paidPatchPrompt } from './paidPatchPrompt';

// The lean runner rebinds every outbound body by sha256; response-side processing must never move these digests
// (pinned at 024aa58ee, before drift correction).
const model = 'gemini-nano-banana-2.1';
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
function fixture(width: number, height: number): Pick<GeneralImageServiceRequest, 'source' | 'mask'> {
  const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    rgba.set([(x * 7 + y * 3) % 256, (x * 2 + y * 11) % 256, (x * 5 + 40) % 256, x % 9 === 0 ? 0 : 255], offset);
    if (x > width / 3 && x < 2 * width / 3 && y > height / 3 && y < 2 * height / 3) maskBytes[offset + 3] = 255;
  }
  const source: GeneralImageAsset = { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' };
  const mask: GeneralImageAsset = { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' };
  return { source, mask };
}
function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
function makeSamePhotoRef(
  sourceBytes: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  rect: { x: number; y: number; width: number; height: number },
): { ref: GeneralImageSamePhotoReference; cropBytes: Uint8Array } {
  const extracted = extractSamePhotoCropRgba(sourceBytes, sourceWidth, sourceHeight, rect)!;
  const asset: GeneralImageAsset = {
    id: 'same-photo-donor',
    name: 'donor.png',
    role: 'reference',
    ...encodeGeneralImagePixels(extracted.width, extracted.height, extracted.data)!,
  };
  return {
    cropBytes: extracted.data,
    ref: {
      rect,
      asset,
      sourcePixelSha256: sha256(sourceBytes),
      pixelSha256: sha256(extracted.data),
    },
  };
}
async function outboundDigest(adapter: ReturnType<typeof createGeminiImageService>, request: GeneralImageServiceRequest, sent: string[]): Promise<string> {
  await adapter.imageEdit(request, new AbortController().signal).catch(() => undefined);
  expect(sent).toHaveLength(1);
  return createHash('sha256').update(sent[0]!).digest('hex');
}

describe('Gemini outbound request bytes', () => {
  it('keeps the padded and full-frame request bodies byte-identical for fixed requests', async () => {
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const padded = await outboundDigest(createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher }),
      { version: GENERAL_IMAGE_PROTOCOL, taskId: 'outbound', intentEpoch: 0, prompt: 'Recolor the panel.', ...fixture(96, 64), maxCostMicros: cap }, sent);
    sent.length = 0;
    const fullFrameAdapter = createExperimentalGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const identity = await fullFrameAdapter.status(new AbortController().signal);
    const fullFrame = await outboundDigest(fullFrameAdapter,
      { version: GENERAL_IMAGE_PROTOCOL, taskId: 'outbound', intentEpoch: 0, prompt: 'Recolor the panel.', ...fixture(240, 240), maxCostMicros: cap, imageService: identity }, sent);
    expect({ padded, fullFrame }).toEqual({ padded: 'f1038ddd2a584d50ded722f37b7728d3b2ebb8926bb221cc9000b2adba3fc136', fullFrame: '360b7936a3e4e582a9b79f92c59816c9435eb79a240b4cdff3fa0078f1d6239f' });
  });

  it('pins the regional removal wire: one JPEG q=92 crop, no mask image, place-anchored brief (igwire 2026-12-06; w2-maskgate 2026-12-07)', async () => {
    // Deliberate pin change: regional removal, clean-plate and harmonise crops moved from RGBA PNG source + black/white mask
    // PNG to a single JPEG q=92 source with the mask area named in text (live probe: the mask image tripled exterior drift).
    const width = 400, height = 300;
    const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      rgba.set([(x * 7 + y * 3) % 256, (x * 2 + y * 11) % 256, (x * 5 + 40) % 256, 255], offset);
      if (x >= 180 && x < 220 && y >= 130 && y < 160) maskBytes[offset + 3] = 255;
    }
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(new AbortController().signal);
    const digest = await outboundDigest(adapter, {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'outbound-regional', intentEpoch: 0, prompt: 'Remove the mark.',
      source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' },
      mask: { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' },
      imageService, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: cap,
    }, sent);
    const body = JSON.parse(sent[0]!) as { input: { type: string; mime_type?: string; text?: string }[] };
    expect(body.input.filter(part => part.type === 'image').map(part => part.mime_type)).toEqual(['image/jpeg']);
    expect(body.input[0]!.text).toMatch(/^Edit Image 1 in place .* On the single defect in the centre of Image 1, leaving every neighbouring object exactly as it is, remove that defect/u);
    expect(digest).toBe('9930726e82ab6c71ab92ee8773050b0574be230d00b62b15bcda3f291b508594');
  });

  it('sends Nano Banana 3 the same regional removal wire shape on its own model, with no max_output_tokens', async () => {
    const width = 400, height = 300;
    const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      rgba.set([(x * 7 + y * 3) % 256, (x * 2 + y * 11) % 256, (x * 5 + 40) % 256, 255], offset);
      if (x >= 180 && x < 220 && y >= 130 && y < 160) maskBytes[offset + 3] = 255;
    }
    const nb3 = 'gemini-nano-banana-3';
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${nb3}` }] }), { status: 200 });
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const adapter = createGeminiFullFrameImageService({ model: nb3, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(new AbortController().signal);
    // A photo under 512 px a side cannot take the default removal hard mask, so the wire keeps the envelope shape.
    expect(imageService.executionRevision).toMatch(/-nb3-v1-mask-remove-v1$/u);
    await outboundDigest(adapter, {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'outbound-regional', intentEpoch: 0, prompt: 'Remove the mark.',
      source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' },
      mask: { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' },
      imageService, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: cap,
    }, sent);
    const body = JSON.parse(sent[0]!) as { model: string; input: { type: string; mime_type?: string; text?: string }[]; generation_config: Record<string, unknown> };
    expect(body.model).toBe(nb3);
    expect(body.input.filter(part => part.type === 'image').map(part => part.mime_type)).toEqual(['image/jpeg']);
    expect(body.input[0]!.text).toMatch(/^Edit Image 1 in place .* remove that defect/u);
    expect(body.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
  });

  it('a soft zone leaves the regional removal wire byte-identical, and a soft zone off the photo grid is refused before any POST', async () => {
    const width = 400, height = 300;
    const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length), zoneBytes = new Uint8Array(rgba.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      rgba.set([(x * 7 + y * 3) % 256, (x * 2 + y * 11) % 256, (x * 5 + 40) % 256, 255], offset);
      if (x >= 180 && x < 220 && y >= 130 && y < 160) maskBytes[offset + 3] = 255;
      zoneBytes.set([x >= 190 && x < 210 && y >= 140 && y < 150 ? 255 : 0, 0, 0, 255], offset);
    }
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(new AbortController().signal);
    const request: GeneralImageServiceRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'outbound-regional', intentEpoch: 0, prompt: 'Remove the mark.',
      source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' },
      mask: { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' },
      imageService, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: cap,
      softZone: encodeGeneralImagePixels(width, height, zoneBytes)!,
    };
    expect(await outboundDigest(adapter, request, sent)).toBe('9930726e82ab6c71ab92ee8773050b0574be230d00b62b15bcda3f291b508594');
    sent.length = 0;
    const offGrid = { ...request, softZone: encodeGeneralImagePixels(1, 1, new Uint8Array([255, 0, 0, 255]))! };
    await expect(adapter.imageEdit(offGrid, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    await expect(adapter.imageEdit({ ...request, patchKind: 'surgical-repair' }, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(sent).toHaveLength(0);
  });

  it('admits one host-verified samePhotoReference as Image 3 on cropOnly inside the regional bound and rejects cross-photo or tampered digests fail-closed with 0 network calls', async () => {
    const width = 640, height = 640;
    const sourceBytes = new Uint8Array(width * height * 4);
    const maskBytes = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const off = (y * width + x) * 4;
        const stripe = ((x % 32) < 4 || (y % 32) < 4) ? 55 : 150;
        sourceBytes.set([stripe + (x % 17), stripe + (y % 13), stripe, 255], off);
        if (x >= 260 && x < 340 && y >= 260 && y < 340) maskBytes[off + 3] = 255;
      }
    }
    const source: GeneralImageAsset = { ...encodeGeneralImagePixels(width, height, sourceBytes)!, id: 'source', name: 'Source', role: 'source' };
    const mask: GeneralImageAsset = { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' };
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(new AbortController().signal);
    const { ref: validRef, cropBytes } = makeSamePhotoRef(sourceBytes, width, height, { x: 16, y: 16, width: 128, height: 128 });
    const { ref: downsampledRef } = makeSamePhotoRef(sourceBytes, width, height, { x: 16, y: 360, width: 300, height: 260 });
    expect(downsampledRef.asset.width).toBe(256);
    expect(downsampledRef.asset.height).toBeLessThanOrEqual(256);

    const baseRequest: GeneralImageServiceRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'same-photo-outbound',
      intentEpoch: 0,
      prompt: 'Reconstruct the brushed steel door panel.',
      source,
      mask,
      imageService,
      cropOnly: true,
      quality: 'low',
      patchKind: 'remove',
      maxCostMicros: GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS,
    };

    // 1. Adversarial cross-photo & tampered references MUST fail closed with 0 POST calls.
    const foreignBytes = sourceBytes.slice().fill(42);
    for (let i = 3; i < foreignBytes.length; i += 4) foreignBytes[i] = 255;
    const { ref: foreignRef } = makeSamePhotoRef(foreignBytes, width, height, { x: 16, y: 16, width: 128, height: 128 });
    const tamperedBytes = cropBytes.slice();
    tamperedBytes[0] = (tamperedBytes[0]! + 1) % 256;
    const tamperedAsset: GeneralImageAsset = {
      ...validRef.asset,
      ...encodeGeneralImagePixels(128, 128, tamperedBytes)!,
    };
    const oversizedBytes = new Uint8Array(257 * 256 * 4).fill(180);
    const oversizedAsset: GeneralImageAsset = {
      id: 'oversized-ref',
      name: 'oversized.png',
      role: 'reference',
      ...encodeGeneralImagePixels(257, 256, oversizedBytes)!,
    };
    const adversarialCases: readonly GeneralImageServiceRequest[] = [
      // Cross-photo pixels disguised with the real task sourcePixelSha256 and matching foreign pixelSha256.
      { ...baseRequest, samePhotoReference: { ...foreignRef, sourcePixelSha256: validRef.sourcePixelSha256 } },
      // Cross-photo reference with foreign sourcePixelSha256.
      { ...baseRequest, samePhotoReference: foreignRef },
      // Tampered crop pixel with stale digest.
      { ...baseRequest, samePhotoReference: { ...validRef, asset: tamperedAsset } },
      // Tampered crop pixel with recomputed pixelSha256 (still fails against task source extraction!).
      { ...baseRequest, samePhotoReference: { ...validRef, asset: tamperedAsset, pixelSha256: sha256(tamperedBytes) } },
      // Mismatched pixelSha256.
      { ...baseRequest, samePhotoReference: { ...validRef, pixelSha256: '0'.repeat(64) } },
      // Mismatched sourcePixelSha256.
      { ...baseRequest, samePhotoReference: { ...validRef, sourcePixelSha256: 'f'.repeat(64) } },
      // Shifted rect whose source crop does not match asset digest.
      { ...baseRequest, samePhotoReference: { ...validRef, rect: { x: 17, y: 16, width: 128, height: 128 } } },
      // Oversized >256px reference crop.
      { ...baseRequest, samePhotoReference: { rect: { x: 0, y: 0, width: 257, height: 256 }, asset: oversizedAsset, sourcePixelSha256: validRef.sourcePixelSha256, pixelSha256: sha256(oversizedBytes) } },
      // Cross-photo approvedReference remains forbidden on cropOnly: true.
      { ...baseRequest, approvedReference: { asset: foreignRef.asset, purpose: 'Cross-photo reference.', disclosed: true, pixelSha256: foreignRef.pixelSha256 } },
    ];
    let rejected = 0;
    for (const badRequest of adversarialCases) {
      await expect(adapter.imageEdit(badRequest, new AbortController().signal)).rejects.toMatchObject({
        kind: 'input',
        dispatch: 'notSent',
      });
      rejected += 1;
    }
    expect(sent).toHaveLength(0);

    // 2. Valid same-photo reference attaches cleanly as Image 3 with compact 1-line label inside regional spend bound.
    await adapter.imageEdit({ ...baseRequest, samePhotoReference: validRef }, new AbortController().signal).catch(() => undefined);
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!) as {
      input: Array<{ type: string; text?: string; data?: string }>;
      generation_config: { thinking_level: string; max_output_tokens: number };
    };
    expect(body.input.map(part => part.type)).toEqual(['text', 'text', 'image', 'text', 'image', 'text', 'image']);
    expect(body.generation_config).toMatchObject({ thinking_level: 'minimal', max_output_tokens: 3072 });
    const refLabel = body.input[5]?.text ?? '';
    expect(refLabel).toBe(`Image 3: ${GEMINI_SAME_PHOTO_REFERENCE_LABEL}`);
    expect(refLabel).not.toContain('\n');
    expect(refLabel).not.toContain('Metadata and reviewed purpose');
    expect(refLabel.length).toBeLessThan(260);
    const sentRefPng = PNG.sync.read(Buffer.from(body.input[6]!.data!, 'base64'));
    expect(sentRefPng.width).toBe(128);
    expect(sentRefPng.height).toBe(128);
    expect(Array.from(sentRefPng.data)).toEqual(Array.from(cropBytes));

    // 3. Regional spend bound accounts for Image 3's 258 image tokens + compact label bytes and fails closed below it.
    const editBrief = paidPatchPrompt(baseRequest.prompt, { kind: 'remove', width: 1024, height: 1024 });
    const withoutRefBound = geminiRegionalLowCostBound(model, 1024, 1024, geminiRegionalPromptBytes(1024, 1024, editBrief), 'minimal')!;
    const withRefBound = geminiRegionalLowCostBound(
      model, 1024, 1024, geminiRegionalPromptBytes(1024, 1024, editBrief, [GEMINI_SAME_PHOTO_REFERENCE_LABEL]), 'minimal', 1,
    )!;
    expect(withRefBound).toBeGreaterThan(withoutRefBound);
    expect(withRefBound).toBeLessThanOrEqual(GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS);
    sent.length = 0;
    await expect(adapter.imageEdit({ ...baseRequest, maxCostMicros: withoutRefBound, samePhotoReference: validRef }, new AbortController().signal)).rejects.toMatchObject({
      kind: 'billing',
      dispatch: 'notSent',
      reason: 'allowance-insufficient',
    });
    expect(sent).toHaveLength(0);

    // 4. Downsampled >256px source bay crop (-> <=256px) is also admitted cleanly.
    await adapter.imageEdit({ ...baseRequest, samePhotoReference: downsampledRef }, new AbortController().signal).catch(() => undefined);
    expect(sent).toHaveLength(1);
    console.info(`samePhotoReference outbound guard reached=${rejected + 2} admitted=2 rejected=${rejected} bound=${withoutRefBound}->${withRefBound}`);
  });
});
