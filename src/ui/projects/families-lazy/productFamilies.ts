/**
 * On-device product and colourway family grouping for the project grid.
 *
 * Combines the CLI catalogue pipeline's `productToneGroup` (ADR 0155), structured
 * SKU and word-slug stems (stripping colour, finish, tier/door count and view
 * suffixes), colour-invariant product silhouettes from `productFamilyShapes.ts`,
 * and any explicit per-photo override remembered on `LibraryDocumentRef`.
 * Room scenes stay separate from studio cutouts so lifestyle shots do not enter
 * colourway strips.
 */

import { isProductFamilyOverride } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProductDetails } from '@/lib/library/types';
import { productToneGroup } from '@/lib/marketplace/toneMatch';
import {
  assessFamilyFraming,
  sameProductShape,
  shapeOverlap,
  type FamilyFramingFinding,
  type ScannedProductShape,
} from './productFamilyShapes';

export type ProductFamilyCategory =
  | 'mailbox'
  | 'enclosure'
  | 'locker'
  | 'bench'
  | 'diagram'
  | 'generic'
  | 'other';

export interface ProductNameStem {
  readonly skuCode: string | null;
  readonly seriesKey: string | null;
  readonly label: string;
  readonly category: ProductFamilyCategory;
  readonly genericName: boolean;
}

export interface ProductFamilyGroup {
  readonly id: string;
  /** The id a photo moved here must store: the one its hand-placed photos already do, which can be an older one. */
  readonly storedId: string;
  readonly label: string;
  /** Its shown photos, in the order they are shown. */
  readonly photos: readonly LibraryDocumentRef[];
  /** Every photo of the product in the project, whatever a filter hides. */
  readonly memberIds: readonly string[];
  readonly framingFinding: FamilyFramingFinding | null;
  readonly custom: boolean;
  /** On the project's product list, so it stays a product with one photo. */
  readonly listed: boolean;
}

export interface ProductFamiliesProjection {
  readonly families: readonly ProductFamilyGroup[];
  readonly loose: readonly LibraryDocumentRef[];
  readonly flaggedFamilies: readonly ProductFamilyGroup[];
}

const UNIT_WORDS = new Set([
  'wide', 'door', 'doors', 'tier', 'tiers', 'sided', 'person', 'high', 'inch', 'in', 'ft', 'mm', 'cm', 'pack', 'piece',
]);

const COLOR_FINISH_WORDS = new Set([
  'gray', 'grey', 'gry', 'gy', 'tan', 'tn', 'blue', 'blu', 'bl', 'black', 'blk', 'bk',
  'white', 'wht', 'wt', 'wf', 'green', 'grn', 'silver', 'slv', 'bronze', 'brz',
  'sandstone', 'cherry', 'che', 'maple', 'mpl', 'mahogany', 'mah', 'oak', 'ro', 'ash', 'st',
  'driftwood', 'sw', 'fog', 'red', 'yellow', 'gold', 'beige',
]);

const CLAUSE_BREAK_WORDS = new Set(['for', 'with', 'includes', 'including', 'to', 'option']);

const MOUNT_AND_LEADING_WORDS = new Set([
  'standard', 'std', 'replacement', 'custom', 'maximum', 'height',
  'recessed', 'surface', 'mounted', 'mounte', 'free', 'standing', 'freestanding', 'bolt', 'ground',
  'front', 'rear', 'loading', 'usps', 'private',
  'storage', 'unit', 'ada', 'metal', 'wood', 'alum',
]);

const TRAILING_VIEW_WORDS = new Set([
  'f', 'f1', 'f2', 'f3', 'ff', 'b', 'featured', 'front', 'side', 'back', 'bm', 'fs', 'u', 'u1', 'a', 'be',
]);

