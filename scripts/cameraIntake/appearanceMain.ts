import { readFile as readCode } from 'node:fs/promises';
import { join } from 'node:path';
import { exactKeys, sha256 } from '../graphicsPack/contract';
import { createOutput, outputIdentity, assertOutsideOutput, type OutputFolder } from '../graphicsPack/files';
import { outputPath, localPath } from '../graphicsIntake/paths';
import { digest, fileIdentity, inventory, readFile, type Digest } from '../studioAssets/io';
import { parseJson } from '../studioProof/contract';
import { BOUNDS, category, deadline, json, parseOptions, refuse, type Options } from './contract';
import { write } from './io';
import { APPEARANCE_COPY as COPY } from './appearanceCopy';
import { appearancePlan, appearanceFence, type AppearancePlan } from './appearancePlan';
import { produceAppearance, type AppearanceReport } from './appearanceProduce';
import { appearanceProof, decisionTemplate } from './appearanceProof';
import { appearanceOperatorProof } from './appearanceOperatorProof';
import type { Emit } from './produce';

type ReviewVersion = 'on-demand' | 'v1';
const reviewCode = (version: ReviewVersion) => readCode(new URL(version === 'v1' ? './appearanceReviewV1.js' : './appearanceReview.js', import.meta.url));
async function reviewVersion(folder: OutputFolder): Promise<ReviewVersion> {
  const actual = await readFile(join(folder.path, 'review.js'), BOUNDS.receiptBytes);
  for (const version of ['on-demand', 'v1'] as const) if (actual.equals(await reviewCode(version))) return version;
  return refuse('appearance-review-version-unsupported');
}
const readJson = async (path: string) => parseJson((await readFile(path, BOUNDS.receiptBytes)).toString('utf8'));
function candidateCheck(report: AppearanceReport, allowHeld: boolean): void {
  if (!report.candidates || report.held && !allowHeld) refuse('appearance-empty-or-held');
}
async function writer(folder: OutputFolder, reserve: number): Promise<{ emit: Emit; files: Digest[] }> {
  const deliverables = await createOutput(join(folder.path, 'deliverables'), 0), proof = await createOutput(join(folder.path, 'proof'), 0);
  const files: Digest[] = []; let emitted = 0;
  const emit: Emit = async (path, bytes) => {
    emitted += Buffer.byteLength(bytes);
    if (emitted > reserve) refuse('appearance-output-byte-limit');
    const parts = path.split('/'), parent = parts.length === 1 ? folder : parts[0] === 'deliverables' ? deliverables : proof;
    await write(parent, parts.at(-1)!, bytes); files.push(digest(path, bytes));
  };
  return { emit, files };
}
async function finish(folder: OutputFolder, files: Digest[], status: string, fence: () => Promise<void>): Promise<void> {
  const receipt = json({ schemaVersion: 1, files: [...files] });
  await write(folder, 'receipt.json', receipt); files.push(digest('receipt.json', receipt));
  await fence(); await inventory(folder, files); await fence();
  await write(folder, 'COMPLETE.json', json({ schemaVersion: 1, status, receiptSha256: sha256(receipt) }));
}
async function prepareArtifacts(plan: AppearancePlan, emit: Emit, started: number, version: ReviewVersion = 'on-demand'): Promise<AppearanceReport> {
  await emit('RUNNING.json', json({ note: COPY.incomplete })); await emit('operator.json', json(plan));
  const report = await produceAppearance(plan, emit, started);
  await emit('report.json', json(report));
  await emit('review.html', version === 'v1' ? appearanceProof(report) : appearanceOperatorProof(report));
  await emit('review.js', await reviewCode(version));
  await emit('decisions-template.json', json(decisionTemplate(report)));
  candidateCheck(report, plan.options.allowHeld);
  return report;
}
export async function prepareAppearance(raw: Options): Promise<AppearanceReport> {
  const started = performance.now(), options = parseOptions(raw);
  await outputPath(options.out, options.input);
  const plan = await appearancePlan(options, started);
  if (!options.allowHeld && plan.sources.some(s => s.status === 'held')) refuse('appearance-preflight-held: ' + json(plan.sources.filter(s => s.status === 'held').map(s => ({ id: s.id, category: s.reason }))));
  if (!plan.sources.some(s => s.status === 'candidate')) refuse(COPY.noCandidates);
  await outputPath(options.out, options.input);
  const folder = await createOutput(options.out, plan.diskBound), { emit, files } = await writer(folder, plan.diskBound);
  try {
    const report = await prepareArtifacts(plan, emit, started);
    deadline(started);
    await finish(folder, files, 'prepared', () => appearanceFence(plan)); return report;
  } catch (error) {
    await write(folder, 'failure.json', json({ status: 'incomplete', category: category(error) })); throw error;
  }
}
async function markerAndReceipt(folder: OutputFolder, expectedStatus: string): Promise<{ marker: Buffer; receipt: Buffer }> {
  const marker = await readFile(join(folder.path, 'COMPLETE.json'), BOUNDS.receiptBytes), data = parseJson(marker.toString('utf8'));
  exactKeys(data, ['schemaVersion', 'status', 'receiptSha256']);
  const receipt = await readFile(join(folder.path, 'receipt.json'), BOUNDS.receiptBytes);
  if (data.schemaVersion !== 1 || data.status !== expectedStatus || data.receiptSha256 !== sha256(receipt)) refuse('appearance-seal-invalid');
  return { marker, receipt };
}
async function checkArtifacts(folder: OutputFolder, build: (emit: Emit) => Promise<void>, expectedStatus: string) {
  const { marker, receipt } = await markerAndReceipt(folder, expectedStatus), files: Digest[] = [];
  const check: Emit = async (path, bytes) => {
    const item = digest(path, bytes), actual = await readFile(join(folder.path, path), item.bytes);
    if (actual.length !== item.bytes || sha256(actual) !== item.sha256) refuse('appearance-artifact-changed');
    files.push(item);
  };
  await build(check);
  if (json({ schemaVersion: 1, files }) !== receipt.toString('utf8')) refuse('appearance-receipt-changed');
  files.push(digest('receipt.json', receipt)); await inventory(folder, files, true);
  if (!(await readFile(join(folder.path, 'COMPLETE.json'), BOUNDS.receiptBytes)).equals(marker)) refuse('appearance-marker-changed');
  return files;
}
export async function verifyPreparedAppearance(path: string): Promise<{ report: AppearanceReport; plan: AppearancePlan; folder: OutputFolder; files: Digest[] }> {
  const started = performance.now(), folder = await outputIdentity(localPath(path));
  const saved = await readJson(join(folder.path, 'operator.json'));
  exactKeys(saved, ['method', 'options', 'snapshot', 'sources', 'diskBound']);
  const options = parseOptions(saved.options);
  if (options.out !== folder.path) refuse('appearance-prepared-location-changed');
  const plan = await appearancePlan(options, started);
  if (json(saved) !== json(plan)) refuse('appearance-source-or-plan-changed');
  // The script selects a closed canonical pair; checkArtifacts still regenerates its exact HTML and full inventory.
  const version = await reviewVersion(folder);
  let report: AppearanceReport | undefined;
  const files = await checkArtifacts(folder, async check => { report = await prepareArtifacts(plan, check, started, version); }, 'prepared');
  await appearanceFence(plan); deadline(started);
  return { report: report!, plan, folder, files };
}
interface PublishOptions { prepared: string; approval: string; out: string }
interface PublicationOperator { method: string; options: PublishOptions; approvalIdentity: string; approvalSha256: string }
function publishOptions(raw: unknown): PublishOptions {
  exactKeys(raw, ['prepared', 'approval', 'out']);
  if (typeof raw.prepared !== 'string' || typeof raw.approval !== 'string' || typeof raw.out !== 'string') refuse('appearance-publish-options-invalid');
  return { prepared: localPath(raw.prepared), approval: localPath(raw.approval), out: localPath(raw.out) };
}
function approvedIds(bytes: Buffer, report: AppearanceReport): Set<string> {
  const approval = parseJson(bytes.toString('utf8')), expected = decisionTemplate(report);
  exactKeys(approval, ['schemaVersion', 'method', 'reportSha256', 'decisions']);
  if (approval.schemaVersion !== expected.schemaVersion || approval.method !== expected.method || approval.reportSha256 !== expected.reportSha256
    || !Array.isArray(approval.decisions) || approval.decisions.length !== expected.decisions.length) refuse('appearance-approval-binding-invalid');
  const ids = new Set<string>();
  for (const [i, wanted] of expected.decisions.entries()) {
    const actual: unknown = approval.decisions[i];
    exactKeys(actual, Object.keys(wanted));
    if (typeof actual.decision !== 'string' || !['hold', 'approve'].includes(actual.decision) || JSON.stringify({ ...actual, decision: 'hold' }) !== JSON.stringify(wanted)) refuse('appearance-approval-row-invalid');
    if (actual.decision === 'approve') ids.add(wanted.id);
  }
  if (!ids.size) refuse('appearance-no-approved-candidates');
  return ids;
}
async function publicationContext(raw: unknown) {
  const options = publishOptions(raw), prepared = await verifyPreparedAppearance(options.prepared);
  assertOutsideOutput(options.out, prepared.plan.options.input); assertOutsideOutput(options.out, options.prepared); assertOutsideOutput(options.out, options.approval);
  const approvalIdentity = await fileIdentity(options.approval), approval = await readFile(options.approval, BOUNDS.receiptBytes, approvalIdentity);
  const ids = approvedIds(approval, prepared.report);
  const operator: PublicationOperator = { method: prepared.report.method, options, approvalIdentity, approvalSha256: sha256(approval) };
  const fence = async (): Promise<void> => {
    await appearanceFence(prepared.plan); await inventory(prepared.folder, prepared.files, true);
    if (sha256(await readFile(options.approval, BOUNDS.receiptBytes, approvalIdentity)) !== operator.approvalSha256) refuse('appearance-approval-changed');
  };
  return { options, prepared, approval, ids, operator, fence };
}
type PublicationContext = Awaited<ReturnType<typeof publicationContext>>;
async function publishArtifacts(c: PublicationContext, emit: Emit) {
  await emit('operator.json', json(c.operator)); await emit('approval.json', c.approval);
  const rows = c.prepared.report.rows.filter(r => c.ids.has(r.id));
  for (const row of rows) {
    const bytes = await readFile(join(c.options.prepared, row.candidate!), BOUNDS.sourceBytes);
    if (sha256(bytes) !== row.candidateSha256) refuse('appearance-candidate-changed');
    await emit(row.candidate!, bytes);
  }
  const report = { schemaVersion: 1, method: c.prepared.report.method, status: 'published', format: c.prepared.report.format,
    transform: c.prepared.report.transform, preparedReportSha256: sha256(json(c.prepared.report)), approvalSha256: sha256(c.approval),
    delivered: rows.length, newlyAccepted: rows.filter(r => r.actualStrictConsumer === false).length, alreadyEligible: rows.filter(r => r.actualStrictConsumer === true).length,
    unapproved: c.prepared.report.candidates - rows.length, held: c.prepared.report.held, rows };
  await emit('report.json', json(report)); return report;
}
export async function publishAppearance(raw: PublishOptions) {
  const options = publishOptions(raw);
  await outputPath(options.out, options.prepared);
  const c = await publicationContext(options);
  await outputPath(options.out, c.prepared.plan.options.input); await outputPath(options.out, options.prepared);
  const folder = await createOutput(options.out, c.prepared.plan.diskBound), { emit, files } = await writer(folder, c.prepared.plan.diskBound);
  try {
    const report = await publishArtifacts(c, emit); await finish(folder, files, 'published', c.fence); return report;
  } catch (error) {
    await write(folder, 'failure.json', json({ status: 'incomplete', category: category(error) })); throw error;
  }
}
export async function verifyAppearance(path: string) {
  const folder = await outputIdentity(localPath(path)), saved = await readJson(join(folder.path, 'operator.json'));
  exactKeys(saved, ['method', 'options', 'approvalIdentity', 'approvalSha256']);
  const options = publishOptions(saved.options);
  if (options.out !== folder.path) refuse('appearance-published-location-changed');
  const c = await publicationContext(options);
  if (json(saved) !== json(c.operator)) refuse('appearance-publication-binding-changed');
  let report: Awaited<ReturnType<typeof publishArtifacts>> | undefined;
  await checkArtifacts(folder, async check => { report = await publishArtifacts(c, check); }, 'published');
  await c.fence(); return report!;
}
