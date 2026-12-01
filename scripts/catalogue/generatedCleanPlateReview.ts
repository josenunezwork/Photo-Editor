import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { embedPngIccProfile } from '@/lib/export/metadata';
import { encodePngBytes, readImageRgba } from '../engine-eval/imageIo';
import { assertCleanPlateScope, cropCleanPlateRaster } from './generatedCleanPlate';

export const cleanPlateDigest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function encodeCleanPlateReviewPng(raster: Raster, profile: Uint8Array | null) {
  const bytes = encodePngBytes(raster);
  return profile ? embedPngIccProfile(bytes, profile, 'Source ICC') : bytes;
}

const cropRoles = ['input', 'local', 'native'] as const;
export async function writeCleanPlateCrops(
  folder: string, rasters: Partial<Record<typeof cropRoles[number], Raster>>, boxes: readonly PixelRect[], profile: Uint8Array | null,
) {
  const tileWidth = 164, tileHeight = 116, gutter = 4;
  const width = cropRoles.length * tileWidth, height = boxes.length * (tileHeight + gutter) - gutter;
  const data = new Uint8Array(width * height * 4).fill(255);
  boxes.forEach((box, row) => cropRoles.forEach((role, column) => {
    const raster = rasters[role];
    if (!raster) return;
    const crop = cropCleanPlateRaster(raster, box);
    for (let y = 0; y < tileHeight; y++) {
      const out = ((row * (tileHeight + gutter) + y) * width + column * tileWidth) * 4;
      data.set(crop.data.subarray(y * tileWidth * 4, (y + 1) * tileWidth * 4), out);
    }
  }));
  await writeFile(join(folder, 'crops.png'), await encodeCleanPlateReviewPng({ width, height, data }, profile), { flag: 'wx' });
}

export function cleanPlateReviewHtml(rows: readonly { id: string; outcome: string; nativeSha256?: string }[]) {
  const figures = (directory: string, figures: readonly (readonly [string, string])[]) => figures.map(([name, label]) =>
    `<figure><a href="${directory}/${name}.png"><img src="${directory}/${name}.png" width="200" alt="${label}"></a><figcaption>${label}</figcaption></figure>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Red artwork removal review</title>
<style>body{font:16px system-ui;margin:24px;background:#edf0f5;color:#181c28}section{background:white;padding:16px;margin:24px 0}
.photos{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0}a:focus-visible{outline:3px solid #1457a8}</style>
<h1>Red Artwork Removal Review</h1>
<p>Check for visible artwork, fill seams or clouds, incorrect rails, and altered hardware or labels. Crop columns show original, local result, and generated result.</p>
${rows.map(row => {
    const directory = `cases/${row.id}`;
    return `<section id="${row.id}"><h2>${row.id.slice(-4)}</h2><p>${row.outcome}</p>
<div class="photos">${figures(directory, [['input', 'Original'], ['local', 'Local result'], ...(row.nativeSha256
      ? [['native', 'Generated result'], ['plate', 'Clean plate'], ['rail', 'Rails'], ['ghost', 'Ghost suppression'], ['tone', 'Tone']] as const : [])])}</div>
<p><a href="${directory}/crops.png">Six 1:1 crops</a></p></section>`;
  }).join('\n')}
</html>\n`;
}

export async function keepCleanPlateFiles(paths: {
  readonly input: string; readonly permission: string; readonly draft: string; readonly output: string;
}, expected: { readonly inputSha256: string; readonly permissionSha256: string; readonly nativeSha256: string }) {
  const [permission, candidate] = await Promise.all([readFile(paths.permission), readFile(paths.draft)]);
  if (cleanPlateDigest(candidate) !== expected.nativeSha256 || cleanPlateDigest(permission) !== expected.permissionSha256) {
    throw new Error('Clean plate or its native permission differs from the reviewed draft.');
  }
  const [input, draft] = await Promise.all([
    readImageRgba(paths.input, expected.inputSha256), readImageRgba(paths.draft, expected.nativeSha256),
  ]);
  assertCleanPlateScope(input, draft, permission);
  await writeFile(paths.output, candidate, { flag: 'wx' });
}
