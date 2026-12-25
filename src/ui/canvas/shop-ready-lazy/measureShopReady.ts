import type { Compositor } from '@/engine/Compositor';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { shopReadyOutline, type ShopReadyFacts, type ShopReadyLight, type ShopReadySample } from '@/lib/layer/shopReadyPlan';
import { measureProductTilt } from '@/lib/marketplace/productTilt';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { proposeStraightenForDocument } from '@/tools/cropGeometry';
import { cutoutDoubt, type CutoutDoubt } from '@/tools/paint/cutoutMend';
import { proposeSureStraighten, SURE_STRAIGHTEN_SAMPLE_EDGE } from '@/tools/sureStraighten';

import type { CutoutConcern, FoundCutout } from './secondLook';

const SAMPLE_EDGE = 1280;
/** Below this nobody sees that a photo leans, and turning it would only soften it. */
const LEAST_TURN = 0.2 * Math.PI / 180;
/** A backdrop is one shade when this much of the photo's rim lies this close to its middle shade. */
const PLAIN_SHARE = 0.85, PLAIN_REACH = 28;

export interface ShopReadyBackdrop { readonly shade: readonly [number, number, number]; readonly plain: boolean }

/** The shade round the photo's rim, without what belongs to the product. */
export function readBackdrop({ data, height, width }: ShopReadySample, alpha: Uint8Array | null): ShopReadyBackdrop | null {
  const rim: number[] = [];
  const deep = Math.max(1, Math.round(Math.min(width, height) * 0.03));
  for (let y = 0; y < height; y += 1) {
    const whole = y < deep || y >= height - deep;
    for (let x = 0; x < width; x += whole || x < deep || x >= width - deep - 1 ? 1 : width - 2 * deep) {
      const at = y * width + x;
      // Beside a photo that was turned there is nothing, which is no backdrop.
      if (data[at * 4 + 3]! > 250 && (!alpha || alpha[at]! < 8)) rim.push(at * 4);
    }
  }
  if (rim.length < 2 * (width + height) * deep * 0.25) return null;
  const middle = (channel: number) => {
    const counts = new Uint32Array(256);
    for (const at of rim) counts[data[at + channel]!]! += 1;
    let seen = 0, level = 0;
    while (level < 255 && (seen += counts[level]!) < rim.length / 2) level += 1;
    return level;
  };
  const shade = [middle(0), middle(1), middle(2)] as const;
  let near = 0;
  for (const at of rim) if (shade.every((level, channel) => Math.abs(data[at + channel]! - level) <= PLAIN_REACH)) near += 1;
  return { shade, plain: near >= rim.length * PLAIN_SHARE };
}

/** Whether a small copy of a photo looks like one product on a plain, light backdrop: worth offering to make it shop-ready. */
export function looksLikeProductPhoto(sample: ShopReadySample): boolean {
  const backdrop = readBackdrop(sample, null);
  if (!backdrop?.plain || Math.min(...backdrop.shade) < 150) return false;
  const pixels = sample.width * sample.height;
  let stands = 0;
  for (let at = 0; at < pixels * 4; at += 4) if (backdrop.shade.some((level, channel) => Math.abs(sample.data[at + channel]! - level) > PLAIN_REACH)) stands += 1;
  return stands > pixels * 0.04 && stands < pixels * 0.9;
}

