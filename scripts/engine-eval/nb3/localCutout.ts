/**
 * Probe 1 comparison arm: runs the app's on-device classical subject finder (`deriveClassicalSubject`,
 * the plain-backdrop / studio-sweep / contrast routes used by Method and the catalogue CLI) on each
 * synthetic cutout input and writes its alpha (or its refusal reason). The local SAM route is not run here.
 *
 *   npx vite-node scripts/engine-eval/nb3/localCutout.ts -- <root>/cutout
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';

function main(): void {
  const dir = process.argv.slice(2).filter(a => a !== '--')[0];
  if (!dir || /holdout|heldout/i.test(dir)) throw new Error('usage: localCutout.ts <root>/cutout');
  const outDir = join(dir, 'local');
  mkdirSync(outDir, { recursive: true });
  const results: Record<string, unknown>[] = [];
  for (const file of readdirSync(join(dir, 'inputs')).filter(f => f.endsWith('.png')).sort()) {
    const png = PNG.sync.read(readFileSync(join(dir, 'inputs', file)));
    const rgba = new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength);
    const started = performance.now();
    const classical = deriveClassicalSubject({ width: png.width, height: png.height, rgba });
    const ms = performance.now() - started;
    const { alpha, reason, route, confidence } = classical.evidence;
    const id = file.replace(/\.png$/, '');
    if (alpha) {
      const out = new PNG({ width: png.width, height: png.height, colorType: 0 });
      const gray = Buffer.alloc(png.width * png.height * 4);
      for (let i = 0; i < alpha.length; i++) { gray[i * 4] = gray[i * 4 + 1] = gray[i * 4 + 2] = alpha[i]!; gray[i * 4 + 3] = 255; }
      out.data = gray;
      writeFileSync(join(outDir, `${id}_alpha.png`), PNG.sync.write(out, { colorType: 0 }));
    }
    results.push({ id, refused: alpha === null, reason, route, confidence, ms: Math.round(ms) });
    console.log(id, alpha ? `alpha via ${route}` : `REFUSED ${reason} (${route})`, `${Math.round(ms)} ms`);
  }
  writeFileSync(join(outDir, 'local.json'), JSON.stringify(results, null, 1));
}

main();
