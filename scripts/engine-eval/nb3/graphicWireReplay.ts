/**
 * Offline replay of saved paid graphic-print replies through `judgeGraphicPrint`. Eval only; no provider call.
 *
 *   vite-node scripts/engine-eval/nb3/graphicWireReplay.ts -- <core-root> <probe-dir> <wire-root> <out.json>
 *
 * Three saved sets, all on generated demo photos with synthetic marks:
 *   core   <core-root>/<run>/calls/<case>-rN/out-0.png, cases in <core-root>/<run>/cases.json (full-frame replies);
 *   probe  <probe-dir>/calls/<product>-rN/out-0.png, box masks in <probe-dir>/inputs (full-frame replies);
 *   wire   <wire-root>/runs/<tag>/<run>/paid-responses/call-x/ (the engine's crop window, its outline and its ink).
 * The wire set's on-device placement is re-drawn from the saved ink outline: the engine's placement there is an
 * upright rectangle, so the mark's ink box mapped onto the saved ink box reproduces it.
 *
 * Each row carries the verdict and the measures, so the colour rule can be compared with a graded set.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import type { QuadCorners } from '@/lib/homography';
import { alphaBounds, type GraphicFidelityOptions } from '@/lib/automation/generalImage/graphicFidelity';
import { judgeGraphicPrint, planGraphicPrint } from '@/lib/automation/generalImage/graphicPrintRoute';
import { assetInkColours } from '@/lib/automation/generalImage/graphicSubstrate';
import { fitSurfaceArtwork, paintBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import type { Rect, RgbaImage } from '@/lib/marketplace/types';

function readPng(path: string): RgbaImage {
  if (/holdout|heldout/i.test(path)) throw new Error(`refusing held-out path: ${path}`);
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) };
}

/** An opaque mark on white, unmixed per pixel as white plus the nearest of its known inks. */
function logoWithAlpha(logo: RgbaImage, inks: readonly number[][]): RgbaImage {
  const data = new Uint8Array(logo.data.length);
  for (let i = 0; i < logo.width * logo.height; i++) {
    const px = [logo.data[i * 4]!, logo.data[i * 4 + 1]!, logo.data[i * 4 + 2]!];
    let best = inks[0]!, bestAlpha = 0, bestErr = Infinity;
    for (const ink of inks) {
      let num = 0, den = 0;
      for (let c = 0; c < 3; c++) { num += (255 - px[c]!) * (255 - ink[c]!); den += (255 - ink[c]!) ** 2; }
      const alpha = Math.max(0, Math.min(1, num / den));
      let err = 0;
      for (let c = 0; c < 3; c++) err += (255 * (1 - alpha) + ink[c]! * alpha - px[c]!) ** 2;
      if (err < bestErr) { bestErr = err; best = ink; bestAlpha = alpha; }
    }
    data.set([best[0]!, best[1]!, best[2]!, Math.round(bestAlpha * 255)], i * 4);
  }
  return { width: logo.width, height: logo.height, data };
}

interface Placed { readonly image: RgbaImage; readonly ink: Uint8Array }

function paint(source: RgbaImage, asset: RgbaImage, corners: QuadCorners, panel: Rect): Placed | null {
  const allowed = new Uint8Array(source.width * source.height);
  for (let y = panel.y; y < panel.y + panel.height; y++) allowed.fill(255, y * source.width + panel.x, y * source.width + panel.x + panel.width);
  const placement = { kind: 'surface-quad', corners } as const;
  const surface = { finish: 'print' as const, panel };
  const image = paintBrandMark(source, asset, placement, { allowed, surface });
  const layer = paintBrandMark(source, asset, placement, { allowed, surface, inkLayer: true });
  if (!image || !layer) return null;
  const ink = new Uint8Array(source.width * source.height);
  for (let i = 0; i < ink.length; i++) ink[i] = layer.data[i * 4 + 3]!;
  return { image, ink };
}

