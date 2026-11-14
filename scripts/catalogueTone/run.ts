import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { decodeSource } from '../marketplaceBatch/decode';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { planToneCorrection, proposeCatalogueTone, type TonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { ToneRenderer } from './browser';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const limitBytes = 128 * 1024 * 1024, limitPixels = 64_000_000;
function preflight(bytes: Uint8Array): void {
  let width = 0, height = 0;
  if (bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); width = view.getUint32(16); height = view.getUint32(20);
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 255) { offset++; continue; }
      const marker = bytes[offset + 1]!;
      if (marker === 255) { offset++; continue; }
      if (marker === 216 || marker === 1 || (marker >= 208 && marker <= 215)) { offset += 2; continue; }
      const length = bytes[offset + 2]! * 256 + bytes[offset + 3]!;
      if (length < 2 || offset + 2 + length > bytes.length) break;
      if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) { height = bytes[offset + 5]! * 256 + bytes[offset + 6]!; width = bytes[offset + 7]! * 256 + bytes[offset + 8]!; break; }
      if (marker === 218 || marker === 217) break;
      offset += length + 2;
    }
  }
  if (!width || !height || width * height > limitPixels) throw new Error('Missing or excessive image dimensions');
}
export interface Options { input: string; out: string; policy: TonePolicy; cohere: boolean; assumeSrgb: boolean }
export async function runCatalogueTone(options: Options, renderer: ToneRenderer) {
  if (!options.assumeSrgb) throw new Error('Pass --assume-srgb to acknowledge that embedded colour profiles are not converted');
  if ((await lstat(options.input)).isSymbolicLink()) throw new Error('Input directory must not be a symlink');
  const input = await realpath(options.input), output = resolve(options.out);
  if (!(await lstat(input)).isDirectory()) throw new Error('Input must be a directory');
  const parent = await realpath(dirname(output));
  const destination = join(parent, basename(output));
  if (destination === input || destination.startsWith(input + sep) || input.startsWith(destination + sep)) throw new Error('Input and output must be separate');
  await mkdir(destination);
  const names = (await readdir(input)).filter(name => ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.heif', '.jxl'].includes(extname(name).toLowerCase())).sort();
  const entries: Array<{ name: string; sourceSha256?: string; before?: PhotoStatistics; backdrop?: PhotoStatistics | null; error?: string; elapsedMs: number }> = [];
  for (const name of names) {
    const start = performance.now(); const entry: typeof entries[number] = { name, elapsedMs: 0 }; entries.push(entry);
    try {
      const path = join(input, name), info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > limitBytes) throw new Error('Source must be a regular file within the byte limit');
      const bytes = await readFile(path); entry.sourceSha256 = hash(bytes);
      if (!['.png', '.jpg', '.jpeg'].includes(extname(name).toLowerCase())) throw new Error('Unsupported image format: only PNG and JPEG are supported');
      preflight(bytes);
      const decoded = decodeSource(bytes); if (!decoded.ok) throw new Error(decoded.reason);
      const sample = await renderer.render(decoded.source, [], false, options.policy.target.backdrop?.region);
      entry.before = sample.statistics; entry.backdrop = sample.backdropStatistics;
    } catch (error) { entry.error = error instanceof Error ? error.message : String(error); }
    entry.elapsedMs = performance.now() - start;
  }
  const valid = entries.filter((entry): entry is typeof entry & { before: PhotoStatistics } => !!entry.before && !entry.error);
  const proposed = options.cohere && valid.length ? proposeCatalogueTone(valid.map(e => e.before), options.policy, valid.map(e => e.backdrop ?? null)) : null;
  const results: unknown[] = [];
  for (const entry of entries) {
    const start = performance.now();
    let result: Record<string, unknown> = { source: entry.name, sourceSha256: entry.sourceSha256 ?? null, policy: proposed?.policy ?? options.policy };
    try {
      if (entry.error || !entry.before || !entry.sourceSha256) throw new Error(entry.error ?? 'Missing source');
      const path = join(input, entry.name), info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > limitBytes) throw new Error('Source changed or is not a regular file');
      const bytes = await readFile(path);
      if (hash(bytes) !== entry.sourceSha256) throw new Error('Source changed after analysis');
      preflight(bytes);
      const decoded = decodeSource(bytes); if (!decoded.ok) throw new Error(decoded.reason);
      const source = decoded.source;
      const index = valid.indexOf(entry as typeof valid[number]);
      const policy = proposed?.policy ?? options.policy;
      const planned = proposed?.images[index]?.outlier ? proposed.images[index]! : planToneCorrection(entry.before, policy, entry.backdrop ?? undefined);
      const rendered = await renderer.render(source, planned.operations, true, policy.target.backdrop?.region);
      if (!rendered.rgba) throw new Error('Renderer did not return pixels');
      const png = encodeRgba8Png({ data: rendered.rgba, width: source.width, height: source.height });
      const layer = createRasterLayer({ id: 'source', name: 'Source', width: source.width, height: source.height });
      const { mapCreativeAssignmentTreatmentV1 } = await import('@/lib/automation/agent/creativePartner/treatmentMapping');
      layer.effects = planned.operations.map((op, i) => { const node = mapCreativeAssignmentTreatmentV1(op, `tone-${i}`); if (!node) throw new Error('Unsupported tone operation'); return node; });
      const document = createDocument({ id: 'catalogue-tone', name: 'Catalogue tone', width: source.width, height: source.height, layers: [layer] });
      const archive = await createGimpshopArchive({ document, viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: () => ({ data: source!.rgba, width: source!.width, height: source!.height }), readMaskPixels: () => null, encodePixels: async pixels => encodeRgba8Png(pixels) });
      const files = unzipSync(archive);
      const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']!)) as Record<string, unknown>;
      manifest.savedAt = '1980-01-01T00:00:00.000Z';
      files['manifest.json'] = new TextEncoder().encode(JSON.stringify(manifest));
      const deterministic = zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
      const pngName = `${entry.name}.png`, projectName = `${entry.name}.gimpshop`;
      await writeFile(join(destination, pngName), png, { flag: 'wx' }); await writeFile(join(destination, projectName), deterministic, { flag: 'wx' });
      result = { ...result, status: planned.held ? 'held' : 'ok', held: planned.held, png: pngName, pngSha256: hash(png), project: projectName, projectSha256: hash(deterministic), before: entry.before, after: rendered.statistics, backdropBefore: planned.backdropBefore, backdropAfter: rendered.backdropStatistics, operations: planned.operations, skipped: planned.skipped, uncertain: planned.uncertain, outlier: proposed?.images[index]?.outlier ?? false };
    } catch (error) { result = { ...result, status: 'error', error: error instanceof Error ? error.message : String(error) }; }
    result.elapsedMs = Math.round((entry.elapsedMs + performance.now() - start) * 1000) / 1000;
    result.providerCalls = 0; result.spend = 0;
    await writeFile(join(destination, `${entry.name}.report.json`), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    results.push(result);
  }
  const summary = { count: results.length, succeeded: results.filter(r => (r as { status: string }).status === 'ok').length, held: results.filter(r => (r as { status: string }).status === 'held').length, failed: results.filter(r => (r as { status: string }).status === 'error').length, policy: proposed?.policy ?? options.policy, mixedLighting: proposed?.mixedLighting ?? false, providerCalls: 0, spend: 0, results };
  await writeFile(join(destination, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  return summary;
}
