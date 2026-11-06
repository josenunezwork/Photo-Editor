import { join } from 'node:path';
import { exactKeys, sha256 } from '../graphicsPack/contract';
import { checkedOutput, createOutput, outputIdentity, type OutputFolder } from '../graphicsPack/files';
import { outputPath } from '../graphicsIntake/paths';
import { digest, inventory, readFile, type Digest } from '../studioAssets/io';
import { parseJson } from '../studioProof/contract';
import { BOUNDS, deadline, json, parseOptions, refuse, type Options } from './contract';
import { COPY } from './copy';
import { write } from './io';
import { buildPlan, sourceFence } from './plan';
import { produce, type Report } from './produce';
import { proofHtml } from './proof';

function checkDelivery(report: Report, allowHeld: boolean): void {
  if (!report.delivered || report.held && !allowHeld) refuse('delivery-held-or-empty');
}
export async function normalize(raw: Options): Promise<Report> {
  const started = performance.now(), options = parseOptions(raw);
  await outputPath(options.out, options.input);
  const plan = await buildPlan(options, started), held = plan.sources.filter(s => s.status === 'held');
  if (held.length && !options.allowHeld) {
    refuse('strict-preflight-held: ' + JSON.stringify({ delivered: 0,
      notRendered: plan.sources.filter(s => s.status === 'candidate').length,
      held: held.map(s => ({ source: s.name, category: s.reason })) }));
  }
  if (!plan.sources.some(s => s.status === 'candidate')) refuse('no-admitted-sources');
  await outputPath(options.out, options.input);
  const folder = await createOutput(options.out, plan.diskBound);
  const deliverables = await createOutput(await checkedOutput(folder, 'deliverables'), 0);
  const proof = await createOutput(await checkedOutput(folder, 'proof'), 0);
  const files: Digest[] = [];
  let emitted = 0;
  const emit = async (name: string, bytes: Uint8Array | string): Promise<void> => {
    deadline(started);
    emitted += Buffer.byteLength(bytes);
    if (emitted > plan.diskBound) refuse('output-byte-limit');
    const parts = name.split('/');
    const parent: OutputFolder = parts.length === 1 ? folder : parts[0] === 'deliverables' ? deliverables : proof;
    await write(parent, parts.at(-1)!, bytes); files.push(digest(name, bytes));
  };
  await emit('RUNNING.json', json({ note: COPY.incomplete }));
  await emit('operator.json', json(plan));
  const report = await produce(plan, emit, started);
  await emit('report.json', json(report));
  await emit('proof.html', proofHtml(report));
  const receipt = json({ schemaVersion: 1, files: [...files] });
  await emit('receipt.json', receipt);
  checkDelivery(report, options.allowHeld);
  await sourceFence(plan);
  await inventory(folder, files);
  await sourceFence(plan);
  deadline(started);
  await write(folder, 'COMPLETE.json', json({ schemaVersion: 1, status: report.status, receiptSha256: sha256(receipt) }));
  return report;
}

/** Rebuild from fresh original bytes; receipt assertions alone cannot prove a permutation. */
export async function verify(out: string): Promise<Report> {
  const started = performance.now(), folder = await outputIdentity(out);
  const read = (name: string) => readFile(join(folder.path, name), BOUNDS.receiptBytes);
  const markerBytes = await read('COMPLETE.json'), marker = parseJson(markerBytes.toString('utf8'));
  exactKeys(marker, ['schemaVersion', 'status', 'receiptSha256']);
  if (marker.schemaVersion !== 1 || !['complete', 'partial'].includes(String(marker.status))) refuse('invalid-completion-marker');
  const receiptBytes = await read('receipt.json');
  if (sha256(receiptBytes) !== marker.receiptSha256) refuse('receipt-digest-mismatch');
  const operatorBytes = await read('operator.json'), saved = parseJson(operatorBytes.toString('utf8'));
  exactKeys(saved, ['method', 'options', 'snapshot', 'sources', 'totalBytes', 'totalPixels', 'workBound', 'diskBound']);
  const options = parseOptions(saved.options);
  if (options.out !== folder.path) refuse('output-location-mismatch');
  const plan = await buildPlan(options, started);
  if (json(plan) !== operatorBytes.toString('utf8')) refuse('original-or-plan-changed');
  const files: Digest[] = [];
  const check = async (name: string, bytes: Uint8Array | string): Promise<void> => {
    deadline(started);
    const item = digest(name, bytes), actual = await readFile(join(folder.path, name), item.bytes);
    if (actual.length !== item.bytes || sha256(actual) !== item.sha256) refuse('derived-output-mismatch');
    files.push(item);
  };
  await check('RUNNING.json', json({ note: COPY.incomplete }));
  await check('operator.json', json(plan));
  const report = await produce(plan, check, started);
  checkDelivery(report, options.allowHeld);
  await check('report.json', json(report)); await check('proof.html', proofHtml(report));
  if (json({ schemaVersion: 1, files }) !== receiptBytes.toString('utf8') || marker.status !== report.status) refuse('derived-receipt-mismatch');
  files.push(digest('receipt.json', receiptBytes));
  await sourceFence(plan); await inventory(folder, files, true); await sourceFence(plan);
  if (!(await read('COMPLETE.json')).equals(markerBytes)) refuse('completion-marker-changed');
  deadline(started);
  return report;
}