function projectInBox(source: RgbaImage, asset: RgbaImage, box: Rect): Placed | null {
  const corners: QuadCorners = [
    { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height },
  ];
  const fitted = fitSurfaceArtwork(asset, corners, Math.round(Math.min(box.width, box.height) * 0.08));
  return fitted ? paint(source, asset, fitted, box) : null;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function row(id: string, grid: string, input: Parameters<typeof judgeGraphicPrint>[0], options: GraphicFidelityOptions | undefined): Record<string, unknown> {
  const verdict = judgeGraphicPrint(input, options);
  const m = verdict.fidelity?.measures;
  const inkBox = alphaBounds(input.inkAlpha, input.before.width, input.before.height);
  return {
    id, grid, accepted: verdict.accepted, reason: verdict.reason, failures: verdict.fidelity?.failures ?? [], bendAtBound: verdict.bendAtBound,
    surface: verdict.surface, warp: verdict.warp, bendGain: r3(verdict.bendGain), surfaceTint: m?.surfaceTint ?? null,
    inkWidth: inkBox?.width ?? 0, inkHeight: inkBox?.height ?? 0, outsideInk: r3(verdict.outsideInk),
    ...(m ? {
      aniso: r3(m.anisotropy), warpGain: r3(m.warpGain), edgeF1: r3(m.edgeF1), extraInk: r3(m.extraInk), missingInk: r3(m.missingInk), atBound: m.atBound,
      colours: m.colours.map(c => ({ ...c, hueDiffDeg: c.hueDiffDeg === null ? null : r3(c.hueDiffDeg), chromaRatio: r3(c.chromaRatio), lightnessShift: r3(c.lightnessShift), deltaE: r3(c.deltaE), share: r3(c.share) })),
    } : {}),
  };
}

function main(args: string[]): void {
  const [coreRoot, probeDir, wireRoot, out] = args as [string, string, string, string];
  if (args.some(a => /holdout|heldout/i.test(a))) throw new Error('refusing held-out path');
  // Calibration switch: `--absolute` replays the colour rule without the surface tint.
  const options: GraphicFidelityOptions | undefined = args.includes('--absolute') ? { colourRule: 'absolute' } : undefined;
  const logos = JSON.parse(readFileSync(join(coreRoot, 'inputs', 'logos.json'), 'utf8')) as Record<string, { file: string; inks: number[][] }>;
  const opaque = (g: string) => readPng(join(coreRoot, 'inputs', logos[g]!.file));
  const marks = new Map(Object.keys(logos).map(g => [g, logoWithAlpha(opaque(g), logos[g]!.inks)]));
  const inks = new Map(Object.keys(logos).map(g => [g, assetInkColours(opaque(g))]));
  const rows: Record<string, unknown>[] = [];

  // ── core ──
  for (const run of ['pilot', 'main', 'loose']) {
    const dir = join(coreRoot, run);
    if (!existsSync(join(dir, 'cases.json'))) continue;
    const cases = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8')) as { id: string; product: string; graphic: string; margin: number; box: Rect; refused: string | null; repeats?: number }[];
    for (const c of cases) {
      if (c.refused) continue;
      const source = readPng(join(probeDir, 'inputs', `${c.product}.png`));
      const placed = projectInBox(source, marks.get(c.graphic)!, c.box)!;
      const plan = planGraphicPrint({ source, region: c.box, inkAlpha: placed.ink, inkColours: inks.get(c.graphic)!, maskMargin: c.margin });
      if (plan.refused) throw new Error(`plan changed for ${c.id}`);
      for (let rep = 1; rep <= (c.repeats ?? 0); rep++) {
        const file = join(dir, 'calls', `${c.id}-r${String(rep)}`, 'out-0.png');
        if (!existsSync(file)) continue;
        rows.push(row(`core/${run}/${c.id}-r${String(rep)}`, 'frame', { before: source, paid: readPng(file), localProjection: placed.image, inkAlpha: placed.ink, mask: plan.mask, region: c.box, inkColours: inks.get(c.graphic)! }, options));
      }
    }
  }

  // ── probe (kite only, box mask) ──
  const meta = JSON.parse(readFileSync(join(probeDir, 'meta.json'), 'utf8')) as { products: { id: string; box: [number, number, number, number] }[] };
  for (const product of meta.products) {
    const [x0, y0, x1, y1] = product.box;
    const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    const source = readPng(join(probeDir, 'inputs', `${product.id}.png`));
    const placed = projectInBox(source, marks.get('kite')!, box);
    if (!placed) continue;
    const mask = new Uint8Array(source.width * source.height);
    for (let y = box.y; y < box.y + box.height; y++) mask.fill(255, y * source.width + box.x, y * source.width + box.x + box.width);
    for (const call of readdirSync(join(probeDir, 'calls')).filter(name => name.startsWith(`${product.id}-r`)).sort()) {
      const file = join(probeDir, 'calls', call, 'out-0.png');
      if (!existsSync(file)) continue;
      const paid = readPng(file);
      if (paid.width !== source.width || paid.height !== source.height) { rows.push({ id: `probe/${call}`, accepted: false, reason: 'size-mismatch', failures: [] }); continue; }
      rows.push(row(`probe/${call}`, 'frame', { before: source, paid, localProjection: placed.image, inkAlpha: placed.ink, mask, region: box, inkColours: inks.get('kite')! }, options));
    }
  }

  // ── wire ──
  const runsDir = join(wireRoot, 'runs');
  for (const tag of readdirSync(runsDir).sort()) for (const run of readdirSync(join(runsDir, tag)).sort()) {
    const base = join(runsDir, tag, run), responses = join(base, 'paid-responses');
    if (!existsSync(responses) || !existsSync(join(base, 'receipt.json'))) continue;
    const receipt = JSON.parse(readFileSync(join(base, 'receipt.json'), 'utf8')) as { imageReceipts: { disclosure: { cropRect: Rect } }[] };
    const graphic = run.includes('-fern-') ? 'fern' : 'kite';
    const name = run.replace(/-(kite|fern)-r\d+$/, '');
    const calls = readdirSync(responses).filter(n => n.startsWith('call-')).sort();
    calls.forEach((call, index) => {
      const dir = join(responses, call), rect = receipt.imageReceipts[index]?.disclosure.cropRect;
      if (!rect || !existsSync(join(dir, 'response-0-0.png'))) { console.log('skip rect', run); return; }
      const source = readPng(join(wireRoot, 'inputs', `${name}.png`));
      const reply = readPng(join(dir, 'response-0-0.png')), outline = readPng(join(dir, 'input-1.png')), zone = readPng(join(dir, 'replay-soft-zone.png'));
      const W = source.width;
      const paid = { width: W, height: source.height, data: new Uint8Array(source.data) };
      const mask = new Uint8Array(W * source.height);
      for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) {
        const from = (y * rect.width + x) * 4, to = (rect.y + y) * W + rect.x + x;
        paid.data.set(reply.data.subarray(from, from + 3), to * 4);
        if (outline.data[from]! > 0) mask[to] = 255;
      }
      const core = new Uint8Array(W * source.height);
      for (let i = 0; i < core.length; i++) if (zone.data[i * 4]! > 127) core[i] = 255;
      const coreBox = alphaBounds(core, W, source.height);
      const mark = marks.get(graphic)!;
      const markAlpha = new Uint8Array(mark.width * mark.height);
      for (let i = 0; i < markAlpha.length; i++) markAlpha[i] = mark.data[i * 4 + 3]! >= 128 ? 255 : 0;
      const markBox = alphaBounds(markAlpha, mark.width, mark.height);
      if (!coreBox || !markBox) { console.log('skip box', run); return; }
      const sx = coreBox.width / markBox.width, sy = coreBox.height / markBox.height;
      const left = coreBox.x - markBox.x * sx, top = coreBox.y - markBox.y * sy, right = left + mark.width * sx, bottom = top + mark.height * sy;
      const grow = Math.max(8, Math.round(0.15 * Math.min(coreBox.width, coreBox.height)));
      const region = { x: Math.max(0, coreBox.x - grow), y: Math.max(0, coreBox.y - grow), width: 0, height: 0 };
      region.width = Math.min(W, coreBox.x + coreBox.width + grow) - region.x;
      region.height = Math.min(source.height, coreBox.y + coreBox.height + grow) - region.y;
      const px0 = Math.max(0, Math.floor(Math.min(left, region.x)) - 2), py0 = Math.max(0, Math.floor(Math.min(top, region.y)) - 2);
      const panel = { x: px0, y: py0, width: Math.min(W, Math.ceil(Math.max(right, region.x + region.width)) + 2) - px0, height: Math.min(source.height, Math.ceil(Math.max(bottom, region.y + region.height)) + 2) - py0 };
      const placed = paint(source, mark, [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }], panel);
      if (!placed) { console.log('skip paint', run, JSON.stringify(region)); return; }
      rows.push(row(`wire/${tag}/${run}`, 'crop', { before: source, paid, localProjection: placed.image, inkAlpha: placed.ink, mask, region, inkColours: inks.get(graphic)! }, options));
    });
  }
  writeFileSync(out, JSON.stringify(rows, null, 1));
  console.log(`replayed ${String(rows.length)}; accepted ${String(rows.filter(r => r.accepted).length)}`);
}

main(process.argv.slice(2).filter(a => a !== '--'));
