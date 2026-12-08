import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import { findSmallDefectsInStrip } from './sceneModelBuilder';
import { findSmallDefects } from './scatteredSpecks';
import type { SceneModelTools, ScenePointPrompt, SceneRawSegmentMask } from './sceneModelTypes';

// Synthetic pixels only. A 320x240 grey table with planted targets and their adversarial neighbours.
const width = 320, height = 240, n = width * height;
const toGrid = (x: number, y: number) => [Math.round((x + 0.5) * 10000 / width), Math.round((y + 0.5) * 10000 / height)] as const;

function prng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function canvas(seed = 3, base: readonly [number, number, number] = [170, 168, 164]) {
  const rand = prng(seed);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const noise = Math.round((rand() - 0.5) * 6);
    data.set([base[0] + noise, base[1] + noise, base[2] + noise, 255], i * 4);
  }
  return data;
}

const rect = (x0: number, y0: number, x1: number, y1: number) => {
  const m = new Uint8Array(n);
  for (let y = y0; y < y1; y++) m.fill(255, y * width + x0, y * width + x1);
  return m;
};
const disc = (cx: number, cy: number, r: number) => {
  const m = new Uint8Array(n);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) m[y * width + x] = 255;
  return m;
};
const raw = (alpha: Uint8Array, score = 0.95): SceneRawSegmentMask => ({ alpha, width, height, score, scoreKind: 'predicted-iou' });
const count = (alpha: Uint8Array, where?: Uint8Array) => {
  let c = 0;
  for (let i = 0; i < n; i++) if (alpha[i]! >= 128 && (!where || where[i]! >= 128)) c++;
  return c;
};

function model(data: Uint8Array, tools: SceneModelTools) {
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'part-queries', tools,
  })!;
}

describe('sam-points', () => {
  // Target: a cable (dark bar). Neighbour: a strap touching it on the right, same darkness.
  const cable = rect(80, 100, 160, 112);
  const strap = rect(160, 96, 200, 116);
  const spill = Uint8Array.from(cable, (v, i) => Math.max(v, strap[i]!));
  const misses = rect(120, 100, 160, 112);
  const panel = rect(60, 80, 150, 140);
  const prompts: ScenePointPrompt[] = [];
  const tools: SceneModelTools = {
    segmentText: async noun => (noun === 'panel' ? [raw(panel)] : []),
    segmentPoints: async prompt => {
      prompts.push(prompt);
      // Highest score first spills onto the strap, the next misses a foreground click, the clean one scores lowest.
      return [raw(spill, 0.97), raw(misses, 0.93), raw(cable, 0.88), raw(rect(0, 0, 10, 10), 0.5)];
    },
  };
  const query = {
    kind: 'sam-points' as const,
    foreground: [toGrid(90, 106), toGrid(150, 106)],
    background: [toGrid(185, 106)],
    label: 'cable',
  };

  it('takes the best candidate covering every foreground click and no background click', async () => {
    prompts.length = 0;
    const scene = model(canvas(), tools);
    const result = await scene.groundPartQuery('cable', query);
    expect(result.status).toBe('resolved');
    expect(prompts).toEqual([{ foreground: query.foreground, background: query.background }]);
    const alpha = scene.getPart('cable')!.mask.resolveWorkingMask();
    expect(count(alpha, cable)).toBe(count(cable));
    expect(count(alpha, strap), 'pixels on the excluded strap').toBe(0);
  });

  it('clips to within, which also fences its writes', async () => {
    const scene = model(canvas(), tools);
    expect((await scene.groundPartQuery('panel', { kind: 'find', noun: 'panel', count: 'one' })).status).toBe('resolved');
    expect((await scene.groundPartQuery('cable', { ...query, foreground: [toGrid(90, 106)], within: { part: 'panel' } })).status).toBe('resolved');
    const part = scene.getPart('cable')!;
    const alpha = part.mask.resolveWorkingMask();
    expect(count(alpha)).toBeGreaterThan(0);
    expect(count(alpha) - count(alpha, panel), 'pixels outside within').toBe(0);
    const fence = part.writeScope!('working', { x: 0, y: 0, width, height }, { width, height });
    expect(count(fence) - count(fence, panel), 'write scope outside within').toBe(0);
  });

  it('is missing when no candidate respects the clicks, or the device has no point segmenter', async () => {
    const scene = model(canvas(), tools);
    const blocked = await scene.groundPartQuery('cable', { ...query, background: [toGrid(100, 106)] });
    expect(blocked.status).toBe('missing');
    const bare = model(canvas(), { segmentText: tools.segmentText });
    expect((await bare.groundPartQuery('cable', query)).status).toBe('missing');
  });
});

