import { describe, expect, it } from 'vitest';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
import { autoCorrectionKind } from './autoCorrectionRequest';
import { castNobodyNamed } from './colorOfLight';
import { besideOtherFaults, inMendingOrder } from './faultsTogether';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { measuredEnhancement } from './measuredEnhancement';
import { colourCastOperations, readColourCastRequest, readMeasuredWish } from './namedProblems';
import { analysePhotoStatistics } from './photoStatistics';
import { withExposureEvidence } from './photoStatisticsExposure';
import { sideInShade } from './sideShade';
import { enhancePhoto } from './unnamedFaults';

const toLight = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toByte = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
/** Gray and white things, and a plain orange wall that takes a third of the photo, seen in this light. */
function roomPhoto(light: readonly [number, number, number], { haze = 0, ground = 150 } = {}) {
  const width = 96, height = 96, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const wall = x < width / 3, thing = !wall && Math.floor(x / 12) % 2 && Math.floor(y / 12) % 2 ? [40, 238, 90][Math.floor(x / 12) % 3]! : 0;
    const paint = thing ? [thing, thing, thing] : wall ? [190, 130, 90] : [ground, ground, ground];
    data.set([...paint.map((v, c) => toByte(Math.min(1, toLight(v / 255) * light[c]! * (1 - haze) + haze))), 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
const room = (light: readonly [number, number, number], fault?: { haze?: number }) => { const photo = roomPhoto(light, fault); return analysePhotoStatistics(photo.data, undefined, photo)!; };

describe('what a person says is wrong is measured on the photo', () => {
  it.each([['yellow', [1.2, 1, 0.65]], ['blue', [0.72, 0.98, 1.4]], ['green', [0.82, 1.1, 0.76]]] as const)('takes a strong %s cast away, not a small step of it', (cast, light) => {
    const operation = colourCastOperations(room(light), cast).find(op => op.kind === 'temperature');
    if (operation?.kind !== 'temperature') throw new Error('no white balance');
    const t = operation.temperaturePermille / 1000, tint = operation.tintPermille / 1000;
    const gray = [1 + 0.3 * t + 0.06 * tint, 1 - 0.12 * tint, 1 - 0.3 * t + 0.06 * tint].map((gain, c) => gain * light[c]! ** (1 / 2.3));
    expect(Math.max(...gray) / Math.min(...gray)).toBeLessThan(1.1);
  });

  it.each([
    ['It’s greenish', 'green'], ['it looks a bit yellowish', 'yellow'], ['the photo came out bluish.', 'blue'], ['it has a yellow tinge', 'yellow'], ['a slight blue tint', 'blue'],
    ['there’s a yellowish tint', 'yellow'], ['my picture has a weird green cast', 'green'], ['it’s orangey', 'orange'], ['remove the greenish tint', 'green'], ['it’s got a reddish hue', 'red'],
    ['make it bluish', null], ['make it a bit yellowish', null], ['a bluish background', null], ['add a slight blue tint', null], ['give it a yellow tinge', null],
    ['I want a greenish tint', null], ['a nice blue tint', null], ['the wall is greenish', null], ['make the sky bluish', null], ['a greenish mug', null],
  ])('reads “%s” as %s', (words, cast) => { expect(readColourCastRequest(words)).toBe(cast); });

  it('finds the fault itself for “fix this photo”, and leaves a good photo and a sunset alone', () => {
    const fix = (light: readonly [number, number, number], haze = 0) => {
      const photo = roomPhoto(light, { haze, ground: 200 });
      return enhancePhoto(withExposureEvidence(analysePhotoStatistics(photo.data, undefined, photo), photo.data, undefined, photo)!, 'all');
    };
    const [exposure] = fix([0.3, 0.3, 0.3]);
    expect(exposure?.kind).toBe('exposure');
    expect(Math.abs((exposure as { exposureMilliEv: number }).exposureMilliEv - 1740)).toBeLessThan(300);
    expect(fix([1.2, 1, 0.55])).toMatchObject([{ kind: 'temperature' }]);
    expect(fix([0.36, 0.3, 0.165]).map(op => op.kind)).toEqual(['temperature', 'exposure']);
    expect(fix([0.7, 0.7, 0.7], 0.15)[0]).toMatchObject({ kind: 'curves' });
    // Haze in a dark photo goes too, not only the dark.
    expect(fix([0.3, 0.3, 0.3], 0.05).slice(0, 2).map(op => op.kind)).toEqual(['exposure', 'curves']);
    expect(fix([1, 1, 1])).toEqual([]);
    expect(fix([1.05, 1, 0.85])).toEqual([]);
  });

  it('takes yellow in the brightest things alone for their own, and yellow in the edges too for a lamp', () => {
    // A black jar in a hand: skin and wood are the lightest things, and the edges have all their blue.
    const jar = { ...room([1, 1, 1]), brightColor: [0.98, 0.77], lightestColor: [0.91, 0.67], faultEvidence: { grayShare: 0.017, upperLight: 0.64, cutOffShare: 0.002 } } as const;
    expect(castNobodyNamed({ ...jar, lightColor: [1.065, 0.883] })).toBeNull();
    // The same photo as the app's own smaller copy shows it: a shade less blue, but gray is still left in it.
    expect(castNobodyNamed({ ...jar, lightColor: [1.065, 0.865] })).toBeNull();
    expect(castNobodyNamed({ ...jar, lightColor: [1.065, 0.8] })).toBe('yellow');
    // Honey on gray wood: the wood is a little yellow too, but far less than a lamp would make it.
    const honey = { ...jar, brightColor: [1.095, 0.703], lightestColor: [1.065, 0.673], faultEvidence: { grayShare: 0.027, upperLight: 0.51, cutOffShare: 0.008 } } as const;
    expect(castNobodyNamed({ ...honey, lightColor: [1.075, 0.793] })).toBeNull();
    expect(castNobodyNamed({ ...honey, lightColor: [1.075, 0.75] })).toBe('yellow');
  });

  it('gives a dark photo the light it lacks, and a second request only one more step', () => {
    expect(readMeasuredWish('It’s too dark')).toBe('light');
    expect(readMeasuredWish("it's still too dark")).toBeNull();
    const [exposure] = measuredEnhancement(room([0.25, 0.25, 0.25]), 'light');
    expect(exposure).toMatchObject({ kind: 'exposure' });
    expect(Math.abs((exposure as { exposureMilliEv: number }).exposureMilliEv - 2000)).toBeLessThan(250);
    expect(measuredEnhancement({ ...room([0.25, 0.25, 0.25]), draftExposureMilliEv: 2000 }, 'light')).toEqual([{ kind: 'exposure', exposureMilliEv: 350 }]);
  });

  it('gives a dark thing its own light, whatever its lit rim and the photo around it say, and a black one little', () => {
    const thing = (paint: number) => {
      const data = new Uint8Array(96 * 96 * 4), coverage = new Uint8Array(96 * 96);
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
        const inside = x > 20 && x < 70 && y > 20 && y < 70, v = !inside ? 245 : x < 24 ? 240 : paint;
        data.set([v, v, v, 255], (y * 96 + x) * 4);
        if (inside) coverage[y * 96 + x] = 255;
      }
      const stats = withExposureEvidence(analysePhotoStatistics(data, coverage), data, coverage)!;
      return measuredEnhancement(stats, 'light').reduce((sum, op) => op.kind === 'exposure' ? sum + op.exposureMilliEv : sum, 0);
    };
    expect(thing(110)).toBeGreaterThan(1500);
    expect(thing(110)).toBeLessThan(2200);
    expect(thing(25)).toBeLessThan(500);
  });

  it('measures each of two faults as if the other were mended, haze and color before the light', () => {
    expect(inMendingOrder(['it is too dark', 'crop it', "it's yellow"])).toEqual(["it's yellow", 'crop it', 'it is too dark']);
    expect(inMendingOrder(['it is too dark', 'it looks hazy'])).toEqual(['it looks hazy', 'it is too dark']);
    const light = (stats: ReturnType<typeof room>, words: readonly string[]) => (measuredEnhancement(besideOtherFaults(stats, words[0]!, words), 'light')[0] as { exposureMilliEv: number }).exposureMilliEv;
    // The lamp's red is as bright as white would be under half the light; that is no light the photo has.
    const lamp = room([0.375, 0.25, 0.12]);
    expect(light(lamp, ['it is too dark'])).toBeLessThan(1600);
    expect(Math.abs(light(lamp, ['it is too dark', "it's yellow"]) - 2150)).toBeLessThan(250);
  });

  it('takes haze off down to a true black, once', () => {
    const hazy = room([1, 1, 1], { haze: 0.15 }), wish = readMeasuredWish('It looks washed out')!;
    const curve = measuredEnhancement(hazy, wish).find(op => op.kind === 'curves');
    expect(curve?.kind === 'curves' && curve.blackPermille).toBeLessThan(-50);
    expect(measuredEnhancement({ ...hazy, draftBendsTones: true }, wish).some(op => op.kind === 'curves' && op.blackPermille < 0)).toBe(false);
  });

  it('leaves white paper nearly white when the blue of a shade goes, though its blue was cut off', () => {
    const shade = [0.72, 1, 1.4], seen = (v: number) => shade.map(c => toByte(Math.min(1, c * toLight(v / 255)))), data = new Uint8Array(96 * 96 * 4);
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) data.set([...seen(y > 20 && y < 76 && x > 20 && x < 76 ? 40 + (x % 5) * 35 : 254), 255], (y * 96 + x) * 4);
    const size = { width: 96, height: 96 }, stats = withExposureEvidence(analysePhotoStatistics(data, undefined, size), data, undefined, size)!;
    const after = (v: number) => [...applyOperationsPreviewRgba(new Uint8Array([...seen(v), 255]), 1, 1, colourCastOperations(stats, 'blue'))].slice(0, 3), paper = after(254), gray = after(110);
    expect(Math.max(...paper) - Math.min(...paper), paper.join()).toBeLessThan(20);
    expect(Math.max(...gray) - Math.min(...gray), gray.join()).toBeLessThan(14);
    // A pale blue sky has its blue cut off too, but was never white: there all of the shade goes.
    for (let at = 0; at < data.length; at += 4) if (data[at + 1]! >= 250) data.set([190, 225, 255], at);
    expect(withExposureEvidence(analysePhotoStatistics(data, undefined, size), data, undefined, size)!.faultEvidence).toMatchObject({ paperShare: 0 });
  });

  it('takes haze with a color of its own off each channel, so that black, gray and white lose the color', () => {
    const lamp = [1.2, 1, 0.65], hazy = (v: number) => lamp.map(c => toByte(Math.min(1, c * (0.6 * toLight(v / 255) + 0.14))));
    const data = new Uint8Array(96 * 96 * 4);
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) data.set([...hazy(Math.floor(x / 12) * 34), 255], (y * 96 + x) * 4);
    const size = { width: 96, height: 96 }, stats = withExposureEvidence(analysePhotoStatistics(data, undefined, size), data, undefined, size)!, words = ['it’s hazy', 'it’s yellow'];
    const [curve] = measuredEnhancement(besideOtherFaults(stats, words[0]!, words), 'vitality'), balance = colourCastOperations(besideOtherFaults(stats, words[1]!, words), 'yellow').find(op => op.kind === 'temperature')!;
    const mended = [0, 102, 170, 238].map(v => [...applyOperationsPreviewRgba(new Uint8Array([...hazy(v), 255]), 1, 1, [curve!, balance]).subarray(0, 3)]);
    expect(Math.max(...mended[0]!)).toBeLessThan(8);
    for (const gray of mended) expect(Math.max(...gray) - Math.min(...gray), gray.join()).toBeLessThan(10);
    // Haze alone, and the numbers of a batch, keep the one black point.
    const plain = measuredEnhancement(besideOtherFaults(stats, words[0]!, [words[0]!]), 'vitality')[0]!, batch = measuredEnhancement(besideOtherFaults({ ...stats, faultEvidence: undefined }, words[0]!, words), 'vitality')[0]!;
    for (const step of [plain, batch]) expect(Object.keys(step).some(field => /^(?:red|blue)/u.test(field))).toBe(false);
    // Who has no such color writes the step as before.
    expect(parseCreativeAssignmentOperationValueV1({ ...plain, redBlackPermille: 0, blueBlackPermille: 0 })).toEqual(plain);
  });

  it('leaves the white ground white when a photo is too bright, and only softens a cut-off window', () => {
    const photo = (white: (x: number, y: number) => boolean) => {
      const data = new Uint8Array(96 * 96 * 4);
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) data.set(white(x, y) ? [255, 255, 255, 255] : [224, 150, 110, 255], (y * 96 + x) * 4);
      return measuredEnhancement(analysePhotoStatistics(data, undefined, { width: 96, height: 96 })!, 'dim');
    };
    expect(photo((x, y) => x < 30 || x > 66 || y < 20 || y > 80)).toMatchObject([{ kind: 'curves', whitePermille: 0 }]);
    expect(photo((x, y) => x > 60 && y < 40)).toMatchObject([{ kind: 'curves', whitePermille: -124 }]);
    // "Still" asks for one small step more: on white one that ends at white, elsewhere the ordinary one.
    const paper = { ...room([1, 1, 1]), standsOnWhite: true };
    expect(readMeasuredWish('it’s still too bright', paper)).toBe('dim again');
    expect(measuredEnhancement(paper, 'dim again')).toMatchObject([{ kind: 'curves', midPermille: -40, whitePermille: 0 }]);
    expect(readMeasuredWish('it’s still too bright', room([1, 1, 1]))).toBeNull();
    expect(readMeasuredWish('it’s a bit too bright', paper)).toBeNull();
  });

  it('darkens for “fix this photo” only where light is lost, not pale blue paper or a light curtain that runs out into white', () => {
    const size = { width: 96, height: 96 }, enhanced = (middle: (x: number) => readonly [number, number, number], light = 1) => {
      const data = new Uint8Array(96 * 96 * 4), lit = (v: number) => toByte(Math.min(1, light * toLight(v / 255)));
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) data.set([...(y > 20 && y < 76 && x > 20 && x < 76 ? middle(x).map(lit) : [1, 1, 1].map(() => lit(10 + (x % 8) * 16))), 255], (y * 96 + x) * 4);
      return enhancePhoto(withExposureEvidence(analysePhotoStatistics(data, undefined, size), data, undefined, size)!, 'all');
    };
    const curtain = (x: number) => { const v = Math.min(255, 238 + Math.round((x - 20) / 2)); return [v, v, v] as const; };
    expect(enhanced(() => [228, 255, 254])).toEqual([]);
    expect(enhanced(curtain)).toEqual([]);
    expect(enhanced(curtain, 1.8)).toEqual([expect.objectContaining({ kind: 'curves' })]);
  });

  it('finds the side that lies in shade, and none in even light', async () => {
    for (const words of ['one side is too dark', 'One side is too drak']) expect(readMeasuredWish(words)).toBe('even');
    expect(readMeasuredWish('the light side is too dark')).toBeNull();
    expect(await sideInShade(roomPhoto([1, 1, 1]))).toBeNull();
    expect(await sideInShade({ width: 96, height: 96, data: new Uint8Array(96 * 96 * 4).fill(150) })).toBeNull();
  });

  it('lights a leaning, bowing shade up to its own edge, with no streak of light along it', async () => {
    const width = 160, height = 120, wall = 190, data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const edge = 92 - 34 * y / height + 14 * (y / height - 0.5) ** 2, lit = 1 / (1 + Math.exp(-(x - edge) / 2)), thing = Math.hypot(x - 80, y - 70) < 18 ? 90 : wall;
      data.set([...[thing, thing, thing].map(v => toByte(toLight(v / 255) * (0.25 + 0.75 * lit))), 255], (y * width + x) * 4);
    }
    const shade = await sideInShade({ width, height, data });
    if (!shade) throw new Error('no shade');
    expect(shade.side).toBe('left');
    const mask = shade.mask(width, height, 3);
    for (const y of [4, 30, 100, 116]) for (let x = 0; x < width; x++) {
      const now = toByte(Math.min(1, toLight(data[(y * width + x) * 4]! / 255) * (1 + 7 * mask[y * width + x]! / 255)));
      expect(now, `${x}, ${y}`).toBeLessThanOrEqual(wall + 4);
      expect(now, `${x}, ${y}`).toBeGreaterThan(wall - 25);
    }
  });

  it('routes everyday light and color phrases ("fix the light", "the colors look off") accurately without ruining balanced or sunset photos', () => {
    expect(autoCorrectionKind('fix the light')).toBe('light');
    expect(autoCorrectionKind('the colors look off')).toBe('all');
    expect(autoCorrectionKind('colors look slightly off')).toBe('all');
    expect(readColourCastRequest('the colors look off')).toBeNull();

    const digest = '0'.repeat(64);
    const source: CreativeAssignmentSourceV1 = {
      documentId: 'doc-1', revision: 1, replacementEpoch: 0, historyEpoch: 0,
      resourceGeneration: 1, rendererGeneration: 1, width: 96, height: 96,
      sourceDigest: digest, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0',
    };
    const emptyGraph: CreativeAssignmentGraphV1 = {
      version: 'creative-assignment-graph-v1', sourceDigest: digest, operations: [], regions: [], protection: null,
    };
    const runColorsOff = (stats: ReturnType<typeof room>) => {
      const res = interpretCreativeAssignmentLocallyV1({
        attempt: { sessionId: 's1', assignmentId: 'a1', intentRevision: 1, workEpoch: 1, attemptId: 'att1', source, parentBranchId: null, origin: 'local' },
        brief: { version: 'creative-assignment-v1', assignmentId: 'a1', originalText: 'the colors look off', intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
        graph: emptyGraph, currentDraft: null, scope: { kind: 'whole-photo' }, text: 'the colors look off', conversation: null, photoStatistics: stats,
      });
      return res.code === 'interpreted' ? res.graph.operations : null;
    };

    const neutral = roomPhoto([1, 1, 1], { ground: 200 });
    const neutralStats = withExposureEvidence(analysePhotoStatistics(neutral.data, undefined, neutral), neutral.data, undefined, neutral)!;
    expect(runColorsOff(neutralStats)).toEqual([]);

    // Strong yellow lamp, blue shade, and green tubes get full measured white balance (not weak/uncertain fallback).
    const yellow = roomPhoto([1.25, 1, 0.55], { ground: 200 });
    const yellowOps = runColorsOff(withExposureEvidence(analysePhotoStatistics(yellow.data, undefined, yellow), yellow.data, undefined, yellow)!);
    expect(yellowOps?.find(op => op.kind === 'temperature')).toMatchObject({ kind: 'temperature' });
    expect((yellowOps?.find(op => op.kind === 'temperature') as { temperaturePermille: number }).temperaturePermille).toBeLessThan(-400);

    const blue = roomPhoto([0.72, 0.98, 1.4], { ground: 200 });
    const blueOps = runColorsOff(withExposureEvidence(analysePhotoStatistics(blue.data, undefined, blue), blue.data, undefined, blue)!);
    expect((blueOps?.find(op => op.kind === 'temperature') as { temperaturePermille: number } | undefined)?.temperaturePermille).toBeGreaterThan(350);

    const green = roomPhoto([0.82, 1.1, 0.76], { ground: 200 });
    const greenOps = runColorsOff(withExposureEvidence(analysePhotoStatistics(green.data, undefined, green), green.data, undefined, green)!);
    expect((greenOps?.find(op => op.kind === 'temperature') as { tintPermille: number } | undefined)?.tintPermille).toBeGreaterThan(350);

    // Balanced sunset: warm orange sky over dark neutral foreground/hills.
    const sunsetData = new Uint8Array(96 * 96 * 4);
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
      const sky = y < 52;
      const rgb = sky ? [242, 148, 72] : y < 74 ? [72, 72, 76] : [115, 115, 118];
      sunsetData.set([...rgb, 255], (y * 96 + x) * 4);
    }
    const sunsetStats = withExposureEvidence(analysePhotoStatistics(sunsetData, undefined, { width: 96, height: 96 }), sunsetData, undefined, { width: 96, height: 96 })!;
    expect(runColorsOff(sunsetStats)).toEqual([]);
  });

  it('handles blue-clipped overexposure, neutral fog without bogus warming, and single-lamp dark rescue in Ask', () => {
    // Blue-clipped subject on white backdrop must be dimmed by Ask, not left alone.
    const blueBright = new Uint8Array(64 * 64 * 4);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const sub = x >= 20 && x < 44 && y >= 20 && y < 44;
      blueBright.set(sub ? [170, 210, 255, 255] : [255, 255, 255, 255], (y * 64 + x) * 4);
    }
    const blueStats = withExposureEvidence(analysePhotoStatistics(blueBright, undefined, { width: 64, height: 64 }), blueBright, undefined, { width: 64, height: 64 })!;
    expect(enhancePhoto(blueStats, 'light').length).toBeGreaterThan(0);

    // 100% neutral fog must not inject bogus warming temperature.
    const neutralFog = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) {
      const v = i < 32 ? 78 : i < 3600 ? 135 : 210;
      neutralFog.set([v, v, v, 255], i * 4);
    }
    const fogStats = withExposureEvidence(analysePhotoStatistics(neutralFog, undefined, { width: 64, height: 64 }), neutralFog, undefined, { width: 64, height: 64 })!;
    expect(measuredEnhancement(fogStats, 'vitality').some(op => op.kind === 'temperature')).toBe(false);

    // Dark photo with a 1% bright lamp bulb is rescued in Ask while a dark night scene stays untouched.
    const darkLamp = new Uint8Array(64 * 64 * 4);
    const night = new Uint8Array(64 * 64 * 4);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const lv = x < 6 && y < 6 ? 255 : ((x >> 2) + (y >> 2)) % 3 === 0 ? 120 : 145;
      darkLamp.set([lv, lv, lv, 255], (y * 64 + x) * 4);
      const nv = x < 6 && y < 6 ? [255, 245, 220] : (x + y) % 5 === 0 ? [18, 18, 18] : [26, 26, 26];
      night.set([...nv, 255], (y * 64 + x) * 4);
    }
    const lampStats = withExposureEvidence(analysePhotoStatistics(darkLamp, undefined, { width: 64, height: 64 }), darkLamp, undefined, { width: 64, height: 64 })!;
    const nightStats = withExposureEvidence(analysePhotoStatistics(night, undefined, { width: 64, height: 64 }), night, undefined, { width: 64, height: 64 })!;
    // Nothing in it is darker than a middle gray, so the light may be followed by the curve that takes a veil off.
    expect(enhancePhoto(lampStats, 'light')[0]).toMatchObject({ kind: 'exposure' });
    expect(enhancePhoto(nightStats, 'light')).toEqual([]);
  });

  it('ends the light of a hard shade on the edge that the photo itself shows, not where the small sample puts it', async () => {
    const width = 1600, height = 1200, by = 4, wall = 190, data = new Uint8Array(width * height * 4), small = new Uint8Array(width / by * height / by * 4);
    const edge = (y: number) => 830 - 200 * y / height + 5 * Math.sin(y / 170);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const v = Math.hypot(x - 800, y - 700) < 180 ? 90 : wall - (x * 7 + y * 13) % 5;
      data.set([...[v, v, v].map(c => toByte(toLight(c / 255) * (0.25 + 0.75 / (1 + Math.exp(-(x - edge(y)) / 0.8))))), 255], (y * width + x) * 4);
    }
    for (let y = 0; y < height / by; y++) for (let x = 0; x < width / by; x++) {
      let sum = 0;
      for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) sum += toLight(data[((y * by + j) * width + x * by + i) * 4]! / 255);
      const mean = toByte(sum / by ** 2);
      small.set([mean, mean, mean, 255], (y * width / by + x) * 4);
    }
    const found = await sideInShade({ width: width / by, height: height / by, data: small }), near = found?.closer?.(width, height);
    if (!found || !near) throw new Error('no hard shade');
    expect(found).toMatchObject({ side: 'left', sure: true });
    expect(near.strips.reduce((sum, { w, h }) => sum + w * h, 0)).toBeLessThan(width * height / 5);
    const mask = near.placed(near.strips.map(({ x, y, w, h }) => {
      const strip = new Uint8Array(w * h * 4);
      for (let row = 0; row < h; row++) strip.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
      return { width: w, height: h, data: strip };
    }))!.mask(width, height, 3);
    for (const y of [40, 333, 900, 1160]) for (let x = Math.round(edge(y)) - 30; x < edge(y) + 30; x++) {
      const now = toByte(Math.min(1, toLight(data[(y * width + x) * 4]! / 255) * (1 + 7 * mask[y * width + x]! / 255)));
      if (Math.hypot(x - 800, y - 700) > 180) expect(Math.abs(now - wall + 2), `${x}, ${y}`).toBeLessThan(14);
    }
  });
});
