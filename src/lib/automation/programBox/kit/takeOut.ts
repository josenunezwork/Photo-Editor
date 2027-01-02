/**
 * Copies a layer or group from one Photoshop document into another, keeping every live layer
 * that our writer can preserve (text, shapes, groups, masks, clipping, blend modes, opacity, effects).
 * Anything that cannot be kept live becomes pixels and is named explicitly in `notes`, and every taken
 * layer is checked against what it had so no property is ever lost silently.
 */
import type { Layer as PsdLayer } from 'ag-psd';

import type { LayerRecord } from './container';
import { colorsOf, haveSameNumbers, withEffectColors } from './fileColors';
import { Layer, type Doc } from './kit';
import { diffLayerTraits, traitsOfRecord } from './layerTraits';
import { colorText, fill } from './pictures';
import * as records from './records';

export interface TakeResult {
  readonly layer: Layer;
  readonly notes: readonly string[];
}

interface TakenPair {
  readonly source: Layer;
  readonly made: Layer;
}

const ARTBOARD_BLOCKS = new Set(['artb', 'artd']);
const PICTURE_ONLY = new Set(['TySh', 'tySh', 'SoLd', 'SoLE', 'PlLd', 'plLd', 'SoCo', 'GdFl', 'PtFl', 'vscg', 'vstk', 'vmsk', 'vsms', 'vogk', 'vowv']);

function colorOf(layer: PsdLayer): string {
  const vectorFill = layer.vectorFill;
  const color = vectorFill?.type === 'color' ? vectorFill.color : undefined;
  return color && 'r' in color ? colorText([color.r, color.g, color.b]) : '#000000';
}

function canTurnColors(source: Layer): { readonly reason: string; readonly effectsUnwritable: boolean } | null {
  const from = source.doc;
  if (from.file.depth !== 8 || from.file.mode !== 3) return { reason: 'source colors are not 8-bit RGB', effectsUnwritable: false };
  const facts = records.readFacts(from.file, source.end ? [source.end, source.record] : [source.record]);
  if (facts.vectorStroke?.strokeEnabled) return { reason: 'its vector outline cannot be converted to sRGB', effectsUnwritable: false };
  if (facts.vectorFill && facts.vectorFill.type !== 'color') return { reason: `its ${facts.vectorFill.type} fill cannot be converted to sRGB`, effectsUnwritable: false };
  if (facts.effects && !records.canWriteEffects(from.file, source.record, facts.effects)) return { reason: 'its effects cannot be converted to sRGB', effectsUnwritable: true };
  return null;
}

function convertEffects(source: Layer, target: Doc, sourceRecord: LayerRecord, targetRecord: LayerRecord, notes: string[]): LayerRecord {
  const from = source.doc;
  const facts = records.readFacts(from.file, source.end ? [source.end, sourceRecord] : [sourceRecord]);
  if (!facts.effects) return targetRecord;
  if (!records.canWriteEffects(from.file, sourceRecord, facts.effects)) {
    notes.push(`“${source.name}” kept its source-profile effect colors, because its effects cannot be converted to sRGB.`);
    return targetRecord;
  }
  const turn = (color: string): string => target.colors.intoColor(from.colors.outColor(color));
  return records.withEffects(target.file, targetRecord, withEffectColors(facts.effects, turn));
}

/** Re-encodes channels, colors, effects, and every mask when crossing file version (.psb -> .psd) or color profile. */
function convertRecord(source: Layer, target: Doc, record: LayerRecord, notes: string[]): LayerRecord {
  const from = source.doc;
  const sameProfile = haveSameNumbers(from.file.resources, target.file.resources);
  const sameVersion = from.file.version === target.file.version;
  const is8Rgb = from.file.depth === 8 && from.file.mode === 3;
  const isGroup = source.inside !== null;
  let next = record;

  if (!sameProfile) {
    if (!colorsOf(from.file.resources)) {
      notes.push(`“${source.name}” comes from a file with an unreadable color profile; its colors may differ slightly.`);
    }
    const turn = (color: string): string => target.colors.intoColor(from.colors.outColor(color));
    if (!isGroup) {
      const facts = records.readFacts(from.file, [record]);
      const pixels = records.readPixels(from.file, record);
      if (pixels) next = { ...records.withPixels(target.file, next, target.colors.into(from.colors.out(pixels)), false), flags: next.flags };
      if (facts.text) next = records.withTextColors(next, turn);
      if (facts.vectorFill?.type === 'color') next = records.withFillColor(target.file, next, turn(colorOf(facts)));
    }
    next = convertEffects(source, target, record, next, notes);
  } else if ((!sameVersion || !is8Rgb) && !isGroup) {
    const pixels = records.readPixels(from.file, record);
    if (pixels) next = { ...records.withPixels(target.file, next, target.colors.into(from.colors.out(pixels)), false), flags: next.flags };
  }

  if ((!sameVersion || !is8Rgb) && record.mask.length >= 18) {
    next = records.reencodeMasks(from.file, target.file, record, next, isGroup);
  }
  return next;
}

