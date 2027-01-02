/**
 * Copies a layer or group from one Photoshop document into another, keeping every live layer
 * that our writer can preserve (text, shapes, groups, masks, clipping, blend modes, opacity, effects).
 * Anything that cannot be kept live becomes pixels and is named explicitly in `notes`.
 */
import type { Layer as PsdLayer } from 'ag-psd';

import type { LayerRecord } from './container';
import { colorsOf, haveSameNumbers, withEffectColors } from './fileColors';
import { Layer, type Doc } from './kit';
import { colorText } from './pictures';
import * as records from './records';

export interface TakeResult {
  readonly layer: Layer;
  readonly notes: readonly string[];
}

const ARTBOARD_BLOCKS = new Set(['artb', 'artd']);

function colorOf(layer: PsdLayer): string {
  const fill = layer.vectorFill;
  const color = fill?.type === 'color' ? fill.color : undefined;
  return color && 'r' in color ? colorText([color.r, color.g, color.b]) : '#000000';
}

function canTurnColors(source: Layer): string | null {
  const from = source.doc;
  if (from.file.depth !== 8 || from.file.mode !== 3) return 'source colors are not 8-bit RGB';
  const facts = records.readFacts(from.file, source.end ? [source.end, source.record] : [source.record]);
  if (facts.vectorStroke?.strokeEnabled) return 'its vector outline cannot be converted to sRGB';
  if (facts.vectorFill && facts.vectorFill.type !== 'color') return `its ${facts.vectorFill.type} fill cannot be converted to sRGB`;
  if (facts.effects && !records.canWriteEffects(from.file, source.record, facts.effects)) return 'its effects cannot be converted to sRGB';
  return null;
}

/** Re-encodes channels when crossing file version (.psb -> .psd) or color profile. */
function convertRecord(source: Layer, target: Doc, record: LayerRecord, notes: string[]): LayerRecord {
  const from = source.doc;
  const sameProfile = haveSameNumbers(from.file.resources, target.file.resources);
  const sameVersion = from.file.version === target.file.version;
  const is8Rgb = from.file.depth === 8 && from.file.mode === 3;
  const isGroup = source.inside !== null;
  let next = record;

  if (!sameProfile && !isGroup) {
    if (!colorsOf(from.file.resources)) {
      notes.push(`“${source.name}” comes from a file with an unreadable color profile; its colors may differ slightly.`);
    }
    const turn = (color: string): string => target.colors.intoColor(from.colors.outColor(color));
    const facts = records.readFacts(from.file, [record]);
    const pixels = records.readPixels(from.file, record);
    if (pixels) next = { ...records.withPixels(target.file, next, target.colors.into(from.colors.out(pixels)), false), flags: next.flags };
    if (facts.text) next = records.withTextColors(next, turn);
    if (facts.vectorFill?.type === 'color') next = records.withFillColor(target.file, next, turn(colorOf(facts)));
    if (facts.effects) next = records.withEffects(target.file, next, withEffectColors(facts.effects, turn));
  } else if ((!sameVersion || !is8Rgb) && !isGroup) {
    const pixels = records.readPixels(from.file, record);
    if (pixels) next = { ...records.withPixels(target.file, next, target.colors.into(from.colors.out(pixels)), false), flags: next.flags };
  }

  if (!sameVersion && record.mask.length >= 18) {
    const maskSource = isGroup ? { ...record, blocks: record.blocks.filter(({ key }) => key !== 'lsct' && key !== 'lsdk') } : record;
    const read = records.readMask(from.file, [maskSource]);
    if (read?.picture?.data.length) {
      next = records.withMask(target.file, next, read.picture, { defaultColor: record.mask[16] ?? 0, flags: record.mask[17] ?? 0 });
    }
  }
  return next;
}

