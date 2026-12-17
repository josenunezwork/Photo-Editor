/**
 * Probe 2 baseline: runs the app's orthographic cylinder detector (`detectCylindricalSurface`) on each
 * synthetic scene with the TRUTH object mask (an oracle matte, so only the geometry model is judged)
 * and writes its image-plane axis and projected radius to <root>/geometry/local/cylinders.json.
 *
 *   npx vite-node scripts/engine-eval/nb3/localCylinder.ts -- <root>/geometry
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { detectCylindricalSurface } from '@/lib/automation/generalImage/cylinderSurface';

function readPng(path: string): { width: number; height: number; data: Uint8Array } {
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) };
}

function main(): void {
  const dir = process.argv.slice(2).filter(a => a !== '--')[0];
  if (!dir || /holdout|heldout/i.test(dir)) throw new Error('usage: localCylinder.ts <root>/geometry');
  mkdirSync(join(dir, 'local'), { recursive: true });
  const results: Record<string, unknown>[] = [];
  for (const file of readdirSync(join(dir, 'truth')).filter(f => /_obj\d+\.png$/.test(f)).sort()) {
    const id = file.replace(/_obj\d+\.png$/, '');
    const source = readPng(join(dir, 'inputs', `${id}.png`));
    const maskRgba = readPng(join(dir, 'truth', file));
    const mask = new Uint8Array(source.width * source.height);
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let i = 0; i < mask.length; i++) {
      if (maskRgba.data[i * 4]! < 128) continue;
      mask[i] = 255;
      const x = i % source.width, y = (i - x) / source.width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const pad = 4;
    const box = { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), width: Math.min(source.width, x1 + pad + 1) - Math.max(0, x0 - pad), height: Math.min(source.height, y1 + pad + 1) - Math.max(0, y0 - pad) };
    const cylinder = detectCylindricalSurface(source, mask, box);
    results.push(cylinder ? { id, detected: true, axisX: cylinder.axisX, axisY: cylinder.axisY, radiusPx: cylinder.radius, evidence: cylinder.evidence } : { id, detected: false });
    console.log(id, cylinder ? `axis (${cylinder.axisX.toFixed(3)}, ${cylinder.axisY.toFixed(3)}) r=${cylinder.radius.toFixed(1)}px ${cylinder.evidence}` : 'not detected (planar fallback)');
  }
  writeFileSync(join(dir, 'local', 'cylinders.json'), JSON.stringify(results, null, 1));
}

main();
