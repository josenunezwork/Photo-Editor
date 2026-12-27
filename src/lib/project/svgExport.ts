/**
 * A document, or some of its layers, as SVG: shapes and words stay shapes and words, everything else is a picture inside
 * the file. The look wins over the structure: what SVG has no words for becomes part of a picture and is named in `warnings`,
 * which the person reads before the file is handed out.
 */
import type { ReadbackPixels } from '@/engine/Compositor';
import { encodeExactPngsInWorker } from '@/lib/export/encoderWorker';
import { embedPngExportMetadata, exportMetadataXmp, fileMetadata } from '@/lib/export/metadata';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { aiMadeInLayers, aiMarkChoice, exportAiMark } from '@/lib/layer/aiMark';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { paintText } from '@/lib/text/text';
import { codeLogoRect } from '@/lib/vector/codeLogo';
import { headedLines } from '@/lib/vector/lineHeads';
import { svgNumber as number, svgPathData, svgPoint } from '@/lib/vector/svgPathData';
import { flattenVectorPath, pathEnclosesArea, sampleVectorGradientRamp, vectorPathBounds } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { isDefaultBlendIf, layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import type { VectorContent, VectorGradient, VectorPath, VectorShape } from '@/model/VectorContent';

import type { SavedSelection } from '@/model/SavedSelection';
import { svgDocumentLossWarnings } from './interchangeLossWarnings';
import type { LayeredExportWarning } from './layeredExportWorkflow';

export const SVG_MIME_TYPE = 'image/svg+xml';

export interface SvgExport {
  /** Text and PNG bytes in turn; a photo inside is too long to be one string. */
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly warnings: readonly LayeredExportWarning[];
}

const escaped = (value: string) => value.replace(/[&<>"]/g, (mark) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[mark]!)
  // XML has no way to write these at all.
  // eslint-disable-next-line no-control-regex -- the control characters are what is taken out
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const quoted = (names: readonly string[]) => names.length <= 3 ? names.map((name) => `“${name}”`).join(', ') : `${names.slice(0, 3).map((name) => `“${name}”`).join(', ')} and ${(names.length - 3).toString()} more`;

type Ids = (wanted: string) => string;
function uniqueIds(): Ids {
  const taken = new Set<string>();
  return (wanted) => {
    const base = wanted.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^[^A-Za-z_]/, '_$&').slice(0, 60) || 'layer';
    let id = base;
    for (let count = 2; taken.has(id); count += 1) id = `${base}_${count.toString()}`;
    taken.add(id);
    return id;
  };
}

// ── Shapes ──

/** The app mixes a gradient in linear light and SVG does not, so the colors between two stops are written out. */
function gradientStopMarkup(gradient: VectorGradient): string {
  const steps = gradient.stops.flatMap((stop, index) => {
    const next = gradient.stops[index + 1];
    if (!next) return [stop];
    if (next.offset === stop.offset || (next.color === stop.color && next.alpha === stop.alpha)) return [stop];
    const change = Math.max(...[1, 3, 5].map((at) => Math.abs(parseInt(stop.color.slice(at, at + 2), 16) - parseInt(next.color.slice(at, at + 2), 16))));
    return sampleVectorGradientRamp({ ...gradient, stops: [{ ...stop, offset: 0 }, { ...next, offset: 1 }] }, Math.min(16, Math.max(1, Math.round(change / 12)))).slice(0, -1)
      .map((step) => ({ ...step, offset: stop.offset + (next.offset - stop.offset) * step.offset }));
  });
  return steps.map(({ offset, color, alpha }) => `<stop offset="${number(offset)}" stop-color="${color}"${alpha < 1 ? ` stop-opacity="${number(alpha)}"` : ''}/>`).join('');
}

function gradientMarkup(gradient: VectorGradient, path: VectorPath, id: string): string | null {
  const box = vectorPathBounds(path);
  if (!box) return null;
  const stops = gradientStopMarkup(gradient);
  if (gradient.kind === 'radial') {
    const radius = (gradient.radiusScale * Math.max(box.w, box.h)) / 2;
    return radius > 0 ? `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${number(box.x + gradient.centerX * box.w)}" cy="${number(box.y + gradient.centerY * box.h)}" r="${number(radius)}">${stops}</radialGradient>` : null;
  }
  const x = Math.cos((gradient.angleDeg * Math.PI) / 180), y = Math.sin((gradient.angleDeg * Math.PI) / 180);
  const half = (Math.abs(box.w * x) + Math.abs(box.h * y)) / 2;
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  return half > 0 ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${number(middle.x - x * half)}" y1="${number(middle.y - y * half)}" x2="${number(middle.x + x * half)}" y2="${number(middle.y + y * half)}">${stops}</linearGradient>` : null;
}

function codeLogoMarkup(content: VectorContent): string {
  const box = codeLogoRect(content);
  return box ? `<image x="${number(box.x)}" y="${number(box.y)}" width="${number(box.w)}" height="${number(box.h)}" preserveAspectRatio="none" xlink:href="${content.code!.logo!.dataUrl}"/>` : '';
}

function shapeMarkup(shape: VectorShape, ids: Ids): string {
  const { fill, stroke, path } = shape;
  const data = svgPathData(path);
  if (!data) return '';
  let markup = '';
  const fills = fill.enabled && fill.alpha > 0;
  const strokes = stroke.enabled && stroke.alpha > 0 && stroke.width > 0;
  let paint = 'none';
  if (fills) {
    const id = fill.gradient ? ids('gradient') : '';
    const gradient = fill.gradient ? gradientMarkup(fill.gradient, path, id) : null;
    markup += gradient ?? '';
    paint = gradient ? `url(#${id})` : fill.color;
  }
  const fillPart = `fill="${paint}"${fills && fill.alpha < 1 ? ` fill-opacity="${number(fill.alpha)}"` : ''}`;
  if (!strokes) return fills ? `${markup}<path d="${data}" ${fillPart}/>` : '';
  const align = stroke.align ?? 'center';
  const headed = headedLines(flattenVectorPath(path, 0.05), stroke);
  const placed = align !== 'center' && !headed && pathEnclosesArea(path) ? align : 'center';
  const join = stroke.join ?? 'round';
  const linePart = (width: number) => ` stroke="${stroke.color}" stroke-width="${number(width)}" stroke-linecap="${stroke.cap ?? 'round'}" stroke-linejoin="${join}"`
    + (join === 'miter' ? ` stroke-miterlimit="${number(stroke.miterLimit ?? 10)}"` : '')
    + (stroke.dash ? ` stroke-dasharray="${stroke.dash.pattern.map(number).join(' ')}"${stroke.dash.offset ? ` stroke-dashoffset="${number(stroke.dash.offset)}"` : ''}` : '');
  const clear = stroke.alpha < 1 ? ` opacity="${number(stroke.alpha)}"` : '';
  if (placed === 'center' && !headed) {
    return `${markup}<path d="${data}" ${fillPart}${linePart(stroke.width)}${stroke.alpha < 1 ? ` stroke-opacity="${number(stroke.alpha)}"` : ''}/>`;
  }
  if (fills) markup += `<path d="${data}" ${fillPart}/>`;
  if (headed) {
    const shafts = headed.shafts.flatMap((points) => points.length ? [`M${points.map(svgPoint).join('L')}`] : []).join('');
    const heads = headed.heads.map((points) => `M${points.map(svgPoint).join('L')}Z`).join('');
    return `${markup}<g${clear}>${shafts ? `<path d="${shafts}" fill="none"${linePart(stroke.width)}/>` : ''}<path d="${heads}" fill="${stroke.color}"/></g>`;
  }
  // Twice as wide and cut at the outline: SVG strokes on the middle of the line only.
  const id = ids('outline');
  if (placed === 'inside') return `${markup}<clipPath id="${id}"><path d="${data}"/></clipPath><path d="${data}" fill="none"${linePart(stroke.width * 2)}${clear} clip-path="url(#${id})"/>`;
  const box = vectorPathBounds(path)!, room = stroke.width * Math.max(2, stroke.miterLimit ?? 10);
  const area = `x="${number(box.x - room)}" y="${number(box.y - room)}" width="${number(box.w + 2 * room)}" height="${number(box.h + 2 * room)}"`;
  return `${markup}<mask id="${id}" maskUnits="userSpaceOnUse" ${area}><rect ${area} fill="#fff"/><path d="${data}" fill="#000"/></mask><path d="${data}" fill="none"${linePart(stroke.width * 2)}${clear} mask="url(#${id})"/>`;
}

// ── Words ──

/** Writes down what the text painter paints, so each line stands exactly where it stands on the photo. */
function textMarkup(text: TextContent, ids: Ids): { readonly markup: string; readonly fonts: readonly string[] } | null {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return null;
  const parts: string[] = [], fonts = new Set<string>();
  let clip: string | null = null, area = '';
  // Bent letters are painted turned one by one: each keeps its turn, so the words stay words on the curve.
  const turned = () => {
    const m = typeof context.getTransform === 'function' ? context.getTransform() : null;
    return m && !m.isIdentity ? ` transform="matrix(${[m.a, m.b, m.c, m.d].map((value) => Number(value.toFixed(6)).toString()).join(' ')} ${number(m.e)} ${number(m.f)})"` : '';
  };
  context.fillText = (value, x, y) => {
    if (!value.trim()) return;
    const rise = context.measureText(value).actualBoundingBoxAscent, baseline = context.textBaseline;
    context.textBaseline = 'alphabetic';
    const below = context.measureText(value).actualBoundingBoxAscent - rise;
    context.textBaseline = baseline;
    const probe = document.createElement('span');
    probe.style.font = context.font;
    const { fontFamily, fontSize, fontWeight, fontStyle, fontVariantCaps } = probe.style;
    fonts.add(fontFamily.split(',')[0]!.replace(/["']/g, '').trim());
    const spacing = (context as { letterSpacing?: string }).letterSpacing ?? '0px';
    const rtl = context.direction === 'rtl';
    const anchor = context.textAlign === 'center' ? ' text-anchor="middle"'
      : (rtl ? context.textAlign === 'left' : context.textAlign === 'right') ? ' text-anchor="end"' : '';
    parts.push(`<text${turned()} x="${number(x)}" y="${number(y + below)}" fill="${escaped(String(context.fillStyle))}" font-family="${escaped(fontFamily)}" font-size="${number(parseFloat(fontSize))}" font-weight="${escaped(fontWeight || '400')}"`
      + (fontStyle === 'italic' ? ' font-style="italic"' : '') + (fontVariantCaps === 'small-caps' ? ' font-variant="small-caps"' : '')
      + (parseFloat(spacing) ? ` letter-spacing="${number(parseFloat(spacing))}"` : '') + (rtl ? ' direction="rtl"' : '') + `${anchor} xml:space="preserve">${escaped(value)}</text>`);
  };
  context.fillRect = (x, y, w, h) => { parts.push(`<rect${turned()} x="${number(x)}" y="${number(y)}" width="${number(w)}" height="${number(h)}" fill="${escaped(String(context.fillStyle))}"/>`); };
  context.rect = (x, y, w, h) => { area = `<rect x="${number(x)}" y="${number(y)}" width="${number(w)}" height="${number(h)}"/>`; };
  context.clip = () => { clip = ids('textbox'); };
  paintText(context, text);
  const words = parts.join('');
  return { markup: clip && words ? `<clipPath id="${clip}">${area}</clipPath><g clip-path="url(#${clip})">${words}</g>` : words, fonts: [...fonts] };
}

// ── Layers ──

/** Source pixels to photo pixels as an SVG matrix; null for a layer in perspective, which has none. */
function layerMatrix(layer: Layer): string | null {
  const { w, h } = layerSourceSize(layer);
  const [origin, right, down, far] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: 0, y: h }, { x: w, y: h }].map((point) => trySourceToDocumentPoint(layer, point));
  if (!origin || !right || !down || !far || Math.hypot(right.x + down.x - origin.x - far.x, right.y + down.y - origin.y - far.y) > 0.01) return null;
  const fine = (value: number) => Number(value.toFixed(6)).toString();
  const values = [(right.x - origin.x) / w, (right.y - origin.y) / w, (down.x - origin.x) / h, (down.y - origin.y) / h];
  return `matrix(${[...values.map(fine), number(origin.x), number(origin.y)].join(' ')})`;
}

const needsLayersBelow = (layer: Layer) => layer.type === 'adjustment' || (layer.blendMode !== 'normal' && layer.blendMode !== 'pass-through') || !isDefaultBlendIf(layer.blendIf);

/** What of this layer SVG cannot say, whatever it holds. */
function pictureReason(layer: Layer): string | null {
  if (layer.hasMask && layer.maskEnabled) return 'it has a mask';
  if (layer.styles.some(({ enabled }) => enabled)) return 'it has layer styles';
  if (layer.effects.some(({ enabled }) => enabled)) return 'it has adjustments or filters';
  if (layer.type === 'group' ? Boolean(layer.rotation || layer.quad) : layerMatrix(layer) === null) return 'it is in perspective';
  return null;
}

const isSeeThrough = (layer: Layer) => layer.opacity < 1 || Boolean(layer.vector?.shapes.some(({ fill, stroke }) =>
  (fill.enabled && (fill.alpha < 1 || fill.gradient?.stops.some(({ alpha }) => alpha < 1))) || (stroke.enabled && stroke.alpha < 1)));

type Item = { readonly kind: 'markup'; readonly text: string; readonly layer: Layer; readonly fonts: readonly string[] } | { readonly kind: 'pixels'; readonly layers: readonly Layer[] } | { readonly kind: 'group'; readonly open: string; readonly layer: Layer; readonly items: readonly Item[] };

export interface SvgExportRequest {
  readonly document: Document;
  /** Only these layers, cut to what they show; every visible layer and the whole page without it. */
  readonly only?: ReadonlySet<string>;
  /** Draws a document made of some of these layers. Absent where only shapes and words are wanted. */
  readonly drawPixels?: (document: Document) => ReadbackPixels | null;
  readonly savedSelections?: readonly SavedSelection[];
}

export async function createSvgExport({ document: source, only, drawPixels, savedSelections }: SvgExportRequest): Promise<SvgExport> {
  const warnings: LayeredExportWarning[] = [];
  const warn = (code: string, message: string, severity: LayeredExportWarning['severity'], layer?: Layer) => {
    warnings.push({ code, message, severity, ...(layer ? { layerName: layer.name } : {}) });
  };
  const ids = uniqueIds();
  const byId = new Map(source.layers.map((layer) => [layer.id, layer]));
  const under = (layer: Layer, test: (parent: Layer) => boolean) => {
    const seen = new Set<string>();
    for (let at = layer.parentId; at && !seen.has(at); at = byId.get(at)?.parentId ?? null) {
      seen.add(at);
      const parent = byId.get(at);
      if (parent && test(parent)) return true;
    }
    return false;
  };
  const roots = source.layers.filter((layer) => only ? only.has(layer.id) && !under(layer, ({ id }) => only.has(id)) : !layer.parentId || !byId.has(layer.parentId));
  const hidden: string[] = [], pixelNames: string[] = [], seeThrough: string[] = [];
  const plainPixels = new Set<string>();
  const fonts = new Map<string, string[]>();

  const withInside = (layers: readonly Layer[]): Layer[] => {
    const tops = new Set(layers.map(({ id }) => id));
    return source.layers.flatMap((layer) => tops.has(layer.id) ? [{ ...layer, parentId: null }] : under(layer, ({ id }) => tops.has(id)) ? [layer] : []);
  };
  const inside = (group: Layer) => source.layers.filter((layer) => layer.parentId === group.id);
  const reachesBelow = (layer: Layer): boolean => needsLayersBelow(layer)
    || (layer.type === 'group' && inside(layer).some((child) => child.visible && reachesBelow(child)));

  const itemsOf = (siblings: readonly Layer[]): Item[] => {
    const items: Item[] = [];
    // The layers behind `items`, for when a later one draws them all into its picture.
    let drawn: Layer[] = [];
    const addPixels = (layers: readonly Layer[]) => {
      const last = items.at(-1);
      if (last?.kind === 'pixels') items[items.length - 1] = { kind: 'pixels', layers: [...last.layers, ...layers] };
      else items.push({ kind: 'pixels', layers });
    };
    for (let index = 0; index < siblings.length; index += 1) {
      const layer = siblings[index]!;
      const clipped: Layer[] = [];
      while (siblings[index + 1]?.clipToBelow) { index += 1; if (siblings[index]!.visible) clipped.push(siblings[index]!); }
      if (!layer.visible) { hidden.push(layer.name); continue; }
      const unit = [layer, ...clipped];
      if (only && layer.clipToBelow) warn('clip-left-out', `“${layer.name}” is clipped to a layer that is not in the file, so all of it shows.`, 'lossy', layer);
      if (reachesBelow(layer)) {
        if (layer.type === 'adjustment' && drawn.length === 0) continue;
        if (drawn.length > 0) {
          warn('drawn-with-below', layer.type === 'adjustment' ? `“${layer.name}” changes the layers below it, so they become one picture.`
            : `“${layer.name}” mixes with the layers below it, so it and they become one picture.`, 'lossy', layer);
        }
        drawn = [...drawn, ...unit];
        items.splice(0, items.length, { kind: 'pixels', layers: drawn });
        continue;
      }
      drawn = [...drawn, ...unit];
      const reason = clipped.length > 0 ? 'other layers are clipped to it' : pictureReason(layer);
      const plain = layer.type === 'raster' && !layer.text && !layer.vector;
      if (reason || plain) {
        if (plain) plainPixels.add(layer.id);
        else warn('layer-as-picture', `“${layer.name}” becomes a picture, because ${reason!}.`, 'lossy', layer);
        addPixels(unit);
        continue;
      }
      const id = ids(layer.name);
      const open = `<g id="${id}"${id === layer.name ? '' : ` data-name="${escaped(layer.name)}"`}${layer.opacity < 1 ? ` opacity="${number(layer.opacity)}"` : ''}`;
      if (layer.type === 'group') {
        const children = itemsOf(inside(layer));
        if (children.length > 0) items.push({ kind: 'group', open: `${open}>`, layer, items: children });
        continue;
      }
      let body: string, used: readonly string[] = [];
      if (layer.vector) body = layer.vector.shapes.map((shape) => shapeMarkup(shape, ids)).join('') + codeLogoMarkup(layer.vector);
      else {
        const words = textMarkup(layer.text!, ids);
        if (!words) throw new Error('The words could not be measured.');
        ({ markup: body, fonts: used } = words);
      }
      if (body) items.push({ kind: 'markup', layer, fonts: used, text: `${open} transform="${layerMatrix(layer)!}">${body}</g>` });
    }
    return items;
  };
  const items = itemsOf(roots);

  // One picture is read back at a time and kept only as its PNG.
  const boxes: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }[] = [];
  const parts: BlobPart[] = [];
  const write = async (list: readonly Item[]): Promise<void> => {
    for (const item of list) {
      if (item.kind !== 'pixels' && isSeeThrough(item.layer)) seeThrough.push(item.layer.name);
      if (item.kind === 'markup') {
        parts.push(item.text);
        boxes.push(layerContentBounds(item.layer));
        for (const font of item.fonts) fonts.set(font, [...fonts.get(font) ?? [], item.layer.name]);
      }
      else if (item.kind === 'group') { parts.push(item.open); await write(item.items); parts.push('</g>'); }
      else {
        const pixels = drawPixels?.({ ...source, layers: withInside(item.layers), selection: null });
        if (!pixels) throw new Error('The pixels of a layer could not be read.');
        const cut = cutToPaint(pixels);
        if (!cut) continue;
        if (parts.length > 0 && cut.soft) seeThrough.push(...item.layers.map(({ name }) => name));
        // Named only once there is paint: an empty layer puts nothing into the file.
        pixelNames.push(...item.layers.filter(({ id }) => plainPixels.has(id)).map(({ name }) => name));
        boxes.push(cut.box);
        const [png] = await encodeExactPngsInWorker([cut.pixels]);
        const itemAiMade = aiMarkChoice.getState().on ? aiMadeIn({ ...source, layers: withInside(item.layers) }) : undefined;
        const taggedPng = itemAiMade ? embedPngExportMetadata(png!, fileMetadata(undefined, itemAiMade)) : png!;
        parts.push(`<image x="${cut.box.x.toString()}" y="${cut.box.y.toString()}" width="${cut.box.w.toString()}" height="${cut.box.h.toString()}" xlink:href="data:image/png;base64,`, await base64(taggedPng), '"/>');
      }
    }
  };
  await write(items);
  if (parts.length === 0) throw new SvgExportEmpty();

  if (pixelNames.length > 0) warn('pixels-embedded', `${quoted(pixelNames)} ${pixelNames.length === 1 ? 'is pixels: it goes in as a picture and gets' : 'are pixels: they go in as pictures and get'} soft when enlarged.`, 'compatibility');
  for (const [font, layers] of fonts) warn('font-by-name', `${quoted(layers)} ${layers.length === 1 ? 'uses' : 'use'} the font ${font}. A computer without it shows another font.`, 'compatibility');
  if (seeThrough.length > 0) warn('see-through-mix', `${quoted([...new Set(seeThrough)])} ${new Set(seeThrough).size === 1 ? 'is' : 'are'} see-through. Other programs mix see-through colors differently, so their tone shifts.`, 'compatibility');
  if (hidden.length > 0) warn('hidden-left-out', `${quoted(hidden)} ${hidden.length === 1 ? 'is hidden and is' : 'are hidden and are'} left out.`, 'lossy');
  for (const extra of svgDocumentLossWarnings(source, savedSelections, only)) {
    warnings.push(extra);
  }

  let page = { x: 0, y: 0, w: source.width, h: source.height };
  if (only) {
    const x = Math.floor(Math.min(...boxes.map((box) => box.x))), y = Math.floor(Math.min(...boxes.map((box) => box.y)));
    page = { x, y, w: Math.ceil(Math.max(...boxes.map((box) => box.x + box.w))) - x, h: Math.ceil(Math.max(...boxes.map((box) => box.y + box.h))) - y };
  }
  const aiMade = only ? (aiMarkChoice.getState().on ? aiMadeInLayers(source, only) : undefined) : exportAiMark(source);
  const metadata = aiMade ? `<metadata>${exportMetadataXmp({ aiMade })}</metadata>` : '';
  const head = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${page.w.toString()}" height="${page.h.toString()}" viewBox="${page.x.toString()} ${page.y.toString()} ${page.w.toString()} ${page.h.toString()}">${metadata}`;
  return { blob: new Blob([head, ...parts, '</svg>'], { type: SVG_MIME_TYPE }), width: page.w, height: page.h, warnings };
}

/** Nothing visible was asked for. */
export class SvgExportEmpty extends Error {}

async function base64(bytes: Uint8Array): Promise<Blob> {
  const chunks: string[] = [];
  // A whole number of three-byte groups, so the pieces join without padding between them.
  for (let at = 0; at < bytes.length; at += 24_576) chunks.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 24_576))));
  return new Blob(chunks);
}

function cutToPaint({ width, height, data }: ReadbackPixels): { readonly box: { x: number; y: number; w: number; h: number }; readonly pixels: ReadbackPixels; readonly soft: boolean } | null {
  let left = width, top = height, right = -1, bottom = -1, soft = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0, at = y * width * 4 + 3; x < width; x += 1, at += 4) {
      const alpha = data[at]!;
      if (alpha === 0) continue;
      if (alpha < 255) soft += 1;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return null;
  const box = { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  // An edge one pixel wide is soft in every picture; only an area of it can be seen to differ.
  const isSoft = soft > 4 * (box.w + box.h);
  if (box.w === width && box.h === height) return { box, pixels: { width, height, data }, soft: isSoft };
  const cut = new Uint8Array(box.w * box.h * 4);
  for (let row = 0; row < box.h; row += 1) cut.set(data.subarray(((top + row) * width + left) * 4, ((top + row) * width + left + box.w) * 4), row * box.w * 4);
  return { box, pixels: { width: box.w, height: box.h, data: cut }, soft: isSoft };
}
