/**
 * Live evaluation of the add-a-graphic route (`graphicPrintRoute.ts`) on generated demo photos. Eval only.
 *
 *   prepare <root> <probe-graphic-dir> [--arms tight:0.1,loose:0.3] [--graphics kite,fern] [--repeats 3] [--cap 6]
 *     Local placement per product and graphic, the route's plan (surface check, mask, prompt), and
 *     <root>/<run>/job.json for nb3Client.ts. A refused surface produces no call.
 *   judge <root> <probe-graphic-dir> <run>
 *     Runs `judgeGraphicPrint` on every saved reply; writes <root>/<run>/results.json and per-case tiles
 *     (clean, local, raw reply, composite) under <root>/<run>/tiles/.
 *
 * Photos are the saved nb3 probe inputs (generated demo products); graphics are synthetic test marks.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import type { QuadCorners } from '@/lib/homography';
import { fitSurfaceArtwork, paintBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import { assetInkColours } from '@/lib/automation/generalImage/graphicSubstrate';
import { judgeGraphicPrint, planGraphicPrint } from '@/lib/automation/generalImage/graphicPrintRoute';
import type { Rect, RgbaImage } from '@/lib/marketplace/types';

interface ProbeMeta { readonly products: { id: string; box: [number, number, number, number]; surface: string }[] }
interface Logos { readonly [id: string]: { file: string; inks: number[][] } }

function readPng(path: string): RgbaImage {
  if (/holdout|heldout/i.test(path)) throw new Error(`refusing held-out path: ${path}`);
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) };
}

function writePng(path: string, image: RgbaImage): void {
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data);
  writeFileSync(path, PNG.sync.write(png));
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

function project(source: RgbaImage, asset: RgbaImage, box: Rect): { image: RgbaImage; ink: Uint8Array } | null {
  const allowed = new Uint8Array(source.width * source.height);
  for (let y = box.y; y < box.y + box.height; y++) allowed.fill(255, y * source.width + box.x, y * source.width + box.x + box.width);
  const boxCorners: QuadCorners = [
    { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height },
  ];
  // Inset so the mask margin still lies inside the marked region.
  const corners = fitSurfaceArtwork(asset, boxCorners, Math.round(Math.min(box.width, box.height) * 0.08));
  if (!corners) return null;
  const placement = { kind: 'surface-quad', corners } as const;
  const surface = { finish: 'print' as const, panel: box };
  const image = paintBrandMark(source, asset, placement, { allowed, surface });
  const layer = paintBrandMark(source, asset, placement, { allowed, surface, inkLayer: true });
  if (!image || !layer) return null;
  const ink = new Uint8Array(source.width * source.height);
  for (let i = 0; i < ink.length; i++) ink[i] = layer.data[i * 4 + 3]!;
  return { image, ink };
}

function crop(image: RgbaImage, r: Rect): RgbaImage {
  const data = new Uint8Array(r.width * r.height * 4);
  for (let y = 0; y < r.height; y++) {
    const from = ((r.y + y) * image.width + r.x) * 4;
    data.set(image.data.subarray(from, from + r.width * 4), y * r.width * 4);
  }
  return { width: r.width, height: r.height, data };
}

function maskImage(mask: Uint8Array, width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < mask.length; i++) data.set([mask[i]!, mask[i]!, mask[i]!, 255], i * 4);
  return { width, height, data };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function flag(args: string[], name: string, fallback: string): string {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] ?? fallback : fallback;
}

interface Case { product: string; graphic: string; arm: string; margin: number; box: Rect; surface: string }

function setup(root: string, probe: string) {
  const meta = JSON.parse(readFileSync(join(probe, 'meta.json'), 'utf8')) as ProbeMeta;
  const logos = JSON.parse(readFileSync(join(root, 'inputs', 'logos.json'), 'utf8')) as Logos;
  const sources = new Map<string, RgbaImage>();
  const locals = new Map<string, ReturnType<typeof project>>();
  const source = (id: string) => sources.get(id) ?? sources.set(id, readPng(join(probe, 'inputs', `${id}.png`))).get(id)!;
  const opaque = (g: string) => readPng(join(root, 'inputs', logos[g]!.file));
  const local = (c: Case) => {
    const key = `${c.product}|${c.graphic}`;
    if (!locals.has(key)) locals.set(key, project(source(c.product), logoWithAlpha(opaque(c.graphic), logos[c.graphic]!.inks), c.box));
    return locals.get(key)!;
  };
  return { meta, logos, source, opaque, local };
}

function prepare(args: string[]): void {
  const [root, probe] = args as [string, string];
  const run = flag(args, '--run', 'run');
  const arms = flag(args, '--arms', 'tight:0.1').split(',').map(a => ({ arm: a.split(':')[0]!, margin: Number(a.split(':')[1]) }));
  const graphics = flag(args, '--graphics', 'kite,fern').split(',');
  const only = flag(args, '--products', '');
  const repeats = Number(flag(args, '--repeats', '3'));
  const dir = join(root, run);
  mkdirSync(join(dir, 'inputs'), { recursive: true });
  const { meta, source, opaque, local } = setup(root, probe);
  const calls: unknown[] = [];
  const cases: unknown[] = [];
  for (const product of meta.products) for (const graphic of graphics) for (const { arm, margin } of arms) {
    if (only && !only.split(',').includes(product.id)) continue;
    const [x0, y0, x1, y1] = product.box;
    const c: Case = { product: product.id, graphic, arm, margin, box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, surface: product.surface };
    const id = `${product.id}-${graphic}-${arm}`;
    const src = source(product.id);
    const placed = local(c);
    if (!placed) { cases.push({ ...c, id, refused: 'no-local-placement' }); continue; }
    const inks = assetInkColours(opaque(graphic));
    const plan = planGraphicPrint({ source: src, region: c.box, inkAlpha: placed.ink, inkColours: inks, surfaceWords: product.surface, maskMargin: margin });
    const substrate = plan.substrate && { median: plan.substrate.regionMedianHex, inks: plan.substrate.inks.map(i => ({ hex: i.hex, share: r3(i.share), dE: r3(i.deltaE), clashes: i.clashes })) };
    if (plan.refused) {
      cases.push({ ...c, id, refused: plan.reason, substrate });
      console.log(id, 'REFUSED before spend:', plan.reason, JSON.stringify(substrate));
      continue;
    }
    const maskPath = join(dir, 'inputs', `${id}_mask.png`);
    writePng(maskPath, maskImage(plan.mask, src.width, src.height));
    cases.push({ ...c, id, refused: null, substrate, marginPx: plan.marginPx, prompt: plan.prompt, repeats });
    for (let rep = 1; rep <= repeats; rep++) {
      calls.push({
        id: `${id}-r${rep}`,
        parts: [
          { image: join(probe, 'inputs', `${product.id}.png`), role: 'base_image' },
          { image: maskPath, role: 'mask' },
          { image: join(root, 'inputs', JSON.parse(readFileSync(join(root, 'inputs', 'logos.json'), 'utf8'))[graphic].file as string) },
          { text: plan.prompt },
        ],
        responseFormat: { mime_type: 'image/png', image_size: '2K' },
        generationConfig: { thinking_level: 'minimal' },
      });
    }
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases, null, 1));
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ outDir: join(dir, 'calls'), ledger: join(root, 'ledger.jsonl'), capUsd: Number(flag(args, '--cap', '6')), calls }, null, 1));
  console.log(`prepared ${cases.length} cases, ${calls.length} calls -> ${join(dir, 'job.json')}`);
}

function judge(args: string[]): void {
  const [root, probe, run] = args as [string, string, string];
  const dir = join(root, run);
  const { source, opaque, local } = setup(root, probe);
  const cases = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8')) as (Case & { id: string; refused: string | null; repeats?: number; marginPx?: number })[];
  mkdirSync(join(dir, 'tiles'), { recursive: true });
  const rows: Record<string, unknown>[] = [];
  for (const c of cases) {
    if (c.refused) { rows.push({ id: c.id, refused: c.refused }); continue; }
    const src = source(c.product);
    const placed = local(c)!;
    const inks = assetInkColours(opaque(c.graphic));
    const plan = planGraphicPrint({ source: src, region: c.box, inkAlpha: placed.ink, inkColours: inks, maskMargin: c.margin });
    if (plan.refused) throw new Error(`plan changed for ${c.id}`);
    for (let rep = 1; rep <= (c.repeats ?? 0); rep++) {
      const id = `${c.id}-r${rep}`;
      const file = join(dir, 'calls', id, 'out-0.png');
      if (!existsSync(file)) { rows.push({ id, error: 'no-reply' }); continue; }
      const paid = readPng(file);
      const started = performance.now();
      const verdict = judgeGraphicPrint({ before: src, paid, localProjection: placed.image, inkAlpha: placed.ink, mask: plan.mask, region: c.box, inkColours: inks });
      const ms = Math.round(performance.now() - started);
      // The pixel lock, counted: composite pixels outside the mask that differ from the original.
      let outsideChanged = 0;
      if (verdict.composite) for (let i = 0; i < plan.mask.length; i++) {
        if (plan.mask[i]) continue;
        for (let k = 0; k < 4; k++) if (verdict.composite.data[i * 4 + k] !== src.data[i * 4 + k]) { outsideChanged++; break; }
      }
      const m = verdict.fidelity?.measures;
      const row = {
        id, ms, accepted: verdict.accepted, reason: verdict.reason, failures: verdict.fidelity?.failures ?? [],
        surface: verdict.surface, warp: verdict.warp && Object.fromEntries(Object.entries(verdict.warp).map(([k, v]) => [k, r3(v)])),
        bendAtBound: verdict.bendAtBound, bendGain: r3(verdict.bendGain), outsideInk: r3(verdict.outsideInk), outsideChanged,
        ...(m ? {
          transform: { dx: r3(m.transform.dx), dy: r3(m.transform.dy), scale: r3(m.transform.scale), rot: r3(m.transform.rotationDeg) }, atBound: m.atBound,
          aniso: r3(m.anisotropy), warpGain: r3(m.warpGain), edgeF1: r3(m.edgeF1), extraInk: r3(m.extraInk), missingInk: r3(m.missingInk),
          colours: m.colours.map(x => ({ hex: x.hex, hue: x.hueDiffDeg === null ? null : r3(x.hueDiffDeg), chroma: r3(x.chromaRatio), dL: r3(x.lightnessShift), failed: x.failed })),
        } : {}),
      };
      rows.push(row);
      console.log(JSON.stringify(row));
      const pad = 30;
      const view: Rect = {
        x: Math.max(0, c.box.x - pad), y: Math.max(0, c.box.y - pad),
        width: Math.min(src.width, c.box.x + c.box.width + pad) - Math.max(0, c.box.x - pad),
        height: Math.min(src.height, c.box.y + c.box.height + pad) - Math.max(0, c.box.y - pad),
      };
      if (paid.width === src.width && paid.height === src.height) {
        if (rep === 1) { writePng(join(dir, 'tiles', `${c.id}_clean.png`), crop(src, view)); writePng(join(dir, 'tiles', `${c.id}_local.png`), crop(placed.image, view)); }
        writePng(join(dir, 'tiles', `${id}_paid.png`), crop(paid, view));
        if (verdict.composite) writePng(join(dir, 'tiles', `${id}_composite.png`), crop(verdict.composite, view));
      }
    }
  }
  writeFileSync(join(dir, 'results.json'), JSON.stringify(rows, null, 1));
  const judged = rows.filter(r => 'accepted' in r);
  console.log(`judged ${judged.length}; accepted ${judged.filter(r => r.accepted).length}; refused before spend ${rows.filter(r => 'refused' in r).length}`);
}

const [command, ...rest] = process.argv.slice(2).filter(a => a !== '--');
if (rest.some(a => /holdout|heldout/i.test(a))) throw new Error('refusing held-out path');
if (command === 'prepare') prepare(rest);
else if (command === 'judge') judge(rest);
else throw new Error('usage: graphicRouteEval.ts prepare|judge <root> <probe-graphic-dir> ...');
