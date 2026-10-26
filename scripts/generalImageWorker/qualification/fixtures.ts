import { createHash } from 'node:crypto';

export type QualificationFamily = 'exact-placement' | 'masked-background-repair' | 'selective-colour-alpha';
export type QualificationVariant = 'development' | 'held-out';

export interface QualificationRgba { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
export interface GeneralImageQualificationFixture {
  readonly id: string;
  readonly family: QualificationFamily;
  readonly variant: QualificationVariant;
  readonly source: QualificationRgba;
  readonly reference: QualificationRgba | null;
  readonly mask: QualificationRgba | null;
  readonly expected: QualificationRgba;
  readonly protectedPixels: readonly number[];
  readonly artifactPixels: readonly number[];
  readonly expectedDigest: string;
}
export interface GeneralImageCompoundQualificationFixture {
  readonly id: 'compound-placement-recolour';
  readonly source: QualificationRgba;
  readonly reference: QualificationRgba;
  readonly mask: QualificationRgba;
  readonly stepOne: GeneralImageQualificationFixture;
  readonly stepTwo: GeneralImageQualificationFixture;
  readonly digest: string;
}

function digest(image: QualificationRgba): string {
  return createHash('sha256').update(`${image.width}x${image.height}\0`).update(image.rgba).digest('hex');
}

function image(width: number, height: number, pixel: (x: number, y: number) => readonly number[]): QualificationRgba {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rgba.set(pixel(x, y), (y * width + x) * 4);
  return Object.freeze({ width, height, rgba });
}

function copy(source: QualificationRgba): QualificationRgba { return Object.freeze({ ...source, rgba: new Uint8Array(source.rgba) }); }
function index(source: QualificationRgba, x: number, y: number): number { return y * source.width + x; }
function set(source: QualificationRgba, x: number, y: number, value: readonly number[]): void { source.rgba.set(value, index(source, x, y) * 4); }
function rectangle(width: number, height: number, left: number, top: number, right: number, bottom: number): readonly number[] {
  const result: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x >= left && x < right && y >= top && y < bottom) result.push(y * width + x);
  return Object.freeze(result);
}
function complement(width: number, height: number, included: readonly number[]): readonly number[] {
  const set = new Set(included); return Object.freeze(Array.from({ length: width * height }, (_, value) => value).filter(value => !set.has(value)));
}

function exactPlacement(variant: QualificationVariant): GeneralImageQualificationFixture {
  const width = variant === 'development' ? 16 : 17; const height = 12;
  const left = variant === 'development' ? 6 : 3; const top = variant === 'development' ? 4 : 6;
  const source = image(width, height, (x, y) => [(x * 19 + y * 7) % 256, (x * 11 + y * 23) % 256, (x * 5 + y * 29) % 256, 255]);
  const reference = image(4, 3, (x, y) => [210 - x * 30, 30 + y * 60, 80 + (x + y) * 15, x === 0 && y === 0 ? 160 : 255]);
  const expected = copy(source);
  for (let y = 0; y < reference.height; y += 1) for (let x = 0; x < reference.width; x += 1) set(expected, left + x, top + y, Array.from(reference.rgba.slice((y * reference.width + x) * 4, (y * reference.width + x + 1) * 4)));
  const artifactPixels = rectangle(width, height, left, top, left + reference.width, top + reference.height);
  return Object.freeze({ id: `exact-placement-${variant}`, family: 'exact-placement', variant, source, reference, mask: null, expected, artifactPixels, protectedPixels: complement(width, height, artifactPixels), expectedDigest: digest(expected) });
}

function maskedBackgroundRepair(variant: QualificationVariant): GeneralImageQualificationFixture {
  const width = 15; const height = variant === 'development' ? 11 : 13;
  const left = variant === 'development' ? 5 : 8; const top = variant === 'development' ? 3 : 6;
  const source = image(width, height, (x, y) => [40 + (x * 3) % 31, 90 + (y * 5) % 37, 130 + ((x + y) * 2) % 29, 255]);
  const expected = copy(source); const changed = rectangle(width, height, left, top, left + 3, top + 2);
  for (const pixel of changed) { const x = pixel % width; const y = Math.floor(pixel / width); set(expected, x, y, [48 + ((x + y) % 7), 107 + ((x * 2 + y) % 9), 151 + ((x + y * 3) % 11), 255]); set(source, x, y, [231, 12, 197, 255]); }
  const mask = image(width, height, (x, y) => changed.includes(index(source, x, y)) ? [0, 0, 0, 255] : [0, 0, 0, 0]);
  return Object.freeze({ id: `masked-background-repair-${variant}`, family: 'masked-background-repair', variant, source, reference: null, mask, expected, artifactPixels: changed, protectedPixels: complement(width, height, changed), expectedDigest: digest(expected) });
}

