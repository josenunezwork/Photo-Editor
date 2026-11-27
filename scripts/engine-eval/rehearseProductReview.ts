import { readFile, realpath } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Doubt, Layer, PartAtlas, PartAtlasPartMeta, Raster, ResolvedMatte, Rgb, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureProductReview, measureReviewSilhouette, type ProductReviewRegion } from '@/lib/automation/generalImage/productReviewMeasurements';
import { resolveProductReviewRegion } from '@/lib/automation/generalImage/productReviewRegion';
import { extractAutoHardwareMask, maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import { reviewDraft, verdictToExternalOutcome, withProductReviewConcerns } from '@/lib/automation/generalImage/reviewContract';
import { readImageRgba, resizeRgbaBilinear } from './imageIo';

const photos = [
  '01-61362GY-A_f1.jpg', '02-62362TN-A_f.jpg', '03-63362BL-A_f1.jpg', '06-66016TN-A_f.jpg',
  '07-51365GY-A_f.jpg', '08-52365TN-A_f1.jpg', '09-53365BL-A_f1.jpg', '10-54368TN-A_f.jpg',
];
const target: Rgb = [140, 34, 160];
const strengths = [0, 1, 2] as const;
type Strength = (typeof strengths)[number];
const channels = [0, 1, 2] as const;

async function devFile(path: string): Promise<string> {
  const allowed = (file: string) => !/(?:^|\/)(?:held[-_]?out|holdout-fixtures)(?:\/|$)/i.test(file);
  if (!allowed(resolve(path))) throw new Error('Use development fixtures only.');
  const actual = await realpath(path);
  if (!allowed(actual)) throw new Error('Use development fixtures only.');
  return actual;
}

function region(product: Uint8Array | null, options: Partial<ProductReviewRegion> = {}): ProductReviewRegion {
  return { product, compareSilhouette: false, landmarks: [], paint: null, hardware: null, target: null,
    floor: null, groundedPeers: [], ...options };
}

function fullMatte(image: Raster, alpha: Uint8Array): ResolvedMatte {
  return { roi: { x: 0, y: 0, width: image.width, height: image.height }, alpha, band: new Uint8Array(), reliable: true };
}

function edit(image: Raster): Raster {
  return { ...image, data: image.data.slice() };
}

function cast(image: Raster, index: number, rgb: Rgb, factor: number): void {
  for (const channel of channels) image.data[index * 4 + channel] = Math.round(rgb[channel] * factor);
}

function sharpenedFringe(image: Raster, product: Uint8Array, strength: Strength, baseOnly = false): Raster {
  const { width, height } = image;
  const draft = edit(image);
  const bump = [6, 18, 40][strength]!;
  const mark = (i: number, step: number) => {
    if (product[i]! >= 128 || product[i + step]! >= 128 || product[i + 2 * step]! >= 128) return;
    const offset = i * 4;
    const amount = image.data[offset]! > 210 ? -bump : bump;
    draft.data[offset] = image.data[offset]! + amount;
  };
  for (let x = 3; x < width - 3; x += 1) {
    let base = -1;
    for (let y = 3; y < height - 3; y += 1) {
      const i = y * width + x;
      if (product[i]! < 128) continue;
      base = y;
      if (baseOnly) continue;
      mark(i - 1, -1);
      mark(i + 1, 1);
      mark(i - width, -width);
      mark(i + width, width);
    }
    if (base >= 0) mark((base + 1) * width + x, width);
  }
  return draft;
}

function scaledCutout(image: Raster, matte: Uint8Array, scale: number): Raster {
  const box = maskBoundingBox(matte, image.width, image.height, 128)!;
  const mid = box.x + box.width / 2;
  const data = new Uint8Array(image.data.length);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const sx = Math.min(image.width - 1, Math.max(0, Math.round(mid + (x - mid) / scale)));
      const from = (y * image.width + sx) * 4;
      const to = (y * image.width + x) * 4;
      data.set(image.data.subarray(from, from + 3), to);
      data[to + 3] = matte[from / 4]! >= 128 ? 255 : 0;
    }
  }
  return { ...image, data };
}

