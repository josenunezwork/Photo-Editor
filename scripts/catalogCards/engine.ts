import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectSource } from '../graphicsPack/decode';
import { LIMITS, reason, sha256 } from '../graphicsPack/contract';
import { planFit } from '../graphicsPack/render';
import { unchanged } from '../graphicsIntake/paths';
import { CAPS, json, requireThat, safeSku, type Config, type Plan, type Row, type Originals } from './contract';
import { read, inventory, flat } from './io';
import { preflight, audited, dependencies } from './upstream';
import { compose, whiteWell, fittedPhoto } from './compose';

export const ENGINE_DIGEST_SOURCES = [
  'scripts/catalogCards/contract.ts',
  'scripts/catalogCards/io.ts',
  'scripts/catalogCards/upstream.ts',
  'scripts/catalogCards/compose.ts',
  'scripts/catalogCards/engine.ts',
  'scripts/catalogCards/proof.ts',
  'scripts/catalogCards/workflow.ts',
  'scripts/catalogCards/main.ts',
  'scripts/catalogCards/cli.ts',
  'scripts/dataMerge/core.mjs',
  'scripts/dataMerge/files.mjs',
  'scripts/dataMerge/font.mjs',
  'scripts/dataMerge/producer.mjs',
  'scripts/dataMerge/render.mjs',
  'scripts/dataMerge/shaping.mjs',
  'scripts/graphicsPack/contract.ts',
  'scripts/graphicsPack/decode.ts',
  'scripts/graphicsPack/jpegAdmission.ts',
  'scripts/graphicsPack/render.ts',
  'scripts/graphicsPack/files.ts',
  'scripts/graphicsIntake/paths.ts',
  'src/lib/color/color.ts',
  'src/lib/dimensions.ts',
  'src/lib/guards.ts',
  'src/lib/image/pngDecoder.ts',
  'src/lib/image/pngPixels.ts',
  'src/lib/marketplace/resample.ts',
  'src/lib/marketplace/color.ts',
  'src/lib/marketplace/types.ts',
  'src/lib/mathUtils.ts',
  'src/lib/shell/copyFormat.ts',
] as const;

