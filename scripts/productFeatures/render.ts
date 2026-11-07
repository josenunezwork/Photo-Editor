import { openText } from '../campaignEditions/layouts/text';
import { LayoutHold } from '../campaignEditions/layouts/policy';
import { encode } from '../campaignEditions/layouts/photo';
import { planFit, render, checkPixels } from '../graphicsPack/render';
import { LIMITS } from '../graphicsPack/contract';
import type { Raster } from '../graphicsPack/decode';
import { SIZES, Hold, content, sha256, type Row, type Target } from './contract';
import { protectedMarkers, project, assertInkClear, preservation, badgeBox, boxRegion, touches, CLEARANCE } from './keepClear';
import { design, cropFor, markerFor, type Box, type Crop, type Marker } from './design';

function fill(out: Buffer, width: number, box: Box, rgb: number[]): void {
  for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
    const i = (y * width + x) * 4; out[i] = rgb[0]!; out[i + 1] = rgb[1]!; out[i + 2] = rgb[2]!;
  }
}
function place(out: Buffer, width: number, pixels: Uint8Array, box: Box): void {
  for (let y = 0; y < box.height; y++) out.set(pixels.subarray(y * box.width * 4, (y + 1) * box.width * 4), ((y + box.y) * width + box.x) * 4);
}
function cropped(source: Raster, crop: Pick<Crop, 'bounds'>): Raster {
  const b = crop.bounds, width = b.right - b.left, height = b.bottom - b.top, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) data.set(source.data.subarray(((b.top + y) * source.width + b.left) * 4,
    ((b.top + y) * source.width + b.right) * 4), y * width * 4);
  return { format: 'png', width, height, data };
}
/** Only explicit, source-bound framing can discard pixels, all exactly the opaque white hero well. */
export function heroFrameProof(row: Row, source: Raster) {
  if (!row.heroFrame) return undefined;
  const { bounds: b, sourceSha256 } = row.heroFrame;
  let discardedPixels = 0;
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
    if (x >= b.left && x < b.right && y >= b.top && y < b.bottom) continue;
    const p = (y * source.width + x) * 4;
    content(source.data[p] === 255 && source.data[p + 1] === 255 && source.data[p + 2] === 255 && source.data[p + 3] === 255,
      'hero frame discards a pixel that is not exactly opaque RGB white');
    discardedPixels++;
  }
  return { bounds: b, sourceSha256, approved: true as const, discardedPixels, discardedRgba: [255, 255, 255, 255] as const,
    check: 'every-discarded-native-pixel' as const };
}
function drawLeader(out: Buffer, width: number, height: number, marker: Marker): void {
  const [a, b] = marker.leader, vx = b.x - a.x, vy = b.y - a.y, vv = vx * vx + vy * vy;
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x) - 5)), right = Math.min(width, Math.ceil(Math.max(a.x, b.x) + 5));
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y) - 5)), bottom = Math.min(height, Math.ceil(Math.max(a.y, b.y) + 5));
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const t = Math.max(0, Math.min(1, ((x + 0.5 - a.x) * vx + (y + 0.5 - a.y) * vy) / vv));
    const d = Math.hypot(x + 0.5 - a.x - vx * t, y + 0.5 - a.y - vy * t), i = (y * width + x) * 4;
    if (d <= 4) for (let c = 0; c < 3; c++) out[i + c] = d <= 1.5 ? 38 : 255;
  }
}
export async function openRenderer(font: Buffer) {
  const text = await openText(font);
  return {
    async render(row: Row, source: Raster, target: Target) {
      text.begin();
      try {
        const d = design(target), { width, height } = SIZES[target];
        const out = Buffer.alloc(width * height * 4, 255);
        fill(out, width, { x: 0, y: 0, width, height }, [245, 244, 240]);
        fill(out, width, { x: d.title.x, y: 142, width: width - d.title.x * 2, height: 2 }, [201, 201, 192]);
        const heroTarget = { id: 'hero', width: d.hero.width, height: d.hero.height, background: 'white' as const };
        const frame = heroFrameProof(row, source), heroSource = frame ? cropped(source, frame) : source;
        const hero = planFit(heroSource, heroTarget);
        content(!frame || hero.scratchBytes + source.data.byteLength <= LIMITS.scratchBytes, 'hero frame memory limit');
        const heroPixels = render(heroSource, hero);
        const heroCheck = checkPixels(encode(d.hero.width, d.hero.height, heroPixels), heroPixels, heroSource, heroTarget, hero);
        place(out, width, heroPixels, d.hero);
        const transform = { scale: hero.transform.scale,
          translateX: hero.transform.translateX + d.hero.x - (frame?.bounds.left ?? 0) * hero.transform.scale,
          translateY: hero.transform.translateY + d.hero.y - (frame?.bounds.top ?? 0) * hero.transform.scale };
        content(Math.hypot(row.features[0].anchor.x - row.features[1].anchor.x,
          row.features[0].anchor.y - row.features[1].anchor.y) * transform.scale >= d.marker * 0.7, 'projected anchors are ambiguous');
        const protectedRegions = row.heroKeepClear?.regions.map(r => project(r.bounds, transform));
        const crops: Crop[] = [], checks = [], markers: Marker[] = row.heroKeepClear
          ? protectedMarkers(row, transform, d.marker, d.hero) : [];
        let work = hero.work + (frame ? source.width * source.height : 0);
        for (const [i, f] of row.features.entries()) {
          const well = d.details[i]!, crop = cropFor(f, source.width, source.height, well);
          content(crop.scale / transform.scale >= 1.35, 'crop does not enlarge detail enough relative to hero');
          const raster = cropped(source, crop), targetBox = { id: 'detail', width: well.width, height: well.height, background: 'white' as const };
          const plan = planFit(raster, targetBox), pixels = render(raster, plan); work += plan.work;
          const png = encode(well.width, well.height, pixels);
          checks.push(checkPixels(png, pixels, raster, targetBox, plan)); crops.push(crop);
          place(out, width, pixels, well);
          if (!row.heroKeepClear) {
            let marker: Marker;
            try { marker = markerFor(f, transform, d.marker / 2, d.hero, markers[0], row.features[1 - i]); }
            catch { throw new Hold('cannot place separated uncrossed markers'); }
            markers.push(marker);
          }
        }
        const fields = [];
        const title = await text.fit(row.title, { ...d.title, field: 'product', sizes: [d.titleFont], lines: 1, color: '#232B29' });
        if (protectedRegions) for (const layer of title) assertInkClear(layer.result.proof.ink, protectedRegions);
        text.paint(out, width, height, title); fields.push({ field: 'title', layers: title.map(l => ({ slot: l.slot, proof: l.result.proof })) });
        for (const [i, f] of row.features.entries()) {
          const layers = await text.fit(f.label, { ...d.labels[i]!, field: 'product', sizes: [d.font], lines: target === 'landscape' ? 2 : 1, color: '#232B29' });
          if (protectedRegions) for (const layer of layers) assertInkClear(layer.result.proof.ink, protectedRegions);
          text.paint(out, width, height, layers); fields.push({ field: `feature${i + 1}`, layers: layers.map(l => ({ slot: l.slot, proof: l.result.proof })) });
          drawLeader(out, width, height, markers[i]!);
          const side = d.marker;
          for (const b of [badgeBox(markers[i]!),
            { x: d.labels[i]!.x - side - 8, y: d.labels[i]!.y + 5, width: side, height: side }]) {
            if (protectedRegions) content(protectedRegions.every(r => !touches(boxRegion(b), r)), 'badge enters approved hero keep-clear region');
            fill(out, width, b, [35, 43, 41]);
            const inner = { x: b.x + 2, y: b.y + 2, width: b.width - 4, height: b.height - 4 }; fill(out, width, inner, [255, 255, 255]);
            const number = await text.fit(String(i + 1), { ...inner, field: 'sku', sizes: [target === 'landscape' ? 40 : 26], lines: 1, color: '#232B29' });
            for (const layer of number) {
              const ink = layer.result.proof.ink;
              const dx = Math.round(inner.x + (inner.width - ink.width) / 2 - ink.x);
              const dy = Math.round(inner.y + (inner.height - ink.height) / 2 - ink.y);
              layer.result = { ...layer.result, proof: { ...layer.result.proof, x: layer.result.proof.x + dx, y: layer.result.proof.y + dy,
                ink: { ...ink, x: ink.x + dx, y: ink.y + dy } } };
              layer.slot = { ...layer.slot, ...inner };
            }
            if (protectedRegions) for (const layer of number) {
              const ink = layer.result.proof.ink;
              content(ink.x >= b.x && ink.y >= b.y && ink.x + ink.width <= b.x + b.width
                && ink.y + ink.height <= b.y + b.height, 'number ink leaves its checked badge');
              assertInkClear(ink, protectedRegions);
            }
            text.paint(out, width, height, number);
          }
        }
        const keepClear = row.heroKeepClear ? { ...row.heroKeepClear, scope: 'hero-overlays-only' as const,
          source: { width: source.width, height: source.height }, clearance: CLEARANCE,
          regions: preservation(out, width, heroPixels, d.hero, row, transform) } : undefined;
        if (keepClear) work += keepClear.regions.reduce((sum, r) => sum + r.checkedPixels, 0);
        const bytes = encode(width, height, out);
        return { bytes, plan: { target, width, height, source: { width: source.width, height: source.height, sha256: row.sha256 },
          hero: { well: d.hero, transform, check: heroCheck, ...(frame ? { frame } : {}), ...(keepClear ? { keepClear } : {}) }, crops, markers, fields, checks, work, pixelSha256: sha256(out) } };
      } catch (e) {
        if (e instanceof LayoutHold || (e instanceof Error && ['upscale-required', 'projected-frame-below-one-pixel',
          'resample-work-or-memory-limit'].includes(e.message))) throw new Hold(e.message);
        throw e;
      }
    },
    close: () => text.close(),
  };
}
export type RenderPlan = Awaited<ReturnType<Awaited<ReturnType<typeof openRenderer>>['render']>>['plan'];