function recoloured(image: Raster, product: Uint8Array, hardware: Uint8Array | null): Raster {
  const draft = edit(image);
  for (let i = 0; i < product.length; i += 1) {
    if (product[i]! < 128 || (hardware?.[i] ?? 0) >= 128) continue;
    const o = i * 4;
    const light = (image.data[o]! + image.data[o + 1]! + image.data[o + 2]!) / 765;
    cast(draft, i, target, 0.35 + light);
  }
  return draft;
}

function recolourPlant(original: Raster, good: Raster, alpha: Uint8Array, strength: Strength, hardware: boolean): Raster {
  const draft = edit(good);
  const width = draft.width;
  const bounds = maskBoundingBox(alpha, width, draft.height, 128);
  if (!bounds) return draft;
  const fraction = hardware ? [0.06, 0.25, 0.6][strength]! : [0.02, 0.08, 0.20][strength]!;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]! < 128) continue;
    const x = i % width, y = Math.floor(i / width);
    const selected = hardware ? ((x * 197 + y * 271) % 997) / 997 < fraction
      : x >= bounds.x + bounds.width * 0.25 && x < bounds.x + bounds.width * (0.25 + fraction);
    if (!selected) continue;
    if (hardware) cast(draft, i, target, 0.9);
    else draft.data.set(original.data.subarray(i * 4, i * 4 + 3), i * 4);
  }
  return draft;
}

function floorScene(image: Raster, product: Uint8Array, texture: Raster) {
  const bounds = maskBoundingBox(product, image.width, image.height, 128)!;
  const width = 2 * bounds.width + 80;
  const height = bounds.height + 96;
  const photo = { width, height, data: new Uint8Array(width * height * 4) };
  const foreground = new Uint8Array(width * height);
  const peer = new Uint8Array(width * height);
  const floor = new Uint8Array(width * height).fill(255);
  const dimmed = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      // Use a texture patch from the real floor outside the objects and away from their existing shadows.
      const source = ((texture.height - 45 + y % 35) * texture.width + texture.width - 100 + x % 85) * 4;
      photo.data.set(texture.data.subarray(source, source + 3), i * 4);
      photo.data[i * 4 + 3] = 255;
    }
  }
  for (const [alpha, shift] of [[foreground, 20], [peer, bounds.width + 60]] as const) {
    for (let x = 0; x < bounds.width; x += 1) {
      let base = -1;
      for (let y = 0; y < bounds.height; y += 1) {
        const from = (y + bounds.y) * image.width + x + bounds.x;
        if (product[from]! < 128) continue;
        const to = (y + 30) * width + x + shift;
        photo.data.set(image.data.subarray(from * 4, from * 4 + 3), to * 4);
        alpha[to] = 255;
        floor[to] = 0;
        base = y + 30;
      }
      if (base < 0) continue;
      const depth = Math.max(3, Math.min(5, Math.round(bounds.height * 0.02)));
      for (let y = base + 1; y <= base + depth; y += 1) {
        const i = y * width + x + shift;
        for (const channel of channels) photo.data[i * 4 + channel] = Math.round(photo.data[i * 4 + channel]! * 0.78);
        if (alpha === foreground) dimmed[i] = 255;
      }
    }
  }
  return { photo, dimmed, region: region(foreground, { floor, groundedPeers: [peer] }) };
}

const glyphs = {
  geometry: 'composition', paint: 'edit-effect', hardware: 'protected-detail',
  rim: 'seam', base: 'seam', contact: 'surface',
} satisfies Record<string, Doubt['primitive']>;
type Defect = keyof typeof glyphs;

function flags(before: Raster, after: Raster, support: ProductReviewRegion, defect: Defect): boolean {
  const facts = measureProductReview(before, after, 'draft', support);
  return facts.some(fact => fact.concern && fact.primitive === glyphs[defect]
    && (defect !== 'base' || fact.note.startsWith('Base seam:')));
}