describe('attached-shadow', () => {
  // A dark box casting a soft shadow to its right; a dark navy product touches the shadow's far end.
  function shadowScene() {
    const data = canvas(5);
    const box = rect(100, 90, 150, 150);
    const navy = rect(185, 90, 215, 150);
    for (let y = 90; y < 150; y++) {
      for (let x = 150; x < 185; x++) {
        const ratio = 0.5 + 0.5 * ((x - 150) / 35) ** 1.2;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c]! * ratio);
      }
    }
    for (let i = 0; i < n; i++) {
      if (box[i]) data.set([38, 36, 34, 255], i * 4);
      if (navy[i]) data.set([24, 30, 70, 255], i * 4);
    }
    const scene = model(data, {
      segmentText: async noun => (noun === 'box' ? [raw(box)] : noun === 'navy case' ? [raw(navy)] : []),
    });
    return { scene, box, navy, shadow: rect(150, 90, 180, 150) };
  }

  it('grounds the cast shadow of a grounded part and never the touching dark neighbour', async () => {
    const { scene, box, navy, shadow } = shadowScene();
    expect((await scene.groundPartQuery('navy', { kind: 'find', noun: 'navy case', count: 'one' })).status).toBe('resolved');
    expect((await scene.groundPartQuery('box', { kind: 'find', noun: 'box', count: 'one' })).status).toBe('resolved');
    const result = await scene.groundPartQuery('box-shadow', { kind: 'attached-shadow', of: { part: 'box' } });
    expect(result.status, result.status === 'missing' ? result.reason : '').toBe('resolved');
    const part = scene.getPart('box-shadow')!;
    expect(part.kind).toBe('cast-shadow');
    const alpha = part.mask.resolveWorkingMask();
    console.info(`[attached-shadow] shadow=${count(alpha, shadow)}/${count(shadow)} box=${count(alpha, box)} navy=${count(alpha, navy)}`);
    expect(count(alpha, shadow)).toBeGreaterThan(count(shadow) * 0.5);
    expect(count(alpha, box), 'pixels on the object itself').toBe(0);
    expect(count(alpha, navy), 'pixels on the dark neighbour').toBe(0);
  });

  it('is missing when the part has no shadow or does not exist', async () => {
    const plain = model(canvas(), { segmentText: async () => [raw(rect(100, 90, 150, 150))] });
    await plain.groundPartQuery('box', { kind: 'find', noun: 'box', count: 'one' });
    expect((await plain.groundPartQuery('s', { kind: 'attached-shadow', of: { part: 'box' } })).status).toBe('missing');
    expect((await plain.groundPartQuery('s', { kind: 'attached-shadow', of: { part: 'nothing' } })).status).toBe('missing');
  });
});

describe('color-region', () => {
  // A wine stain inside the box; the same colour outside the box and a second unconnected spot inside it.
  function stainScene() {
    const data = canvas(9);
    const stain = disc(120, 120, 9);
    const twin = disc(240, 120, 9);
    const other = disc(150, 150, 4);
    for (let i = 0; i < n; i++) if (stain[i] || twin[i] || other[i]) data.set([128, 40, 62, 255], i * 4);
    return { data, stain, twin, other };
  }
  const near = { left: Math.round(95 * 10000 / width), top: Math.round(100 * 10000 / height), right: Math.round(170 * 10000 / width), bottom: Math.round(165 * 10000 / height) };

  it('selects the matching colour connected to the seed, inside the box only', async () => {
    const { data, stain, twin, other } = stainScene();
    const scene = model(data, {});
    const result = await scene.groundPartQuery('stain', { kind: 'color-region', seed: toGrid(120, 120), near });
    expect(result.status, result.status === 'missing' ? result.reason : '').toBe('resolved');
    const part = scene.getPart('stain')!;
    const alpha = part.mask.resolveWorkingMask();
    // Thin-line suppression trims the disc's single-pixel tips; everything selected is stain.
    expect(count(alpha, stain)).toBeGreaterThan(count(stain) * 0.95);
    expect(count(alpha, twin), 'same colour outside the box').toBe(0);
    expect(count(alpha, other), 'unconnected spot').toBe(0);
    expect(count(alpha)).toBe(count(alpha, stain));
    const fence = part.writeScope!('working', { x: 0, y: 0, width, height }, { width, height });
    const box = rect(Math.floor(95), Math.floor(100), 170, 165);
    expect(count(fence) - count(fence, box), 'write scope outside the box').toBe(0);
  });

  it('refuses a seed on the surface itself (the match floods the box)', async () => {
    const { data } = stainScene();
    const result = await model(data, {}).groundPartQuery('stain', { kind: 'color-region', seed: toGrid(100, 105), near });
    expect(result.status).toBe('missing');
  });

  // A r=15 stain boxed tightly fills ~70% of its box: the flood test reads the box padded by half its side, so it is a
  // mark against its surround, while a seed on the table in the same box still floods the padded window.
  it('resolves a r=15 stain in a tight box and still refuses a background seed in that box', async () => {
    const data = canvas(11);
    const stain = disc(160, 120, 15);
    for (let i = 0; i < n; i++) if (stain[i]) data.set([128, 40, 62, 255], i * 4);
    const tight = { left: Math.round(144 * 10000 / width), top: Math.round(104 * 10000 / height), right: Math.round(177 * 10000 / width), bottom: Math.round(137 * 10000 / height) };
    const scene = model(data, {});
    const result = await scene.groundPartQuery('stain', { kind: 'color-region', seed: toGrid(160, 120), near: tight });
    expect(result.status, result.status === 'missing' ? result.reason : '').toBe('resolved');
    const alpha = scene.getPart('stain')!.mask.resolveWorkingMask();
    const boxPx = rect(144, 104, 177, 137);
    console.info(`[color-region tight] stain=${count(alpha, stain)}/${count(stain)} outsideBox=${count(alpha) - count(alpha, boxPx)} boxShare=${(count(stain) / count(boxPx)).toFixed(2)}`);
    expect(count(stain) / count(boxPx)).toBeGreaterThan(0.6);
    expect(count(alpha, stain)).toBeGreaterThan(count(stain) * 0.95);
    expect(count(alpha) - count(alpha, stain), 'pixels off the stain').toBe(0);
    expect(count(alpha) - count(alpha, boxPx), 'pixels outside near').toBe(0);
    const background = await model(data, {}).groundPartQuery('bg', { kind: 'color-region', seed: toGrid(146, 106), near: tight });
    expect(background.status).toBe('missing');
  });
});

