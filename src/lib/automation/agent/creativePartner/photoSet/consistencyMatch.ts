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
import { agreedTones, beforeOperations, isSameColor, labOf, productLight, relitTones, tintIsLight, tonesInCommon, type Rgb } from './productLight';
import { burnsOut, holdLight, isCutOff, isDarkPhoto } from './paleParts';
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
/** So many products must show tinted light, and none a colored paper, before it is believed of one that shows nothing. */
const CHANGING_LIGHT = 2;

/**
 * Why a photo, or part of it, was not matched: a finding from the check; `product-color`: its product kept a tint that may be light;
 * `pale`: more light would turn its light parts plain white, so it stays darker than the others; `text`: a page of text and no photo.
 */
export type LeftOutKind = ConsistencyKind | 'product-color' | 'pale' | 'text';

export interface SetMatch {
  readonly refIds: readonly string[];
  readonly intent: AskSetCompiledIntent;
  /** Photos of another kind than the set, or with no safe change, and why. */
  readonly leftOut: readonly { readonly refId: string; readonly kind: LeftOutKind }[];
  /** Photos past one draft's limit, for a second press. */
  readonly later: number;
}
/** `mixed`: the photos share no plain backdrop, so nothing here says what alike would be. `alike`: nothing to change. */
export type SetMatchAnswer = SetMatch | { readonly none: 'mixed' | 'few' | 'alike'; readonly leftOut: SetMatch['leftOut'] };

/** Paper with less tint than this is called white or gray. Green shows twice as soon as warmth does. */
const NEUTRAL = 0.036, SAME_PAPER = 0.03;
/** Two papers as near to the middle as this are both the middle, and the lighter one is taken. */
const TIE = 0.05;
const WHITE_PAPER: Rgb = [235, 235, 235];
const tintSeen = (rgb: Rgb) => { const { warm, green } = tintOf(rgb); return Math.hypot(warm, green * 2); };

/**
 * `own` with its tint gone as far toward `goal`'s as that takes tint away: light is only ever made neutral, so a product on
 * gray paper keeps its color whatever paper the set gets. As light as `goal`.
 */
function towardNeutral(own: Rgb, goal: Rgb): Rgb {
  const same = own.map(channel => channel * luma(...goal) / Math.max(0.01, luma(...own))) as unknown as Rgb;
  let best = same;
  for (let share = 0.05; share <= 1.001; share += 0.05) {
    const next = same.map((channel, c) => channel + (goal[c]! - channel) * share) as unknown as Rgb;
    if (tintSeen(next) >= tintSeen(best)) break;
    best = next;
  }
  return best;
}

/**
 * The backdrop of the kind most photos share, neutral or one color: always one that a photo really has, as a middle taken
 * channel by channel can be a color that none of them shows. Of that kind it is the one most photos nearly have, or else
 * the one closest to all of them, and the lightest where that says nothing.
 */