function requestedControls(before: Raster, product: Uint8Array, hardware: Uint8Array | null, scene: ReturnType<typeof floorScene>) {
  const { width, height } = before;
  const backdrop = product.map(value => value >= 128 ? 0 : 255);
  const parts: PartAtlasPartMeta[] = ['product', 'hardware', 'backdrop', 'floor'].map(id => ({
    id, kind: id, label: id, box: { left: 0, top: 0, right: 10000, bottom: 10000 },
    coverage: 1, dominantRgb: [128, 128, 128], reliable: true,
  }));
  const masks: Record<string, Uint8Array | null> = { product, hardware, backdrop, floor: scene.region.floor };
  const atlas: PartAtlas = { workingSize: { width, height }, nativeSize: { width, height },
    getMask: ref => 'part' in ref ? masks[ref.part] ?? null : null,
    isReliable: ref => 'part' in ref && !!masks[ref.part], listPicks: () => [], listParts: () => Object.keys(masks),
    getPartMeta: ref => parts.find(part => 'part' in ref && part.id === ref.part) ?? null, listPartMeta: () => parts };
  const run = (name: string, source: Extract<Layer, { kind: 'patch' }>['source'], where: string,
    after: Raster, goal: string, base = before) => {
    const layer: Layer = { id: name, kind: 'patch', where: { part: where }, source, detail: 'none' };
    const support = resolveProductReviewRegion(layer, atlas, base, fullMatte(base, masks[where] ?? product), [], goal);
    return { name, concerns: support ? measureProductReview(base, after, name, support).filter(fact => fact.concern).map(fact => fact.note) : [] };
  };
  const background = edit(before), grain = edit(before), recolouredHardware = edit(before);
  for (let i = 0; i < product.length; i += 1) {
    if (backdrop[i]) {
      background.data.set([32, 38, 46], i * 4);
      const value = 234 + i % 29;
      grain.data.set([value, value, value], i * 4);
    }
    if (hardware?.[i]) recolouredHardware.data.set([26, 60, 160], i * 4);
  }
  const shadowRemoved = edit(scene.photo);
  for (let i = 0; i < scene.dimmed.length; i += 1) if (scene.dimmed[i]) {
    for (const channel of channels) shadowRemoved.data[i * 4 + channel] = Math.min(255, Math.round(shadowRemoved.data[i * 4 + channel]! / 0.78));
  }
  const shadowAtlas: PartAtlas = { ...atlas, workingSize: { width: scene.photo.width, height: scene.photo.height },
    nativeSize: { width: scene.photo.width, height: scene.photo.height },
    getMask: ref => 'part' in ref ? ({ product: scene.region.product, floor: scene.region.floor } as Record<string, Uint8Array | null>)[ref.part] ?? null : null };
  const shadowLayer: Layer = { id: 'shadow', kind: 'patch', where: { part: 'product' },
    source: { op: 'ground-composite', params: { contact: 0 } }, detail: 'none' };
  const shadowRegion = resolveProductReviewRegion(shadowLayer, shadowAtlas, scene.photo,
    fullMatte(scene.photo, scene.region.product!), [], 'Place the object without adding a shadow.');
  const removalLayer: Layer = { ...shadowLayer, source: { op: 'remove-mark', params: {} } };
  const removalRegion = resolveProductReviewRegion(removalLayer, shadowAtlas, scene.photo,
    fullMatte(scene.photo, scene.region.product!), [], 'Remove the floor shadow.');
  const neutralHighlights = recoloured(before, product, hardware);
  for (let i = 0; i < product.length; i += 1) {
    const offset = i * 4;
    const r = before.data[offset]!, g = before.data[offset + 1]!, b = before.data[offset + 2]!;
    if (Math.hypot(r - g, b - g) < 12 && (r < 32 || r > 224)) {
      neutralHighlights.data.set(before.data.subarray(offset, offset + 3), offset);
    }
  }
  return [
    run('requested-resize-crop', { generative: { prompt: 'resize', refs: [] } }, 'product',
      scaledCutout(before, product, 0.75), 'Scale the product to 75%, crop tighter, and preserve its hardware.'),
    run('requested-background-swap', { fill: [32, 38, 46] }, 'backdrop', background, 'Replace the background.'),
    run('requested-textured-background', { fill: [234, 234, 234] }, 'backdrop', grain, 'Replace the background.'),
    run('requested-hardware-recolour', { op: 'recolor-surface', params: { targetRgb: [26, 60, 160], protectHardware: false } },
      'hardware', recolouredHardware, 'Recolour the hardware.'),
    run('recolour-preserving-neutral-details', { op: 'recolor-surface', params: { targetRgb: target } },
      'product', neutralHighlights, 'Recolour the product.'),
    { name: 'requested-shadow-removal', concerns: removalRegion
      ? measureProductReview(scene.photo, shadowRemoved, 'shadow', removalRegion).filter(fact => fact.concern).map(fact => fact.note) : [] },
    { name: 'requested-no-contact-shadow', concerns: shadowRegion
      ? measureProductReview(scene.photo, shadowRemoved, 'shadow', shadowRegion).filter(fact => fact.concern).map(fact => fact.note) : [] },
  ];
}