const linear = (level: number) => { const c = level / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** A backdrop with more colour than this may be painted so: it says nothing about the light. */
const GREY = 6;
/** The most a photo is lightened, and how light the product's own light parts may get: white on white has no outline. */
const MOST_STOPS = 0.2, LIGHTEST = 0.88;

/**
 * How much lighter a grey backdrop, meant to be white, says the photo may be. Never its colour: that may be the
 * backdrop's own, and a product turned another colour is sent back. `product` is the photo with the product's alpha.
 */
export function lightFrom(backdrop: ShopReadyBackdrop | null, product: ShopReadySample | null): ShopReadyLight | null {
  if (!backdrop?.plain) return null;
  const top = Math.max(...backdrop.shade), low = Math.min(...backdrop.shade);
  if (low < 150 || top - low > GREY) return null;
  const counts = new Uint32Array(256);
  let kept = 0;
  if (product) for (let at = 0; at < product.data.length; at += 4) if (product.data[at + 3]! > 200) { counts[Math.max(product.data[at]!, product.data[at + 1]!, product.data[at + 2]!)]! += 1; kept += 1; }
  let lightest = 255;
  for (let over = counts[255]!; lightest > 1 && over < kept * 0.02; over += counts[lightest]!) lightest -= 1;
  const room = kept ? Math.log2(LIGHTEST / linear(lightest)) : 0;
  const stops = Math.min(MOST_STOPS, Math.log2(0.96 / linear(top)), room);
  return { stops: stops < 0.05 ? 0 : Math.floor(stops * 20) / 20 };
}

/** A hard shadow is dark, grey, smooth, and a good part of what was cut out; the rest is not dark, or the product itself is. */
const SHADE_LEVEL = 120, SHADE_STEP = 10, SHADE_LEAST = 0.04, SHADE_MOST = 0.4, SHADE_CHROMA = 45, SHADE_ELSEWHERE = 0.25;

/**
 * Whether the cut-out seems to have kept the photo's own hard shadow: one dark, smooth area without which the product
 * would end sooner both across and down, as a shadow thrown aslant makes it. A black foot or lid ends one way only.
 */
export function keepsHardShade({ data, height, width }: ShopReadySample, alpha: Uint8Array): boolean {
  const dark = new Uint8Array(alpha.length);
  const rim = Math.max(2, Math.round(Math.max(width, height) * 0.01));
  let kept = 0, dull = 0;
  const near = (a: number, b: number) => [0, 1, 2].every((channel) => Math.abs(data[a * 4 + channel]! - data[b * 4 + channel]!) <= SHADE_STEP);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      if (alpha[at]! < 128) continue;
      kept += 1;
      const most = Math.max(data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!), least = Math.min(data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!);
      if (most >= SHADE_LEVEL || most - least >= SHADE_CHROMA) continue;
      dull += 1;
      if ((x + 1 === width || near(at, at + 1)) && (y + 1 === height || near(at, at + width))) dark[at] = 1;
    }
  }
  const { components, labels } = labelComponents(dark, width, height, 4);
  return components.some(({ id, pixels }) => {
    if (pixels < kept * SHADE_LEAST || pixels > kept * SHADE_MOST || dull - pixels > (kept - pixels) * SHADE_ELSEWHERE) return false;
    const box = (counts: (at: number) => boolean) => {
      const across = new Uint32Array(width), down = new Uint32Array(height);
      for (let at = 0; at < alpha.length; at += 1) if (alpha[at]! >= 128 && counts(at)) { across[at % width]! += 1; down[Math.floor(at / width)]! += 1; }
      const span = (line: Uint32Array) => {
        let from = 0, to = line.length - 1;
        while (from < to && line[from]! <= line.length * 0.02) from += 1;
        while (to > from && line[to]! <= line.length * 0.02) to -= 1;
        return to - from;
      };
      return { across: span(across), down: span(down) };
    };
    // The shadow's own soft rim is not the product either.
    const shade = new Uint8Array(alpha.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (labels[y * width + x] !== id) continue;
        for (let row = Math.max(0, y - rim); row <= Math.min(height - 1, y + rim); row += rim) {
          shade.fill(1, row * width + Math.max(0, x - rim), row * width + Math.min(width, x + rim + 1));
        }
      }
    }
    const whole = box(() => true), rest = box((at) => shade[at] === 0);
    return whole.across - rest.across > whole.across * 0.03 && whole.down - rest.down > whole.down * 0.03;
  });
}

function smallAlpha(coverage: Selection, width: number, height: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const from = Math.min(coverage.height - 1, Math.floor((y + 0.5) * coverage.height / height)) * coverage.width;
    for (let x = 0; x < width; x += 1) alpha[y * width + x] = Math.round(255 * coverage.data[from + Math.min(coverage.width - 1, Math.floor((x + 0.5) * coverage.width / width))]!);
  }
  return alpha;
}

/** A printed mark: smaller than this share of the product, and in the outer part of the photo both ways. */
const MARK_SHARE = 0.12, CORNER = 0.3;
/** Crumbs of the cut-out nobody would call a part. */
const CRUMB_SHARE = 0.001;

/**
 * The product alone, when all that was found beside it is a shop's mark in a corner of the photo. Null when anything
 * else stands beside it: that may belong to it, so a person says.
 */
export function withoutCornerMarks(found: Selection): Selection | null {
  const scale = Math.max(1, Math.ceil(Math.max(found.width, found.height) / 1000));
  const width = Math.ceil(found.width / scale), height = Math.ceil(found.height / scale);
  const small = new Uint8Array(width * height);
  for (let y = 0; y < found.height; y += 1) {
    const row = Math.floor(y / scale) * width;
    for (let x = 0; x < found.width; x += 1) if (found.data[y * found.width + x]! > 0) small[row + Math.floor(x / scale)] = 1;
  }
  const { components, labels } = labelComponents(small, width, height);
  const product = components.reduce((most, part) => (part.pixels > most.pixels ? part : most), components[0]!);
  if (components.length < 2) return null;
  for (const { box, id, pixels } of components) {
    if (id === product.id || pixels < product.pixels * CRUMB_SHARE) continue;
    const across = (box.x + box.width / 2) / width, down = (box.y + box.height / 2) / height;
    if (pixels > product.pixels * MARK_SHARE || Math.min(across, 1 - across) > CORNER || Math.min(down, 1 - down) > CORNER) return null;
  }
  const data = new Float32Array(found.data.length);
  for (let y = 0; y < found.height; y += 1) {
    const row = Math.floor(y / scale) * width;
    for (let x = 0; x < found.width; x += 1) if (labels[row + Math.floor(x / scale)] === product.id) data[y * found.width + x] = found.data[y * found.width + x]!;
  }
  return createSelectionFromNormalizedMask(found.width, found.height, data);
}