/** Rasterizes a layer that cannot stay live, keeping its name, visibility, blend mode, opacity, clipping, mask and effects where possible. */
function asPixels(source: Layer, target: Doc, reason: string, bakeAll: boolean, notes: string[]): Layer {
  notes.push(`“${source.name}” became pixels (${reason}).`);
  const from = source.doc;
  const picture = (() => {
    if (bakeAll) {
      try { return source.draw(); } catch { /* fall back to stored pixels */ }
    }
    return source.picture();
  })();
  if (bakeAll || !picture.data.length) {
    const base = picture.data.length ? target.colors.into(picture) : { width: 0, height: 0, left: source.left, top: source.top, data: new Uint8ClampedArray() };
    const [rec] = records.makeRecords(target.file, { name: source.name, id: target.freshId() }, base.data.length ? base : undefined);
    const layer = new Layer(target, { ...rec!, flags: source.record.flags, clipping: source.record.clipping }, null);
    return layer;
  }
  let rec = records.withId(target.file, records.withPixels(target.file, source.record, target.colors.into(picture), true), target.freshId());
  if (source.record.mask.length >= 18 && from.file.version !== target.file.version) {
    const read = records.readMask(from.file, [source.record]);
    if (read?.picture?.data.length) {
      rec = records.withMask(target.file, rec, read.picture, { defaultColor: source.record.mask[16] ?? 0, flags: source.record.mask[17] ?? 0 });
    }
  }
  return new Layer(target, rec, null);
}

function cloneNode(source: Layer, target: Doc, notes: string[]): Layer {
  const from = source.doc;
  const sameProfile = haveSameNumbers(from.file.resources, target.file.resources);
  const is8Rgb = from.file.depth === 8 && from.file.mode === 3;

  if (source.inside !== null) {
    let rec = source.record;
    if (rec.blocks.some(({ key }) => ARTBOARD_BLOCKS.has(key))) {
      rec = { ...rec, blocks: rec.blocks.filter(({ key }) => !ARTBOARD_BLOCKS.has(key)) };
      notes.push(`“${source.name}” became a plain group (artboard).`);
    }
    const converted = records.withId(target.file, convertRecord(source, target, rec, notes), target.freshId());
    const end = source.end ? { ...source.end } : null;
    const made = new Layer(target, converted, end);
    for (const child of source.inside) {
      const cloned = cloneNode(child, target, notes);
      cloned.owner = made;
      made.inside!.push(cloned);
    }
    return made;
  }

  if (source.kind === 'smart object') {
    const hasFilter = source.record.blocks.some(({ data, key }) => (key === 'SoLd' || key === 'SoLE') && new TextDecoder('latin1').decode(data).includes('filterFX'));
    const profileIssue = !sameProfile ? canTurnColors(source) : null;
    return asPixels(source, target, hasFilter ? 'smart object with filters' : 'smart object', hasFilter || profileIssue !== null, notes);
  }

  if (!is8Rgb) {
    return asPixels(source, target, 'source file is not 8-bit RGB', true, notes);
  }

  if (!sameProfile) {
    const why = canTurnColors(source);
    if (why) return asPixels(source, target, why, true, notes);
  }

  if (source.kind === 'text') target.forgetTextIndex();
  const converted = records.withId(target.file, convertRecord(source, target, source.record, notes), target.freshId());
  return new Layer(target, converted, null);
}

/**
 * Copies `source` (a single layer or group) from its own Doc into `target` (on top).
 * With `shiftToOrigin`, moves the copied layer/group so its upper-left corner lands at (0, 0).
 */
export function takeInto(
  source: Layer,
  target: Doc,
  options: { readonly shiftToOrigin?: boolean; readonly name?: string } = {},
): TakeResult {
  const notes: string[] = [];
  const made = cloneNode(source, target, notes);
  if (made.clipping) {
    made.clipping = false;
    notes.push(`“${source.name}” is no longer clipped, because the layer under it was not taken.`);
  }
  target.inside.push(made);
  const dx = options.shiftToOrigin ? -source.left : 0;
  const dy = options.shiftToOrigin ? -source.top : 0;
  if (dx !== 0 || dy !== 0 || target.width !== source.doc.width || target.height !== source.doc.height) {
    made.shift({ x: dx, y: dy, from: source.doc.file, to: target.file });
  }
  if (options.name !== undefined) made.name = options.name;
  return { layer: made, notes };
}
