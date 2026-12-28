/**
 * What a set of photos has in common, and which photos differ. Pure numbers in, plain groups out. A trait the set
 * does not agree on has no normal, so nothing is called wrong for it; the bands are wide enough that a clean set of
 * different products raises nothing (consistencyFindings.test.ts draws such sets).
 */
import type { ConsistencyMeasurement, ConsistencySettings, ConsistencyTint } from '@/lib/library/projectConsistencyStore';
import { luma, tintOf } from './consistencyMeasurement';

export const CONSISTENCY_KINDS = [
  'darker', 'brighter', 'flat', 'warm', 'cool', 'green', 'pink', 'background', 'uneven', 'scene', 'cutout',
  'small', 'large', 'off-center', 'cropped', 'shape', 'low-pixels', 'soft',
] as const;
export type ConsistencyKind = (typeof CONSISTENCY_KINDS)[number];

/** `sourceKey` names the photo version the measurement was taken from. */
export interface ConsistencyPhoto { readonly refId: string; readonly sourceKey: string; readonly measurement: ConsistencyMeasurement }

export interface ConsistencyNormals {
  /** Null wherever the set is mixed. */
  readonly backdropKind: 'plain' | 'cutout' | 'scene' | null;
  readonly backdrop: readonly [number, number, number] | null;
  /** Near-brightest tone in a set on plain backdrops, mean brightness in a set of scenes. */
  readonly light: number | null;
  readonly tint: ConsistencyTint | null;
  readonly fill: number | null;
  readonly center: { readonly x: number; readonly y: number } | null;
  readonly aspect: number | null;
  /** The most common pixel size among photos of the normal shape. */
  readonly size: { readonly width: number; readonly height: number } | null;
  readonly longEdge: number;
}

export interface ConsistencyGroup {
  readonly kind: ConsistencyKind;
  readonly refIds: readonly string[];
  /** Photos of this kind the person said are fine; they count as matching. */
  readonly leftAlone: readonly string[];
}

export interface ConsistencyReport {
  readonly checked: number;
  readonly matching: number;
  /** Whole percent, floored so 100 means every photo; null with nothing to compare. */
  readonly score: number | null;
  readonly normals: ConsistencyNormals;
  readonly groups: readonly ConsistencyGroup[];
}

/** Fewer photos than this have no "rest of the set" to differ from. */
export const MIN_SET_PHOTOS = 4;
const AGREES = 0.6;
const LIGHT_BAND = 0.06;
const SCENE_LIGHT_BAND = 0.15;
const TINT_BAND = 0.045;
const SCENE_TINT_BAND = 0.08;
/** Past this a backdrop is a different color, not the same backdrop under different light. */
const OTHER_COLOR = 0.16;
const BACKDROP_BAND = 0.055;
/** Lightest to darkest part of one backdrop, past which a shadow or falloff shows at a glance. */
const UNEVEN = 0.16;
const FILL_BAND = 0.14;
/** A product this close to the edges is tight in any set that gives its products more room. */
const TIGHT_FILL = 0.92;
const CENTER_BAND = 0.08;
const ASPECT_BAND = 0.03;

const luminance = (rgb: readonly [number, number, number]) => luma(...rgb);
export function tintDistance(a: ConsistencyTint, b: ConsistencyTint): number { return Math.hypot(a.warm - b.warm, a.green - b.green); }

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}
/** Median and spread, with the spread's reach capped: a loosely matched set widens the band, never removes it. */
function band(values: readonly number[], base: number, cap: number): { center: number; reach: number } | null {
  if (values.length < MIN_SET_PHOTOS) return null;
  const center = median(values);
  const spread = median(values.map(value => Math.abs(value - center))) * 1.4826;
  const reach = Math.min(cap, Math.max(base, spread * 3));
  return values.filter(value => Math.abs(value - center) <= reach).length >= values.length * AGREES ? { center, reach } : null;
}
const channelMedian = (values: readonly (readonly [number, number, number])[]) =>
  [0, 1, 2].map(channel => median(values.map(value => value[channel]!))) as [number, number, number];

function sharedKind(photos: readonly ConsistencyMeasurement[]): ConsistencyNormals['backdropKind'] {
  for (const kind of ['plain', 'scene', 'cutout'] as const) {
    if (photos.filter(photo => photo.kind === kind).length >= photos.length * AGREES) return kind;
  }
  return null;
}

