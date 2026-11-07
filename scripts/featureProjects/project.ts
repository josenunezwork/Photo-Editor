import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { limitedUnzipSync } from '@/lib/platform/archiveLimits';
import { admit, finish } from './admission';
import { construct } from './construct';
import { openEditor, editorIdentity } from './browser';
import { ARCHIVE_LIMITS, parseManifest } from './archive';
import { companionIdentity } from './identity';
import type { Options } from './workflow';
import { fresh, read, writeExclusive, exactFiles } from '../productFeatures/io';
import { sha256, digest, json, demand } from '../productFeatures/contract';

const status = 'native-review-required';
export async function execute(options: Options, checkStop: () => void = () => {}) {
  const start = performance.now(), name = `${options.select.replace(':', '-')}.gimpshop`;
  const files = [name, 'inventory.json', 'PREPARED.json'];
  checkStop();
  if (options.command === 'verify') await exactFiles(options.out, files);
  const companion = await companionIdentity();
  const v = await admit(options, checkStop);
  const folder = options.command === 'prepare' ? await fresh(options.out, v.inputs, [v.folder.path, options.approval]) : null;
  let editor: Awaited<ReturnType<typeof openEditor>> | undefined;
  try {
    checkStop();
    editor = await openEditor(options.url, options.backend);
    const result = await construct(v, editor.page, checkStop);
    demand(result.doc.layers.length <= 16 && result.archive.byteLength <= ARCHIVE_LIMITS.maxCompressedBytes, 'native output cap');
    const inventory = { version: 2, status, target: v.outcome.key, companion,
      approvalDigest: options.digest, reviewDigest: v.reviewDigest, sourceSha256: v.row.sha256, fontSha256: v.inputs.job.font.sha256,
      approvedPngSha256: v.outcome.sha256, face: 'Arial', weight: 700, environment: editor.environment,
      producer: { implementation: v.inputs.implementation, manifestSha256: v.inputs.manifestSha256 },
      geometry: { hero: v.outcome.plan!.hero, crops: v.outcome.plan!.crops, markers: v.outcome.plan!.markers },
      layers: result.doc.layers.map(layer => ({ layer, pixelSha256: sha256(result.pixels.get(layer.id)!) })),
      plateRecords: result.plateRecords, textProof: result.textProof, calibration: result.calibration, trialProof: result.trialProof };
    let archive = result.archive;
    if (folder) {
      checkStop(); await writeExclusive(folder, name, archive);
      checkStop(); await writeExclusive(folder, 'inventory.json', json(inventory));
    } else {
      await exactFiles(options.out, files);
      demand((await read(join(options.out, 'inventory.json'), 4 * 1024 ** 2)).equals(Buffer.from(json(inventory))), 'derived native inventory mismatch');
      archive = await read(join(options.out, name), ARCHIVE_LIMITS.maxCompressedBytes);
      const members = limitedUnzipSync(archive, 'feature project', ARCHIVE_LIMITS);
      const expected = limitedUnzipSync(result.archive, 'feature project', ARCHIVE_LIMITS);
      demand(isDeepStrictEqual(Object.keys(members).sort(), Object.keys(expected).sort()), 'archive extra or missing members');
      for (const [path, bytes] of Object.entries(expected)) {
        if (path === 'manifest.json') {
          const actualManifest = parseManifest(members[path]!), expectedManifest = parseManifest(bytes);
          demand(typeof actualManifest.savedAt === 'string' && Number.isFinite(Date.parse(actualManifest.savedAt)), 'native saved timestamp');
          delete actualManifest.savedAt; delete expectedManifest.savedAt;
          demand(isDeepStrictEqual(actualManifest, expectedManifest), 'archive native sidecars or geometry mismatch');
        } else demand(Buffer.from(members[path]!).equals(Buffer.from(bytes)), 'archive native raster mismatch');
      }
    }
    await editorIdentity(editor.page); await finish(v, options); checkStop();
    demand(await companionIdentity() === companion, 'companion changed during operation');
    demand(editor.blocked.length === 0 && editor.errors.length === 0, 'editor had blocked requests or runtime errors');
    const receipt = { version: 2, status, archive: name, archiveSha256: sha256(archive), inventorySha256: digest(inventory), companion };
    checkStop();
    if (folder) await writeExclusive(folder, 'PREPARED.json', json(receipt));
    else demand((await read(join(options.out, 'PREPARED.json'), 1024 ** 2)).equals(Buffer.from(json(receipt))), 'preparation receipt mismatch');
    return { ...receipt, out: options.out, operation: options.command, elapsedMs: Math.round(performance.now() - start), layers: result.doc.layers.length };
  } catch (error) {
    if (folder) await writeExclusive(folder, 'HOLD.json', json({ version: 2, status: 'hold', reason: error instanceof Error ? error.message : String(error), elapsedMs: Math.round(performance.now() - start) }));
    throw error;
  } finally { await editor?.browser.close(); }
}
