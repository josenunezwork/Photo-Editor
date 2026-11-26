import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveSafeDevPhotoPath } from './forge';
import { forgeMatteEdge, MATTE_EDGE_CASES } from './forgeMatteEdge';

function readPhoto(path: string, timing: boolean): Raster {
  const decoded = execFileSync('python3', ['-c', `
from PIL import Image, ImageOps
import struct, sys
with Image.open(sys.argv[1]) as src:
    photo = ImageOps.exif_transpose(src).convert("RGBA")
    if sys.argv[2] == "timing":
        photo = ImageOps.fit(photo, (4000, 3000), Image.Resampling.LANCZOS)
    sys.stdout.buffer.write(struct.pack(">II", *photo.size))
    sys.stdout.buffer.write(photo.tobytes())
`, path, timing ? 'timing' : 'original'], { maxBuffer: 60 * 1024 * 1024 });
  return { width: decoded.readUInt32BE(0), height: decoded.readUInt32BE(4), data: new Uint8Array(decoded.subarray(8)) };
}

function writePng(path: string, { width, height, data }: Raster): void {
  execFileSync('python3', ['-c', `
from PIL import Image
import sys
Image.frombytes("RGBA", (int(sys.argv[2]), int(sys.argv[3])), sys.stdin.buffer.read()).save(sys.argv[1])
`, path, String(width), String(height)], { input: data });
}

const output = '.tmp/forge-matte-edge';
const args = process.argv.slice(2).filter(arg => arg !== '--');
const timing = args.includes('--time-12mp');
const paths = args.filter(arg => arg !== '--time-12mp');
if (paths.length === 0) throw new Error('Pass one or more development photo paths.');

const rows = [];
mkdirSync(output, { recursive: true });

for (const photoPath of paths) {
  const path = await resolveSafeDevPhotoPath(photoPath);
  const photo = readPhoto(path, timing);
  const name = basename(path).replace(/\.[^.]+$/, '');
  for (const kind of MATTE_EDGE_CASES) {
    const sample = forgeMatteEdge(photo, path, kind);
    const before = timing ? null : await sample.execute(true);
    const start = performance.now();
    const after = await sample.execute();
    const elapsed = performance.now() - start;
    const outside = sample.outside(after.raster);
    if (outside.violatedPixels) throw new Error(`${kind} wrote ${outside.violatedPixels} pixels outside the modeled band.`);
    rows.push({
      photo: name,
      dimensions: `${photo.width}×${photo.height}`,
      kind,
      before: before ? sample.imageBandError(before.raster) : undefined,
      after: sample.imageBandError(after.raster),
      holesBefore: before ? sample.imageBandError(before.raster, sample.interiorBand) : undefined,
      holesAfter: sample.imageBandError(after.raster, sample.interiorBand),
      milliseconds: elapsed,
    });
    if (before) {
      const outputDir = join(output, name, kind);
      mkdirSync(outputDir, { recursive: true });
      writePng(join(outputDir, 'before.png'), before.raster);
      writePng(join(outputDir, 'after.png'), after.raster);
      writePng(join(outputDir, 'truth.png'), sample.truth);
    }
  }
}

console.log(JSON.stringify(rows, null, 2));
