import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import * as matte from '@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte';
import { computeSubjectCutout } from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';
import { cutTileSubject } from '@/ui/automation/agentRun/creative/partner/askSetTilePure';
import { applyAskSetFullSizeToActiveDocument } from './askSetFullSizeKeep';
import { renderSetTilePreviewInWorker } from './askSetWorkerOps';

// The subject model finds no person in a product photo.
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({
  LocalSegmentationRuntime: class {
    initialize = () => Promise.resolve();
    dispose = () => undefined;
    segmentSubjectAndFace = () => Promise.resolve({ face: null, subject: null });
  },
}));

const fill = { rgb: [255, 255, 255] as const, hex: '#ffffff', label: '', transparent: true, frameSubject: false, margin: 0, shadow: 'none' as const };

const initialEditorState = useEditorStore.getState();
afterEach(() => useEditorStore.setState(initialEditorState, true));

describe('labels in the backdrop colour, and real gaps', () => {
  type Rgb = readonly [number, number, number];
  type Field = (x: number, y: number) => number;
  type BackdropKind = 'even' | 'lit' | 'dark';
  const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const sbox = (cx: number, cy: number, w: number, h: number, r = 0): Field => (x, y) => {
    const dx = Math.abs(x - cx) - w / 2 + r, dy = Math.abs(y - cy) - h / 2 + r;
    return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
  };
  const disc = (cx: number, cy: number, r: number): Field => (x, y) => Math.hypot(x - cx, y - cy) - r;
  const oval = (cx: number, cy: number, rx: number, ry: number): Field => (x, y) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
  const diamond = (cx: number, cy: number, rx: number, ry: number): Field => (x, y) => (Math.abs(x - cx) / rx + Math.abs(y - cy) / ry - 1) * Math.min(rx, ry);
  const ring = (cx: number, cy: number, r: number, thick: number): Field => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - thick / 2;
  const union = (...fs: Field[]): Field => (x, y) => Math.min(...fs.map(f => f(x, y)));
  const subtract = (a: Field, b: Field): Field => (x, y) => Math.max(a(x, y), -b(x, y));
  const hash = (x: number, y: number) => {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const downsample = (rgba: Uint8Array, w: number, h: number, maxEdge: number) => {
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const dw = Math.max(1, Math.round(w * scale)), dh = Math.max(1, Math.round(h * scale));
    const data = new Uint8Array(dw * dh * 4);
    for (let y = 0; y < dh; y++) {
      const sy0 = Math.floor((y * h) / dh), sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * h) / dh));
      for (let x = 0; x < dw; x++) {
        const sx0 = Math.floor((x * w) / dw), sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * w) / dw));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
          const p = (sy * w + sx) * 4;
          r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; a += rgba[p + 3]!; n++;
        }
        const o = (y * dw + x) * 4;
        data[o] = Math.round(r / n); data[o + 1] = Math.round(g / n); data[o + 2] = Math.round(b / n); data[o + 3] = Math.round(a / n);
      }
    }
    return { width: dw, height: dh, data };
  };
  const bgAt = (kind: BackdropKind, x: number, y: number): Rgb => {
    if (kind === 'even') return [206, 208, 210];
    if (kind === 'lit') {
      const light = 1 + 0.25 * Math.exp(-(((x - 0.55) ** 2 + (y - 0.42) ** 2) / (2 * 0.18 ** 2)));
      return [184 * light, 186 * light, 190 * light];
    }
    const glow = 1 + 0.35 * Math.exp(-(((x - 0.52) ** 2 + (y - 0.45) ** 2) / (2 * 0.22 ** 2)));
    return [54 * glow, 56 * glow, 62 * glow];
  };
  const bgCache = new Map<string, Float32Array>();
  const backdropPlane = (kind: BackdropKind, size: number) => {
    const key = `${kind}:${size}`;
    const cached = bgCache.get(key);
    if (cached) return cached;
    const out = new Float32Array(size * size * 3);
    for (let py = 0; py < size; py++) {
      const y = (py + 0.5) / size;
      for (let px = 0; px < size; px++) {
        const x = (px + 0.5) / size, o = (py * size + px) * 3;
        const [r, g, b] = bgAt(kind, x, y);
        const n = (hash(px, py) - 0.5) * 1.6;
        out[o] = r + n; out[o + 1] = g + n; out[o + 2] = b + n;
      }
    }
    bgCache.set(key, out);
    return out;
  };
  const drawScene = (body: Field, probe: Field, label: Field | null, fgColor: Rgb, backdrop: BackdropKind, size: number) => {
    const rgba = new Uint8Array(size * size * 4).fill(255), truth = new Uint8Array(size * size), probeMask = new Uint8Array(size * size);
    const bg = backdropPlane(backdrop, size);
    const fg: Rgb = backdrop === 'dark' ? [216, 176, 78] : fgColor;
    for (let py = 0; py < size; py++) {
      const y = (py + 0.5) / size;
      for (let px = 0; px < size; px++) {
        const x = (px + 0.5) / size, i = py * size + px, b0 = i * 3, p = i * 4;
        const cover = clamp(0.5 - body(x, y) * size);
        truth[i] = Math.round(cover * 255);
        if (probe(x, y) <= -2 / size) probeMask[i] = 1;
        const isLabel = label !== null && label(x, y) <= 0;
        if (cover === 0 || isLabel) {
          rgba[p] = clamp(Math.round(bg[b0]!), 0, 255);
          rgba[p + 1] = clamp(Math.round(bg[b0 + 1]!), 0, 255);
          rgba[p + 2] = clamp(Math.round(bg[b0 + 2]!), 0, 255);
        } else {
          rgba[p] = clamp(Math.round(bg[b0]! * (1 - cover) + fg[0]! * cover), 0, 255);
          rgba[p + 1] = clamp(Math.round(bg[b0 + 1]! * (1 - cover) + fg[1]! * cover), 0, 255);
          rgba[p + 2] = clamp(Math.round(bg[b0 + 2]! * (1 - cover) + fg[2]! * cover), 0, 255);
        }
      }
    }
    return { width: size, height: size, rgba, truth, probe: probeMask };
  };
  const measure = (truth: Uint8Array, alpha: Uint8Array, probe: Uint8Array) => {
    let prod = 0, lost = 0, probeN = 0, probeOpen = 0;
    for (let i = 0; i < truth.length; i++) {
      if (truth[i]! >= 128) { prod++; if (alpha[i]! < 128) lost++; }
      if (probe[i]) { probeN++; if (alpha[i]! < 128) probeOpen++; }
    }
    return { lostPct: (100 * lost) / Math.max(1, prod), probeOpenPct: (100 * probeOpen) / Math.max(1, probeN) };
  };
  const runSet = async (drawn: ReturnType<typeof drawScene>, passSeedOpenings = true) => {
    const work = downsample(drawn.rgba, drawn.width, drawn.height, 768);
    const { seed } = await cutTileSubject(
      { computeSubjectCutout } as unknown as Parameters<typeof cutTileSubject>[0],
      { width: work.width, height: work.height, data: work.data }, 'photo', new AbortController().signal,
    );
    const keepRun = async (skipRelease: boolean) => {
      useEditorStore.getState().setDocument(createDocument({
        name: 'Photo', width: drawn.width, height: drawn.height,
        layers: [createRasterLayer({ name: 'Photo', width: drawn.width, height: drawn.height })],
      }));
      let uploaded: Uint8Array | null = null;
      const renderer = {
        readCompositePixelsSrgb: () => ({ width: drawn.width, height: drawn.height, data: drawn.rgba }),
        captureCompositeSample: () => ({ width: work.width, height: work.height, data: work.data }),
        uploadPixelsToLayer: (_id: string, _w: number, _h: number, px: Uint8Array) => { uploaded = px.slice(); },
        uploadMaskDataTopDown: vi.fn(), resources: { ensureLayerSourceTexture: vi.fn(), dispose: vi.fn() }, invalidate: () => undefined,
      } as unknown as Compositor;
      await applyAskSetFullSizeToActiveDocument(renderer, {
        label: 'Cut out', operations: [], backgroundFill: fill,
        cutout: { ...seed!, seed: null, seedGrid: null, faceUnchecked: skipRelease ? true : seed!.faceUnchecked },
      });
      return Uint8Array.from({ length: drawn.width * drawn.height }, (_, i) => uploaded![i * 4 + 3]!);
    };
    const mainKeep = measure(drawn.truth, await keepRun(true), drawn.probe);
    const finKeep = measure(drawn.truth, await keepRun(false), drawn.probe);
    const draftOut = await renderSetTilePreviewInWorker({
      width: work.width, height: work.height, rgba: work.data,
      cutoutAlpha: seed!.workingAlpha, cutoutWidth: seed!.workingWidth, cutoutHeight: seed!.workingHeight,
      hasFace: seed!.hasFace, faceUnchecked: seed!.faceUnchecked,
      ...(passSeedOpenings ? { litBackdropChecked: seed!.litBackdropChecked, cutoutOpenings: seed!.openings } : {}),
      matteConfidence: 'high', sourceBorderContact: 0,
      backgroundFill: fill, operations: [], previewMaxEdge: 320,
    });
    const draftDec = await decodeRgba8Png(draftOut.afterPng);
    const probe320 = new Uint8Array(320 * 320), truth320 = new Uint8Array(320 * 320);
    for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
      const sx = Math.min(drawn.width - 1, Math.floor((x + 0.5) * drawn.width / 320));
      const sy = Math.min(drawn.height - 1, Math.floor((y + 0.5) * drawn.height / 320));
      probe320[y * 320 + x] = drawn.probe[sy * drawn.width + sx]!;
      truth320[y * 320 + x] = drawn.truth[sy * drawn.width + sx]!;
    }
    const finDraft = measure(truth320, Uint8Array.from({ length: 320 * 320 }, (_, i) => draftDec.data[i * 4 + 3]!), probe320);
    return { mainKeep, finKeep, finDraft };
  };

  const mug = union(sbox(0.46, 0.55, 0.32, 0.4, 0.03), ring(0.63, 0.53, 0.09, 0.035));
  const bodyBox = sbox(0.5, 0.55, 0.44, 0.38, 0.015);
  const labels: { name: string; body: Field; label: Field; fg: Rgb }[] = [
    ...([['small', 0.032], ['medium', 0.055], ['large', 0.08]] as const).flatMap(([sz, r]) =>
      ([['edge', 0.28 + 0.025 + r], ['central', 0.5]] as const).map(([pos, cx]) => ({ name: `round-${pos}-${sz}`, body: bodyBox, label: disc(cx, 0.55, r), fg: [68, 108, 138] as Rgb }))),
    ...([['small', 0.08, 0.028], ['medium', 0.14, 0.05], ['large', 0.18, 0.064]] as const).flatMap(([sz, w, r]) =>
      ([['edge', 0.28 + 0.025 + w / 2], ['central', 0.5]] as const).map(([pos, cx]) => ({ name: `rrect-${pos}-${sz}`, body: bodyBox, label: sbox(cx, 0.55, w, w, r), fg: [72, 96, 134] as Rgb }))),
    ...([['small', 0.14, 0.035], ['medium', 0.22, 0.05], ['large', 0.30, 0.07]] as const).flatMap(([sz, w, h]) =>
      ([['edge', 0.36 + 0.025 + h / 2], ['central', 0.55]] as const).map(([pos, cy]) => ({ name: `bar-${pos}-${sz}`, body: bodyBox, label: sbox(0.5, cy, w, h, h * 0.25), fg: [148, 72, 62] as Rgb }))),
  ];
  const mugHole = subtract(disc(0.63, 0.53, 0.072), sbox(0.46, 0.55, 0.32, 0.4, 0.03));
  const basketHoles = union(
    subtract(disc(0.5, 0.45, 0.135), sbox(0.5, 0.62, 0.36, 0.28, 0.03)),
    diamond(0.41, 0.56, 0.068, 0.048), diamond(0.59, 0.56, 0.068, 0.048),
    diamond(0.41, 0.68, 0.068, 0.048), diamond(0.59, 0.68, 0.068, 0.048),
  );
  const basketBody = subtract(union(sbox(0.5, 0.62, 0.36, 0.28, 0.03), ring(0.5, 0.45, 0.15, 0.03)), basketHoles);
  const chairSlots = union(oval(0.38, 0.46, 0.038, 0.11), oval(0.50, 0.46, 0.038, 0.11), oval(0.62, 0.46, 0.038, 0.11));
  const chairBody = union(
    subtract(sbox(0.5, 0.46, 0.38, 0.28, 0.04), chairSlots),
    sbox(0.5, 0.63, 0.40, 0.05, 0.01), sbox(0.33, 0.74, 0.04, 0.20, 0.008), sbox(0.67, 0.74, 0.04, 0.20, 0.008),
  );
  const scissorsHoles = union(disc(0.39, 0.64, 0.065), disc(0.61, 0.64, 0.065));
  const scissorsBody = union(
    ring(0.39, 0.64, 0.08, 0.028), ring(0.61, 0.64, 0.08, 0.028),
    sbox(0.5, 0.40, 0.07, 0.34, 0.02), sbox(0.44, 0.54, 0.04, 0.08, 0.01), sbox(0.56, 0.54, 0.04, 0.08, 0.01),
  );
  const openings: { name: string; body: Field; hole: Field; fg: Rgb }[] = [
    { name: 'mug-handle', body: mug, hole: mugHole, fg: [148, 76, 56] },
    { name: 'basket', body: basketBody, hole: basketHoles, fg: [152, 108, 60] },
    { name: 'chair-back', body: chairBody, hole: chairSlots, fg: [120, 74, 46] },
    { name: 'scissors', body: scissorsBody, hole: scissorsHoles, fg: [68, 88, 126] },
  ];
  const backdrops: BackdropKind[] = ['even', 'lit', 'dark'];

  it('keeps an off-center round label and a rounded-rect (0.89 fill) label in the backdrop colour, matching main and draft', async () => {
    const f1Label = disc(0.385, 0.55, 0.055);
    // Also exercise Draft without precomputed cutoutOpenings so the fallback path proves parity too.
    const f1 = await runSet(drawScene(mug, f1Label, f1Label, [68, 108, 138], 'lit', 1024), false);
    expect(f1.mainKeep.lostPct).toBeLessThan(1.0);
    expect(f1.finKeep.lostPct - f1.mainKeep.lostPct).toBeLessThanOrEqual(0.3);
    expect(Math.abs(f1.finKeep.probeOpenPct - f1.finDraft.probeOpenPct)).toBeLessThan(5);

    const f2Label = sbox(0.39, 0.55, 0.16, 0.16, 0.057);
    const f2 = await runSet(drawScene(sbox(0.5, 0.55, 0.44, 0.36, 0.01), f2Label, f2Label, [72, 96, 134], 'lit', 1024), false);
    expect(f2.mainKeep.lostPct).toBeLessThan(0.2);
    expect(f2.finDraft.lostPct).toBeLessThan(1.0);
    expect(f2.finKeep.lostPct - f2.mainKeep.lostPct).toBeLessThanOrEqual(0.3);
    expect(Math.abs(f2.finKeep.probeOpenPct - f2.finDraft.probeOpenPct)).toBeLessThan(5);
  }, 180_000);

  it.each(backdrops.map((backdrop, b) => [backdrop, b] as const))('keeps labels in the backdrop colour on an %s backdrop', async (backdrop, b) => {
    for (const [idx, item] of labels.entries()) {
      const drawn = drawScene(item.body, item.label, item.label, item.fg, backdrop, 512);
      const whole = Uint8Array.from(drawn.truth, v => (v >= 128 ? 255 : 0));
      expect(matte.planCutoutOpenings(512, 512, drawn.rgba, whole).opened, item.name).toBeNull();
      if (idx !== b * 6 + 2) continue;
      const { finKeep, mainKeep, finDraft } = await runSet(drawn);
      expect(finKeep.lostPct - mainKeep.lostPct, item.name).toBeLessThanOrEqual(0.3);
      expect(finKeep.probeOpenPct, item.name).toBeLessThanOrEqual(mainKeep.probeOpenPct + 2);
      expect(Math.abs(finKeep.probeOpenPct - finDraft.probeOpenPct), item.name).toBeLessThan(5);
    }
  });

  it('opens real gaps, alike in the draft and in Keep', async () => {
    for (const [idx, item] of openings.entries()) {
      const { finKeep, mainKeep, finDraft } = await runSet(drawScene(item.body, item.hole, null, item.fg, backdrops[idx % 3]!, 512));
      expect(finKeep.lostPct - mainKeep.lostPct, item.name).toBeLessThanOrEqual(0.3);
      expect(Math.abs(finKeep.probeOpenPct - finDraft.probeOpenPct), item.name).toBeLessThan(12);
      expect(finKeep.probeOpenPct, item.name).toBeGreaterThanOrEqual(mainKeep.probeOpenPct - 2);
    }
    // One plan opens the same gaps in a matte that held them, at the draft's size and at Keep's.
    for (const item of openings) {
      const fillHole = (size: number, truth: Uint8Array) => {
        const out = new Uint8Array(size * size);
        for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
          const i = py * size + px;
          out[i] = truth[i]! >= 128 || item.hole((px + 0.5) / size, (py + 0.5) / size) <= 3 / size ? 255 : 0;
        }
        return out;
      };
      const d320 = drawScene(item.body, item.hole, null, item.fg, 'even', 320);
      const d800 = drawScene(item.body, item.hole, null, item.fg, 'even', 800);
      const a320 = fillHole(320, d320.truth), a800 = fillHole(800, d800.truth);
      const plan = matte.planCutoutOpenings(800, 800, d800.rgba, a800);
      expect(plan.opened, `coarse plan opens ${item.name}`).not.toBeNull();
      matte.releaseBackdropInMatte(320, 320, d320.rgba, a320, plan);
      matte.releaseBackdropInMatte(800, 800, d800.rgba, a800, plan);
      expect(measure(d320.truth, a320, d320.probe).probeOpenPct, `coarse 320 ${item.name}`).toBeGreaterThan(85);
      expect(measure(d800.truth, a800, d800.probe).probeOpenPct, `coarse 800 ${item.name}`).toBeGreaterThan(85);
      expect(measure(d800.truth, a800, d800.probe).lostPct, `coarse 800 lost ${item.name}`).toBeLessThan(0.3);
    }
  }, 180_000);
});
