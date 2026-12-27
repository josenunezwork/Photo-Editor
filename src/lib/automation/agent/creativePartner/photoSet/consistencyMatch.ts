/**
 * Everything a set needs to look alike, as one draft: each photo gets the light, tint, background and framing that bring
 * it to what the set shares (or to the one photo chosen as the pattern). Pure numbers in, one intent out. Where most
 * photos show one product, that product's own tones say what the light did; in a set of different products color is read
 * from the backdrop alone, so a red product stays red beside a blue one. A photo of another kind is named, never bent.
 */
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { MeasuredPhotoCorrection } from '@/lib/automation/agent/creativePartner/measuredPhotoCorrection';
import type { AskSetBackgroundFillIntent, AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { SetMatchTrait } from '@/lib/automation/agent/creativePartner/setMatchWords';
import type { SetCropOperation } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import type { ConsistencyMeasurement, ConsistencySettings } from '@/lib/library/projectConsistencyStore';
import { MAX_FIX_PHOTOS } from '@/lib/shell/askSetFixRequest';
import { backdropFinding, consistencyNormals, MIN_SET_PHOTOS, tintDistance, type ConsistencyKind, type ConsistencyNormals, type ConsistencyPhoto } from './consistencyFindings';
import { castFor, exposureFor, framing, hex, shapeFrame } from './consistencyFixes';
import { luma, tintOf } from './consistencyMeasurement';
import { agreedTones, beforeOperations, isSameColor, isTintedAlike, isWhiteAsItIs, productLight, relitTones, tonesInCommon, type Rgb } from './productLight';
import { fitOutline, spotsLike, type OutlineFit } from './productOutline';

/** Side by side these are the smallest differences a person sees; the check's own bands are wider, as it only warns. */
const SEEN_TINT = 0.008, SEEN_LIGHT = 0.012, SEEN_FILL = 0.08, SEEN_PLACE = 0.028, SEEN_SLOPE = 0.07;
/** A paper this close to the set's in tint and light may be the same paper in another light; past it, it is another paper. */
const NEAR_TINT = 0.13, NEAR_LIGHT = 0.16;
/** Outlines this alike are one product seen from one side (or its mirror image). */
const SAME_OUTLINE = 0.06, SURE_TURN = 0.035, TURN_EXPLAINS = 1.4;
/** A smaller turn is not seen, and a larger one is a pose and not a mistake. */
const SEEN_TURN = 1.5, MOST_TURN = 5;
/** So many of a product's spots may be taken for paper in one photo alone: past it a part of the product is missing there. */
const MISSED_SPOTS = 5;

export interface SetMatch {
  readonly refIds: readonly string[];
  readonly intent: AskSetCompiledIntent;
  /** Photos of another kind than the set, or with no safe change, and why. */
  readonly leftOut: readonly { readonly refId: string; readonly kind: ConsistencyKind }[];
  /** Photos past one draft's limit, for a second press. */
  readonly later: number;
}
/** `mixed`: the photos share no plain backdrop, so nothing here says what alike would be. `alike`: nothing to change. */
export type SetMatchAnswer = SetMatch | { readonly none: 'mixed' | 'few' | 'alike'; readonly leftOut: SetMatch['leftOut'] };

/**
 * The backdrop most of the photos nearly have, or else the one closest to all of them: always one that a photo really has,
 * as a middle taken channel by channel can be a color that none of them shows.
 */
function agreedBackdrop(photos: readonly ConsistencyPhoto[]): ConsistencyNormals['backdrop'] {
  const plain = photos.flatMap(({ measurement: { kind, backdrop, uneven } }) => kind === 'plain' && backdrop ? [{ backdrop, uneven: uneven ?? 0 }] : []);
  // Light that falls off over a backdrop leaves no one color to read there, so an even one speaks for the set.
  const even = middle(plain.map(({ uneven }) => uneven)) + 0.05, colors = plain.flatMap(({ backdrop, uneven }) => uneven <= even ? [backdrop] : []);
  const apart = colors.map(color => colors.map(other => Math.abs(luma(...color) - luma(...other)) + tintDistance(tintOf(color), tintOf(other))));
  const alike = apart.map(row => row.filter(gap => gap < 0.025).length), most = Math.max(0, ...alike);
  const rank = (i: number) => (most > 1 ? alike[i]! * 1000 : 0) - apart[i]!.reduce((sum, gap) => sum + gap, 0);
  return colors[colors.reduce((best, _, i) => rank(i) > rank(best) ? i : best, 0)] ?? null;
}

/** The size most of the photos nearly have: a middle that none of them has would leave some as they are and bring the others elsewhere. */
function agreedFill(photos: readonly ConsistencyPhoto[], usual: number): number {
  const fills = photos.flatMap(({ measurement: { kind, framing: own, cropped } }) => kind === 'plain' && own && !cropped ? [own.fill] : []);
  const alike = (fill: number) => fills.filter(other => Math.abs(Math.log(other / fill)) < SEEN_FILL / 2);
  const rank = (fill: number) => alike(fill).length * 10 - Math.abs(Math.log(fill / usual));
  const best = fills.reduce((a, b) => rank(b) > rank(a) ? b : a, usual);
  return alike(best).length > 1 ? middle(alike(best)) : usual;
}

/**
 * The frame that shows this photo's product as large and in the same place as the set's. The whole photo moves in it, with
 * its own shadow and backdrop; where the frame reaches past the photo, that plain backdrop is carried on.
 */
function frameLike({ width, height, framing: own }: ConsistencyMeasurement, { fill, aspect }: ConsistencyNormals, place: { readonly x: number; readonly y: number }): SetCropOperation | null {
  if (!own || !fill) return null;
  const scale = own.fill / fill, shape = aspect ?? width / height;
  let w = width * scale, h = height * scale;
  if (w / h > shape) h = w / shape; else w = h * shape;
  const left = Math.round(own.x * width - place.x * w) || 0, top = Math.round(own.y * height - place.y * h) || 0;
  return { kind: 'crop', leftPixels: left, topPixels: top, rightPixels: width - left - Math.round(w), bottomPixels: height - top - Math.round(h), aspectWidth: 0, aspectHeight: 0 };
}

const middle = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Whether turning explains what sets two outlines apart; a ragged outline fits a little better at some angle as well. */
const turnShown = ({ apart, unturned }: OutlineFit) => unturned >= apart * TURN_EXPLAINS;

/** The photos that show one and the same product, each laid on the one that stands for them. */
interface OneProduct {
  readonly fits: ReadonlyMap<string, OutlineFit>;
  /** Each photo's product as six colors of the same six parts, and the look they are all brought to. */
  readonly tones: ReadonlyMap<string, readonly Rgb[]>;
  readonly wanted: readonly Rgb[];
  readonly turn: number;
  /** Photos where a part that the others show was taken for paper: their paper cannot be lit without that part. */
  readonly unsure: ReadonlySet<string>;
}

function oneProductOf(photos: readonly ConsistencyPhoto[], byPaper: (photo: ConsistencyMeasurement) => readonly CreativeAssignmentOperationValueV1[], pattern: string | null): OneProduct | null {
  const able = photos.filter(({ measurement }) => measurement.product && measurement.backdrop);
  const seeds = pattern === null ? able.filter((_, i) => i % Math.max(1, Math.floor(able.length / 8)) === 0).slice(0, 8) : able.filter(photo => photo.refId === pattern);
  let best: Omit<OneProduct, 'wanted' | 'turn' | 'unsure'> & { readonly group: readonly ConsistencyPhoto[]; readonly untidy: number } | null = null;
  for (const seed of seeds) {
    const fits = new Map(able.flatMap(({ refId, measurement }) => { const fit = fitOutline(measurement.product!, seed.measurement.product!); return fit.apart <= SAME_OUTLINE ? [[refId, fit] as const] : []; }));
    const alike = able.filter(({ refId }) => fits.has(refId)), colors = tonesInCommon(alike.map(({ refId, measurement }) => spotsLike(measurement.product!, fits.get(refId)!)));
    if (!colors) continue;
    const own = colors[alike.indexOf(seed)]!, group = alike.filter(({ measurement }, i) => isSameColor({ tones: colors[i]!, paper: measurement.backdrop! }, { tones: own, paper: seed.measurement.backdrop! }));
    const untidy = group.reduce((sum, { refId }) => sum + fits.get(refId)!.unturned, 0);
    if (group.length > (best?.group.length ?? 0) || group.length === best?.group.length && untidy < best.untidy) best = { untidy, group, fits: new Map(group.map(({ refId }) => [refId, fits.get(refId)!])), tones: new Map(group.map(photo => [photo.refId, colors[alike.indexOf(photo)]!])) };
  }
  if (!best || best.group.length < (pattern === null ? 3 : 2) || best.group.length <= photos.length / 2) return null;
  const { group, fits, tones } = best;
  const wanted = pattern !== null ? tones.get(pattern)! : agreedTones(group.slice(0, 24).map(({ refId, measurement }) => { const own = tones.get(refId)!, change = byPaper(measurement); return change.length ? [own, relitTones(own, change)] : [own]; }));
  const shown = group.map(({ refId, measurement }) => spotsLike(measurement.product!, fits.get(refId)!).map(Boolean)), usual = shown[0]!.map((_, spot) => shown.filter(spots => spots[spot]).length > group.length / 2);
  const unsure = new Set(group.flatMap(({ refId }, i) => usual.filter((shows, spot) => shows && !shown[i]![spot]).length > MISSED_SPOTS ? [refId] : []));
  return { fits, tones, wanted, unsure, turn: pattern === null ? middle([...fits.values()].map(fit => !turnShown(fit) ? 0 : fit.mirrored ? -fit.turn : fit.turn)) : 0 };
}

/**
 * Size and place of a product as its other photos give them: laid on each other, their outlines say how large each shows it.
 * Where the box round one photo's product says otherwise, a scrap of shadow was taken along.
 */
function steadied(photos: readonly ConsistencyPhoto[], { fits }: OneProduct): readonly ConsistencyPhoto[] {
  const shape = ({ width, height }: ConsistencyMeasurement) => width / height, usual = middle(photos.map(photo => shape(photo.measurement)));
  const boxes = new Map(photos.flatMap(({ refId, measurement }) => {
    const { framing: own, product, cropped } = measurement, fit = fits.get(refId);
    if (!own || !product || !fit || cropped || Math.abs(Math.log(shape(measurement) / usual)) > 0.01) return [];
    const way = fit.mirrored ? -1 : 1;
    return [[refId, { fill: own.fill / fit.scale, x: (own.x - product.x) / fit.scale * way, y: (own.y - product.y) / fit.scale }] as const];
  }));
  if (boxes.size < 3) return photos;
  const [fill, x, y] = (['fill', 'x', 'y'] as const).map(key => middle([...boxes.values()].map(box => box[key]))) as [number, number, number];
  return photos.map(photo => {
    const box = boxes.get(photo.refId), fit = fits.get(photo.refId), { product } = photo.measurement;
    if (!box || !fit || !product || Math.abs(Math.log(box.fill / fill)) < SEEN_FILL / 2 && Math.max(Math.abs(box.x - x), Math.abs(box.y - y)) < SEEN_PLACE / 2) return photo;
    return { ...photo, measurement: { ...photo.measurement, framing: { fill: fill * fit.scale, x: product.x + x * fit.scale * (fit.mirrored ? -1 : 1), y: product.y + y * fit.scale } } };
  });
}

const ownTones = (product: NonNullable<ConsistencyMeasurement['product']>) => spotsLike(product, { mirrored: false }).flatMap(rgb => rgb ? [rgb] : []);

interface Change { readonly operations: readonly CreativeAssignmentOperationValueV1[]; readonly fill: AskSetBackgroundFillIntent | null; readonly unable: ConsistencyKind | null }

/** `folder`: a folder at the command line, to be brought to one light. There a backdrop far from the others is that photo's light, and no draft limits how many change. */
export function matchSet(measured: readonly ConsistencyPhoto[], target: ConsistencySettings['target'], wants: ReadonlySet<SetMatchTrait>, words: string, summaryLabel: string, folder = false): SetMatchAnswer {
  const { normals: first, bands } = consistencyNormals(measured, target);
  if (measured.length < (target.kind === 'photo' ? 2 : MIN_SET_PHOTOS)) return { none: 'few', leftOut: [] };
  const backdrop = target.kind === 'set' ? agreedBackdrop(measured) : first.backdrop;
  if (first.backdropKind !== 'plain' || !backdrop) return { none: 'mixed', leftOut: [] };
  const light: ConsistencyNormals = { ...first, backdrop, tint: tintOf(backdrop) };
  /** The light and color change that brings a photo's paper to the set's, where it is the same paper in another light. */
  const byPaper = (photo: ConsistencyMeasurement) => {
    const own = photo.backdrop!, apart = tintDistance(tintOf(own), tintOf(backdrop));
    if (apart <= SEEN_TINT && Math.abs(luma(...own) - luma(...backdrop)) <= SEEN_LIGHT) return [];
    // A tint past the reach of a correction would only be made brighter or darker by one of light alone.
    const cast = castFor(photo, light), only = cast.length || apart > NEAR_TINT ? null : exposureFor(photo, light);
    return only ? [only] : cast;
  };
  const one = oneProductOf(measured.filter(photo => photo.measurement.kind === 'plain'), byPaper, target.kind === 'photo' ? target.refId : null);
  const photos = one ? steadied(measured, one) : measured, { normals: shared } = consistencyNormals(photos, target);
  const fill = target.kind === 'set' && shared.fill !== null ? agreedFill(photos, shared.fill) : shared.fill;
  const normals: ConsistencyNormals = { ...shared, backdrop, tint: light.tint, fill }, others = photos.filter(photo => target.kind !== 'photo' || photo.refId !== target.refId);
  const plain = others.filter(photo => photo.measurement.kind === 'plain');
  const slope = Math.max(SEEN_SLOPE, middle(plain.map(photo => photo.measurement.uneven ?? 0)) + 0.05);
  const newBackdrop: AskSetBackgroundFillIntent = {
    rgb: backdrop.map(Math.round) as [number, number, number], hex: hex(backdrop), label: 'Matching', transparent: false, frameSubject: false, margin: 0.1, shadow: 'keep',
  };
  // A product turned round sits as far to one side of the middle as its other view sits to the other: which side is said by
  // the way it faces, never by where it stands now, as that is what may be wrong.
  const wayOf = (refId: string) => one?.fits.get(refId)?.mirrored ? -1 : 1;
  const asides = plain.flatMap(({ refId, measurement: { framing: own } }) => own && (!one || one.fits.has(refId)) ? [(own.x - 0.5) * wayOf(refId)] : []);
  const usual = middle(asides), strayed = (from: number) => middle(asides.map(x => Math.abs(x - from)));
  // A round vase faces no way: what little sets it aside then is the reading's own error, and the middle fits as well.
  const aside = target.kind === 'photo' ? (normals.center?.x ?? 0.5) - 0.5 : strayed(usual) + 0.006 < strayed(0) ? usual : 0;
  const placeFor = (refId: string) => ({ x: 0.5 + aside * wayOf(refId), y: normals.center?.y ?? 0.5 });
  const misplaced = (refId: string, { framing: own }: ConsistencyMeasurement) => own !== null && normals.fill !== null
    && (Math.abs(Math.log(own.fill / normals.fill)) > SEEN_FILL || Math.max(Math.abs(own.x - placeFor(refId).x), Math.abs(own.y - placeFor(refId).y)) > SEEN_PLACE);
  const reshaped = (photo: ConsistencyMeasurement) => normals.aspect !== null && Math.abs(Math.log(photo.width / photo.height / normals.aspect)) > 0.01;

  const changeFor = (refId: string, photo: ConsistencyMeasurement): Change => {
    const own = photo.backdrop, moves = wants.has('size') && !photo.cropped && (misplaced(refId, photo) || reshaped(photo));
    let operations: readonly CreativeAssignmentOperationValueV1[] = [], paper: { readonly to: Rgb; readonly wholePhoto: boolean } | null = null, replace = photo.kind === 'cutout', unable: ConsistencyKind | null = null;
    if (own && photo.kind === 'plain') {
      const found = backdropFinding(photo, normals, bands, false), sloped = photo.uneven !== null && photo.uneven > slope;
      const differs = tintDistance(tintOf(own), tintOf(backdrop)) > SEEN_TINT || Math.abs(luma(...own) - luma(...backdrop)) > SEEN_LIGHT;
      const near = folder || tintDistance(tintOf(own), tintOf(backdrop)) <= NEAR_TINT && Math.abs(luma(...own) - luma(...backdrop)) <= NEAR_LIGHT;
      const read = one?.fits.has(refId) && wants.has('light') ? productLight({ tones: one.tones.get(refId)!, paper: own }, { tones: one.wanted, paper: backdrop }, byPaper(photo), differs) : null;
      const other = found === 'background' && !near && !(byPaper(photo).length && photo.product && isTintedAlike(ownTones(photo.product), own, backdrop));
      // A photo whose light is out of reach is left whole: its paper alone would make it look right and be wrong.
      if (read?.beyond) return { operations: [], fill: null, unable: found ?? 'flat' };
      if (read) {
        operations = read.operations;
        if (read.paper || sloped) paper = { to: beforeOperations(backdrop, operations), wholePhoto: false };
      } else if (!read && photo.product && photo.smooth && !sloped && isWhiteAsItIs(ownTones(photo.product), byPaper(photo))) paper = { to: backdrop, wholePhoto: false };
      else if (sloped || (other && photo.smooth)) paper = { to: backdrop, wholePhoto: !other };
      else if (other) replace = true;
      else if (differs && wants.has('light')) {
        operations = byPaper(photo);
        if (!operations.length && found) unable = found;
      } else if (differs && wants.has('background')) paper = { to: backdrop, wholePhoto: false };
      if (paper && !paper.wholePhoto && one?.unsure.has(refId)) {
        // Without a sure outline its paper cannot be lit by itself, and the light that suits the product alone would leave that paper tinted.
        if (!operations.length || read?.paper) return { operations: [], fill: null, unable: found ?? 'background' };
        paper = null;
      }
      if (paper && !photo.smooth) { paper = null; replace = true; }
      // A table's edge or a window's light behind the product leaves no sure outline to cut along: such a photo only gets
      // the set's light, or stays as it is and is named. Asked for the background alone, a person looks at the cut itself.
      if (replace && wants.has('light')) {
        replace = false;
        if (!read && !other) operations = byPaper(photo);
        if (!operations.length) return { operations, fill: null, unable: found ?? 'background' };
      } else if (replace) operations = [];
      if ((paper || replace) && !wants.has('background')) { paper = null; replace = false; if (found) unable = found; }
    }
    // The new backdrop is drawn in the set's own color, so nothing may be laid over it afterwards.
    // Cutting a photo out centers it, so that is done to its frame only where the frame is off as well.
    const newFrame = replace && moves ? framing(normals, shapeFrame(normals) ?? {}) : null;
    if (replace) return { operations: [], fill: { ...newBackdrop, ...(newFrame ? { ...newFrame, preserveBackground: false, rgb: newBackdrop.rgb, hex: newBackdrop.hex, label: newBackdrop.label } : {}) }, unable: null };
    const fits = wants.has('size') ? one?.fits.get(refId) : undefined, leaning = fits && one ? fits.turn - (fits.mirrored ? -one.turn : one.turn) : 0;
    const turn = fits && fits.apart <= SURE_TURN && turnShown(fits) && Math.abs(leaning) >= SEEN_TURN && Math.abs(leaning) <= MOST_TURN && photo.framing ? -leaning : 0;
    const moved = moves && photo.framing ? frameLike(photo, normals, placeFor(refId)) : null;
    if (!moved && !paper && !turn) return { operations, fill: null, unable };
    const frame: SetCropOperation = {
      ...moved ?? { kind: 'crop', leftPixels: 0, topPixels: 0, rightPixels: 0, bottomPixels: 0, aspectWidth: 0, aspectHeight: 0 },
      ...(paper || turn ? { redraw: { paper: paper && paper.to.map(Math.round) as [number, number, number], wholePhoto: paper?.wholePhoto ?? false, turnMillidegrees: Math.round(turn * 1000) || 0, aboutX: photo.framing?.x ?? 0.5, aboutY: photo.framing?.y ?? 0.5 } } : {}),
    };
    return { operations: [frame, ...operations], fill: null, unable };
  };

  const most = folder ? photos.length : MAX_FIX_PHOTOS;
  const photoOperations: Record<string, MeasuredPhotoCorrection> = {}, photoFills: Record<string, AskSetBackgroundFillIntent> = {};
  const changed: string[] = [], leftOut: { refId: string; kind: ConsistencyKind }[] = [];
  for (const { refId, sourceKey, measurement } of others) {
    if (measurement.kind === 'scene') { leftOut.push({ refId, kind: 'scene' }); continue; }
    const { operations, fill, unable } = changeFor(refId, measurement);
    if (unable) leftOut.push({ refId, kind: unable });
    else if (wants.has('size') && measurement.cropped && normals.fill !== null) leftOut.push({ refId, kind: 'cropped' });
    if (!operations.length && !fill) continue;
    if (changed.length < most) {
      if (operations.length) photoOperations[refId] = { sourceKey, operations };
      if (fill) photoFills[refId] = fill;
    }
    changed.push(refId);
  }
  if (!changed.length) return { none: 'alike', leftOut };
  return {
    refIds: changed.slice(0, most), later: Math.max(0, changed.length - most), leftOut,
    intent: {
      originalText: words, summaryLabel, scope: 'selection', subjectFilter: 'all', backgroundFill: null, toneMatch: 'none', referenceLook: null,
      directAdjustmentWords: null, engineStepWords: null, photoOperations, photoFills,
    },
  };
}
