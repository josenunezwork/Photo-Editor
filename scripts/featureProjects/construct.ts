import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import type { VectorShape, VectorContent } from '@/model/VectorContent';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { Page } from 'playwright';
import { decodeSource, type Raster } from '../graphicsPack/decode';
import { planFit, render } from '../graphicsPack/render';
import { openText, type TextLayer } from '../campaignEditions/layouts/text';
import { heroFrameProof } from '../productFeatures/render';
import { isDeepStrictEqual } from 'node:util';
import { design, type Box } from '../productFeatures/design';
import { demand, sha256 } from '../productFeatures/contract';
import type { Admitted } from './admission';
import { calibrate, nativePixels, nativeTextCalibration, topFromBaseline } from './browser';

function rect(id: string, box: Box, color: string): VectorShape {
  return { id, path: { subpaths: [{ closed: true, anchors: [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }] }] },
  fill: { color, alpha: 1, enabled: true }, stroke: { color, alpha: 1, enabled: false, width: 0 } };
}
export async function construct(v: Admitted, page: Page, checkStop: () => void = () => {}) {
  const p = v.outcome.plan!, d = design(v.outcome.target), width = p.width, height = p.height;
  demand(!p.hero.keepClear, 'native heroKeepClear scope is held pending separate protected-pixel UI qualification; approved geometry is not regenerated');
  const numberSize = p.target === 'landscape' ? 40 : 26;
  const texts = [...p.fields.flatMap(f => f.layers.map(l => ({ text: l.proof.text, size: l.slot.fontSize }))), { text: '1', size: numberSize }, { text: '2', size: numberSize }, { text: 'Handle wrap', size: d.font },
    ...[d.titleFont, d.font, numberSize].flatMap(size => ['ABCDEFGHIJKLM NOPQRSTUVWXYZ', 'abcdefghijklm nopqrstuvwxyz', '0123456789 Àé&–'].map(text => ({ text, size })))];
  const calibration = await calibrate(page, v.inputs.font, texts);
  const layers: Layer[] = [], pixels = new Map<string, Buffer>();
  const prefix = 'feature-' + v.outcome.id.toLowerCase();
  const add = (name: string, key: string, box: Box, data?: Buffer) => {
    const layer = createRasterLayer({ id: `${prefix}-${key}`, name, width: box.width, height: box.height, offset: { x: box.x, y: box.y } });
    layers.push(layer); if (data) pixels.set(layer.id, data); return layer;
  };
  const canvas = { x: 0, y: 0, width, height };
  const vector = async (name: string, key: string, shapes: VectorShape[]) => {
    checkStop();
    const layer = add(name, key, canvas); layer.vector = { shapes } as VectorContent;
    pixels.set(layer.id, await nativePixels(page, layer));
  };
  await vector('Background', 'background', [rect('background', canvas, '#f5f4f0')]);
  await vector('Title rule', 'rule', [rect('rule', { x: d.title.x, y: 142, width: width - d.title.x * 2, height: 2 }, '#c9c9c0')]);
  const source = await decodeSource(v.original);
  const plateRecords: Array<{ id: string; name: string; sha256: string; box: Box }> = [];
  const plate = (name: string, key: string, source: Raster, box: Box, expected: string) => {
    const target = { id: key, width: box.width, height: box.height, background: 'white' as const };
    const data = Buffer.from(render(source, planFit(source, target)));
    demand(sha256(data) === expected, `${key}: original approved plate pixels differ`);
    const layer = add(name, key, box, data); plateRecords.push({ id: layer.id, name, sha256: sha256(data), box });
  };
  const frame = heroFrameProof(v.row, source);
  demand(isDeepStrictEqual(frame, p.hero.frame), 'approved hero frame proof changed');
  let heroSource = source;
  if (frame) {
    const b = frame.bounds, w = b.right - b.left, h = b.bottom - b.top, data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) data.set(source.data.subarray(((y + b.top) * source.width + b.left) * 4, ((y + b.top) * source.width + b.right) * 4), y * w * 4);
    heroSource = { format: 'png', width: w, height: h, data };
  }
  const heroFit = planFit(heroSource, { id: 'hero', width: p.hero.well.width, height: p.hero.well.height, background: 'white' });
  const mapping = { scale: heroFit.transform.scale,
    translateX: heroFit.transform.translateX + p.hero.well.x - (frame?.bounds.left ?? 0) * heroFit.transform.scale,
    translateY: heroFit.transform.translateY + p.hero.well.y - (frame?.bounds.top ?? 0) * heroFit.transform.scale };
  demand(isDeepStrictEqual(mapping, p.hero.transform), 'native source-to-canvas mapping differs from approved plan');
  plate('Hero photo', 'hero', heroSource, p.hero.well, p.hero.check.pixelSha256);
  for (const [i, crop] of p.crops.entries()) {
    const b = crop.bounds, w = b.right - b.left, h = b.bottom - b.top, data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) data.set(source.data.subarray(((y + b.top) * source.width + b.left) * 4, ((y + b.top) * source.width + b.right) * 4), y * w * 4);
    plate(`Detail ${i + 1}: ${v.row.features[i]!.label}`, `detail-${i + 1}`, { format: 'png', width: w, height: h, data }, d.details[i]!, p.checks[i]!.pixelSha256);
  }
  const textProof: Array<{ id: string; content: string; size: number; x: number; y: number; changedAlpha: number; maxAlpha: number; nativeCalibration: { changedAlpha: number; changedRgb: number } }> = [];
  const trialProof: Array<{ text: string; size: number; changedAlpha: number; changedRgb: number }> = [];
  const nativeText = async (name: string, key: string, t: TextLayer) => {
    const origin = t.result.proof.origin as { x: number; y: number };
    // Centered number masks move their placement, while their original scratch baseline stays fixed.
    const x = origin.x + t.result.proof.x - t.slot.x;
    const baseline = origin.y + t.result.proof.y - t.slot.y;
    const sidecar: TextContent = { content: t.result.proof.text, fontFamily: 'Arial', fontWeight: 700,
      fontSize: t.slot.fontSize, fontStretch: 100, color: t.slot.color, align: 'left', bold: true, italic: false,
      letterSpacing: 0, lineHeight: 1.25, x, y: await topFromBaseline(page, t.result.proof.text, t.slot.fontSize, baseline), overflow: 'visible' };
    checkStop();
    const layer = add(name, key, canvas); layer.text = sidecar;
    if (key === 'feature1' && sidecar.content === 'Wrapped handle') trialProof.push({ text: 'Handle wrap', size: sidecar.fontSize,
      ...await nativeTextCalibration(page, v.inputs.font, { ...layer, text: { ...sidecar, content: 'Handle wrap' } }) });
    const data = await nativePixels(page, layer), expected = new Uint8Array(width * height);
    const mask = t.result.mask;
    for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
      const dx = t.result.proof.x + x, dy = t.result.proof.y + y;
      if (dx >= 0 && dx < width && dy >= 0 && dy < height) expected[dy * width + dx] = mask.data[(y * mask.width + x) * 4 + 3]!;
    }
    let changedAlpha = 0, maxAlpha = 0;
    for (let i = 0; i < expected.length; i++) { const diff = Math.abs(data[i * 4 + 3]! - expected[i]!); if (diff) changedAlpha++; maxAlpha = Math.max(diff, maxAlpha); }
    const nativeCalibration = await nativeTextCalibration(page, v.inputs.font, layer);
    textProof.push({ nativeCalibration, id: layer.id, content: sidecar.content, size: sidecar.fontSize, x: sidecar.x, y: sidecar.y, changedAlpha, maxAlpha });
    // Approved software masks remain measured separately from exact same-backend face calibration.
    demand(maxAlpha <= 2, `${name}: native glyph diverges from approved mask; hold`);
    pixels.set(layer.id, data);
  };
  const text = await openText(v.inputs.font);
  try {
    for (const field of p.fields) {
      const literal = field.layers.map(l => l.proof.text).join('');
      const region = field.field === 'title' ? { ...d.title, font: d.titleFont } : { ...d.labels[Number(field.field.slice(-1)) - 1]!, font: d.font };
      const rendered = await text.fit(literal, { ...region, field: 'product', sizes: [region.font], lines: field.field !== 'title' && p.target === 'landscape' ? 2 : 1, color: '#232B29' });
      demand(rendered.length === field.layers.length && rendered.every((l, i) => isDeepStrictEqual(l.slot, field.layers[i]!.slot) && isDeepStrictEqual(l.result.proof, field.layers[i]!.proof)), 'approved text wrapping or geometry changed');
      for (const [line, item] of rendered.entries()) await nativeText((field.field === 'title' ? 'Title: ' + literal : 'Label ' + field.field.slice(-1) + ': ' + literal) + (rendered.length > 1 ? ` [${line + 1}]` : ''), field.field + (rendered.length > 1 ? `-${line + 1}` : ''), item);
    }
    for (const [i, marker] of p.markers.entries()) {
      const path = { subpaths: [{ closed: false, anchors: marker.leader }] };
      const shapes: VectorShape[] = [8, 3].map((stroke, n) => ({ id: `leader-${i}-${n}`, path,
        fill: { color: '#ffffff', alpha: 1, enabled: false }, stroke: { color: n ? '#262626' : '#ffffff', alpha: 1, enabled: true, width: stroke, cap: 'round' } }));
      const boxes = [{ x: Math.round(marker.centre.x - d.marker / 2), y: Math.round(marker.centre.y - d.marker / 2), width: d.marker, height: d.marker },
        { x: d.labels[i]!.x - d.marker - 8, y: d.labels[i]!.y + 5, width: d.marker, height: d.marker }];
      for (const [j, b] of boxes.entries()) {
        shapes.push(rect(`badge-${i}-${j}`, b, '#232b29'));
        shapes.push(rect(`badge-inner-${i}-${j}`, { x: b.x + 2, y: b.y + 2, width: b.width - 4, height: b.height - 4 }, '#ffffff'));
      }
      await vector(`Marker ${i + 1}: leader and badges`, `marker-${i + 1}`, shapes);
      for (const [j, b] of boxes.entries()) {
        const inner = { x: b.x + 2, y: b.y + 2, width: b.width - 4, height: b.height - 4 };
        const numbers = await text.fit(String(i + 1), { ...inner, field: 'sku', sizes: [numberSize], lines: 1, color: '#232B29' });
        for (const number of numbers) {
          const ink = number.result.proof.ink;
          const dx = Math.round(inner.x + (inner.width - ink.width) / 2 - ink.x), dy = Math.round(inner.y + (inner.height - ink.height) / 2 - ink.y);
          number.result.proof = { ...number.result.proof, x: number.result.proof.x + dx, y: number.result.proof.y + dy };
          await nativeText(`Number ${i + 1}: ${j ? 'label' : 'hero'}`, `number-${i + 1}-${j}`, number);
        }
      }
    }
  } finally { await text.close(); }
  const doc = createDocument({ id: `${prefix}-${p.target}`, name: `${v.outcome.id} ${p.target} editable`, width, height, layers, activeLayerId: layers.find(l => l.name.startsWith('Label 1:'))!.id });
  checkStop();
  const archive = await createGimpshopArchive({ document: doc, viewport: { zoom: 0.6, panX: 0, panY: 0 },
    readLayerPixels: layer => ({ width: layer.size.w, height: layer.size.h, data: new Uint8Array(pixels.get(layer.id)!) }),
    readMaskPixels: () => null, encodePixels: async p => encodeRgba8Png(p) });
  return { archive, doc, pixels, calibration, textProof, trialProof, plateRecords };
}
