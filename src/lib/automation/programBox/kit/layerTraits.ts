/**
 * One place that compares what a layer had against what it has after taking, scaling, or turning into pixels.
 * Anything a layer carried (blend mode, opacity, fill opacity, every mask, effects, clipping, visibility) is
 * either still there or named in the returned notes.
 */
import type { LayerRecord, PsdParts } from './container';
import { effectsOn } from './effects';
import * as records from './records';

export interface LayerTraits {
  readonly blendMode: string;
  readonly opacity: number;
  readonly fillOpacity: number;
  readonly hidden: boolean;
  readonly clipping: boolean;
  readonly hasRasterMask: boolean;
  readonly hasRealMask: boolean;
  readonly hasAnyMask: boolean;
  readonly hasVectorMask: boolean;
  readonly maskDisabled: boolean;
  readonly realMaskDisabled: boolean;
  readonly effects: readonly string[];
}

export function traitsOfRecord(file: PsdParts, record: LayerRecord, end: LayerRecord | null): LayerTraits {
  const facts = records.readFacts(file, end ? [end, record] : [record]);
  const hasVectorMask = record.blocks.some(({ key }) => key === 'vmsk' || key === 'vsms');
  const hasRasterMask = Boolean(facts.mask && !facts.mask.fromVectorData);
  const hasRealMask = Boolean(facts.realMask) || record.channels.some(({ id }) => id === -3);
  return {
    blendMode: facts.blendMode ?? 'normal',
    opacity: Math.round(record.opacity / 2.55) / 100,
    fillOpacity: Math.round((facts.fillOpacity ?? 1) * 100) / 100,
    hidden: (record.flags & 2) !== 0,
    clipping: record.clipping === 1,
    hasRasterMask,
    hasRealMask,
    hasAnyMask: record.mask.length >= 18,
    hasVectorMask,
    maskDisabled: facts.mask?.disabled === true,
    realMaskDisabled: facts.realMask?.disabled === true,
    effects: effectsOn(facts.effects),
  };
}

export function diffLayerTraits(
  name: string,
  before: LayerTraits,
  after: LayerTraits,
  options: { readonly ignoreClipping?: boolean } = {},
): string[] {
  const notes: string[] = [];
  if (before.blendMode !== after.blendMode) {
    notes.push(`“${name}” changed blend mode from ${before.blendMode} to ${after.blendMode}.`);
  }
  if (Math.abs(before.opacity - after.opacity) > 0.01) {
    notes.push(`“${name}” changed opacity from ${Math.round(before.opacity * 100).toString()}% to ${Math.round(after.opacity * 100).toString()}%.`);
  }
  if (Math.abs(before.fillOpacity - after.fillOpacity) > 0.01) {
    notes.push(`“${name}” changed fill opacity from ${Math.round(before.fillOpacity * 100).toString()}% to ${Math.round(after.fillOpacity * 100).toString()}%.`);
  }
  if (before.hidden !== after.hidden) {
    notes.push(`“${name}” changed visibility.`);
  }
  if (before.clipping && !after.clipping && !options.ignoreClipping) {
    notes.push(`“${name}” is no longer clipped.`);
  }
  if (before.hasRasterMask && !after.hasRasterMask) {
    notes.push(`“${name}” lost its raster mask.`);
  }
  if (before.hasRealMask && !after.hasRealMask) {
    notes.push(`“${name}” lost its second mask.`);
  }
  if (before.hasAnyMask && !after.hasAnyMask && !before.hasRasterMask && !before.hasRealMask) {
    notes.push(`“${name}” lost its mask.`);
  }
  if (before.hasVectorMask && !after.hasVectorMask) {
    notes.push(`“${name}” lost its vector mask.`);
  }
  if (before.hasRasterMask && after.hasRasterMask && before.maskDisabled !== after.maskDisabled) {
    notes.push(`“${name}” changed its raster mask state.`);
  }
  if (before.hasRealMask && after.hasRealMask && before.realMaskDisabled !== after.realMaskDisabled) {
    notes.push(`“${name}” changed its second mask state.`);
  }
  const missingEffects = before.effects.filter((effect) => !after.effects.includes(effect));
  if (missingEffects.length) {
    notes.push(`“${name}” lost its ${missingEffects.join(', ')} ${missingEffects.length > 1 ? 'effects' : 'effect'}.`);
  }
  return notes;
}
