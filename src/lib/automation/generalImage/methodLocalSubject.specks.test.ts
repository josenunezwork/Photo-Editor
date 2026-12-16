import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { assessProjectSampleSubject, UNASSESSED_PROJECT_SAMPLE } from '@/lib/library/projectPhotoPrepSubject';
import { readLocalPhotoFrameFacts } from './localFrameRunner';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { runLocalMethod } from './methodLocalRunner';
import { resolveMethodSubject } from './methodLocalSam';
import { deriveClassicalSubject, judgeGivenBackPlates, type ValidatedLocalMethodMark } from './methodLocalSubject';

type Rgb = readonly [number, number, number];
type Photo = { width: number; height: number; rgba: Uint8Array };
const grey = (v: number): Rgb => [v, v, v];

function photo(width: number, height: number, backdrop: Rgb): Photo {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([...backdrop, 255], i * 4);
  return { width, height, rgba };
}
function rect(p: Photo, x: number, y: number, w: number, h: number, rgb: Rgb) {
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) p.rgba.set([...rgb, 255], ((y + dy) * p.width + x + dx) * 4);
}
function saved(p: Photo, quality: number): Photo {
  const out = jpeg.decode(jpeg.encode({ width: p.width, height: p.height, data: Buffer.from(p.rgba) }, quality).data, { useTArray: true, formatAsRGBA: true });
  return { width: p.width, height: p.height, rgba: new Uint8Array(out.data) };
}
const bounds = (p: Photo) => {
  const { evidence } = deriveClassicalSubject(p);
  expect(evidence.reason).toBeNull();
  return wholeProductBounds(evidence.alpha!, p);
};
const opaque = (p: Photo, x: number, y: number) => deriveClassicalSubject(p).evidence.alpha![y * p.width + x]! >= 128;

describe.each([['white', grey(255), -1], ['grey', grey(200), -1], ['dark', grey(40), 1]] as const)('detached specks on a %s backdrop', (_name, backdrop, sign) => {
  const off = (levels: number): Rgb => grey(backdrop[0] + sign * levels);
  const scene = () => { const p = photo(320, 320, backdrop); rect(p, 90, 30, 130, 250, off(150)); return p; };

  it('leaves the ringing beside the product out of the outline and counts it', () => {
    const clean = bounds(scene());
    const p = scene();
    rect(p, 224, 100, 2, 4, off(14));
    rect(p, 120, 24, 4, 2, off(17));
    expect(bounds(p)).toEqual(clean);
    expect([deriveClassicalSubject(scene()).evidence.noiseCleared, deriveClassicalSubject(p).evidence.noiseCleared]).toEqual([undefined, 2]);
  });

  it.each([
    ['as faint as ringing but far from any ink', 300, 200, 2, 4, 14],
    ['beside the product but too strong for ringing', 224, 100, 2, 1, 40],
  ])('keeps a tiny piece %s', (_why, x, y, w, h, levels) => {
    const p = scene();
    rect(p, x, y, w, h, off(levels));
    expect(opaque(p, x, y)).toBe(true);
  });

  it.each([
    ['a dark 2x2 screw', 2, 2, 150],
    ['a 6x6 cap 15 levels off the backdrop', 6, 6, 15],
    ['a 1x12 pin', 1, 12, 120],
  ])('keeps %s beside the logo corner', (_part, w, h, levels) => {
    const p = scene();
    rect(p, 290, 296, w, h, off(levels));
    const box = bounds(p)!;
    expect(box.x + box.width).toBeGreaterThanOrEqual(290 + w);
  });

  it('leaves a torn outline of hundreds of pieces for the later checks', () => {
    const p = scene();
    const columns = [...Array.from({ length: 8 }, (_, i) => 6 + i * 10), ...Array.from({ length: 9 }, (_, i) => 228 + i * 10)];
    for (const x of columns) for (let y = 20; y < 300; y += 10) rect(p, x, y, 2, 2, off(16));
    expect(opaque(p, 308, 40)).toBe(true);
  });

  it('keeps a chain of faint links that one by one would pass for noise', () => {
    const p = scene();
    for (let i = 0; i < 14; i++) rect(p, 226 + i * 5, 150, 2, 2, off(40));
    expect(opaque(p, 226 + 13 * 5, 150)).toBe(true);
  });
});

