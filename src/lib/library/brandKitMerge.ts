/**
 * Puts two changes to one brand kit together. A kit is open in two windows, or was changed on two computers: what each
 * changed since `from` is kept. Where both changed the same thing `to` wins, and `replaced` names it, so that the person
 * can be told and can take the other one. With no common start (`from` null) everything a kit holds counts as its change.
 */
import type { BrandKitV1 } from './brandKitStore';

/** What a person puts into a kit. */
export type BrandKitContent = Pick<BrandKitV1, 'name' | 'swatches' | 'lookName' | 'lookText' | 'logo' | 'logoDark' | 'fonts'>;

export const BRAND_KIT_FIELDS = ['name', 'logo', 'logoDark', 'look', 'swatches', 'heading', 'body'] as const;
export type BrandKitField = typeof BRAND_KIT_FIELDS[number];

export interface BrandKitMerge {
  readonly content: BrandKitContent;
  /** Changed only in `stored`, and in `content` beside the changes of `to`. */
  readonly kept: readonly BrandKitField[];
  /** Changed on both sides, differently: `content` has the one of `to`. */
  readonly replaced: readonly BrandKitField[];
}

/** One field as text, so that two can be compared; empty when the kit has none. */
function fieldText(kit: BrandKitContent | null, field: BrandKitField): string {
  if (!kit) return '';
  switch (field) {
    case 'name': return kit.name.replace(/\s+/g, ' ').trim();
    case 'look': return kit.lookText === undefined ? '' : JSON.stringify([kit.lookName, kit.lookText]);
    case 'swatches': return kit.swatches.join(' ');
    case 'heading':
    case 'body': return kit.fonts?.[field] ?? '';
    default: return kit[field]?.id ?? '';
  }
}

/** `kit` with `field` as `source` has it, also when `source` has none. */
export function withBrandKitField(kit: BrandKitContent, field: BrandKitField, source: BrandKitContent): BrandKitContent {
  switch (field) {
    case 'look': return { ...kit, lookName: source.lookName, lookText: source.lookText };
    case 'heading':
    case 'body': return { ...kit, fonts: { ...kit.fonts, [field]: source.fonts?.[field] } };
    default: return { ...kit, [field]: source[field] };
  }
}

/** Colors one by one: those either side added are in, those either side took out are gone, and a new order stays. */
function mergeSwatches(from: readonly string[], to: readonly string[], stored: readonly string[], max: number) {
  const inAll = (color: string) => from.includes(color) && to.includes(color) && stored.includes(color);
  const orderOf = (list: readonly string[]) => list.filter(inAll).join(' ');
  const [before, mine, theirs] = [orderOf(from), orderOf(to), orderOf(stored)];
  // The list that was put in a new order leads; the colors only the other one has go in behind their neighbor.
  const [lead, other] = mine === before && theirs !== before ? [stored, to] : [to, stored];
  const merged = lead.filter(color => other.includes(color) || !from.includes(color));
  other.forEach((color, index) => {
    if (merged.includes(color) || from.includes(color)) return;
    const neighbor = other.slice(0, index).filter(entry => merged.includes(entry)).at(-1);
    merged.splice(neighbor === undefined ? merged.length : merged.indexOf(neighbor) + 1, 0, color);
  });
  // More than a kit holds: the last ones only `stored` added make room.
  const surplus = merged.length > max ? merged.filter(color => !to.includes(color)).slice(max - merged.length) : [];
  return {
    swatches: merged.filter(color => !surplus.includes(color)),
    replaced: surplus.length > 0 || (mine !== before && theirs !== before && mine !== theirs),
  };
}

export function mergeBrandKit(from: BrandKitContent | null, to: BrandKitContent, stored: BrandKitContent, maxSwatches: number): BrandKitMerge {
  let content = to;
  const kept: BrandKitField[] = [];
  const replaced: BrandKitField[] = [];
  for (const field of BRAND_KIT_FIELDS) {
    const [before, mine, theirs] = [from, to, stored].map(kit => fieldText(kit, field));
    if (theirs === before || theirs === mine) continue;
    if (mine === before) {
      content = withBrandKitField(content, field, stored);
      kept.push(field);
    } else if (field === 'swatches') {
      const merged = mergeSwatches(from?.swatches ?? [], to.swatches, stored.swatches, maxSwatches);
      content = { ...content, swatches: merged.swatches };
      if (merged.replaced) replaced.push(field);
      else if (merged.swatches.join(' ') !== mine) kept.push(field);
    } else replaced.push(field);
  }
  return { content, kept, replaced };
}
