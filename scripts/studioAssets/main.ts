import { join } from 'node:path';
import { exactKeys, sha256 } from '../graphicsPack/contract';
import { checkedOutput, createOutput, outputIdentity, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { outputPath } from '../graphicsIntake/paths';
import { BOUNDS, deadline, json, parseOptions, type Options } from './contract';
import { digest, inventory, readFile, type Digest } from './io';
import { buildPlan, sourceFence, validatePlanArtwork } from './plan';
import { produce, type Report } from './produce';
import { proofHtml } from './proof';
import type { MarkOptions, Raster } from './pixels/contract';
import type { MarkResult } from './pixels/mark';

interface Receipt { schemaVersion: 1; report: Report; files: Digest[] }
interface MarkRenderer {
  logoFit: 'native' | 'resample';
  render: (source: Raster, mark: Raster, options: MarkOptions, assetSha256: string) => Promise<MarkResult>;
}
function checkDelivery(report: Report, options: Options): void {
  if (!report.delivered || report.held && !options.allowHeld) throw new Error(`delivery-refused: ${report.delivered} delivered; ${report.held} held; proof.html lists reasons; --allow-held permits an explicit subset`);
}

export async function runAssets(raw: Options, markRenderer?: MarkRenderer): Promise<Report> {
  const started = performance.now(), options = parseOptions(raw);
  await outputPath(options.out, options.input);
  const plan = await buildPlan(options, started, markRenderer?.logoFit);
  const held = plan.sources.filter(source => source.status === 'held');
  if (held.length && !options.allowHeld) {
    const candidates = plan.sources.filter(source => source.status === 'candidate').length;
    const skipped = plan.sources.length - candidates - held.length;
    throw new Error(`delivery-refused: 0 delivered; ${candidates} not rendered; ${held.length} held; ${skipped} skipped; scan-time holds: `
      + JSON.stringify(held.map(({ name, reason }) => ({ name, reason }))) + '; --allow-held permits an explicit subset');
  }
  await validatePlanArtwork(plan);
  await outputPath(options.out, options.input);
  const folder = await createOutput(options.out, plan.diskBound);
  const deliverables = await createOutput(await checkedOutput(folder, 'deliverables'), 0);
  const proof = await createOutput(await checkedOutput(folder, 'proof'), 0);
  const files: Digest[] = [];
  const emit = async (name: string, bytes: Uint8Array | string): Promise<void> => {
    deadline(started);
    if (files.reduce((sum, file) => sum + file.bytes, 0) + Buffer.byteLength(bytes) > plan.diskBound) throw new Error('actual-output-byte-limit');
    const parts = name.split('/');
    const parent: OutputFolder = parts.length === 1 ? folder : parts[0] === 'deliverables' ? deliverables : proof;
    await writeExclusive(parent, parts.at(-1)!, bytes); files.push(digest(name, bytes));
  };
  await emit('RUNNING.json', json({ schemaVersion: 1, note: 'Incomplete unless COMPLETE.json exists and current verification passes.' }));
  await emit('plan.json', json(plan));
  const report = await produce(plan, emit, started, markRenderer?.render);
  await emit('proof.html', proofHtml(plan, report));
  const receipt: Receipt = { schemaVersion: 1, report, files: [...files] };
  await emit('receipt.json', json(receipt));
  checkDelivery(report, options);
  await sourceFence(plan);
  await inventory(folder, files);
  await sourceFence(plan);
  deadline(started);
  await writeExclusive(folder, 'COMPLETE.json', json({ schemaVersion: 1, status: report.status, receiptSha256: sha256(json(receipt)) }));
  return report;
}

/** Fresh originals and deterministic artifacts are the oracle, not claims inside the receipt. */
export async function verifyAssets(out: string): Promise<Report> {
  const started = performance.now(), folder = await outputIdentity(out);
  const read = (name: string) => readFile(join(folder.path, name), BOUNDS.receiptBytes);
  const markerBytes = await read('COMPLETE.json');
  const marker: unknown = JSON.parse(markerBytes.toString('utf8'));
  exactKeys(marker, ['schemaVersion', 'status', 'receiptSha256']);
  if (marker.schemaVersion !== 1 || !['complete', 'partial'].includes(String(marker.status))) throw new Error('invalid-completion-marker');
  const receiptBytes = await read('receipt.json');
  if (sha256(receiptBytes) !== marker.receiptSha256) throw new Error('receipt-digest-mismatch');
  const savedPlanBytes = await read('plan.json');
  const saved: unknown = JSON.parse(savedPlanBytes.toString('utf8'));
  exactKeys(saved, ['schemaVersion', 'method', 'options', 'snapshot', 'sources', 'logo', 'totalSourceBytes', 'totalSourcePixels', 'workBound', 'diskBound'], ['lightLogo']);
  const options = parseOptions(saved.options);
  if (options.out !== folder.path) throw new Error('output-location-mismatch');
  const plan = await buildPlan(options, started);
  if (json(plan) !== savedPlanBytes.toString('utf8')) throw new Error('original-input-or-plan-changed');
  await validatePlanArtwork(plan);
  const files: Digest[] = [];
  const check = async (name: string, bytes: Uint8Array | string): Promise<void> => {
    deadline(started);
    const item = digest(name, bytes), disk = await readFile(join(folder.path, name), item.bytes);
    if (disk.length !== item.bytes || sha256(disk) !== item.sha256) throw new Error('derived-output-mismatch: ' + name);
    files.push(item);
  };
  await check('RUNNING.json', json({ schemaVersion: 1, note: 'Incomplete unless COMPLETE.json exists and current verification passes.' }));
  await check('plan.json', json(plan));
  const report = await produce(plan, check, started);
  checkDelivery(report, options);
  await check('proof.html', proofHtml(plan, report));
  const receipt: Receipt = { schemaVersion: 1, report, files: [...files] };
  if (json(receipt) !== receiptBytes.toString('utf8') || marker.status !== report.status) throw new Error('derived-receipt-mismatch');
  files.push(digest('receipt.json', receiptBytes));
  await sourceFence(plan);
  await inventory(folder, files, true);
  await sourceFence(plan);
  if (!(await read('COMPLETE.json')).equals(markerBytes)) throw new Error('completion-marker-changed');
  deadline(started);
  return report;
}
