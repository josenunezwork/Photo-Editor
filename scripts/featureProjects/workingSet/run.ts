import { join } from 'node:path';
import { construct } from '../construct';
import { companionIdentity } from '../identity';
import { ARCHIVE_LIMITS } from '../archive';
import { fresh, read, writeExclusive, exactFiles, snapshot, unchanged } from '../../productFeatures/io';
import { sha256, digest, json, demand } from '../../productFeatures/contract';
import { admit, finish } from './admission';
import { openEditor } from './editor';
import { workingSetIdentity, checkSource, dependencies } from './source';
import { compareArchive } from './archive';
import type { Options } from './options';

export async function execute(options: Options, checkStop: () => void = () => {}) {
  const start = performance.now(), status = 'native-review-required';
  demand(process.versions.node.split('.')[0] === '24', 'qualified local command requires Node 24');
  const names = options.selected.map(key => key.replace(':', '-'));
  const files = [...names.flatMap(name => [name + '.gimpshop', name + '.inventory.json']), 'PREPARED.json'];
  checkStop();
  if (options.command === 'verify') await exactFiles(options.out, files);
  const before = options.command === 'verify' ? await snapshot(options.out) : undefined;
  const companion = await companionIdentity(), implementation = await workingSetIdentity();
  await checkSource(); await dependencies(); checkStop();
  const v = await admit(options, checkStop), admittedMs = Math.round(performance.now() - start);
  const folder = options.command === 'prepare' ? await fresh(options.out, v.inputs, [v.folder.path, options.approval]) : null;
  let editor: Awaited<ReturnType<typeof openEditor>> | undefined;
  try {
    editor = await openEditor(checkStop);
    const environment = editor.environment, entries = [];
    let archiveBytes = 0;
    for (const target of v.targets) {
      checkStop(); const targetStart = performance.now(), session = await editor.target();
      try {
        const result = await construct(target, session.page, checkStop), name = target.outcome.key.replace(':', '-');
        demand(result.doc.layers.length <= 16 && result.archive.byteLength <= ARCHIVE_LIMITS.maxCompressedBytes, 'native output cap');
        archiveBytes += result.archive.byteLength; demand(archiveBytes <= 512 * 1024 ** 2, 'working-set archive cap');
        const inventory = { version: 3, status, target: target.outcome.key, selected: options.selected, companion, implementation,
          approvalDigest: options.digest, reviewDigest: v.reviewDigest, sourceSha256: target.row.sha256, fontSha256: v.inputs.job.font.sha256,
          approvedPngSha256: target.outcome.sha256, face: 'Arial', weight: 700, environment,
          producer: { implementation: v.inputs.implementation, manifestSha256: v.inputs.manifestSha256 },
          geometry: { hero: target.outcome.plan!.hero, crops: target.outcome.plan!.crops, markers: target.outcome.plan!.markers },
          layers: result.doc.layers.map(layer => ({ layer, pixelSha256: sha256(result.pixels.get(layer.id)!) })),
          plateRecords: result.plateRecords, textProof: result.textProof, calibration: result.calibration, trialProof: result.trialProof };
        let archive = result.archive;
        if (folder) {
          checkStop(); await writeExclusive(folder, name + '.gimpshop', archive);
          await writeExclusive(folder, name + '.inventory.json', json(inventory));
          // Read back every file, including native member structure, before advancing the subset.
          compareArchive(await read(join(options.out, name + '.gimpshop'), ARCHIVE_LIMITS.maxCompressedBytes), archive);
        } else {
          archive = await read(join(options.out, name + '.gimpshop'), ARCHIVE_LIMITS.maxCompressedBytes);
          compareArchive(archive, result.archive);
        }
        demand((await read(join(options.out, name + '.inventory.json'), 4 * 1024 ** 2)).equals(Buffer.from(json(inventory))), 'derived native inventory mismatch');
        await session.assert();
        entries.push({ target: target.outcome.key, archive: name + '.gimpshop', archiveSha256: sha256(archive),
          inventory: name + '.inventory.json', inventorySha256: digest(inventory), layers: result.doc.layers.length });
        console.error(JSON.stringify({ target: target.outcome.key, elapsedMs: Math.round(performance.now() - targetStart), layers: result.doc.layers.length }));
      } finally { await session.close(); }
    }
    const counts = { ...editor.counts(), wholeProducerReconstructions: 1, upstreamRows: v.inputs.job.rows.length,
      upstreamSourceDecodes: v.plan.sourceDecodes, nativeConstructions: entries.length, softwareTextSessions: entries.length,
      archiveBytes, nodeMaxRssKiB: process.resourceUsage().maxRSS };
    demand(counts.closedContexts === options.selected.length, 'target isolation cleanup incomplete');
    await editor.verify(); await finish(v, options); checkStop();
    demand(await companionIdentity() === companion && await workingSetIdentity() === implementation, 'companion changed during working set');
    const receipt = { version: 3, status, selected: options.selected, approvalDigest: options.digest, reviewDigest: v.reviewDigest,
      companion, implementation, environment, files: entries };
    // Close every acquired resource before publishing the sole completion envelope.
    await editor.close(); editor = undefined; checkStop();
    for (const entry of entries) {
      demand(sha256(await read(join(options.out, entry.archive), ARCHIVE_LIMITS.maxCompressedBytes)) === entry.archiveSha256, 'native output changed before completion');
      demand(sha256(await read(join(options.out, entry.inventory), 4 * 1024 ** 2)) === entry.inventorySha256, 'native inventory changed before completion');
    }
    await finish(v, options); checkStop();
    if (folder) {
      await exactFiles(options.out, files.filter(f => f !== 'PREPARED.json'));
      await writeExclusive(folder, 'PREPARED.json', json(receipt));
    } else {
      demand((await read(join(options.out, 'PREPARED.json'), 1024 ** 2)).equals(Buffer.from(json(receipt))), 'working-set envelope mismatch');
      await unchanged(options.out, before!);
    }
    return { ...receipt, operation: options.command, out: options.out, elapsedMs: Math.round(performance.now() - start), admittedMs, counts };
  } catch (error) {
    if (folder) await writeExclusive(folder, 'HOLD.json', json({ version: 3, status: 'hold', reason: error instanceof Error ? error.message : String(error) }));
    throw error;
  } finally { await editor?.close(); }
}