function agreedBackdrop(photos: readonly ConsistencyPhoto[]): ConsistencyNormals['backdrop'] {
  const plain = photos.flatMap(({ measurement: { kind, backdrop, uneven, glint } }) => kind === 'plain' && backdrop ? [{ backdrop, uneven: uneven ?? 0, glint }] : []);
  const neutral = plain.filter(({ backdrop }) => tintSeen(backdrop) <= NEUTRAL);
  const isTintedLight = ({ glint, backdrop }: typeof plain[number]) => glint !== null && tintIsLight(glint, backdrop, WHITE_PAPER) === true;
  // Two white papers can stand in much the same warm light: only where half the photos share such a tint is it their paper's own.
  const largest = plain.map(({ backdrop }) => plain.filter(other => tintDistance(tintOf(backdrop), tintOf(other.backdrop)) <= SAME_PAPER))
    .filter(group => group.length >= plain.length / 2 || group.filter(isTintedLight).length < group.length / 2).reduce((best, group) => group.length > best.length ? group : best, []);
  // One white paper among tinted lights is the paper all of them stand on, where the lights tint it one way as much as the other.
  const tints = plain.map(({ backdrop }) => tintOf(backdrop)), isWhiteAmongLights = plain.filter(isTintedLight).length >= CHANGING_LIGHT && Math.hypot(middle(tints.map(({ warm }) => warm)), middle(tints.map(({ green }) => green)) * 2) <= NEUTRAL;
  const enough = isWhiteAmongLights ? 1 : 2;
  const kind = Math.max(neutral.length, largest.length) < 2 && neutral.length < enough ? plain : neutral.length >= largest.length || largest.length < 2 ? neutral : largest;
  // Light that falls off over a backdrop leaves no one color to read there, so an even one speaks for the set.
  const even = middle(kind.map(({ uneven }) => uneven)) + 0.05, evenOnes = (of: typeof plain) => of.flatMap(({ backdrop, uneven }) => uneven <= even ? [backdrop] : []), colors = evenOnes(kind);
  // How light the set's paper is, white paper in tinted light says as well.
  const levels = kind === neutral ? evenOnes(plain.filter(photo => neutral.includes(photo) || isTintedLight(photo))) : colors;
  const gap = (one: Rgb, other: Rgb) => Math.abs(luma(...one) - luma(...other)) + tintDistance(tintOf(one), tintOf(other));
  const each = colors.map(color => ({
    color, alike: colors.filter(other => gap(color, other) < 0.025).length,
    far: levels.reduce((sum, other) => sum + Math.abs(luma(...color) - luma(...other)), 0) + colors.reduce((sum, other) => sum + tintDistance(tintOf(color), tintOf(other)), 0),
  }));
  const most = Math.max(0, ...each.map(({ alike }) => alike)), leading = each.filter(({ alike }) => most < 2 || alike === most), least = Math.min(...leading.map(({ far }) => far));
  return leading.filter(({ far }) => far <= least + TIE).reduce<typeof each[number] | null>((best, one) => best && luma(...best.color) >= luma(...one.color) ? best : one, null)?.color ?? null;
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

interface Change {
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly fill: AskSetBackgroundFillIntent | null;
  readonly unable: LeftOutKind | null;
  readonly keptColor?: boolean;
}

/** `folder`: a folder at the command line, to be brought to one light. There a backdrop far from the others is that photo's light, and no draft limits how many change. */
export function matchSet(given: readonly ConsistencyPhoto[], target: ConsistencySettings['target'], wants: ReadonlySet<SetMatchTrait>, words: string, summaryLabel: string, folder = false): SetMatchAnswer {
  const measured = given.filter(({ measurement }) => !measurement.text), pages = given.filter(({ measurement }) => measurement.text).map(({ refId }) => ({ refId, kind: 'text' as const }));
  const { normals: first, bands } = consistencyNormals(measured, target);
  if (measured.length < (target.kind === 'photo' ? 2 : MIN_SET_PHOTOS)) return { none: 'few', leftOut: pages };
  const backdrop = target.kind === 'set' ? agreedBackdrop(measured) : first.backdrop;
  if (first.backdropKind !== 'plain' || !backdrop) return { none: 'mixed', leftOut: pages };
  const light: ConsistencyNormals = { ...first, backdrop, tint: tintOf(backdrop) };
  /** The light and color change that brings a photo's paper to the set's, or to `to`, where it is the same paper in another light. */
  const byPaper = (photo: ConsistencyMeasurement, to: Rgb = backdrop) => {
    const own = photo.backdrop!, apart = tintDistance(tintOf(own), tintOf(to)), goal = to === backdrop ? light : { ...light, backdrop: to, tint: tintOf(to) };
    if (apart <= SEEN_TINT && Math.abs(luma(...own) - luma(...to)) <= SEEN_LIGHT) return [];
    // A tint past the reach of a correction would only be made brighter or darker by one of light alone.
    const cast = castFor(photo, goal), only = cast.length || apart > NEAR_TINT ? null : exposureFor(photo, goal);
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

  const tintLeft = (own: Rgb) => { const to = towardNeutral(own, backdrop); return { to, tinted: tintDistance(tintOf(own), tintOf(to)) > SEEN_TINT * 2 }; };
  const shown = photos.flatMap(({ measurement: { kind, backdrop: own, glint } }) => {
    if (kind !== 'plain' || !own || !glint) return [];
    const { to, tinted } = tintLeft(own);
    return tinted ? [tintIsLight(glint, own, to)] : [];
  });
  const tintedLights = shown.filter(says => says === true).length, coloredPapers = shown.filter(says => says === false).length;
  const isLightChanging = tintedLights >= CHANGING_LIGHT && coloredPapers === 0;
  /**
   * The light a photo with a product of its own stood in, read from its paper: only what lies on the product as well. A paper
   * that no light brings to the set's color is another paper, and says nothing about how light the photo is either. Where
   * the product does not say it keeps its color, unless the set was plainly shot in changing light: a wrong color would be sold.
   */
  const lightOf = (photo: ConsistencyMeasurement, near: boolean) => {
    const { to, tinted } = tintLeft(photo.backdrop!), says = tinted && photo.glint ? tintIsLight(photo.glint, photo.backdrop!, to) : null;
    const another = !folder && tintDistance(tintOf(to), tintOf(backdrop)) > SAME_PAPER;
    const isLight = tinted ? says ?? (folder || !another && near && isLightChanging) : near && !another && coloredPapers <= tintedLights;
    if (isLight) return { operations: byPaper(photo, to), withheld: false };
    // Light was withheld only because the product's own color could not tell tinted light from colored paper.
    const withheld = target.kind !== 'color' && tinted && says === null && coloredPapers === 0 && byPaper(photo, to).length > 0;
    return { operations: [], withheld };
  };

  const twinsCutOff = one !== null && photos.some(({ refId, measurement }) => one.fits.has(refId) && isCutOff(measurement));
  const changeFor = (refId: string, photo: ConsistencyMeasurement): Change => {
    const own = photo.backdrop, moves = wants.has('size') && !photo.cropped && (misplaced(refId, photo) || reshaped(photo));
    let operations: readonly CreativeAssignmentOperationValueV1[] = [], paper: Rgb | null = null, replace = photo.kind === 'cutout', unable: LeftOutKind | null = null, withheld = false, short = false, nearEnough = false;
    if (own && photo.kind === 'plain') {
      const found = backdropFinding(photo, normals, bands, false), sloped = photo.uneven !== null && photo.uneven > slope;
      const differsBy = (rgb: Rgb, seen = SEEN_TINT) => tintDistance(tintOf(rgb), tintOf(backdrop)) > seen || Math.abs(luma(...rgb) - luma(...backdrop)) > SEEN_LIGHT, differs = differsBy(own);
      const read = one?.fits.has(refId) && wants.has('light') ? productLight({ tones: one.tones.get(refId)!, paper: own }, { tones: one.wanted, paper: backdrop }, byPaper(photo), differs) : null;
      // A photo whose light is out of reach is left whole: its paper alone would make it look right and be wrong.
      if (read?.beyond) return { operations: [], fill: null, unable: found ?? 'flat' };
      const near = folder || found !== 'background' || tintDistance(tintOf(own), tintOf(backdrop)) <= NEAR_TINT && Math.abs(luma(...own) - luma(...backdrop)) <= NEAR_LIGHT;
      if (read) operations = read.operations; else if (differs && !sloped && wants.has('light')) ({ operations, withheld } = lightOf(photo, near));
      if (burnsOut(photo, operations) && !(read && twinsCutOff)) {
        const itsOwnPaper = !read && !isDarkPhoto(photo, operations);
        // Its tint is only taken for light where the product's shine says so, or cream things on beige would come out blue.
        if (itsOwnPaper && !(photo.glint && tintIsLight(photo.glint, own, tintLeft(own).to))) { const light = exposureFor(photo, normals); operations = light ? [light] : []; }
        // Such a paper is lit by itself, and the product keeps its light.
        if (itsOwnPaper && !sloped && photo.smooth && !one?.unsure.has(refId) && wants.has('background')) operations = operations.filter(op => op.kind === 'temperature');
        else {
          const held = holdLight(photo, operations), after = tintOf(relitTones([own], held.operations)[0]!);
          operations = held.operations; short = held.short || itsOwnPaper && tintDistance(after, tintOf(backdrop)) > SEEN_TINT * 2; nearEnough = !itsOwnPaper && !short;
        }
      }
      if (sloped || (read ? read.paper || short : differs && !nearEnough && (!operations.length || differsBy(relitTones([own], operations)[0]!, SEEN_TINT * 2)))) paper = beforeOperations(backdrop, operations);
      if (paper && one?.unsure.has(refId)) {
        // Without a sure outline its paper cannot be lit by itself, and the light that suits the product alone would leave that paper tinted.
        if (!operations.length || read?.paper) return { operations: [], fill: null, unable: found ?? 'background' };
        paper = null;
      }
      if (paper && !photo.smooth) { paper = null; replace = true; }
      const paperError = (rgb: Rgb) => { const a = labOf(rgb), b = labOf(backdrop); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
      const paperWorsens = () => !differs || paperError(relitTones([own], operations)[0]!) >= paperError(own) * 0.65;
      // A table's edge or a window's light behind the product leaves no sure outline to cut along: such a photo only gets
      // the set's light, or stays as it is and is named. Asked for the background alone, a person looks at the cut itself.
      if (replace && wants.has('light')) {
        replace = false;
        if (!operations.length || read?.paper && paperWorsens()) return { operations: [], fill: null, unable: found ?? 'background' };
      } else if (replace) operations = [];
      if ((paper || replace) && !wants.has('background')) {
        paper = null; replace = false;
        if (read?.paper && paperWorsens()) return { operations: [], fill: null, unable: found ?? 'background' };
        if (found && (read?.paper || !operations.length)) unable = found;
      }
      if (short && !paper) unable = 'pale';
    }
    const keptColor = withheld && paper !== null && !operations.length;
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
      ...(paper || turn ? { redraw: { paper: paper && paper.map(Math.round) as [number, number, number], turnMillidegrees: Math.round(turn * 1000) || 0, aboutX: photo.framing?.x ?? 0.5, aboutY: photo.framing?.y ?? 0.5 } } : {}),
    };
    return { operations: [frame, ...operations], fill: null, unable, keptColor };
  };

  const most = folder ? photos.length : MAX_FIX_PHOTOS;
  const photoOperations: Record<string, MeasuredPhotoCorrection> = {}, photoFills: Record<string, AskSetBackgroundFillIntent> = {};
  const changed: string[] = [], leftOut: { refId: string; kind: LeftOutKind }[] = [...pages];
  for (const { refId, sourceKey, measurement } of others) {
    if (measurement.kind === 'scene') { leftOut.push({ refId, kind: 'scene' }); continue; }
    const { operations, fill, unable, keptColor } = changeFor(refId, measurement);
    if (unable) leftOut.push({ refId, kind: unable });
    const cropped = !unable && wants.has('size') && measurement.cropped && normals.fill !== null;
    if (!operations.length && !fill) {
      if (cropped) leftOut.push({ refId, kind: 'cropped' });
      continue;
    }
    if (changed.length < most) {
      if (operations.length) photoOperations[refId] = { sourceKey, operations };
      if (fill) photoFills[refId] = fill;
      if (keptColor) leftOut.push({ refId, kind: 'product-color' });
      if (cropped) leftOut.push({ refId, kind: 'cropped' });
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
