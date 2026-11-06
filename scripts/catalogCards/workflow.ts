import { join } from 'node:path';
import { rmdir, unlink } from 'node:fs/promises';
import { exactKeys, sha256 } from '../graphicsPack/contract';
import { decodedOutput } from '../graphicsPack/render';
import { createOutput, checkedOutput, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { localPath, outputPath, snapshot, unchanged } from '../graphicsIntake/paths';
import { CAPS, json, parseConfig, parseOriginals, requireThat, type Config, type Plan, type Row } from './contract';
import { flat, inventory, read, assertBytes, exactFiles, originalIdentity } from './io';
import { build, selectedPhotos } from './engine';
import { thumbnail, thumbnailName } from './compose';
import { preflight } from './upstream';
import { proof, report, seal } from './proof';

async function newRoot(out: string, roots: string[]): Promise<OutputFolder> {
  for (const root of roots) await outputPath(out, root);
  return createOutput(out, CAPS.diskBytes);
}
async function child(root: OutputFolder, name: string): Promise<OutputFolder> {
  return createOutput(await checkedOutput(root, name), 0);
}
async function copied(root: string, target: OutputFolder): Promise<void> {
  await inventory(root, target);
}
async function compareInventory(root: string, expected: Plan['batch']): Promise<void> {
  requireThat(json(await inventory(root)) === json(expected), 'original-source-substitution: ' + root);
}
async function checkOriginals(plan: Plan): Promise<void> {
  requireThat(json(await originalIdentity(plan.config.batch)) === json(plan.originals.batch), 'original-filesystem-identity-changed: batch');
  await compareInventory(plan.config.batch, plan.batch);
  const state = await flat(plan.config.photos);
  const names = selectedPhotos(state.entries.map(e => e.name), plan.rows.map(r => r.sku));
  requireThat(json(await originalIdentity(plan.config.photos, names)) === json(plan.originals.photos), 'original-filesystem-identity-changed: photos');
  requireThat(json(await inventory(plan.config.photos, undefined, names)) === json(plan.photos), 'original-source-substitution: photos');
}
function checkCard(bytes: Buffer, row: Row, plan: Plan): void {
  requireThat(sha256(bytes) === row.outputSha256, 'approved-card-bytes-mismatch');
  const pixels = decodedOutput(bytes, { id: 'card', width: plan.width, height: plan.height, background: 'white' });
  requireThat(sha256(pixels) === row.pixelSha256, 'approved-card-pixels-mismatch');
}
const PLAN_FILES = ['batch', 'photos', 'previews', 'plan.json', 'proof.html', 'READY.json'];
async function resultFences(root: string): Promise<{ path: string; state: Awaited<ReturnType<typeof snapshot>> }[]> {
  const evidence = join(root, 'evidence');
  const paths = [root, join(root, 'deliverables'), evidence, ...['batch', 'photos', 'previews'].map(name => join(evidence, name))];
  const fences = [];
  for (const path of paths) fences.push({ path, state: await snapshot(path) });
  return fences;
}
async function unchangedResult(fences: Awaited<ReturnType<typeof resultFences>>): Promise<void> {
  for (const fence of fences) await unchanged(fence.path, fence.state);
}

export async function prepare(config: Config, destination: string): Promise<Plan> {
  const out = localPath(destination);
  const b = await flat(config.batch), p = await flat(config.photos);
  const { rows } = await preflight(config.batch);
  const names = selectedPhotos(p.entries.map(e => e.name), rows.map(r => config.skuField === null ? r.id : r.fields[config.skuField] ?? ''));
  const originals = { batch: await originalIdentity(config.batch), photos: await originalIdentity(config.photos, names) };
  requireThat([...b.entries, ...p.entries].reduce((n, f) => n + f.size, 0) <= CAPS.evidenceBytes, 'combined-evidence-byte-cap');
  await preflight(config.batch);
  const root = await newRoot(out, [config.batch, config.photos]);
  const batch = await child(root, 'batch'), photos = await child(root, 'photos'), previews = await child(root, 'previews');
  await copied(config.batch, batch); await inventory(config.photos, photos, names);
  const plan = await build(config, batch.path, photos.path, originals, async (row, png) => {
    if (row.preview) await writeExclusive(previews, row.preview, png);
    await writeExclusive(previews, thumbnailName(row.output!), thumbnail(png));
  });
  await checkOriginals(plan);
  await unchanged(config.batch, b); await unchanged(config.photos, p);
  await writeExclusive(root, 'plan.json', json(plan));
  await writeExclusive(root, 'proof.html', proof(plan, false));
  await writeExclusive(root, 'READY.json', json(seal(plan)));
  return plan;
}

/** Closed config and stable original identities are read; derived rows/files are rebuilt from audited evidence. */
export async function checkedPlan(root: string, approval?: string,
  sink?: Parameters<typeof build>[4]): Promise<Plan> {
  const before = await snapshot(root);
  await exactFiles(root, PLAN_FILES);
  const raw = await read(join(root, 'plan.json'), CAPS.jsonBytes), value: unknown = JSON.parse(raw.toString('utf8'));
  exactKeys(value, ['version', 'engine', 'config', 'originals', 'batch', 'photos', 'width', 'height', 'rows']);
  const config = parseConfig(value.config);
  const originals = parseOriginals(value.originals);
  const ready: unknown = JSON.parse((await read(join(root, 'READY.json'), CAPS.jsonBytes)).toString('utf8'));
  exactKeys(ready, ['digest', 'planSha256', 'proofSha256']);
  if (approval !== undefined) requireThat(ready.digest === approval, 'approval-digest-mismatch');
  const plan = await build(config, join(root, 'batch'), join(root, 'photos'), originals, async (row, png) => {
    if (row.preview) await assertBytes(join(root, 'previews', row.preview), png);
    await assertBytes(join(root, 'previews', thumbnailName(row.output!)), thumbnail(png));
    if (sink) await sink(row, png);
  });
  requireThat(raw.equals(Buffer.from(json(plan))), 'plan-does-not-match-reconstructed-evidence');
  await assertBytes(join(root, 'READY.json'), json(seal(plan)));
  await assertBytes(join(root, 'proof.html'), proof(plan, false));
  await exactFiles(join(root, 'previews'), plan.rows.flatMap(r => r.output ? [thumbnailName(r.output), ...(r.preview ? [r.preview] : [])] : []));
  await unchanged(root, before);
  return plan;
}

async function copyPlan(source: string, target: OutputFolder): Promise<void> {
  const before = await snapshot(source);
  await exactFiles(source, PLAN_FILES);
  for (const name of ['batch', 'photos', 'previews']) await copied(join(source, name), await child(target, name));
  for (const name of ['plan.json', 'proof.html', 'READY.json']) await writeExclusive(target, name, await read(join(source, name), CAPS.jsonBytes));
  await unchanged(source, before);
}

export async function run(source: string, approval: string, destination: string): Promise<Plan> {
  requireThat(/^[a-f0-9]{64}$/u.test(approval), 'approval-digest-required');
  const sourceRoot = localPath(source), out = localPath(destination);
  // Validate before allocating output; untrusted config never authorizes arbitrary writes.
  const plan = await checkedPlan(sourceRoot, approval);
  await checkOriginals(plan);
  const b = await flat(plan.config.batch), p = await flat(plan.config.photos);
  const root = await newRoot(out, [sourceRoot, plan.config.batch, plan.config.photos]);
  const evidence = await child(root, 'evidence');
  await copyPlan(sourceRoot, evidence);
  const pending = await child(root, 'cards.pending');
  const rebuilt = await checkedPlan(evidence.path, approval, async (row, png) => {
    requireThat(row.output, 'missing-output-name'); await writeExclusive(pending, row.output, png);
    await assertBytes(join(pending.path, row.output), png);
  });
  requireThat(json(plan) === json(rebuilt), 'plan-changed-during-run');
  await checkOriginals(plan);
  await unchanged(plan.config.batch, b); await unchanged(plan.config.photos, p);
  // mkdir and exclusive file creation refuse even an empty colliding directory. COMPLETE
  // is required because directory rename cannot offer portable no-replace semantics.
  const deliverables = await child(root, 'deliverables');
  await flat(pending.path, CAPS.deliveryBytes);
  for (const row of plan.rows) if (row.output) {
    const bytes = await read(join(pending.path, row.output));
    checkCard(bytes, row, plan);
    await writeExclusive(deliverables, row.output, bytes);
    await assertBytes(join(deliverables.path, row.output), bytes);
    await unlink(await checkedOutput(pending, row.output));
  }
  await rmdir(await checkedOutput(root, 'cards.pending'));
  await writeExclusive(root, 'report.json', json(report(plan)));
  await writeExclusive(root, 'proof.html', proof(plan, true));
  const fences = await resultFences(out);
  const final = await checkResult(out, approval, false);
  requireThat(json(final) === json(plan), 'evidence-changed-during-publication');
  await checkOriginals(plan);
  await unchanged(plan.config.batch, b); await unchanged(plan.config.photos, p);
  await unchangedResult(fences);
  await writeExclusive(root, 'COMPLETE.json', json({ version: 1, approval }));
  return plan;
}

async function checkResult(root: string, approval: string, completed: boolean): Promise<Plan> {
  const fences = await resultFences(root);
  await exactFiles(root, ['evidence', 'deliverables', 'report.json', 'proof.html', ...(completed ? ['COMPLETE.json'] : [])]);
  await flat(join(root, 'deliverables'), CAPS.deliveryBytes);
  const plan = await checkedPlan(join(root, 'evidence'), approval, async (row, png) => {
    requireThat(row.output, 'missing-output-name'); await assertBytes(join(root, 'deliverables', row.output), png);
  });
  await exactFiles(join(root, 'deliverables'), plan.rows.flatMap(r => r.output ? [r.output] : []));
  await assertBytes(join(root, 'report.json'), json(report(plan)));
  await assertBytes(join(root, 'proof.html'), proof(plan, true));
  if (completed) await assertBytes(join(root, 'COMPLETE.json'), json({ version: 1, approval: seal(plan).digest }));
  await unchangedResult(fences);
  return plan;
}
export async function verify(destination: string): Promise<Plan> {
  const root = localPath(destination);
  await exactFiles(root, ['evidence', 'deliverables', 'report.json', 'proof.html', 'COMPLETE.json']);
  const complete: unknown = JSON.parse((await read(join(root, 'COMPLETE.json'), CAPS.jsonBytes)).toString('utf8'));
  exactKeys(complete, ['version', 'approval']);
  requireThat(complete.version === 1 && typeof complete.approval === 'string' && /^[a-f0-9]{64}$/u.test(complete.approval), 'invalid-completion');
  return checkResult(root, complete.approval, true);
}