function rehearse(before: Raster, product: Uint8Array, texture: Raster) {
  const hardware = extractAutoHardwareMask(before, product);
  const paint = product.map((value, index) => (hardware?.[index] ?? 0) >= 128 ? 0 : value);
  const outline = region(product, { compareSilhouette: true });
  const recolour = region(product, { hardware, paint: fullMatte(before, paint), target });
  const clean = recoloured(before, product, hardware);
  const scene = floorScene(before, product, texture);
  const controls = [
    measureProductReview(before, before, 'unedited', region(product)),
    measureProductReview(before, scaledCutout(before, product, 1), 'clean-cutout', outline),
    measureProductReview(before, clean, 'clean-recolour', recolour),
    measureProductReview(scene.photo, scene.photo, 'clean-contact', scene.region),
  ].map(facts => facts.filter(fact => fact.concern).map(fact => fact.note));

  const detection = {
    geometry: strengths.map(s => flags(before, scaledCutout(before, product, [0.97, 0.88, 0.72][s]!), outline, 'geometry')),
    rim: strengths.map(s => flags(before, sharpenedFringe(before, product, s), region(product), 'rim')),
    base: strengths.map(s => flags(before, sharpenedFringe(before, product, s, true), region(product), 'base')),
    paint: strengths.map(s => flags(before, recolourPlant(before, clean, paint, s, false), recolour, 'paint')),
    hardware: hardware
      ? strengths.map(s => flags(before, recolourPlant(before, clean, hardware, s, true), recolour, 'hardware'))
      : null,
    contact: strengths.map(s => {
      const faded = edit(scene.photo);
      for (let i = 0; i < scene.dimmed.length; i += 1) {
        if (!scene.dimmed[i]) continue;
        for (const channel of channels) faded.data[i * 4 + channel] = Math.round(faded.data[i * 4 + channel]! * [1.04, 1.15, 1.28][s]!);
      }
      return flags(scene.photo, faded, scene.region, 'contact');
    }),
  };
  return { detection, controls, requestedControls: requestedControls(before, product, hardware, scene) };
}

// Vertices are offline annotations from the saved originals, on their 550 px proof images.
// They supply the expected object independently of the changing draft pixels.
function annotatedPolygon(image: Raster, points: readonly (readonly [number, number])[]): Uint8Array {
  const alpha = new Uint8Array(image.width * image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const px = x * 550 / image.width, py = y * 550 / image.width;
      let inside = false;
      for (let i = 0, previous = points.length - 1; i < points.length; previous = i++) {
        const [x1, y1] = points[i]!, [x2, y2] = points[previous]!;
        if ((y1 > py) !== (y2 > py) && px < (x2 - x1) * (py - y1) / (y2 - y1) + x1) inside = !inside;
      }
      if (inside) alpha[y * image.width + x] = 255;
    }
  }
  return alpha;
}