it('keeps a 2x1 rivet head too strong for ringing beside an almost black product', async () => {
  const p = photo(320, 320, grey(255));
  rect(p, 90, 30, 130, 250, grey(15));
  rect(p, 224, 100, 2, 1, grey(215));
  expect(opaque(p, 224, 100)).toBe(true);
  // The same place in ringing's own tone is cleared, and the record of the run says so.
  rect(p, 224, 100, 2, 1, grey(240));
  const look = await studioLook('#ffffff'), source = { ...p, identity: 'rivet', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const };
  const { record, evidence } = await resolveMethodSubject(look.artifact as never, source, {});
  const counts = [record, (await runLocalMethod(look, { ...source, evidence })).receipt.subject, (await runLocalMethod(look, source)).receipt.subject].map(from => from?.noiseCleared);
  expect([opaque(p, 224, 100), ...counts]).toEqual([false, 1, 1, 1]);
});

/** A product and a corner logo saved as JPEG, then the logo's ink and 2 px round it filled, as the runner erases it. */
function erasedLogo(size: number, quality: number, part?: { w: number; h: number; levels: number; gap?: number }) {
  const k = size / 320, at = (v: number) => Math.round(v * k), p = photo(size, size, grey(255));
  rect(p, at(90), at(30), at(220) - at(90), at(280) - at(30), [40, 70, 120]);
  const strokes = Array.from({ length: 12 }, (_, i) => ({ x: at(236 + i * 6), y: at(292 + i % 3), x1: at(239 + i * 6), y1: at(310 + i % 3) }));
  for (const s of strokes) rect(p, s.x, s.y, s.x1 - s.x, s.y1 - s.y, [20, 40, 110]);
  if (part) rect(p, at(270), at(292) - (part.gap ?? 10) - part.h, part.w, part.h, grey(255 - part.levels));
  const shot = saved(p, quality);
  const box = { x: at(230), y: at(286), width: at(312) - at(230), height: Math.min(size, at(316)) - at(286) }, ink = new Uint8Array(box.width * box.height);
  for (const s of strokes) {
    rect(shot, s.x - 2, s.y - 2, s.x1 - s.x + 4, s.y1 - s.y + 4, grey(255));
    for (let y = s.y - 2; y < s.y1 + 2; y++) for (let x = s.x - 2; x < s.x1 + 2; x++) ink[(y - box.y) * box.width + x - box.x] = 1;
  }
  const mark: ValidatedLocalMethodMark = { template: 'logo', corner: 'bottom-right', box, ink, onPlainBackground: true,
    hasUnexplainedInk: false, fillRgb: [255, 255, 255], cleanedRgba: shot.rgba };
  return { alpha: deriveClassicalSubject(shot, false, mark).evidence.alpha!, productRight: at(220), partTop: at(292) - (part?.gap ?? 10) - (part?.h ?? 0), partX: at(270) };
}

describe.each([320, 640, 1000])('the ringing an erased logo leaves in a %i px JPEG', size => {
  it.each([40, 60, 75, 85, 92])('does not widen the product at quality %i', quality => {
    const { alpha, productRight } = erasedLogo(size, quality);
    const box = wholeProductBounds(alpha, { width: size, height: size })!;
    expect(box.x + box.width).toBeLessThanOrEqual(productRight + 4);
  });

  it.each([[4, 4, 120], [8, 8, 22]])('keeps a %ix%i part %i levels off white beside it', (w, h, levels) => {
    const { alpha, partTop, partX } = erasedLogo(size, 85, { w, h, levels });
    expect(alpha[(partTop + h / 2) * size + partX + w / 2]).toBeGreaterThanOrEqual(128);
  });
});

it('keeps a 2x2 screw too dark for ringing in a JPEG block the erased logo touched', () => {
  const { alpha, partTop, partX } = erasedLogo(320, 85, { w: 2, h: 2, levels: 120, gap: 2 });
  expect(alpha[(partTop + 1) * 320 + partX + 1]).toBeGreaterThanOrEqual(128);
});

describe.each([['white', 255, 190], ['grey', 200, 120], ['dark', 40, 130]] as const)('perforated metal on a %s backdrop', (_name, backdrop, body) => {
  const cabinet = () => { const p = photo(320, 320, grey(backdrop)); rect(p, 70, 40, 180, 240, grey(body)); return p; };

  it('keeps round perforations open', () => {
    const p = cabinet();
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      if (x * x + y * y <= 18) rect(p, 110 + c * 22 + x, 90 + r * 22 + y, 1, 1, grey(backdrop));
    }
    const { workingAlpha } = deriveClassicalSubject(p);
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) expect(workingAlpha![(90 + r * 22) * 320 + 110 + c * 22]).toBeLessThan(31);
  });
});