/** The photo's own brightness under the measure its set uses. */
export function photoLight(photo: ConsistencyMeasurement): number {
  return photo.kind === 'plain' ? photo.highlight : photo.mean;
}

function sharedBackdrop(photos: readonly ConsistencyMeasurement[]): [number, number, number] | null {
  const colors = photos.flatMap(photo => photo.backdrop ? [photo.backdrop] : []);
  if (colors.length < MIN_SET_PHOTOS) return null;
  const center = channelMedian(colors), tint = tintOf(center), level = luminance(center);
  const agreeing = colors.filter(color => tintDistance(tintOf(color), tint) <= OTHER_COLOR / 2 && Math.abs(luminance(color) - level) <= 0.12);
  return agreeing.length >= colors.length * AGREES ? channelMedian(agreeing) : null;
}

function sharedShape(photos: readonly ConsistencyMeasurement[]): { aspect: number; size: { width: number; height: number } } | null {
  const logs = photos.map(photo => Math.log(photo.width / photo.height));
  let best: readonly number[] = [];
  for (const candidate of new Set(logs.map(value => Math.round(value * 100) / 100))) {
    const near = logs.flatMap((value, index) => Math.abs(value - candidate) <= ASPECT_BAND ? [index] : []);
    if (near.length > best.length) best = near;
  }
  if (photos.length < MIN_SET_PHOTOS || best.length < photos.length * AGREES) return null;
  const sizes = new Map<string, number>();
  for (const index of best) { const key = `${photos[index]!.width}:${photos[index]!.height}`; sizes.set(key, (sizes.get(key) ?? 0) + 1); }
  const [width, height] = [...sizes].reduce((a, b) => b[1] > a[1] ? b : a)[0].split(':').map(Number) as [number, number];
  return { aspect: Math.exp(median(best.map(index => logs[index]!))), size: { width, height } };
}

export interface ConsistencyBands { light: number; tint: number; fill: number; center: number; range: { center: number; reach: number } | null; sharp: number | null; crops: boolean }

function measureSet(photos: readonly ConsistencyMeasurement[]): { normals: ConsistencyNormals; bands: ConsistencyBands } {
  const backdropKind = photos.length >= MIN_SET_PHOTOS ? sharedKind(photos) : null;
  const scenes = backdropKind === 'scene';
  const own = photos.filter(photo => photo.kind === backdropKind);
  const backdrop = backdropKind === 'plain' ? sharedBackdrop(own) : null;
  const light = band((backdropKind === 'plain' && !backdrop ? [] : own).map(photoLight), scenes ? SCENE_LIGHT_BAND : LIGHT_BAND, scenes ? 0.25 : 0.1);
  const neutrals = scenes ? own.flatMap(photo => photo.neutral ? [photo.neutral] : []) : [];
  const warm = band(neutrals.map(tint => tint.warm), SCENE_TINT_BAND, 0.13), green = band(neutrals.map(tint => tint.green), SCENE_TINT_BAND, 0.13);
  const framed = photos.flatMap(photo => photo.framing && !photo.cropped ? [photo.framing] : []);
  const fill = band(framed.map(framing => framing.fill), FILL_BAND, 0.24);
  const x = band(framed.map(framing => framing.x), CENTER_BAND, 0.12), y = band(framed.map(framing => framing.y), CENTER_BAND, 0.14);
  const shape = sharedShape(photos);
  const sharp = photos.flatMap(photo => photo.sharpness === null ? [] : [photo.sharpness]);
  return {
    normals: {
      backdropKind, backdrop, light: light?.center ?? null,
      tint: backdrop ? tintOf(backdrop) : warm && green ? { warm: warm.center, green: green.center } : null,
      fill: fill?.center ?? null, center: x && y ? { x: x.center, y: y.center } : null,
      aspect: shape?.aspect ?? null, size: shape?.size ?? null,
      longEdge: photos.length >= MIN_SET_PHOTOS ? median(photos.map(photo => Math.max(photo.width, photo.height))) : 0,
    },
    bands: {
      light: light?.reach ?? LIGHT_BAND, tint: scenes ? Math.max(warm?.reach ?? 0, green?.reach ?? 0) || SCENE_TINT_BAND : TINT_BAND,
      fill: fill?.reach ?? FILL_BAND, center: Math.max(x?.reach ?? 0, y?.reach ?? 0) || CENTER_BAND,
      range: band(photos.filter(photo => photo.kind !== 'cutout').map(photo => photo.highlight - photo.shadow), 0.22, 0.4),
      sharp: sharp.length >= MIN_SET_PHOTOS ? median(sharp) : null,
      crops: photos.filter(photo => photo.cropped).length > photos.length * (1 - AGREES),
    },
  };
}