function selectiveColourAlpha(variant: QualificationVariant): GeneralImageQualificationFixture {
  const width = variant === 'development' ? 14 : 18; const height = 10;
  const source = image(width, height, (x, y) => [x % 3 === 0 ? 28 : 175, x % 3 === 0 ? 140 : 65, x % 3 === 0 ? 210 : 50, (x + y) % 5 === 0 ? 96 : 255]);
  const expected = copy(source); const changed: number[] = [];
  for (let y = 1; y < height - 1; y += 1) for (let x = 0; x < width; x += 1) if (x % 3 === (variant === 'development' ? 0 : 1)) { changed.push(index(source, x, y)); const offset = index(source, x, y) * 4; expected.rgba[offset] = 220; expected.rgba[offset + 1] = 72; expected.rgba[offset + 2] = 45; expected.rgba[offset + 3] = 180; }
  const mask = image(width, height, (x, y) => changed.includes(index(source, x, y)) ? [0, 0, 0, 255] : [0, 0, 0, 0]);
  return Object.freeze({ id: `selective-colour-alpha-${variant}`, family: 'selective-colour-alpha', variant, source, reference: null, mask, expected, artifactPixels: Object.freeze(changed), protectedPixels: complement(width, height, changed), expectedDigest: digest(expected) });
}

export const GENERAL_IMAGE_QUALIFICATION_FIXTURES = Object.freeze([
  exactPlacement('development'), exactPlacement('held-out'),
  maskedBackgroundRepair('development'), maskedBackgroundRepair('held-out'),
  selectiveColourAlpha('development'), selectiveColourAlpha('held-out'),
] as const);

/** The compound proof uses the placement source but separates an opaque overlay from an alpha-changing replacement. */
function compoundPlacementRecolour(): GeneralImageCompoundQualificationFixture {
  const source = image(16, 12, (x, y) => [(x * 19 + y * 7) % 256, (x * 11 + y * 23) % 256, (x * 5 + y * 29) % 256, 255]);
  const reference = image(4, 3, (x, y) => [198 - x * 19, 44 + y * 43, 70 + (x + y) * 17, 255]);
  const changed = rectangle(source.width, source.height, 6, 4, 10, 7);
  const mask = image(source.width, source.height, (x, y) => changed.includes(index(source, x, y)) ? [0, 0, 0, 255] : [0, 0, 0, 0]);
  const stepOneExpected = copy(source);
  for (let y = 0; y < reference.height; y += 1) for (let x = 0; x < reference.width; x += 1) {
    set(stepOneExpected, 6 + x, 4 + y, Array.from(reference.rgba.slice((y * reference.width + x) * 4, (y * reference.width + x + 1) * 4)));
  }
  const stepTwoExpected = copy(stepOneExpected);
  const recoloured = changed.filter(pixel => Math.floor(pixel / source.width) < 6);
  for (const pixel of recoloured) {
    const x = pixel % source.width;
    const y = Math.floor(pixel / source.width);
    set(stepTwoExpected, x, y, [38 + x * 7, 190 - y * 11, 62 + x * 9, 180]);
  }
  const protectedPixels = complement(source.width, source.height, changed);
  const stepOne: GeneralImageQualificationFixture = Object.freeze({
    id: 'compound-placement-recolour-step-one', family: 'exact-placement', variant: 'development', source, reference, mask,
    expected: stepOneExpected, protectedPixels, artifactPixels: changed, expectedDigest: digest(stepOneExpected),
  });
  const stepTwo: GeneralImageQualificationFixture = Object.freeze({
    id: 'compound-placement-recolour-step-two', family: 'selective-colour-alpha', variant: 'development', source: stepOneExpected, reference: null, mask,
    expected: stepTwoExpected, protectedPixels, artifactPixels: recoloured, expectedDigest: digest(stepTwoExpected),
  });
  const digestValue = createHash('sha256').update(JSON.stringify({
    id: 'compound-placement-recolour', source: digest(source), reference: digest(reference), mask: digest(mask),
    stepOne: stepOne.expectedDigest, stepTwo: stepTwo.expectedDigest, changed, recoloured,
  })).digest('hex');
  return Object.freeze({ id: 'compound-placement-recolour', source, reference, mask, stepOne, stepTwo, digest: digestValue });
}

export const GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE = compoundPlacementRecolour();

export function generalImageQualificationFixtureDigest(): string {
  return createHash('sha256').update(JSON.stringify(GENERAL_IMAGE_QUALIFICATION_FIXTURES.map(fixture => ({ id: fixture.id, expectedDigest: fixture.expectedDigest, source: digest(fixture.source), reference: fixture.reference === null ? null : digest(fixture.reference), mask: fixture.mask === null ? null : digest(fixture.mask), protectedPixels: fixture.protectedPixels, artifactPixels: fixture.artifactPixels })))).digest('hex');
}