async function studioLook(background: string) {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background and centred product', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 320, height: 320, background: background, tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits, maxEnlargement: 1.25,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.15 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ], recipe: { id: 'white', name: 'White', description: 'Local studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' },
  };
}

describe('tiny name plates the cut-out punched out', () => {
  // A bank of doors seen at a slight angle, each with an 8x3 px plate, drawn at 8x8 samples a pixel.
  const p = photo(240, 240, grey(255));
  rect(p, 40, 20, 160, 200, grey(190));
  for (let y = 30; y < 190; y++) for (let x = 45; x < 189; x++) {
    let cover = 0;
    for (let k = 0; k < 64; k++) {
      const u = (x + (k % 8 + 0.5) / 8 - 45) % 24 - 12.3, v = (y + (Math.floor(k / 8) + 0.5) / 8 - 30) % 24 - 12.4;
      if (Math.abs(u) < 4 && Math.abs(v + u * 0.15) < 1.5) cover += 1 / 64;
    }
    rect(p, x, y, 1, 1, grey(Math.round(190 + 65 * cover)));
  }
  const { evidence, working } = deriveClassicalSubject(p);

  it('are given back to the outline, which says it depends on them', () => {
    expect([evidence.reason, evidence.platesGivenBack]).toEqual([null, true]);
    for (let c = 0; c < 6; c++) expect(evidence.alpha![42 * 240 + 57 + c * 24]).toBe(255);
  });

  it.each([['white', '#ffffff'], ['nearly white', '#f7f7f7'], ['the photo\'s own background', null]])('are enough on %s', (_name, background) => {
    const judged = judgeGivenBackPlates(evidence, working, background);
    expect([judged.reason, judged.alpha === evidence.alpha, judged.platesGivenBack]).toEqual([null, true, undefined]);
  });

  it.each(['#e0e0e0', '#2f4858', '#000000'])('are not enough on %s, where a wrong guess would show', background => {
    const judged = judgeGivenBackPlates(evidence, working, background);
    expect([judged.reason, judged.alpha]).toEqual(['not-separated', null]);
  });

  it('are not enough where the new background is not known: a local frame and the sample picker', () => {
    expect(readLocalPhotoFrameFacts({ width: p.width, height: p.height, data: p.rgba })).toBeNull();
    expect(assessProjectSampleSubject(p)).toBe(UNASSESSED_PROJECT_SAMPLE);
  });

  it('leave an outline alone that never needed them', () => {
    const plain = { ...evidence, platesGivenBack: undefined };
    expect(judgeGivenBackPlates(plain, working, '#000000')).toBe(plain);
  });

  it('are judged against each Look\'s own background when its evidence was worked out for another', async () => {
    const source = { ...p, identity: 'plates', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const };
    const { artifact } = await studioLook('#ffffff');
    const { evidence: kept } = await resolveMethodSubject(artifact as never, source, {});
    const on = async (background: string) => (await runLocalMethod(await studioLook(background), { ...source, evidence: kept })).receipt.failures;
    expect([await on('#ffffff'), await on('#000000')]).toEqual([[], ['not-separated']]);
  });

  it.each([['#ffffff', []], ['#000000', ['not-separated']]] as const)('decide a whole Look on %s', async (background, failures) => {
    const run = await runLocalMethod(await studioLook(background), { ...p, identity: 'plates', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' });
    expect(run.receipt.failures).toEqual(failures);
  });
});


it('finishes a Look with the product where it would be without the specks', async () => {
  const look = await studioLook('#ffffff');
  const run = async (specks: boolean) => {
    const p = photo(320, 320, grey(255));
    rect(p, 90, 30, 130, 250, [40, 70, 120]);
    if (specks) { rect(p, 224, 100, 2, 5, grey(241)); rect(p, 226, 120, 2, 4, grey(239)); }
    const pixelDigest = await sha256Bytes(p.rgba);
    const result = await runLocalMethod(look, { ...p, identity: `specks-${specks}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      markEvidence: { width: 320, height: 320, pixelDigest, setLearnedLogos: true } });
    if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join());
    return result.candidate.transform.placedBox;
  };
  expect(await run(true)).toEqual(await run(false));
});