/** The chosen photo's own values stand in for the set's; what it cannot show (no plain backdrop, say) stays unset. */
function photoNormals(photo: ConsistencyMeasurement): ConsistencyNormals {
  const framing = photo.cropped ? null : photo.framing;
  return {
    backdropKind: photo.kind, backdrop: photo.backdrop, light: photo.kind === 'cutout' ? null : photoLight(photo),
    tint: photo.backdrop ? tintOf(photo.backdrop) : photo.neutral,
    fill: framing?.fill ?? null, center: framing && { x: framing.x, y: framing.y },
    aspect: photo.width / photo.height, size: { width: photo.width, height: photo.height }, longEdge: Math.max(photo.width, photo.height),
  };
}

export function hexRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

export function consistencyNormals(photos: readonly ConsistencyPhoto[], target: ConsistencySettings['target']): { normals: ConsistencyNormals; bands: ConsistencyBands } {
  const set = measureSet(photos.map(photo => photo.measurement));
  if (target.kind === 'photo') {
    const reference = photos.find(photo => photo.refId === target.refId)?.measurement;
    if (reference) {
      const scene = reference.kind === 'scene';
      return { normals: photoNormals(reference), bands: {
        ...set.bands, light: scene ? SCENE_LIGHT_BAND : LIGHT_BAND, tint: scene ? SCENE_TINT_BAND : TINT_BAND, fill: FILL_BAND, center: CENTER_BAND,
      } };
    }
  }
  if (target.kind === 'color') {
    const backdrop = hexRgb(target.hex);
    // The chosen color is the backdrop's alone: it says nothing about how bright or tinted the products should be.
    return { normals: { ...set.normals, backdropKind: 'plain', backdrop, tint: tintOf(backdrop) }, bands: set.bands };
  }
  return set;
}

const tintKind = (from: ConsistencyTint, to: ConsistencyTint): ConsistencyKind => {
  const warm = from.warm - to.warm, green = from.green - to.green;
  return Math.abs(warm) >= Math.abs(green) ? warm > 0 ? 'warm' : 'cool' : green > 0 ? 'green' : 'pink';
};

/** One cause for how a photo's backdrop differs: its light, a cast over the whole photo, or the backdrop itself. */
export function backdropFinding(photo: ConsistencyMeasurement, normals: ConsistencyNormals, bands: ConsistencyBands, chosenColor: boolean): ConsistencyKind | null {
  const { backdrop } = photo, target = normals.backdrop;
  if (!backdrop || !target) return null;
  const tint = tintOf(backdrop), wanted = tintOf(target), level = luminance(backdrop), wantedLevel = luminance(target);
  if (chosenColor) {
    return tintDistance(tint, wanted) > TINT_BAND || Math.abs(level - wantedLevel) > BACKDROP_BAND ? 'background' : null;
  }
  const off = tintDistance(tint, wanted);
  if (level < wantedLevel - 0.5) return 'background';
  if (off > bands.tint) {
    // Light that tints the backdrop tints the product's own grays the same way; a colored backdrop leaves them alone.
    if (off > OTHER_COLOR && (!photo.neutral || tintDistance(photo.neutral, tint) > off * 0.4)) return 'background';
    return !photo.neutral || tintDistance(photo.neutral, wanted) > off * 0.5 ? tintKind(tint, wanted) : 'background';
  }
  if (photo.uneven !== null && photo.uneven > UNEVEN) return 'uneven';
  if (Math.abs(level - wantedLevel) <= Math.max(BACKDROP_BAND, bands.light)) return null;
  // Something in the photo is as bright as the set's backdrop, so the light is right and the backdrop is grayer.
  if (level < wantedLevel && photo.highlight >= wantedLevel - 0.02) return 'background';
  return level < wantedLevel ? 'darker' : 'brighter';
}