/** Rasterizes a layer that cannot stay live, keeping its name, visibility, blend mode, opacity, clipping, every mask and effects where possible. */
function asPixels(source: Layer, target: Doc, reason: string, bakeAll: boolean, notes: string[]): Layer {
  notes.push(`“${source.name}” became pixels (${reason}).`);
  const from = source.doc;
  const sameProfile = haveSameNumbers(from.file.resources, target.file.resources);
  const sameVersion = from.file.version === target.file.version;
  const is8Rgb = from.file.depth === 8 && from.file.mode === 3;
  let baked = false;
  const picture = (() => {
    if (bakeAll) {
      try {
        const drawn = source.draw();
        baked = true;
        return drawn;
      } catch { /* fall back to stored pixels */ }
    }
    return source.picture();
  })();

  if (baked && picture.data.length) {
    const base = target.colors.into(picture);
    const [rec] = records.makeRecords(target.file, { name: source.name, id: target.freshId() }, base);
    return new Layer(target, { ...rec!, blend: source.record.blend, flags: source.record.flags & ~0x10, clipping: source.record.clipping }, null);
  }

  let rec: LayerRecord;
  if (picture.data.length) {
    rec = records.withId(target.file, records.withPixels(target.file, source.record, target.colors.into(picture), true), target.freshId());
  } else {
    const [bare] = records.makeRecords(target.file, { name: source.name, id: target.freshId() });
    const keptBlocks = source.record.blocks.filter(({ key }) => !PICTURE_ONLY.has(key) && key !== 'lyid' && key !== 'luni');
    rec = {
      ...bare!,
      blend: source.record.blend,
      opacity: source.record.opacity,
      clipping: source.record.clipping,
      flags: source.record.flags & ~0x10,
      mask: source.record.mask.slice(),
      channels: [...bare!.channels.filter(({ id }) => id >= -1), ...source.record.channels.filter(({ id }) => id < -1)],
      blocks: [...bare!.blocks, ...keptBlocks],
    };
  }
  if (source.record.mask.length >= 18 && (!sameVersion || !is8Rgb)) {
    rec = records.reencodeMasks(from.file, target.file, source.record, rec, false);
  }
  if (!sameProfile) {
    rec = convertEffects(source, target, source.record, rec, notes);
  }
  return new Layer(target, rec, null);
}

function cloneNode(source: Layer, target: Doc, notes: string[], pairs: TakenPair[]): Layer {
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
    pairs.push({ source, made });
    for (const child of source.inside) {
      const cloned = cloneNode(child, target, notes, pairs);
      cloned.owner = made;
      made.inside!.push(cloned);
    }
    return made;
  }

  if (source.kind === 'smart object') {
    const hasFilter = source.record.blocks.some(({ data, key }) => (key === 'SoLd' || key === 'SoLE') && new TextDecoder('latin1').decode(data).includes('filterFX'));
    const profileIssue = !sameProfile ? canTurnColors(source) : null;
    const made = asPixels(source, target, hasFilter ? 'smart object with filters' : 'smart object', profileIssue?.effectsUnwritable === true, notes);
    pairs.push({ source, made });
    return made;
  }

  if (!is8Rgb) {
    const made = asPixels(source, target, 'source file is not 8-bit RGB', false, notes);
    pairs.push({ source, made });
    return made;
  }

  if (!sameProfile) {
    const issue = canTurnColors(source);
    if (issue) {
      const made = asPixels(source, target, issue.reason, issue.effectsUnwritable, notes);
      pairs.push({ source, made });
      return made;
    }
  }

  if (source.kind === 'fill' && !source.hasMask) {
    const facts = records.readFacts(from.file, [source.record]);
    if (facts.vectorFill?.type === 'color') {
      let converted = records.withId(target.file, convertRecord(source, target, source.record, notes), target.freshId());
      const fillHex = sameProfile ? colorOf(facts) : target.colors.intoColor(from.colors.outColor(colorOf(facts)));
      converted = records.withRectVectorMask(from.file, converted, from.width, from.height);
      converted = { ...records.withPixels(target.file, converted, fill(from.width, from.height, fillHex), false), flags: converted.flags };
      notes.push(`“${source.name}” was bounded to the source canvas (${from.width.toString()}×${from.height.toString()}) so it does not flood the new file.`);
      const made = new Layer(target, converted, null);
      pairs.push({ source, made });
      return made;
    }
    const made = asPixels(source, target, 'unbounded fill layer', false, notes);
    pairs.push({ source, made });
    return made;
  }

  if (source.kind === 'text') target.forgetTextIndex();
  const converted = records.withId(target.file, convertRecord(source, target, source.record, notes), target.freshId());
  const made = new Layer(target, converted, null);
  pairs.push({ source, made });
  return made;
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
  const pairs: TakenPair[] = [];
  const made = cloneNode(source, target, notes, pairs);
  const unclippedRoot = made.clipping;
  if (unclippedRoot) {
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

  for (const { source: srcLayer, made: dstLayer } of pairs) {
    const before = traitsOfRecord(srcLayer.doc.file, srcLayer.record, srcLayer.end);
    const after = traitsOfRecord(dstLayer.doc.file, dstLayer.record, dstLayer.end);
    for (const loss of diffLayerTraits(srcLayer.name, before, after, { ignoreClipping: srcLayer === source && unclippedRoot })) {
      notes.push(loss);
    }
  }
  return { layer: made, notes: [...new Set(notes)] };
}