const SMALL_TITLE_WORDS = new Set(['and', 'or', 'for', 'of', 'on', 'in', 'to', 'with']);
const ACRONYM_WORDS = /^(?:4b|4c|cbu|ada|usps|ew)$/iu;
const GENERIC_CAMERA_NAME = /^(?:img|dscn?|pxl|photo|photos|image|images|picture|shot|capture|scan|screenshot|untitled|item)[-_0-9\s]*$/iu;
/** Matches `MAX_PRODUCT_FAMILY_CHARS` in libraryRecordGuards so generated family ids are always storable. */
const MAX_PRODUCT_FAMILY_ID_CHARS = 240;

function shortStableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function boundedFamilyId(id: string, maxChars = MAX_PRODUCT_FAMILY_ID_CHARS): string {
  if (id.length <= maxChars) return id;
  const suffix = `-${shortStableHash(id)}`;
  let cut = maxChars - suffix.length;
  // Never split a UTF-16 surrogate pair at the truncation boundary.
  if (cut > 0) {
    const code = id.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  }
  return `${id.slice(0, cut)}${suffix}`;
}

/**
 * The words a file name writes in capitals ("MB", "MB1001"), lower-cased. In a name that is capitals throughout, only
 * short words and codes with a digit count: there "MAILBOX" is a word, not an abbreviation.
 */
function capitalTokens(name: string): ReadonlySet<string> {
  const mixed = /[a-z]/u.test(name);
  return new Set(name.split(/[^A-Za-z0-9]+/u)
    .filter(token => /^(?=.*[A-Z])[A-Z0-9]{2,}$/u.test(token) && (mixed || token.length <= 3 || /\d/u.test(token)))
    .map(token => token.toLowerCase()));
}

const NO_CAPITALS: ReadonlySet<string> = new Set();

