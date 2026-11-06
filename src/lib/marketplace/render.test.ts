import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { checkMarketplaceImage } from './checker';
import { alphaExtent, chooseExportCanvas, planLayout } from './layout';
import { MarketplaceProfileError, resolveProfile } from './profiles';
import { flattenOverWhite, renderMarketplaceProfile, type MarketplaceCodecPort, type RenderProfileInput } from './render';
import { resampleComposite, resampleSourceOpaque } from './resample';
import { SHADOW_PRESETS } from './shadowPresets';
import { measureSourceSubject } from './subject';

const codec: MarketplaceCodecPort = {
  encodePng: (data, width, height) => encodeRgba8Png({ data, width, height }),
  decode: async bytes => { const p = await decodePngPixels(bytes); return { ...p, rgba: p.data }; },
};
function input(): RenderProfileInput {
  const size = { width: 120, height: 120 };
  const rgba = new Uint8Array(size.width * size.height * 4);
  const alpha = new Float32Array(size.width * size.height);
  const foreground = new Uint8Array(rgba.length);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const i = y * size.width + x;
    const a = Math.round(Math.max(0, Math.min(1, 45.5 - Math.hypot(x + 0.5 - 60, y + 0.5 - 60))) * 255);
    rgba.set([200, 40, 40, a], i * 4);
    foreground.set([200, 40, 40, 255], i * 4);
    alpha[i] = a / 255;
  }
  const sourceRgba = flattenOverWhite(rgba);
  const profile = resolveProfile('amazon-main');
  return { profile, sourceSize: size, sourceRgba, foreground, alpha, bbox: alphaExtent(alpha, size)!,
    preset: SHADOW_PRESETS.none, presetHash: '0'.repeat(64), layoutMode: 'centre',
    subject: { ...measureSourceSubject(alpha, size, 1, { status: 'ok', reason: null }, sourceRgba), borderContact: null } };
}

describe('renderMarketplaceProfile', () => {
  it('keeps opaque product bytes and transparent white exact after the PNG round trip', async () => {
    const out = await renderMarketplaceProfile(input(), codec);
    let core = 0, background = 0, mismatches = 0;
    for (let i = 0; i < out.compositeAlpha.length; i++) {
      if (out.compositeAlpha[i] === 1) {
        core++;
        for (let c = 0; c < 4; c++) if (out.checked.rgba[i * 4 + c] !== out.resampledSource[i * 4 + c]) mismatches++;
      } else if (out.compositeAlpha[i] === 0) {
        background++;
        for (let c = 0; c < 4; c++) if (out.checked.rgba[i * 4 + c] !== 255) mismatches++;
      }
    }
    expect(core).toBeGreaterThan(0); expect(background).toBeGreaterThan(0); expect(mismatches).toBe(0);
  });
  it('checks decoded bytes rather than the in-memory composite', async () => {
    const source = input();
    const clean = await renderMarketplaceProfile(source, codec);
    const changed = await renderMarketplaceProfile(source, { ...codec, decode: async (bytes, format) => {
      const decoded = await codec.decode(bytes, format); decoded.rgba[0] = 0; return decoded;
    } });
    expect(changed.metrics.bgExact255Fraction).toBeLessThan(clean.metrics.bgExact255Fraction);
    expect(changed.metrics.bgNon255Count).toBe(clean.metrics.bgNon255Count + 1);
  });
  it('refuses shadows without the local image worker', async () => {
    await expect(renderMarketplaceProfile({ ...input(), preset: SHADOW_PRESETS['contact-soft'] }, codec)).rejects.toThrow('needs the local image worker');
  });
  it('refuses JPEG when its codec is absent', async () => {
    const source = input();
    const profile = { ...source.profile, exportFormat: { ...source.profile.exportFormat, kind: 'jpeg' as const } };
    await expect(renderMarketplaceProfile({ ...source, profile }, codec)).rejects.toBeInstanceOf(MarketplaceProfileError);
  });
  it('is byte deterministic', async () => {
    const source = input();
    const a = await renderMarketplaceProfile(source, codec), b = await renderMarketplaceProfile(source, codec);
    expect(a.bytes).toEqual(b.bytes); expect(a.verdict).toEqual(b.verdict);
  });
  it('matches pipeline.ts:renderProfile explicit sequence until the Phase 2 glue', async () => {
    const source = input();
    const out = await renderMarketplaceProfile(source, codec);
    const choice = chooseExportCanvas(source.bbox, source.profile);
    const transform = planLayout(source.bbox, source.sourceSize, source.profile, { mode: source.layoutMode, canvas: choice.canvas });
    const composite = resampleComposite({ foreground: { ...source.sourceSize, data: source.foreground }, alpha: source.alpha, transform });
    const resampledSource = resampleSourceOpaque({ ...source.sourceSize, data: source.sourceRgba }, transform);
    const bytes = encodeRgba8Png({ ...composite.size, data: composite.rgba });
    const decoded = await decodePngPixels(bytes);
    const check = checkMarketplaceImage({ output: decoded, alpha: composite.alpha, resampledSource, shadowFootprint: null,
      shadowPresetId: source.preset.id, profiles: [source.profile], layoutMode: source.layoutMode,
      subject: { ...source.subject, enlargement: transform.scale } });
    expect(out.bytes).toEqual(bytes); expect(out.verdict).toEqual(check.verdicts[0]);
    expect(JSON.stringify(out.layoutPolicy)).toBe(JSON.stringify({ mode: source.layoutMode, fill: source.profile.fill.layoutTarget,
      canvasPolicy: { full: source.profile.exportCanvas, adaptive: source.profile.adaptiveCanvas && !source.profile.size.exact,
        minLongest: source.profile.size.minLongest, maxEnlargement: source.profile.subject.enlargementWarn } }));
  });
});
