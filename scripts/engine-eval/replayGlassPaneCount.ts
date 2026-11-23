import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import { measureGlassPaneCount } from '../generalImageWorker/glassPaneCount';
import { assertDevPath } from './calibrationData';
import { readImageRgba, resizeRgbaBilinear } from './imageIo';
import { SAM31_MAX_DIMENSION, SAM31_MAX_PIXELS } from '@/lib/segmentation/sam31Protocol';

async function main() {
  const files = process.argv.slice(2).filter(argument => argument !== '--');
  if (!files.length) throw new Error('Supply one or more DEV photo paths.');
  const assertPhoto = (path: string) => {
    assertDevPath(path);
    if (resolve(path).split(sep).some(part => /^holdout(?:[-_].*)?$/i.test(part))) throw new Error('Expected DEV photo paths.');
  };
  for (const file of files) assertPhoto(file);
  const root = resolve(homedir(), 'Projects/sam-mac-evaluation-20261031');
  const runner = new Sam31Runner({ python: `${root}/.venv/bin/python`, checkpoint: `${root}/weights/sam3.1_multiplex.pt`, codeRoot: `${root}/muggled_sam` });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await runner.warmup(controller.signal);
    if (runner.snapshot().state !== 'ready') throw new Error('SAM 3.1 is unavailable.');
    for (const file of files) {
      const path = await realpath(resolve(file));
      assertPhoto(path);
      const original = await readImageRgba(path);
      const scale = Math.min(1, SAM31_MAX_DIMENSION / Math.max(original.width, original.height), Math.sqrt(SAM31_MAX_PIXELS / (original.width * original.height)));
      const image = scale < 1 ? resizeRgbaBilinear(original, Math.floor(original.width * scale), Math.floor(original.height * scale)) : original;
      const bytes = Buffer.from(image.data);
      const source = { width: image.width, height: image.height, rgbaBase64: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') };
      const start = performance.now();
      const count = await measureGlassPaneCount(source, (request, signal) => runner.segment(request, signal), controller.signal);
      console.log(JSON.stringify({ file, width: image.width, height: image.height, count, seconds: (performance.now() - start) / 1000 }));
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await runner.close();
  }
}

void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