export async function engineDigest(): Promise<string> {
  const repoRoot = new URL('../..', import.meta.url);
  const hashes: string[] = [];
  for (const file of ENGINE_DIGEST_SOURCES) hashes.push(sha256(await read(fileURLToPath(new URL(file, repoRoot)), 1024 ** 2)));
  return sha256(json(hashes));
}
export function selectedPhotos(names: string[], skus: string[]): string[] {
  const valid = new Set(skus.filter(safeSku));
  return names.filter(name => /\.(png|jpe?g)$/iu.test(name) && valid.has(name.slice(0, -extname(name).length))).sort();
}
export async function build(config: Config, batchRoot: string, photoRoot: string, originals: Originals,
  sink: (row: Row, png: Buffer) => Promise<void> = async () => {}): Promise<Plan> {
  const batchState = await flat(batchRoot), photoState = await flat(photoRoot);
  const { template, rows } = await preflight(batchRoot), { box } = config;
  const names = selectedPhotos(photoState.entries.map(e => e.name), rows.map(r => config.skuField === null ? r.id : r.fields[config.skuField] ?? ''));
  requireThat(json(names) === json(photoState.entries.map(e => e.name)), 'unexpected-photo-evidence');
  const batch = await inventory(batchRoot), photos = await inventory(photoRoot);
  for (const [files, identities] of [[batch, originals.batch.files], [photos, originals.photos.files]] as const) {
    requireThat(json(files.map(f => f.name)) === json(identities.map(f => f.name)), 'original-identity-file-set-mismatch');
  }
  requireThat([...batch, ...photos].reduce((n, f) => n + f.bytes, 0) <= CAPS.evidenceBytes, 'combined-evidence-byte-cap');
  requireThat(box.x + box.width <= template.width && box.y + box.height <= template.height, 'box-outside-template');
  const intersects = (r: typeof box): boolean => box.x < r.x + r.width && r.x < box.x + box.width && box.y < r.y + r.height && r.y < box.y + box.height;
  requireThat(![...template.slots, ...template.prohibited].some(intersects), 'box-overlaps-text-or-protected-region');
  requireThat(config.skuField === null || template.slots.some(s => s.field === config.skuField), 'sku-field-must-be-visible-named-slot');
  const { files } = await dependencies();
  whiteWell(files.decodePng(await read(join(batchRoot, 'background.png'))), box);
  const disk = [...batch, ...photos].reduce((n, f) => n + f.bytes, 0)
    + (rows.length + CAPS.samples + 1) * (5 * template.width * template.height + 1024 ** 2) + rows.length * (320 * 320 * 5 + 1024) + 16 * CAPS.jsonBytes;
  requireThat(disk <= CAPS.diskBytes, 'catalog-disk-cap');
  requireThat(rows.length * (5 * template.width * template.height + 1024) <= CAPS.deliveryBytes, 'catalog-delivery-byte-cap');

  // Admit the complete work budget before invoking the upstream renderer or resampling any photo.
  let work = 0;
  const planned: Row[] = [];
  for (const source of rows) {
    const sku = config.skuField === null ? source.id : source.fields[config.skuField]!;
    const matches = photos.filter(p => p.name.slice(0, p.name.length - extname(p.name).length) === sku);
    const row: Row = { row: source.row, id: source.id, fields: source.fields, sku, master: source.filename,
      masterSha256: batch.find(f => f.name === source.filename)?.sha256 ?? null, photos: matches,
      status: 'held', reasons: [], fit: null, output: null, outputSha256: null, pixelSha256: null, preview: null };
    if (!sku) row.reasons.push('missing-sku');
    else if (!safeSku(sku)) row.reasons.push('invalid-sku');
    else if (!matches.length) row.reasons.push('missing-photo');
    else if (matches.length > 1) row.reasons.push('ambiguous-photo-stem');
    else {
      let info;
      const bytes = await read(join(photoRoot, matches[0]!.name));
      try { info = inspectSource(bytes); }
      catch (error) { row.reasons.push('invalid-photo: ' + reason(error)); }
      if (info) {
        try { row.fit = planFit(info, { id: 'well', width: box.width, height: box.height, background: 'white' }); }
        catch (error) {
          if (error instanceof Error && ['upscale-required', 'projected-frame-below-one-pixel'].includes(error.message)) row.reasons.push(error.message);
          else throw error;
        }
        work += row.fit?.work ?? 0;
      }
    }
    planned.push(row);
  }
  requireThat(work <= LIMITS.totalWork, 'catalog-resample-work-cap');
  const audit = await audited(batchRoot, batch.map(f => f.name), rows);
  let samples = 0;
  for (const row of planned) {
    const exception = audit.exceptions.find(e => e.row === row.row);
    if (exception) row.reasons.unshift(...exception.reasons.map(r => `upstream-held: ${r.field}: ${r.code}`));
    else {
      requireThat(row.master !== null && audit.verifiedFiles.includes(row.master), 'missing-audited-master');
      // Even a row with a bad photo must have a checked white well in its actual master.
      const master = files.decodePng(await read(join(batchRoot, row.master)));
      whiteWell(master, box);
      if (!row.reasons.length && row.fit) {
        let pixels, visibility = { discernible: 0, nonWhite: 0, maxDeficit: 0, total: 0 };
        const bytes = await read(join(photoRoot, row.photos[0]!.name));
        try { pixels = await fittedPhoto(bytes, row.fit, value => { visibility = value; }); }
        catch (error) { row.reasons.push('invalid-photo-decode: ' + reason(error)); }
        if (pixels === null) row.reasons.push(`no-discernible-content: ${visibility.discernible}/${visibility.total} pixels at deficit >= 8; ${visibility.nonWhite} nonwhite; max deficit ${visibility.maxDeficit}`);
        if (pixels) {
          const result = compose(master, pixels, box, row.fit);
          row.status = 'ready'; row.output = `card-${String(row.row).padStart(4, '0')}-${row.id}.png`;
          row.outputSha256 = sha256(result.png); row.pixelSha256 = sha256(result.pixels);
          if (samples++ < CAPS.samples) row.preview = row.output;
          await sink(row, result.png);
        }
      }
    }
    requireThat(row.status === 'ready' || row.reasons.length > 0, 'unexplained-held-row');
  }
  requireThat(planned.some(r => r.status === 'ready'), 'no-deliverable-cards');
  requireThat(config.allowHeld || planned.every(r => r.status === 'ready'), 'held-rows-require-allow-held');
  await unchanged(batchRoot, batchState); await unchanged(photoRoot, photoState);
  const plan: Plan = { version: 1, engine: await engineDigest(), config, originals, batch, photos,
    width: template.width, height: template.height, rows: planned };
  requireThat(Buffer.byteLength(json(plan)) <= CAPS.jsonBytes, 'plan-byte-cap');
  return plan;
}