export interface ShopReadyMeasured { readonly facts: ShopReadyFacts; readonly backdrop: ShopReadyBackdrop | null; readonly hardShade: boolean }

/** Reads the photo once. Null when its pixels cannot be read. */
export function measureShopReady(document: Document, layer: Layer, product: Selection | null, renderer: Compositor): ShopReadyMeasured | null {
  const photo = renderer.readLayerSampleSrgb(layer, SAMPLE_EDGE)?.pixels;
  if (!photo) return null;
  const { width, height } = photo;
  const data = new Uint8Array(photo.data);
  const coverage = product ? documentSelectionToSource(product, layer) : null;
  const alpha = coverage?.bounds ? smallAlpha(coverage, width, height) : null;
  if (alpha) for (let at = 0; at < alpha.length; at += 1) data[at * 4 + 3] = alpha[at]!;
  // How it leans and what light it is in are read as shown: a person may have turned or brightened the photo before.
  const seen = renderer.captureCompositeSample({ ...document, selection: null }, SAMPLE_EDGE);
  const shown = { width: seen.width, height: seen.height, data: new Uint8Array(seen.data) };
  const shownAlpha = alpha && product ? smallAlpha(product, shown.width, shown.height) : null;
  const backdrop = readBackdrop(shown, shownAlpha);
  if (shownAlpha) for (let at = 0; at < shownAlpha.length; at += 1) shown.data[at * 4 + 3] = shownAlpha[at]!;
  const tilt = shownAlpha ? measureProductTilt(shown) : null;
  const turn = tilt ? -tilt.degrees * Math.PI / 180
    : proposeStraightenForDocument(document, (bare) => proposeSureStraighten(renderer.captureCompositeSample(bare, SURE_STRAIGHTEN_SAMPLE_EDGE)))?.angle ?? 0;
  return {
    backdrop,
    hardShade: shownAlpha !== null && keepsHardShade(shown, shownAlpha),
    facts: {
      layerId: layer.id,
      turn: Math.abs(turn) < LEAST_TURN ? 0 : turn,
      light: lightFrom(backdrop, shownAlpha ? shown : null),
      cutout: product && coverage && alpha ? { coverage, outline: shopReadyOutline(product), sample: { width, height, data } } : null,
    },
  };
}

/** The one photo in a document this works on, or why there is none. */
export function shopReadyPhoto({ layers }: Document): Layer | 'layers' | 'locked' | 'masked' {
  const shown = layers.filter((layer) => layer.visible);
  const [photo] = shown;
  if (shown.length !== 1 || !photo || photo.type !== 'raster' || photo.text || photo.vector || photo.clipToBelow || photo.quad) return 'layers';
  if (photo.locked) return 'locked';
  return photo.hasMask ? 'masked' : photo;
}

export interface ShopReadyJudged {
  readonly facts: ShopReadyFacts;
  readonly found: Selection | null;
  readonly doubt: CutoutDoubt | null;
  /** What is not sure about a cut-out that was found without a doubt. */
  readonly concern: CutoutConcern | null;
  /** The cut-out can be used without a person looking at it first. */
  readonly sure: boolean;
}

/** Whether what was found can go on white as it is. `own` is a cut-out a person made. Null when the photo cannot be read. */
export function judgeShopReady(document: Document, layer: Layer, cutout: FoundCutout,
  own: boolean, renderer: Compositor): ShopReadyJudged | null {
  const product = cutout.doubt?.kind === 'parts' && cutout.selection ? withoutCornerMarks(cutout.selection) : null;
  const found = product ?? cutout.selection, doubt = product ? cutoutDoubt(product, false) : cutout.doubt;
  const measured = measureShopReady(document, layer, found, renderer);
  if (!measured) return null;
  // On a floor or a table a wrong edge is easily missed, so a person looks at that cut-out first.
  const concern = own || doubt ? null : cutout.concern !== undefined ? cutout.concern : !measured.backdrop?.plain ? 'ground' : measured.hardShade ? 'shade' : null;
  const sure = measured.facts.cutout !== null && !doubt && !concern;
  // What lies round a doubtful product may be more of it, so it says nothing about the light.
  return { facts: sure ? measured.facts : { ...measured.facts, light: null }, found, doubt, concern, sure };
}