function titleCaseTokens(words: readonly string[], capitals: ReadonlySet<string> = NO_CAPITALS): string {
  return words.map((word, index) => {
    if (ACRONYM_WORDS.test(word) || capitals.has(word)) return word.toUpperCase();
    if (index > 0 && SMALL_TITLE_WORDS.has(word)) return word;
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(' ');
}

export function parseProductNameStem(rawTitle: string): ProductNameStem {
  const base = rawTitle.replace(/\.[a-z0-9]{2,8}$/iu, '').trim();
  if (!base || GENERIC_CAMERA_NAME.test(base) || /^\d+$/u.test(base)) {
    return { skuCode: null, seriesKey: null, label: base || 'Product', category: 'generic', genericName: true };
  }

  let core = base;
  const indexMatch = /^(\d{1,3})[-_]+(.+)$/u.exec(core);
  if (indexMatch && indexMatch[2]!.length >= 4) {
    const nextToken = indexMatch[2]!.split(/[-_]+/u)[0]?.toLowerCase() ?? '';
    if (!UNIT_WORDS.has(nextToken)) core = indexMatch[2]!;
  }

  if (/(?:options?\d*|^surface$|^recess$|^freestanding$)$/iu.test(core)) {
    return {
      skuCode: null,
      seriesKey: null,
      label: base,
      category: 'diagram',
      genericName: false,
    };
  }

  const skuMatch = /^(?:(s)[-_])?(?:(\d{2})[-_])?(\d{5})([a-z]{0,3})(?:[-_](?:a|u|be|u\d|\d+))*(?:[-_]+(?:f\d*|ff|featured))?$/iu.exec(core);
  if (skuMatch) {
    const prefix = skuMatch[1] ? 'S-' : '';
    const digits = skuMatch[3]!;
    const series = digits[0]!;
    const widthPair = Number(digits.slice(2, 4));
    const widthGroup = widthPair === 35 || widthPair === 36 ? '36' : digits.slice(2, 4);
    return {
      skuCode: `${prefix}${digits}`,
      seriesKey: `sku-series:${prefix.toLowerCase()}${series}-${widthGroup}`,
      label: `${prefix}${digits}`,
      category: 'locker',
      genericName: false,
    };
  }

  const separated = core
    .replace(/([a-z])([A-Z])/gu, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1-$2')
    .replace(/(single|double|triple|four|five|six|eight)(tier|door)/giu, '$1-$2')
    .replace(/([a-z]{3,})(\d+)(tier|door|wide)(\d*)/giu, '$1-$2-$3')
    .replace(/(\d+)(gry|che|blu|tan|blk|wht)(\d*)/giu, '$1-$2')
    .replace(/([a-z]{3,})(\d+)$/giu, '$1-$2')
    .replace(/mahsstyle/giu, 'mah-s-style')
    .replace(/openaccess/giu, 'open-access')
    .replace(/cellphone/giu, 'cell-phone')
    .replace(/woodlockers/giu, 'wood-lockers')
    .replace(/gearlockers/giu, 'gear-lockers');
  const expanded = separated.toLowerCase();

  const rawTokens = expanded.split(/[^a-z0-9]+/u).filter(Boolean);
  if (rawTokens.some(token => token === 'room' || token === 'corridor' || token === 'hallway' || token === 'club' || token === 'gym')) {
    return {
      skuCode: null,
      seriesKey: null,
      label: base,
      category: 'other',
      genericName: false,
    };
  }
  const hasEnclosure = rawTokens.includes('enclosure') || rawTokens.includes('enclosures');
  const hasCellPhone = rawTokens.includes('cell') && rawTokens.includes('phone');
  const category: ProductFamilyCategory =
    hasEnclosure && !hasCellPhone ? 'enclosure'
    : rawTokens.some(token => token === 'mailbox' || token === 'mailboxes' || token === 'cbu' || token === 'usps' || token === 'spreader') ? 'mailbox'
    : rawTokens.some(token => token === 'bench' || token === 'benches') ? 'bench'
    : rawTokens.some(token => token === 'locker' || token === 'lockers' || token === 'tier' || token === 'open' || token === 'gear') ? 'locker'
    : 'other';

  if (rawTokens.includes('anchor') && rawTokens.includes('mounting') && rawTokens.includes('kit')) {
    return {
      skuCode: null,
      seriesKey: 'stem:expansion-wedge-anchor-kit',
      label: 'Expansion Wedge Anchor Kit',
      category: 'mailbox',
      genericName: false,
    };
  }
  if (rawTokens[0] === '18' && ['single', 'double', 'triple', 'four'].includes(rawTokens[1] ?? '') && rawTokens[2] === 'tier') {
    return {
      skuCode: null,
      seriesKey: 'stem:18-tier-locker',
      label: '18" Tier Lockers',
      category: 'locker',
      genericName: false,
    };
  }

  const cutTokens: string[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i]!;
    const next = rawTokens[i + 1];
    if (CLAUSE_BREAK_WORDS.has(token) && cutTokens.length >= 1) {
      const meaningful = cutTokens.filter(word => !MOUNT_AND_LEADING_WORDS.has(word) && !COLOR_FINISH_WORDS.has(word));
      if (meaningful.length >= 1) break;
    }
    if ((/^\d+$/u.test(token) || ['single', 'double', 'triple', 'four', 'five', 'six', 'eight'].includes(token))
      && next && ['door', 'doors', 'tier', 'tiers', 'wide'].includes(next)) {
      const meaningful = cutTokens.filter(word => !MOUNT_AND_LEADING_WORDS.has(word) && !COLOR_FINISH_WORDS.has(word) && !/^\d+$/u.test(word));
      if (meaningful.length >= 1) break;
      i += 1;
      if (rawTokens[i + 1] === 'high') i += 1;
      if (rawTokens[i + 1] === 'unit') i += 1;
      continue;
    }
    cutTokens.push(token);
  }

  const preserveAluminum = cutTokens[0] === 'aluminum' && (cutTokens[1] === 'mailbox' || cutTokens[1] === 'mailboxes');
  const preserveStandardMetal = rawTokens.includes('std') && rawTokens.includes('metal');

  const filtered: string[] = [];
  for (let i = 0; i < cutTokens.length; i += 1) {
    const token = cutTokens[i]!;
    const next = cutTokens[i + 1];
    if (token === 's' && next === 'style') {
      i += 1;
      continue;
    }
    if (token === 'aluminum' && preserveAluminum && i === 0) {
      filtered.push(token);
      continue;
    }
    if (COLOR_FINISH_WORDS.has(token)) continue;
    if (MOUNT_AND_LEADING_WORDS.has(token)) continue;
    if (TRAILING_VIEW_WORDS.has(token) && i >= cutTokens.length - 2) continue;
    if (/^(?:v\d+|\d+d|g\d+|\d+)$/u.test(token)) continue;
    if (token === 'regular' || token === 'filled' || token === 'types') continue;
    if ((token === 'enclosure' || token === 'enclosures') && hasCellPhone) continue;
    if (token === 'access' && filtered[filtered.length - 1] !== 'open') continue;
    filtered.push(token);
  }

  if (preserveStandardMetal && filtered.length === 0) {
    return { skuCode: null, seriesKey: null, label: base, category: 'locker', genericName: false };
  }

  const normalized = filtered.map(token => {
    if (token === 'benches') return 'bench';
    if (token === 'mailboxes') return 'mailbox';
    if (token === 'lockers') return 'locker';
    if (token === 'doors') return 'door';
    if (token === 'enclosures') return 'enclosure';
    return token;
  });

  if (normalized.length === 0) {
    return { skuCode: null, seriesKey: null, label: base, category, genericName: false };
  }

  const joined = normalized.join('-');
  if (joined === 'cell-phone') normalized.push('locker');
  if (joined === 'open-access') normalized.push('locker');
  if (joined === 'designer') normalized.push('locker');
  if (joined === 'gear' || joined === 'designer-gear-locker') {
    return { skuCode: null, seriesKey: 'stem:gear-locker', label: 'Gear Lockers', category: 'locker', genericName: false };
  }
  if (joined === 'bench') normalized.unshift('locker');
  if (normalized.includes('enclosure') && !hasCellPhone) {
    return { skuCode: null, seriesKey: 'stem:mailbox-enclosure', label: 'Mailbox Enclosure', category: 'enclosure', genericName: false };
  }

  return {
    skuCode: null,
    seriesKey: boundedFamilyId(`stem:${normalized.join('-')}`),
    label: titleCaseTokens(normalized, capitalTokens(separated)),
    category,
    genericName: false,
  };
}

function skuSeriesLabel(stems: readonly ProductNameStem[], fallback: string): string {
  const codes = [...new Set(stems.map(stem => stem.skuCode).filter((code): code is string => Boolean(code)))].sort();
  if (codes.length === 0) return fallback;
  if (codes.length === 1) return `Model ${codes[0]}`;
  return `Models ${codes[0]} – ${codes[codes.length - 1]}`;
}

function cliToneLabel(toneGroup: string, title: string): string {
  const raw = toneGroup.replace(/^(?:sku|folder):/u, '');
  const words = raw.replace(/^\d{1,3}[-_]+/u, '').split(/[-_/]+/u).filter(Boolean);
  return words.length ? titleCaseTokens(words, capitalTokens(title.replace(/\.[a-z0-9]{2,8}$/iu, ''))) : raw;
}

function categoriesCompatible(left: ProductFamilyCategory, right: ProductFamilyCategory): boolean {
  if (left === 'diagram' || right === 'diagram') return false;
  if (left === 'other' || left === 'generic' || right === 'other' || right === 'generic') return true;
  return left === right;
}

/** A shape group's id is one of its photos, which can leave the project; see `movePhotos` in the grid. */
export const SHAPE_FAMILY_PREFIX = 'shape:';

/** Labels stored on explicit members, by group. */
function labelsByFamily(targets: Iterable<{ readonly id: string; readonly label: string }>): Map<string, string[]> {
  const labels = new Map<string, string[]>();
  for (const target of targets) labels.set(target.id, [...(labels.get(target.id) ?? []), target.label]);
  return labels;
}

/** The automatic name as it was written before it kept capitals ("Mb Series"); a moved photo may still store it. */
function titleCasedLabel(label: string): string {
  return label.split(' ').map(word => /^[A-Z0-9]{2,}$/u.test(word) && !ACRONYM_WORDS.test(word) ? word.charAt(0) + word.slice(1).toLowerCase() : word).join(' ');
}

/** Automatic names that change with the group's members: the SKU range and the shape group's number. */
function isDerivedLabel(id: string, label: string): boolean {
  return (id.startsWith('sku-series:') && /^Models? (?:S-)?\d{5}/u.test(label)) || (id.startsWith(SHAPE_FAMILY_PREFIX) && /^Product \d+$/u.test(label));
}

/** The base id a room-scene group shares with the cutouts of the same name. */
const SCENES_SUFFIX = ':scenes';

/**
 * Groups `photos`, the whole project in its stored order, and returns the part of it `shown` holds.
 *
 * A photo a person moved still counts here as evidence for where it came from: automatic groups are formed from every
 * photo first, and moved photos are taken out of them after. Dropping moved photos before grouping would change which
 * of the photos left behind belong together, and so would grouping only what a filter shows.
 *
 * `listed` is the project's saved products: one of those with a single photo is still a product, not an ungrouped photo.
 */
export function groupProductFamilies(
  photos: readonly LibraryDocumentRef[],
  shapes: ReadonlyMap<string, ScannedProductShape> = new Map(),
  shown: readonly LibraryDocumentRef[] = photos,
  listed: readonly Pick<LibraryProductDetails, 'id'>[] = [],
): ProductFamiliesProjection {
  if (photos.length === 0) {
    return { families: [], loose: [], flaggedFamilies: [] };
  }

  const items = photos.map(photo => {
    const stem = parseProductNameStem(photo.title);
    const rawShape = shapes.get(photo.id);
    const decodeFailed = rawShape === 'decode-failed';
    const toneGroup = stem.genericName ? null : productToneGroup(photo.title);
    return {
      photo,
      toneKey: toneGroup ? boundedFamilyId(toneGroup) : null,
      seriesKey: stem.seriesKey ? boundedFamilyId(stem.seriesKey) : null,
      stem,
      shape: decodeFailed ? null : (rawShape ?? null),
      hasMeasuredShape: shapes.has(photo.id) && !decodeFailed,
      decodeFailed,
    };
  });
  type Item = (typeof items)[number];

  const forcedLoose = new Set<string>();
  const forcedFamily = new Map<string, { id: string; label: string }>();
  for (const item of items) {
    const override = item.photo.productFamily;
    if (!isProductFamilyOverride(override)) continue;
    if (override.kind === 'loose') forcedLoose.add(item.photo.id);
    else forcedFamily.set(item.photo.id, { id: override.id, label: override.label });
  }
  const isForced = (item: Item) => forcedLoose.has(item.photo.id) || forcedFamily.has(item.photo.id);

  // Photos whose thumbnails failed to decode stay out of automatic grouping and go to Not grouped.
  const autoPool = items.filter(item => !item.decodeFailed);

  // Count CLI `productToneGroup` occurrences first (ADR 0155).
  const toneCounts = new Map<string, number>();
  for (const item of autoPool) {
    if (item.toneKey) toneCounts.set(item.toneKey, (toneCounts.get(item.toneKey) ?? 0) + 1);
  }

  const forcedTargetIds = new Set([...forcedFamily.values()].map(target => target.id));
  const nameKey = (item: Item): string | null => {
    // A product joined by hand can outlive all but one of its file names, so its id counts as a second photo.
    const { toneKey } = item;
    if (toneKey && ((toneCounts.get(toneKey) ?? 0) >= 2 || forcedTargetIds.has(toneKey))) return toneKey;
    return item.seriesKey;
  };
  const isStudio = (item: Item): boolean => Boolean(item.shape?.plainStudio) || !item.hasMeasuredShape;

  const stemBuckets = new Map<string, Item[]>();
  for (const item of autoPool) {
    const key = nameKey(item);
    if (!key) continue;
    const bucket = stemBuckets.get(key) ?? [];
    bucket.push(item);
    stemBuckets.set(key, bucket);
  }

  interface WorkingFamily {
    id: string;
    label: (members: readonly Item[]) => string;
    category: ProductFamilyCategory;
    members: Item[];
  }

  const familyMap = new Map<string, WorkingFamily>();
  const assigned = new Set<string>();
  const addFamily = (id: string, label: WorkingFamily['label'], members: readonly Item[]) => {
    familyMap.set(id, { id, label, category: members[0]!.stem.category, members: [...members] });
    for (const item of members) assigned.add(item.photo.id);
  };

  for (const [key, bucket] of stemBuckets) {
    const nameLabel = (members: readonly Item[]): string => key.startsWith('sku-series:')
      ? skuSeriesLabel(members.map(item => item.stem), members[0]!.stem.label)
      : key.startsWith('sku:') || key.startsWith('folder:')
        ? cliToneLabel(key, members[0]!.photo.title)
        : members[0]!.stem.label;
    // Studio cutouts and room scenes part only once shapes have been measured; an unmeasured photo counts as a cutout.
    const studio = bucket.filter(isStudio);
    const scenes = bucket.filter(item => !isStudio(item));
    if (studio.length >= 2 || (studio.length === 1 && forcedTargetIds.has(key))) addFamily(key, nameLabel, studio);
    // Scenes keep their own id even while they are the only photos of this name: cutouts imported later take the plain
    // id, and a photo placed among the scenes by hand must not go with them.
    const sceneKey = boundedFamilyId(`${key}${SCENES_SUFFIX}`);
    const besideCutouts = familyMap.has(key);
    if (scenes.length >= 2 || (scenes.length === 1 && studio.length === 0 && (forcedTargetIds.has(sceneKey) || forcedTargetIds.has(key)))) {
      addFamily(sceneKey, members => besideCutouts ? `${nameLabel(members)} (Scenes)` : nameLabel(members), scenes);
    }
  }

  // Attach remaining studio cutouts whose colour-invariant silhouette strongly matches an existing family.
  for (const item of autoPool) {
    if (assigned.has(item.photo.id) || !item.shape?.plainStudio || item.stem.category === 'diagram') continue;
    let best: WorkingFamily | null = null;
    let bestOverlap = 0;
    for (const family of familyMap.values()) {
      if (!categoriesCompatible(item.stem.category, family.category)) continue;
      const peers = family.members.filter(peer => peer.shape?.plainStudio);
      if (peers.length < 2) continue;
      let matches = 0;
      let overlapSum = 0;
      for (const peer of peers) {
        if (sameProductShape(item.shape, peer.shape!, 0.93)) {
          matches += 1;
          overlapSum += shapeOverlap(item.shape, peer.shape!);
        }
      }
      if (matches >= Math.ceil(peers.length * 0.6)) {
        const average = overlapSum / matches;
        if (average > bestOverlap) {
          bestOverlap = average;
          best = family;
        }
      }
    }
    if (best) {
      best.members.push(item);
      assigned.add(item.photo.id);
    }
  }

  // Pure shape grouping among generic camera-named studio photos (e.g. IMG_001, IMG_002).
  const genericStudio = autoPool.filter(item => !assigned.has(item.photo.id) && item.stem.genericName && item.shape?.plainStudio);
  const shapeCliques: Item[][] = [];
  for (const item of genericStudio) {
    let matched: Item[] | undefined;
    for (const clique of shapeCliques) {
      if (clique.every(peer => sameProductShape(item.shape!, peer.shape!, 0.92))) {
        matched = clique;
        break;
      }
    }
    if (matched) matched.push(item);
    else shapeCliques.push([item]);
  }
  shapeCliques.filter(clique => clique.length >= 2).forEach((clique, index) => {
    // Named after a photo; an id a person's move already stored wins over the first photo's.
    const ids = clique.map(item => boundedFamilyId(`${SHAPE_FAMILY_PREFIX}${item.photo.id}`));
    addFamily(ids.find(id => forcedTargetIds.has(id)) ?? ids[0]!, () => `Product ${(index + 1).toString()}`, clique);
  });

  // The automatic groups are settled; now the moved photos leave them.
  const forcedCounts = new Map<string, number>();
  for (const { id } of forcedFamily.values()) forcedCounts.set(id, (forcedCounts.get(id) ?? 0) + 1);
  const joined = new Map<string, string>();
  /** The group a stored id means today. Its automatic group can have taken another id since the move was made. */
  const currentId = (id: string): string => {
    const known = joined.get(id);
    if (known !== undefined) return known;
    let current = id;
    if (!familyMap.has(id)) {
      const found = movedFamilyId(id, familyMap, autoPool);
      // Two products made by hand never become one here; only a photo that would otherwise stand alone joins another.
      const taken = found !== null && (forcedTargetIds.has(found) || [...joined.values()].includes(found));
      if (found !== null && (!taken || forcedCounts.get(id) === 1)) current = found;
    }
    joined.set(id, current);
    return current;
  };
  const targets = new Map([...forcedFamily].map(([photoId, target]) => [photoId, { ...target, id: currentId(target.id) }]));

  // A second id in a joined group would count as a second product, and part its photos again.
  const storedIds = new Map<string, string>();
  for (const [id, current] of joined) if (!storedIds.has(current) && !forcedTargetIds.has(current)) storedIds.set(current, id);

  interface PlacedFamily { id: string; label: string; members: Item[]; autoCount: number }
  const placed = new Map<string, PlacedFamily>();
  const automaticLabels = new Map<string, ReadonlySet<string>>();
  for (const family of familyMap.values()) {
    const members = family.members.filter(item => !isForced(item));
    const label = family.label(members.length > 0 ? members : family.members);
    placed.set(family.id, { id: family.id, label, members, autoCount: members.length });
    automaticLabels.set(family.id, new Set([label, ...family.members.map(member => member.stem.label)].flatMap(name => [name, titleCasedLabel(name)])));
  }

  // A rename is stored as the label on explicit members, so it must also name the photos that join by themselves later.
  // A moved photo stores the automatic name of its day, which is no choice and must not freeze a changing one.
  for (const [id, labels] of labelsByFamily(targets.values())) {
    const family = placed.get(id);
    if (!family) continue;
    const chosen = labels.find(label => !automaticLabels.get(id)!.has(label) && !isDerivedLabel(id, label));
    if (chosen !== undefined) family.label = chosen;
  }

  for (const item of items) {
    const target = targets.get(item.photo.id);
    if (!target) continue;
    const family = placed.get(target.id);
    if (family) family.members.push(item);
    else placed.set(target.id, { id: target.id, label: target.label, members: [item], autoCount: 0 });
  }

  const listedIds = new Set(listed.map(product => product.id));
  const isListed = (family: PlacedFamily) => listedIds.has(family.id) || family.members.some(({ photo }) => listedIds.has(forcedFamily.get(photo.id)?.id ?? ''));
  const familyOf = new Map<string, PlacedFamily>();
  for (const family of placed.values()) {
    // One photo is not a group unless a person listed its product.
    if (family.members.length < 2 && !isListed(family)) continue;
    for (const member of family.members) familyOf.set(member.photo.id, family);
  }

  const shownMembers = new Map<PlacedFamily, LibraryDocumentRef[]>();
  const loose: LibraryDocumentRef[] = [];
  for (const photo of shown) {
    const family = familyOf.get(photo.id);
    if (!family) loose.push(photo);
    else shownMembers.set(family, [...(shownMembers.get(family) ?? []), photo]);
  }
  const shapeOf = new Map(items.map(item => [item.photo.id, item.shape]));
  // In the order their first photos are shown.
  const families = [...shownMembers].map(([family, members]): ProductFamilyGroup => ({
    id: family.id,
    storedId: storedIds.get(family.id) ?? family.id,
    label: family.label,
    photos: members,
    memberIds: family.members.map(member => member.photo.id),
    framingFinding: assessFamilyFraming(members.map(photo => ({ width: photo.width, height: photo.height, shape: shapeOf.get(photo.id) ?? null }))),
    custom: family.autoCount < 2,
    listed: isListed(family),
  }));

  const flaggedFamilies = families.filter(family => family.framingFinding !== null);
  return { families, loose, flaggedFamilies };
}

/** The group that now holds what a stored id named: its cutouts or scenes, its photo, or most of its file names. */
function movedFamilyId(
  id: string,
  families: ReadonlyMap<string, { readonly members: readonly { readonly photo: LibraryDocumentRef; readonly toneKey: string | null; readonly seriesKey: string | null }[] }>,
  pool: readonly { readonly photo: LibraryDocumentRef }[],
): string | null {
  const plain = id.endsWith(SCENES_SUFFIX) ? id.slice(0, -SCENES_SUFFIX.length) : id;
  const counterpart = plain === id ? boundedFamilyId(`${id}${SCENES_SUFFIX}`) : plain;
  if (families.has(counterpart)) return counterpart;
  const anchor = id.startsWith(SHAPE_FAMILY_PREFIX)
    ? pool.find(item => boundedFamilyId(`${SHAPE_FAMILY_PREFIX}${item.photo.id}`) === id)?.photo.id
    : undefined;
  let best: string | null = null;
  let most = 0;
  for (const [familyId, { members }] of families) {
    const count = members.filter(({ photo, toneKey, seriesKey }) => photo.id === anchor || toneKey === plain || seriesKey === plain).length;
    if (count > most) {
      most = count;
      best = familyId;
    }
  }
  return best;
}

/** A new product named after a photo's file name. */
export function customFamilyForPair(anchor: LibraryDocumentRef): { id: string; label: string } {
  const stem = parseProductNameStem(anchor.title);
  const label = (stem.genericName ? anchor.title.replace(/\.[a-z0-9]{2,8}$/iu, '').trim() || 'Product' : stem.label)
    .slice(0, 120)
    .trim() || 'Product';
  // A photo explicitly removed from its auto family ("Not This Product") must start a fresh
  // manual family rather than reusing stem.seriesKey and merging back into the old group.
  const useManualId = anchor.productFamily?.kind === 'loose' || !stem.seriesKey;
  return { id: boundedFamilyId(useManualId ? `manual:${anchor.id}` : stem.seriesKey!), label };
}

/**
 * The product a loose photo starts, or goes back to, when others are dropped on it. Left alone in a product, it still
 * stores that product and its name. The file-name id is used only if it brings in no photo besides these.
 */
export function productForPair(
  anchor: LibraryDocumentRef,
  draggedIds: readonly string[],
  documents: readonly LibraryDocumentRef[],
): { id: string; label: string } {
  if (anchor.productFamily?.kind === 'family') return { id: anchor.productFamily.id, label: anchor.productFamily.label };
  const pair = customFamilyForPair(anchor);
  const ours = new Set([anchor.id, ...draggedIds]);
  const claimsOthers = documents.some(photo => !ours.has(photo.id) && (photo.productFamily?.kind === 'family'
    ? photo.productFamily.id === pair.id
    : !photo.productFamily && parseProductNameStem(photo.title).seriesKey === pair.id));
  if (!claimsOthers) return pair;
  const taken = new Set(documents.flatMap(photo => photo.productFamily?.kind === 'family' ? [photo.productFamily.id] : []));
  return { id: newProductForPhotos([anchor], taken, new Set()).id, label: pair.label };
}

/**
 * A new product for photos a person set apart. Its id must be unused: a photo's own file-name id, or a manual id its
 * old group still carries, would put the photos straight back.
 */
export function newProductForPhotos(
  photos: readonly LibraryDocumentRef[],
  takenIds: ReadonlySet<string>,
  takenLabels: ReadonlySet<string>,
): { id: string; label: string } {
  const anchor = photos[0]!;
  const unused = (base: string, taken: ReadonlySet<string>, join: string) => {
    let value = base;
    for (let count = 2; taken.has(value); count += 1) value = `${base}${join}${count.toString()}`;
    return value;
  };
  return {
    id: unused(boundedFamilyId(`manual:${anchor.id}`, MAX_PRODUCT_FAMILY_ID_CHARS - 8), takenIds, ':'),
    label: unused(customFamilyForPair(anchor).label, takenLabels, ' '),
  };
}
