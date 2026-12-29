/**
 * Two states of one brand kit laid together, part by part, so that a color added here and a name changed there both stay.
 * Where both changed the same part, the one here stays and the other is named: nothing is dropped without a word.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import { BRAND_KIT_LIMITS, brandKitLook, type BrandKitV1 } from './brandKitStore';

export const BRAND_KIT_PARTS = ['name', 'swatches', 'look', 'logo', 'logoDark', 'heading', 'body'] as const;
export type BrandKitPart = (typeof BRAND_KIT_PARTS)[number];

/** `newer`: theirs went on from ours. `older`: ours went on from theirs. `both`: each changed, or nobody knows. */
export type PartRelation = 'same' | 'newer' | 'older' | 'both';

export function brandKitPart(kit: BrandKitV1, part: BrandKitPart): unknown {
  if (part === 'look') return brandKitLook(kit) ?? null;
  if (part === 'heading' || part === 'body') return kit.fonts?.[part] ?? null;
  return kit[part] ?? null;
}

const NAMES: Record<BrandKitPart, string> = {
  name: 'name', swatches: 'colors', look: 'look', logo: 'logo', logoDark: 'logo for dark backgrounds', heading: 'heading font', body: 'text font',
};

const inWords = (part: BrandKitPart, kit: BrandKitV1): string =>
  part === 'name' ? `the name “${kit.name}”` : part === 'look' ? `the look “${kit.lookName ?? ''}”`
    : part === 'heading' || part === 'body' ? `the ${NAMES[part]} ${kit.fonts?.[part] ?? ''}` : `another ${NAMES[part]}`;

export interface MergedBrandKit {
  readonly kit: BrandKitV1;
  /** Parts that changed here, in words. */
  readonly changed: readonly string[];
  /** What the other kit has and this one did not take, in words. */
  readonly left: readonly string[];
  readonly leftParts: readonly BrandKitPart[];
}

export function mergeBrandKits(ours: BrandKitV1, theirs: BrandKitV1, relationOf: (part: BrandKitPart) => PartRelation): MergedBrandKit {
  const changed: string[] = [];
  const left: string[] = [];
  const leftParts: BrandKitPart[] = [];
  const leave = (part: BrandKitPart, words: string) => { left.push(words); leftParts.push(part); };
  const value = {} as Record<BrandKitPart, unknown>;
  for (const part of BRAND_KIT_PARTS) {
    const [mine, other] = [brandKitPart(ours, part), brandKitPart(theirs, part)];
    value[part] = mine;
    if (JSON.stringify(mine) === JSON.stringify(other)) continue;
    const relation = relationOf(part);
    if (relation === 'older' || relation === 'same') continue;
    if (relation === 'newer') value[part] = other;
    else if (part === 'swatches') {
      const all = [...new Set([...ours.swatches, ...theirs.swatches])];
      value.swatches = all.slice(0, BRAND_KIT_LIMITS.maxSwatches);
      const over = all.slice(BRAND_KIT_LIMITS.maxSwatches);
      if (over.length > 0) leave(part, `${countNoun(over.length, 'color')} for which there is no room (${over.join(', ')})`);
      if (all.length === ours.swatches.length) continue;
    } else if (mine === null) value[part] = other;
    else {
      if (other !== null) leave(part, inWords(part, theirs));
      continue;
    }
    changed.push(NAMES[part]);
  }
  if (changed.length === 0) return { kit: ours, changed, left, leftParts };
  const { schema, id, createdAt } = ours;
  const look = value.look as ReturnType<typeof brandKitLook>;
  const fonts = { ...(value.heading ? { heading: value.heading as string } : {}), ...(value.body ? { body: value.body as string } : {}) };
  return {
    kit: {
      schema, id, name: value.name as string, createdAt, updatedAt: Math.max(ours.updatedAt, theirs.updatedAt), swatches: value.swatches as readonly string[],
      ...look,
      ...(value.logo ? { logo: value.logo as BrandKitV1['logo'] & object } : {}), ...(value.logoDark ? { logoDark: value.logoDark as BrandKitV1['logo'] & object } : {}),
      ...(Object.keys(fonts).length > 0 ? { fonts } : {}),
    },
    changed, left, leftParts,
  };
}
