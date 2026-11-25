/** Compare the recorded mailbox regressions and local route without a worker or network. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { checkOverlayStructure } from '@/lib/automation/generalImage/overlayStructureGate';
import { overlayStrokeFootprint } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { paidOverlayMask } from '../generalImageWorker/overlayPaidMask';
import type { EvalTaskRunRecord } from './types';

const directory = dirname(fileURLToPath(import.meta.url));
const CASES = {
  T3: { x: 421, y: 273, w: 255, h: 245 },
  T4: { x: 385, y: 316, w: 248, h: 255 },
  T5: { x: 530, y: 274, w: 246, h: 244 },
};

const LOCAL_PIPELINE = `
import json
import runpy
import sys

import numpy as np
from PIL import Image

helper, source, footprint, output = sys.argv[1:]
tools = runpy.run_path(helper)
unmix = tools["unmix_overlay_text"]
refine = tools["refine_overlay_residue"]
src = np.asarray(Image.open(source).convert("RGBA"), dtype=np.uint8)
mask = np.asarray(Image.open(footprint).convert("L")) > 0
initial = unmix(src, mask, mode="auto")
pixels = initial["pixels"]
refined, plates, use_plates = None, [], False
if not initial["measurements"].get("sourceDetailRecovered"):
    refinement = refine(pixels, src, mask, edit_mask=mask)
    pixels, refined = refinement["pixels"], refinement["measurements"]
    plate_result = unmix(src, mask, mode="plates", base_rgba=pixels, edit_mask=mask)
    measured = plate_result["measurements"]
    plates = plate_result["plateRects"]
    use_plates = bool(plates and measured["isTranslucent"] and not measured["hasDropShadow"])
    if use_plates:
        pixels = plate_result["pixels"]
Image.fromarray(pixels).save(output)
print(json.dumps({
    "unmix": initial["measurements"], "refine": refined, "plates": plates, "platesApplied": use_plates,
    "outsideMaskChanged": int(np.any(src[~mask] != pixels[~mask], axis=-1).sum()),
    "alphaChanged": int((src[..., 3] != pixels[..., 3]).sum()),
}))
`;

function crop(photo: PNG, box: typeof CASES.T3, zoom: 1 | 2): Buffer {
  const out = new PNG({ width: box.w * zoom, height: box.h * zoom });
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const from = ((box.y + Math.floor(y / zoom)) * photo.width + box.x + Math.floor(x / zoom)) * 4;
      out.data.set(photo.data.subarray(from, from + 4), (y * out.width + x) * 4);
    }
  }
  return PNG.sync.write(out);
}

function records(report: string): EvalTaskRunRecord[] {
  const runs = join(report, 'runs');
  return readdirSync(runs).filter(name => /^T[345]-mailbox-text-\d{2}__r\d+\.json$/.test(name)).sort()
    .map(name => {
      const record = JSON.parse(readFileSync(join(runs, name), 'utf8')) as EvalTaskRunRecord;
      if (`${record.runKey}.json` !== name || record.category !== 'overlay-text') throw new Error(`Unexpected record in ${name}`);
      return record;
    });
}

function raster(path: string): PNG {
  return PNG.sync.read(readFileSync(path));
}

function saveMask(path: string, alpha: Uint8Array, width: number, height: number): void {
  const image = new PNG({ width, height });
  for (let i = 0; i < alpha.length; i++) {
    image.data.fill(alpha[i]!, i * 4, i * 4 + 3);
    image.data[i * 4 + 3] = 255;
  }
  writeFileSync(path, PNG.sync.write(image));
}

function replay(geminiRoot: string, openaiRoot: string, out: string): void {
  mkdirSync(out, { recursive: true });
  const gemini = records(geminiRoot).filter(row => row.judge?.overallPass && row.resultFile !== null);
  const openai = records(openaiRoot);
  if (!gemini.length || !openai.length) throw new Error('Missing recorded mailbox passes or first candidates.');
  const panels: string[] = [];
  const localByTask = new Map<string, { pixels: PNG; report: unknown }>();
  const results = [...gemini.map(run => ({ run, root: geminiRoot, expected: 'pass' as const, file: run.resultFile! })),
    ...openai.map(run => ({ run, root: openaiRoot, expected: 'fail' as const, file: run.candidates[0]?.file }))].map(({ run, root, expected, file }) => {
    const task = run.runKey.slice(0, 2) as keyof typeof CASES;
    const source = raster(join(root, run.sourceFile));
    if (!file) throw new Error(`Missing candidate for ${run.runKey}`);
    const candidate = raster(join(root, file));
    const { width, height } = source;
    if (candidate.width !== width || candidate.height !== height) throw new Error(`Mismatched raster for ${run.runKey}`);
    const check = (pixels: Uint8Array) => checkOverlayStructure(source.data, pixels, width, height, { colour: 'red' }, null);
    const gate = check(candidate.data);
    const dir = join(out, `${expected === 'pass' ? 'gemini' : 'openai'}-${run.runKey}`);
    mkdirSync(dir, { recursive: true });
    const displays = [{ label: 'Source', image: source }, { label: expected === 'pass' ? 'Recorded Gemini pass' : 'Recorded OpenAI first candidate', image: candidate }];
    let details = {};
    if (expected === 'fail') {
      const original = encodeGeneralImagePixels(width, height, source.data)!;
      const photoPermission = encodeGeneralImagePixels(width, height, new Uint8Array(source.data.length).fill(255))!;
      const mask = paidOverlayMask(original, photoPermission, [run.prompt], null);
      if (!mask) throw new Error(`No stroke footprint for ${run.runKey}`);
      const rgbaMask = decodeGeneralImagePixels(mask)!;
      const clamped = new PNG({ width, height });
      clamped.data.set(source.data);
      const tightMask = rgbaMask.filter((_, index) => index % 4 === 3);
      // Saved candidates are already aligned to the source grid and have no provider transport to replay.
      for (let i = 0; i < tightMask.length; i++) {
        if (tightMask[i]) clamped.data.set(candidate.data.subarray(i * 4, i * 4 + 3), i * 4);
      }
      saveMask(join(dir, 'paid-mask.png'), tightMask, width, height);
      let local = localByTask.get(task);
      if (!local) {
        const footprint = overlayStrokeFootprint(source.data, width, height, 'red')!;
        saveMask(join(dir, 'local-mask.png'), footprint.alpha, width, height);
        const localPath = join(dir, 'local-first.png');
        const stdout = execFileSync('python3', ['-I', '-c', LOCAL_PIPELINE, join(directory, '../generalImageWorker/unmixOverlayText.py'),
          join(root, run.sourceFile), join(dir, 'local-mask.png'), localPath], { encoding: 'utf8', timeout: 120_000 });
        local = { pixels: raster(localPath), report: JSON.parse(stdout) };
        localByTask.set(task, local);
      }
      displays.push({ label: 'Recorded reply clipped to paid strokes', image: clamped }, { label: 'Local source recovery', image: local.pixels });
      details = { clampedGate: check(clamped.data), localGate: check(local.pixels.data), editablePixels: tightMask.reduce((count, a) => count + Number(a > 0), 0), local: local.report };
    }
    const panelPath = relative(out, dir);
    const rows = ([1, 2] as const).map(zoom => `<h3>${zoom * 100}%</h3><div class="row">${displays.map(({ label, image }, i) => {
      const file = `detail-${i + 1}-${zoom * 100}.png`;
      writeFileSync(join(dir, file), crop(image, CASES[task], zoom));
      return `<figure><figcaption>${label}</figcaption><img alt="${label}" src="${panelPath}/${file}"></figure>`;
    }).join('')}</div>`).join('');
    panels.push(`<section><h2>${run.runKey} · ${gate.pass ? 'Pass' : 'Withheld'}</h2>${rows}</section>`);
    return { case: run.runKey, provider: run.imageProvider, expected, gate, dimensions: [width, height], crop: CASES[task], ...details };
  });
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n');
  writeFileSync(join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Mailbox overlay replay</title>
<style>body{background:#171c22;color:#e3e7ec;font:16px system-ui;margin:24px}section{margin:32px 0;border-top:1px solid #4b5460}.row{display:flex;gap:20px;overflow-x:auto}figure{margin:0}figcaption{padding:8px 0}img{max-width:none}</style>
<h1>Mailbox overlay replay</h1><p>Native crops at 100% and nearest-neighbor crops at 200%.</p>${panels.join('')}`);
  const mismatches = results.filter(row => row.gate.pass !== (row.expected === 'pass'));
  console.log(JSON.stringify({ recordedPasses: gemini.length, recordedFirstCandidates: openai.length, mismatches: mismatches.map(row => row.case) }));
  if (mismatches.length > 0) process.exitCode = 1;
}

const [gemini, openai, out] = process.argv.slice(2);
if (!gemini || !openai || !out) throw new Error('Usage: replayOverlayStructure <Gemini report> <OpenAI report> <output directory>');
replay(gemini, openai, out);