describe('scattered-defects', () => {
  // Light crumbs on a grey table: some inside the near box, some outside; a protected white label among them.
  function crumbScene(seed = 4) {
    const rand = prng(seed);
    const data = canvas(seed, [120, 112, 104]);
    const crumbs: number[][] = [];
    while (crumbs.length < 24) {
      const cx = 8 + Math.floor(rand() * (width - 16)), cy = 70 + Math.floor(rand() * (height - 80));
      if (crumbs.some(([x, y]) => Math.abs(x! - cx) < 14 && Math.abs(y! - cy) < 14)) continue;
      if (cx > 140 && cx < 190 && cy > 100 && cy < 140) continue;
      crumbs.push([cx, cy]);
    }
    const crumbMask = new Uint8Array(n);
    for (const [cx, cy] of crumbs) for (let y = cy! - 1; y <= cy! + 1; y++) for (let x = cx! - 2; x <= cx! + 1; x++) crumbMask[y * width + x] = 255;
    const label = rect(150, 110, 180, 130);
    for (let i = 0; i < n; i++) {
      if (crumbMask[i]) data.set([214, 204, 182, 255], i * 4);
      if (label[i]) data.set([236, 236, 232, 255], i * 4);
    }
    const table = rect(0, 60, width, height);
    return { data, crumbMask, label, table };
  }

  it('finds crumbs on the grounded surface inside near only, never on a protected label', async () => {
    const { data, crumbMask, label, table } = crumbScene();
    const scene = model(data, {
      segmentText: async noun => (noun === 'table' ? [raw(table)] : noun === 'label' ? [raw(label)] : []),
    });
    await scene.groundPartQuery('table', { kind: 'find', noun: 'table', count: 'one' });
    // A product-kind part the search must keep clear of, registered the way a planner pick would be.
    await scene.groundPartQuery('label', { kind: 'find', noun: 'label', count: 'one' });
    const nearPx = rect(0, 60, 160, height);
    const result = await scene.groundPartQuery('specks', {
      kind: 'scattered-defects', surface: { part: 'table' }, near: { left: 0, top: 2500, right: 5000, bottom: 10000 },
    }, undefined, { goal: 'Remove the crumbs, keep the label.' });
    expect(result.status, result.status === 'missing' ? result.reason : '').toBe('resolved');
    const alpha = scene.getPart('specks')!.mask.resolveWorkingMask();
    const inside = Uint8Array.from(crumbMask, (v, i) => (v && nearPx[i] ? 255 : 0));
    console.info(`[scattered-defects] inside=${count(alpha, inside)}/${count(inside)} outsideNear=${count(alpha) - count(alpha, nearPx)} label=${count(alpha, label)}`);
    expect(count(alpha, inside)).toBeGreaterThan(count(inside) * 0.8);
    expect(count(alpha) - count(alpha, nearPx), 'pixels outside near').toBe(0);
    expect(count(alpha, label), 'pixels on the protected label').toBe(0);
  });

  // A review box drawn around one missed speck: one is enough there, while a whole-surface search still wants a scatter.
  it('resolves a single speck inside near, and needs more than one without near', async () => {
    const data = canvas(5, [120, 112, 104]);
    const speck = rect(98, 149, 102, 152);
    for (let i = 0; i < n; i++) if (speck[i]) data.set([214, 204, 182, 255], i * 4);
    const table = rect(0, 60, width, height);
    const scene = model(data, { segmentText: async noun => (noun === 'table' ? [raw(table)] : []) });
    await scene.groundPartQuery('table', { kind: 'find', noun: 'table', count: 'one' });
    const nearPx = rect(80, 130, 120, 170);
    const result = await scene.groundPartQuery('speck', {
      kind: 'scattered-defects', surface: { part: 'table' },
      near: { left: Math.round(80 * 10000 / width), top: Math.round(130 * 10000 / height), right: Math.round(120 * 10000 / width), bottom: Math.round(170 * 10000 / height) },
    });
    expect(result.status, result.status === 'missing' ? result.reason : '').toBe('resolved');
    const alpha = scene.getPart('speck')!.mask.resolveWorkingMask();
    console.info(`[scattered-defects one] speck=${count(alpha, speck)}/${count(speck)} outsideNear=${count(alpha) - count(alpha, nearPx)}`);
    expect(count(alpha, speck)).toBe(count(speck));
    expect(count(alpha) - count(alpha, nearPx), 'pixels outside near').toBe(0);
    const whole = await scene.groundPartQuery('specks', { kind: 'scattered-defects', surface: { part: 'table' } });
    expect(whole.status).toBe('missing');
  });

  it('the strip search equals the whole-frame search when no chroma pass runs, and stays inside its strip', () => {
    const { data, table } = crumbScene(6);
    const surface = Uint8Array.from(table, v => (v ? 1 : 0));
    const within = rect(0, 150, width, 200);
    const source = { width, height, data };
    const full = findSmallDefects({ source, surface, within, polarity: 'light', plural: true });
    const strip = findSmallDefectsInStrip({ source, surface, protect: null, within, polarity: 'light', plural: true });
    expect(full.status).toBe('found');
    expect(strip.status).toBe('found');
    if (full.status !== 'found' || strip.status !== 'found') return;
    expect(strip.count).toBe(full.count);
    expect(Buffer.from(strip.core).equals(Buffer.from(full.core))).toBe(true);
    expect(Buffer.from(strip.alpha).equals(Buffer.from(full.alpha))).toBe(true);
  });
});