const SHADED_FRAME = 0.2;

function photoFindings(photo: ConsistencyMeasurement, normals: ConsistencyNormals, bands: ConsistencyBands, chosenColor: boolean): ConsistencyKind[] {
  const found: ConsistencyKind[] = [];
  if (normals.backdropKind && photo.kind !== normals.backdropKind) {
    if (photo.kind === 'cutout') found.push('cutout');
    // A cut-out in a set of cut-outs is what differs from a plain photo there: the plain one still has a background.
    else found.push(photo.kind === 'scene' ? 'scene' : 'background');
  } else if (photo.kind === 'plain') {
    const finding = backdropFinding(photo, normals, bands, chosenColor);
    if (finding) found.push(finding);
  } else if (photo.kind === 'scene') {
    if (normals.light !== null && Math.abs(photo.mean - normals.light) > bands.light) found.push(photo.mean < normals.light ? 'darker' : 'brighter');
    if (normals.tint && photo.neutral && tintDistance(photo.neutral, normals.tint) > bands.tint) found.push(tintKind(photo.neutral, normals.tint));
  }
  const relit = found.some(kind => kind === 'darker' || kind === 'brighter' || kind === 'background' || kind === 'scene' || kind === 'cutout');
  if (!relit && normals.light !== null && photo.kind !== 'cutout' && bands.range && photo.highlight - photo.shadow < bands.range.center - bands.range.reach) found.push('flat');

  // Where the light falls off this far, a shadow or a patch of sun at the frame reads the same as a product that is cut off.
  if (photo.cropped) { if (!bands.crops && !(photo.uneven !== null && photo.uneven > SHADED_FRAME)) found.push('cropped'); }
  else if (photo.framing) {
    const over = normals.fill === null ? 0 : photo.framing.fill - normals.fill;
    if (Math.abs(over) > bands.fill || (photo.framing.fill >= TIGHT_FILL && over > 0.08)) found.push(over < 0 ? 'small' : 'large');
    else if (normals.center && Math.max(Math.abs(photo.framing.x - normals.center.x), Math.abs(photo.framing.y - normals.center.y)) > bands.center) found.push('off-center');
  }
  if (normals.aspect !== null && Math.abs(Math.log(photo.width / photo.height / normals.aspect)) > ASPECT_BAND) found.push('shape');
  if (Math.max(photo.width, photo.height) < normals.longEdge * 0.5) found.push('low-pixels');
  if (photo.sharpness !== null && bands.sharp !== null && photo.sharpness < Math.min(0.36, bands.sharp * 0.6)) found.push('soft');
  return found;
}

export function consistencyReport(photos: readonly ConsistencyPhoto[], settings: ConsistencySettings): ConsistencyReport {
  const { normals, bands } = consistencyNormals(photos.filter(({ measurement }) => !measurement.text), settings.target);
  const chosenColor = settings.target.kind === 'color';
  const comparable = photos.length >= MIN_SET_PHOTOS || (settings.target.kind !== 'set' && photos.length > 1);
  const open = new Map<ConsistencyKind, string[]>(), alone = new Map<ConsistencyKind, string[]>();
  let matching = 0;
  for (const { refId, measurement } of comparable ? photos : []) {
    let matches = true;
    if (!measurement.text && (settings.target.kind !== 'photo' || settings.target.refId !== refId)) for (const kind of photoFindings(measurement, normals, bands, chosenColor)) {
      const fine = settings.leftAlone.get(kind)?.has(refId) ?? false;
      const into = fine ? alone : open;
      into.set(kind, [...into.get(kind) ?? [], refId]);
      if (!fine) matches = false;
    }
    if (matches) matching++;
  }
  return {
    checked: photos.length, matching: comparable ? matching : photos.length,
    score: comparable ? Math.floor(matching / photos.length * 100) : null,
    normals,
    groups: CONSISTENCY_KINDS.flatMap(kind => open.has(kind) || alone.has(kind)
      ? [{ kind, refIds: open.get(kind) ?? [], leftAlone: alone.get(kind) ?? [] }] : [])
      .sort((a, b) => b.refIds.length - a.refIds.length),
  };
}
