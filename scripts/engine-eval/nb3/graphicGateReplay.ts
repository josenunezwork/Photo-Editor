/**
 * Offline replay ($0) of the add-a-graphic gates over the saved nb3 probe replies (probe 3, graphic/).
 *
 * For each product: the substrate gate (`assetInkColours` + `sameColourSurface`) on the clean photo and the
 * placement box, then the local projection (the app's `paintBrandMark` surface placement of the logo,
 * centred and as large as fits in the box, which is what the probe prompt asked the model to do) and
 * `measureGraphicFidelity` against each saved reply. A second, diagnostic arm widens the alignment search
 * (translation 6%, scale 0.8-1.25, rotation 6°): the probe sent the whole box rather than the tight mask slice B2
 * will send, so the model chose its own size; the wide arm shows which rejections are size alone.
 *
 * Writes <out>/replay.json and <out>/sheet.png (rows: case; columns: clean photo, local projection, paid).
 *
 *   npx vite-node scripts/engine-eval/nb3/graphicGateReplay.ts -- <probe-root>/graphic <out-dir>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import type { QuadCorners } from '@/lib/homography';
import { fitSurfaceArtwork, paintBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import { assetInkColours, sameColourSurface } from '@/lib/automation/generalImage/graphicSubstrate';
import { measureGraphicFidelity, type GraphicFidelityResult } from '@/lib/automation/generalImage/graphicFidelity';
import type { Rect, RgbaImage } from '@/lib/marketplace/types';

interface Meta { readonly navy: number[]; readonly orange: number[]; readonly products: { id: string; box: [number, number, number, number] }[] }

function readPng(path: string): RgbaImage {
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) };
}

function writePng(path: string, image: RgbaImage): void {
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data);
  writeFileSync(path, PNG.sync.write(png));
}

/** The probe's logo is opaque on white: unmix each pixel as white plus the nearest of the two inks. */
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
  const corners = fitSurfaceArtwork(asset, boxCorners, 0);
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

function summary(result: GraphicFidelityResult): Record<string, unknown> {
  const m = result.measures;
  const r2 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    verdict: result.accepted ? 'accept' : 'reject', reason: result.reason, failures: result.failures,
    ...(m ? {
      transform: { dx: r2(m.transform.dx), dy: r2(m.transform.dy), scale: r2(m.transform.scale), rot: r2(m.transform.rotationDeg) },
      atBound: m.atBound, aniso: r2(m.anisotropy), warpGain: r2(m.warpGain), corr: r2(m.gradientCorrelation), edgeF1: r2(m.edgeF1), edgeP: r2(m.edgePrecision), edgeR: r2(m.edgeRecall),
      extraInk: r2(m.extraInk), missingInk: r2(m.missingInk),
      colours: m.colours.map(c => ({ hex: c.hex, share: r2(c.share), hue: c.hueDiffDeg === null ? null : r2(c.hueDiffDeg), chroma: r2(c.chromaRatio), dL: r2(c.lightnessShift), dE: r2(c.deltaE) })),
    } : {}),
  };
}

function main(): void {
  const [dir, out] = process.argv.slice(2).filter(a => a !== '--');
  if (!dir || !out || /holdout|heldout/i.test(dir + out)) throw new Error('usage: graphicGateReplay.ts <probe-root>/graphic <out-dir>');
  mkdirSync(out, { recursive: true });
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as Meta;
  const logo = readPng(join(dir, 'inputs', 'logo.png'));
  const asset = logoWithAlpha(logo, [meta.navy, meta.orange]);
  const inks = assetInkColours(logo);
  const rows: Record<string, unknown>[] = [];
  const tiles: RgbaImage[][] = [];
  for (const product of meta.products) {
    const source = readPng(join(dir, 'inputs', `${product.id}.png`));
    const [x0, y0, x1, y1] = product.box;
    const box: Rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    const substrate = sameColourSurface(source, box, inks);
    const local = project(source, asset, box);
    for (const rep of [1, 2]) {
      const id = `${product.id}-r${rep}`;
      const paid = readPng(join(dir, 'calls', id, 'out-0.png'));
      if (paid.width !== source.width || paid.height !== source.height || !local) {
        rows.push({ id, error: 'size-mismatch-or-no-projection' });
        continue;
      }
      const started = performance.now();
      const asProbed = measureGraphicFidelity({ before: source, paid, localProjection: local.image, inkAlpha: local.ink, region: box, inkColours: inks });
      const ms = Math.round(performance.now() - started);
      const wide = measureGraphicFidelity(
        { before: source, paid, localProjection: local.image, inkAlpha: local.ink, region: box, inkColours: inks },
        { search: { translation: 0.06, minScale: 0.8, maxScale: 1.25, rotationDeg: 6 } },
      );
      rows.push({
        id, ms,
        substrate: { refused: substrate.refused, median: substrate.regionMedianHex, inks: substrate.inks.map(i => ({ hex: i.hex, share: Math.round(i.share * 1000) / 1000, dE: Math.round(i.deltaE * 10) / 10 })) },
        asProbed: summary(asProbed),
        wideSearch: summary(wide),
      });
      const pad = 24;
      const view: Rect = {
        x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad),
        width: Math.min(source.width, box.x + box.width + pad) - Math.max(0, box.x - pad),
        height: Math.min(source.height, box.y + box.height + pad) - Math.max(0, box.y - pad),
      };
      tiles.push([crop(source, view), crop(local.image, view), crop(paid, view)]);
      console.log(id, JSON.stringify(rows.at(-1)));
    }
  }
  writeFileSync(join(out, 'replay.json'), JSON.stringify({ inks, rows }, null, 1));
  // Contact sheet: one row per case, three tiles scaled to a common height.
  const tileH = 220;
  const scaled = tiles.map(row => row.map(t => scaleTo(t, tileH)));
  const sheetW = Math.max(...scaled.map(row => row.reduce((s, t) => s + t.width + 8, 8)));
  const sheet = { width: sheetW, height: scaled.length * (tileH + 8) + 8, data: new Uint8Array(sheetW * (scaled.length * (tileH + 8) + 8) * 4).fill(255) };
  scaled.forEach((row, r) => {
    let x = 8;
    for (const t of row) {
      for (let y = 0; y < t.height; y++) sheet.data.set(t.data.subarray(y * t.width * 4, (y + 1) * t.width * 4), ((8 + r * (tileH + 8) + y) * sheetW + x) * 4);
      x += t.width + 8;
    }
  });
  writePng(join(out, 'sheet.png'), sheet);
}

function scaleTo(image: RgbaImage, height: number): RgbaImage {
  const width = Math.max(1, Math.round(image.width * height / image.height));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.min(image.width - 1, Math.floor(x * image.width / width)), sy = Math.min(image.height - 1, Math.floor(y * image.height / height));
    data.set(image.data.subarray((sy * image.width + sx) * 4, (sy * image.width + sx) * 4 + 4), (y * width + x) * 4);
  }
  return { width, height, data };
}

main();