describe('the crumbs find route after moving onto findSmallDefects', () => {
  // Mask hashes measured on main 1cdd7599f (pre-change groundScatteredSpecks) with this exact fixture.
  const MAIN = {
    whole: '27442ee089e78aedbea485bee14e5da9bd84f268577767ee0a6b76b27bd50f73',
    near: '8ba64eedc49231804205cc27258743f276059aab42de86d7fd8d47d3aa85df11',
  };

  it.each([['whole', null], ['near', { left: 0, top: 2500, right: 6000, bottom: 10000 }]] as const)('writes the same mask bytes as main (%s)', async (name, near) => {
    const rand = prng(8);
    const data = canvas(8, [120, 112, 104]);
    const crumbs = new Uint8Array(n);
    for (let k = 0; k < 30; k++) {
      const cx = 6 + Math.floor(rand() * (width - 12)), cy = 66 + Math.floor(rand() * (height - 72));
      for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) crumbs[y * width + x] = 1;
    }
    const mug = disc(160, 150, 30);
    for (let i = 0; i < n; i++) {
      if (crumbs[i] && !mug[i]) data.set([216, 200, 170, 255], i * 4);
      if (mug[i]) data.set([90, 120, 80, 255], i * 4);
    }
    const table = Uint8Array.from(rect(0, 60, width, height), (v, i) => (v && !mug[i] ? 255 : 0));
    const scene = model(data, { segmentText: async noun => (noun === 'table' ? [raw(table)] : noun === 'mug' ? [raw(mug)] : []) });
    const result = await scene.groundPartQuery('crumbs', { kind: 'find', noun: 'crumbs on the table', count: 'all', ...(near ? { near } : {}) },
      undefined, { goal: 'Remove the crumbs, keep the mug.' });
    expect(result.status).toBe('resolved');
    const got = scene.getPart('crumbs')!.mask.resolveWorkingMask();
    const hash = createHash('sha256').update(got).digest('hex');
    console.info(`[crumbs-identity] ${name} ${hash} pixels=${count(got)}`);
    expect(hash).toBe(MAIN[name]);
  });
});