async function replaySaved(root: string, id: string, texture: Raster) {
  const runKey = `${id}__r1`;
  const receipt = JSON.parse(await readFile(await devFile(join(root, 'runs', `${runKey}.json`)), 'utf8')) as {
    sourceFile: string; resultFile: string; finalSummary: string; finalPhase: string; layerProgramVerdict?: Verdict;
  };
  const before = await readImageRgba(await devFile(join(root, receipt.sourceFile)));
  const after = await readImageRgba(await devFile(join(root, receipt.resultFile)));
  let support: ProductReviewRegion;
  const label = id.startsWith('E07') ? 'annotated original outline'
    : id.startsWith('T12') ? 'device studio silhouette and hardware mask'
      : 'annotated product base and floor objects';
  if (id.startsWith('E07')) {
    support = region(annotatedPolygon(before, [[118, 118], [346, 124], [356, 135], [356, 230], [119, 247]]),
      { compareSilhouette: true });
  } else if (id.startsWith('T12')) {
    const product = measureReviewSilhouette(before)!;
    const hardware = extractAutoHardwareMask(before, product);
    support = region(product, { target: [24, 52, 102], hardware, paint: fullMatte(before, product) });
  } else {
    const product = annotatedPolygon(before, [[0, 25], [312, 32], [334, 44], [334, 228], [116, 278], [0, 278]]);
    const floor = annotatedPolygon(before, [[0, 151], [550, 145], [550, 278], [0, 278]])
      .map((value, index) => product[index] ? 0 : value);
    const people = [
      annotatedPolygon(before, [[341, 131], [378, 129], [382, 254], [369, 262], [335, 253]]),
      annotatedPolygon(before, [[400, 133], [432, 131], [433, 263], [421, 269], [402, 253]]),
    ];
    support = region(product, { floor, groundedPeers: people });
  }
  const productFacts = measureProductReview(before, after, 'draft', support);
  const reviewed = await reviewDraft({ before, after, maxEdge: 1024 }, [],
    [{ id: 'intent', layerId: 'draft', say: 'Review the saved draft.' }], async () => ({
      findings: (receipt.layerProgramVerdict?.doubts ?? []).filter(doubt => doubt.from === 'review').map(doubt => ({
        layerId: 'draft', primitive: doubt.primitive, about: doubt.about, box: doubt.box ?? null,
        result: 'fail', note: doubt.note, preExisting: false, matchesControl: false,
      })),
    }));
  const replayed = withProductReviewConcerns(reviewed, productFacts);
  const outline = measureReviewSilhouette(after) ?? support.product;
  return {
    id, label, oldPhase: receipt.finalPhase, oldSummary: receipt.finalSummary,
    newPhaseWithSavedReview: verdictToExternalOutcome(replayed).phase,
    notes: replayed.doubts.map(doubt => doubt.note), productFacts,
    plantedOnDraft: outline ? rehearse(after, outline, texture) : null,
  };
}

const { values } = parseArgs({ options: {
  photos: { type: 'string' }, g1fix2: { type: 'string' }, g1fix3: { type: 'string' },
} });
if (!values.photos) throw new Error('Pass --photos <development smb fixture root>.');
const texture = await readImageRgba(await devFile(join(values.photos, 'composites/warehouse-lockers-composite.webp')));
const rows = [];
for (const photo of photos) {
  const image = await readImageRgba(await devFile(join(values.photos, 'lockers-1000', photo)));
  const before = resizeRgbaBilinear(image, 640, Math.round(640 * image.height / image.width));
  const product = measureReviewSilhouette(before);
  if (!product) throw new Error(`No independently measurable outline for ${basename(photo)}.`);
  rows.push({ photo, originalSize: [image.width, image.height], ...rehearse(before, product, texture) });
}
const saved = [];
if (values.g1fix2) {
  for (const id of ['E07-locker-bank-white', 'T12-recolor-95', 'T2-composite', 'L-grounding-medium']) {
    saved.push(await replaySaved(values.g1fix2, id, texture));
  }
}
if (values.g1fix3) {
  for (const id of ['T2-composite', 'L-grounding-medium']) {
    saved.push(await replaySaved(join(values.g1fix3, id, 'frontier-dev'), id, texture));
  }
}
process.stdout.write(`${JSON.stringify({ rows, saved }, null, 2)}\n`);
