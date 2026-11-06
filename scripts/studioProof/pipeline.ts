import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localPath, outputPath, snapshot, unchanged } from '../graphicsIntake/paths';
import { exactKeys, LIMITS, sha256, type Target } from '../graphicsPack/contract';
import { decodeSource, inspectSource } from '../graphicsPack/decode';
import { checkedOutput, createOutput, readBounded, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { checkPixels, planFit, render } from '../graphicsPack/render';
import { digest, htmlByteLimit, itemId, json, originalName, parseDecisions, parseProof, previewByteLimit, previewName, PRIVATE_PREVIEWS, PROOF_LIMITS, STATES,
  type Decisions, type Proof, type ProofItem } from './contract';
import { proofHtml } from './html';
import { RETOUCH_WORKLIST_COPY as WORKLIST_COPY } from './retouchCopy';
import { hashBoundedFile, hashChunks, inventory, readJson, readSource, sourceSnapshot, unchangedSources, writeChunksExclusive, type SourceSnapshot } from './io';

const RECORDS = 'private-records.json';
const COMPLETE = 'COMPLETE.json';
function target(width: number, height: number): Target {
  // Always reduce both axes: the shareable proof never contains an original-size raster.
  const scale = Math.min(0.5, PROOF_LIMITS.previewSide / Math.max(width, height));
  if (width < 2 || height < 2 || Math.min(width, height) * scale < 1) throw new Error('source-too-small-or-thin-for-private-preview');
  return { id: 'proof', width: Math.floor(width * scale), height: Math.floor(height * scale), background: 'white' };
}
async function preview(bytes: Buffer): Promise<{ bytes: Buffer; width: number; height: number }> {
  const source = await decodeSource(bytes), size = target(source.width, source.height), plan = planFit(source, size);
  const pixels = render(source, plan), encoded = Buffer.from(encodeRgba8Png({ width: size.width, height: size.height, data: pixels }));
  checkPixels(encoded, pixels, source, size, plan);
  return { bytes: encoded, width: size.width, height: size.height };
}
async function inspectInputs(input: string): Promise<{ snapshot: SourceSnapshot; items: ProofItem[] }> {
  const snapshot = await sourceSnapshot(input), items: ProofItem[] = [];
  let pixels = 0, work = 0;
  for (const entry of snapshot.entries) {
    const bytes = await readBounded(join(input, entry.name), LIMITS.sourceBytes), info = inspectSource(bytes);
    if (info.format !== (/\.png$/iu.test(entry.name) ? 'png' : 'jpeg')) throw new Error('source-extension-format-mismatch');
    const plan = planFit(info, target(info.width, info.height));
    pixels += info.width * info.height; work += plan.work;
    if (pixels > PROOF_LIMITS.totalPixels || work > LIMITS.totalWork) throw new Error('source-pixel-or-work-total-limit');
    const sourceSha256 = sha256(bytes);
    items.push({ id: itemId(entry.name, sourceSha256), name: entry.name, sourceSha256, sourceBytes: bytes.length,
      ...info, previewSha256: '', previewBytes: 0, previewWidth: 0, previewHeight: 0 });
  }
  await unchangedSources(input, snapshot);
  return { snapshot, items };
}
async function subfolder(parent: OutputFolder, name: string, reserve: number): Promise<OutputFolder> {
  return createOutput(await checkedOutput(parent, name), reserve);
}
async function validateSources(input: string, proof: Proof): Promise<SourceSnapshot> {
  const snapshot = await sourceSnapshot(input);
  if (snapshot.entries.length !== proof.items.length) throw new Error('source-set-mismatch');
  const expected = new Map(proof.items.map(item => [item.name, item]));
  for (const entry of snapshot.entries) {
    const item = expected.get(entry.name);
    if (!item || entry.size !== item.sourceBytes) throw new Error('source-set-mismatch');
    await readSource(input, entry.name, item.sourceSha256);
  }
  await unchangedSources(input, snapshot);
  return snapshot;
}
interface Verified { root: string; proof: Proof; recordSha256: string; htmlSha256: string }
async function readPreview(root: string, item: ProofItem): Promise<Buffer> {
  const bytes = await readBounded(join(root, PRIVATE_PREVIEWS, previewName(item)), item.previewBytes);
  if (bytes.length !== item.previewBytes || sha256(bytes) !== item.previewSha256) throw new Error('preview-sha256-mismatch');
  return bytes;
}
async function verifyProofContents(root: string, input: string, completed: boolean): Promise<Verified> {
  const rootBefore = await snapshot(root);
  const recordBytes = await readBounded(join(root, RECORDS), PROOF_LIMITS.jsonBytes);
  const proof = parseProof(await readJson(join(root, RECORDS)));
  const roots = [root, join(root, 'client'), join(root, PRIVATE_PREVIEWS)];
  const before = [rootBefore, ...await Promise.all(roots.slice(1).map(path => snapshot(path)))];
  await inventory(root, completed ? [RECORDS, COMPLETE] : [RECORDS], ['client', PRIVATE_PREVIEWS]);
  if (recordBytes.toString('utf8') !== json(proof)) throw new Error('noncanonical-private-records');
  const inputSnapshot = await validateSources(input, proof);
  await inventory(join(root, 'client'), ['index.html']);
  await inventory(join(root, PRIVATE_PREVIEWS), proof.items.map(previewName));
  let totalWork = 0;
  for (const item of proof.items) {
    const bytes = await readPreview(root, item);
    const source = await readSource(input, item.name, item.sourceSha256), info = inspectSource(source);
    if (info.format !== item.format || info.width !== item.width || info.height !== item.height) throw new Error('source-info-mismatch');
    totalWork += planFit(info, target(info.width, info.height)).work;
    if (totalWork > LIMITS.totalWork) throw new Error('proof-work-total-limit');
    const regenerated = await preview(source);
    if (regenerated.width !== item.previewWidth || regenerated.height !== item.previewHeight || !bytes.equals(regenerated.bytes)) throw new Error('preview-not-from-bound-source');
  }
  const html = await hashBoundedFile(join(root, 'client', 'index.html'), htmlByteLimit(proof));
  const expectedHtml = await hashChunks(proofHtml(proof, item => readPreview(root, item)), htmlByteLimit(proof));
  if (html.bytes !== expectedHtml.bytes || html.sha256 !== expectedHtml.sha256) throw new Error('reviewer-html-mismatch');
  const recordSha256 = sha256(recordBytes), htmlSha256 = html.sha256;
  if (completed) {
    const marker = await readJson(join(root, COMPLETE));
    exactKeys(marker, ['schemaVersion', 'kind', 'edition', 'recordSha256', 'htmlSha256']);
    if (marker.schemaVersion !== proof.schemaVersion || marker.kind !== 'studio-proof-complete' || marker.edition !== proof.edition
      || marker.recordSha256 !== recordSha256 || marker.htmlSha256 !== htmlSha256) throw new Error('proof-completion-mismatch');
  }
  await unchangedSources(input, inputSnapshot);
  for (const [index, path] of roots.entries()) await unchanged(path, before[index]!);
  return { root, proof, recordSha256, htmlSha256 };
}

export async function prepare(inputArg: string, outArg: string, retouch = false): Promise<Proof> {
  const input = localPath(inputArg), out = await outputPath(outArg, input);
  const admitted = await inspectInputs(input);
  const previewReserve = Math.min(PROOF_LIMITS.previewTotalBytes, admitted.items.reduce((sum, item) => {
    const size = target(item.width, item.height);
    return sum + previewByteLimit(size.width, size.height);
  }, 0));
  const reserve = previewReserve + 4 * Math.ceil(previewReserve / 3) + 4 * admitted.items.length
    + PROOF_LIMITS.htmlOverheadBytes + PROOF_LIMITS.jsonBytes;
  const root = await createOutput(out, reserve), client = await subfolder(root, 'client', reserve);
  const previewsFolder = await subfolder(root, PRIVATE_PREVIEWS, reserve);
  const proof: Proof = { schemaVersion: retouch ? 3 : 2, kind: 'studio-proof', edition: randomBytes(32).toString('hex'), items: admitted.items };
  let previewBytes = 0;
  for (const item of proof.items) {
    const rendered = await preview(await readSource(input, item.name, item.sourceSha256));
    if ((previewBytes += rendered.bytes.length) > PROOF_LIMITS.previewTotalBytes) throw new Error('preview-total-byte-limit');
    Object.assign(item, { previewSha256: sha256(rendered.bytes), previewBytes: rendered.bytes.length,
      previewWidth: rendered.width, previewHeight: rendered.height });
    await writeExclusive(previewsFolder, previewName(item), rendered.bytes);
  }
  parseProof(proof);
  const records = json(proof);
  if (Buffer.byteLength(records) > PROOF_LIMITS.jsonBytes) throw new Error('proof-output-byte-limit');
  await writeExclusive(root, RECORDS, records);
  await writeChunksExclusive(client, 'index.html', proofHtml(proof, item => readPreview(out, item)), htmlByteLimit(proof));
  await unchangedSources(input, admitted.snapshot);
  const verified = await verifyProofContents(out, input, false);
  await unchangedSources(input, admitted.snapshot);
  await writeExclusive(root, COMPLETE, json({ schemaVersion: proof.schemaVersion, kind: 'studio-proof-complete', edition: proof.edition,
    recordSha256: verified.recordSha256, htmlSha256: verified.htmlSha256 }));
  return proof;
}


const escapeHtml = (value: string): string => value.replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
function nativeBox(item: ProofItem, region: import('./contract').Region): number[] {
  const horizontal = item.previewWidth * item.height <= item.previewHeight * item.width;
  const numerator = horizontal ? item.previewWidth : item.previewHeight;
  const denominator = horizontal ? item.width : item.height;
  const scale = numerator / denominator;
  const tx = Math.floor(Math.max(0, (item.previewWidth - item.width * scale) / 2));
  const ty = Math.floor(Math.max(0, (item.previewHeight - item.height * scale) / 2));
  const map = (v: number, translate: number, max: number, upper: boolean): number => Math.max(0, Math.min(max,
    (upper ? Math.ceil : Math.floor)((v - translate * 1000) * denominator / (1000 * numerator))));
  return [map(region.left, tx, item.width, false), map(region.top, ty, item.height, false),
    map(region.right, tx, item.width, true), map(region.bottom, ty, item.height, true)];
}
async function* worklist(root: string, proof: Proof, decisions: Decisions): AsyncGenerator<string> {
  yield '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;"><title>' + WORKLIST_COPY.title + '</title><style>body{font:16px/1.5 system-ui;max-width:960px;margin:auto;padding:20px}section{border-top:2px solid #333;padding:20px 0}p{overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere}svg{width:100%;height:auto;max-width:700px}rect{fill:none;stroke:red;stroke-width:3}</style><h1>' + WORKLIST_COPY.title + '</h1><p>' + WORKLIST_COPY.introduction + '</p>';
  for (const [index, item] of proof.items.entries()) {
    const row = decisions.items[index]!; if (row.decision !== 'revise') continue;
    yield '<section><h2>' + escapeHtml(item.name) + '</h2><p>' + WORKLIST_COPY.photoId + item.id + '</p><p>' + WORKLIST_COPY.wholeNote + '</p><pre>' + escapeHtml(row.note) + '</pre>';
    if (row.regions?.length) {
      yield '<svg role="img" aria-label="' + WORKLIST_COPY.markedPreview + escapeHtml(item.name) + '" viewBox="0 0 ' + item.previewWidth + ' ' + item.previewHeight + '"><image width="' + item.previewWidth + '" height="' + item.previewHeight + '" href="data:image/png;base64,' + (await readPreview(root, item)).toString('base64') + '"/>';
      for (const [number, r] of row.regions.entries()) yield '<rect x="' + r.left / 1000 + '" y="' + r.top / 1000 + '" width="' + (r.right-r.left) / 1000 + '" height="' + (r.bottom-r.top) / 1000 + '"/><text x="' + Math.min(item.previewWidth - item.previewWidth * 0.035, r.left / 1000) + '" y="' + Math.min(item.previewHeight, Math.max(item.previewWidth * 0.035, r.top / 1000)) + '" font-size="' + item.previewWidth * 0.035 + '" fill="red" stroke="white" stroke-width="2" paint-order="stroke">' + (number + 1) + '</text>';
      yield '</svg><ol>';
      for (const r of row.regions) yield '<li><p>' + WORKLIST_COPY.nativeBox + nativeBox(item, r).join(', ') + '</p><pre>' + escapeHtml(r.instruction) + '</pre></li>';
      yield '</ol>';
    }
    yield '</section>';
  }
  yield '</html>\n';
}

function operatorReport(proof: Proof, decisions: Decisions): object {
  const counts = Object.fromEntries(STATES.map(state => [state, decisions.items.filter(item => item.decision === state).length]));
  return { schemaVersion: 1, kind: 'studio-selection-report', edition: proof.edition, counts,
    items: proof.items.map((item, index) => ({ id: item.id, sourceName: item.name, sourceSha256: item.sourceSha256,
      decision: decisions.items[index]!.decision, note: decisions.items[index]!.note,
      approvedFile: decisions.items[index]!.decision === 'approve' ? 'approved/' + originalName(item) : null })) };
}
async function verifyCollectionContents(root: string, verified: Verified, completed: boolean): Promise<void> {
  const { proof } = verified;
  const roots = [root, join(root, 'approved')];
  const before = await Promise.all(roots.map(path => snapshot(path)));
  await inventory(root, ['decisions.json', 'operator-report.json', ...(proof.schemaVersion === 3 ? ['retouch-worklist.html'] : []), ...(completed ? [COMPLETE] : [])], ['approved']);
  const decisionBytes = await readBounded(join(root, 'decisions.json'), PROOF_LIMITS.jsonBytes);
  const decisions = parseDecisions(await readJson(join(root, 'decisions.json')), proof);
  if (decisionBytes.toString('utf8') !== json(decisions)) throw new Error('noncanonical-collected-decisions');
  const report = await readBounded(join(root, 'operator-report.json'), PROOF_LIMITS.jsonBytes);
  if (report.toString('utf8') !== json(operatorReport(proof, decisions))) throw new Error('operator-report-mismatch');
  if (proof.schemaVersion === 3) {
    const actual = await hashBoundedFile(join(root, 'retouch-worklist.html'), PROOF_LIMITS.htmlBytes);
    const expected = await hashChunks(worklist(verified.root, proof, decisions), PROOF_LIMITS.htmlBytes);
    if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) throw new Error('retouch-worklist-mismatch');
  }
  const approved = proof.items.filter((_, index) => decisions.items[index]!.decision === 'approve');
  await inventory(join(root, 'approved'), approved.map(originalName));
  for (const item of approved) {
    const bytes = await readBounded(join(root, 'approved', originalName(item)), item.sourceBytes);
    if (bytes.length !== item.sourceBytes || sha256(bytes) !== item.sourceSha256) throw new Error('approved-original-sha256-mismatch');
  }
  if (completed) {
    const marker = await readJson(join(root, COMPLETE));
    exactKeys(marker, ['schemaVersion', 'kind', 'edition', 'recordSha256', 'decisionsSha256', 'reportSha256']);
    digest(marker.decisionsSha256); digest(marker.reportSha256);
    if (marker.schemaVersion !== 1 || marker.kind !== 'studio-collection-complete' || marker.edition !== proof.edition
      || marker.recordSha256 !== verified.recordSha256 || marker.decisionsSha256 !== sha256(decisionBytes)
      || marker.reportSha256 !== sha256(report)) throw new Error('collection-completion-mismatch');
  }
  for (const [index, path] of roots.entries()) await unchanged(path, before[index]!);
}

export async function collect(proofArg: string, decisionsArg: string, inputArg: string, outArg: string): Promise<Decisions> {
  const rootPath = localPath(proofArg), input = localPath(inputArg), returnPath = localPath(decisionsArg);
  const out = await outputPath(await outputPath(outArg, input), rootPath);
  const proofRootBefore = await snapshot(rootPath);
  const proof = parseProof(await readJson(join(rootPath, RECORDS)));
  const proofPaths = [rootPath, join(rootPath, 'client'), join(rootPath, PRIVATE_PREVIEWS)];
  const proofBefore = [proofRootBefore, ...await Promise.all(proofPaths.slice(1).map(path => snapshot(path)))];
  const returned = await readBounded(returnPath, PROOF_LIMITS.jsonBytes);
  const decisions = parseDecisions(await readJson(returnPath), proof);
  if (!(await readBounded(returnPath, PROOF_LIMITS.jsonBytes)).equals(returned)) throw new Error('return-changed-during-read');
  const verified = await verifyProofContents(rootPath, input, true);
  if (json(verified.proof) !== json(proof)) throw new Error('proof-changed-during-collection');
  const inputSnapshot = await validateSources(input, proof);
  const approved = proof.items.filter((_, index) => decisions.items[index]!.decision === 'approve');
  const reserve = approved.reduce((n, item) => n + item.sourceBytes, 0) + 2 * PROOF_LIMITS.jsonBytes + (proof.schemaVersion === 3 ? htmlByteLimit(proof) : 0);
  const root = await createOutput(out, reserve), copies = await subfolder(root, 'approved', reserve);
  for (const item of approved) await writeExclusive(copies, originalName(item), await readSource(input, item.name, item.sourceSha256));
  const decisionText = json(decisions), reportText = json(operatorReport(proof, decisions));
  if (Buffer.byteLength(decisionText) > PROOF_LIMITS.jsonBytes || Buffer.byteLength(reportText) > PROOF_LIMITS.jsonBytes) throw new Error('collection-report-byte-limit');
  await writeExclusive(root, 'decisions.json', decisionText);
  await writeExclusive(root, 'operator-report.json', reportText);
  if (proof.schemaVersion === 3) await writeChunksExclusive(root, 'retouch-worklist.html', worklist(rootPath, proof, decisions), PROOF_LIMITS.htmlBytes);
  await verifyCollectionContents(out, verified, false);
  await unchangedSources(input, inputSnapshot);
  await validateSources(input, proof);
  for (const [index, path] of proofPaths.entries()) await unchanged(path, proofBefore[index]!);
  if (!(await readBounded(returnPath, PROOF_LIMITS.jsonBytes)).equals(returned)) throw new Error('return-changed-during-collection');
  await writeExclusive(root, COMPLETE, json({ schemaVersion: 1, kind: 'studio-collection-complete', edition: proof.edition,
    recordSha256: verified.recordSha256, decisionsSha256: sha256(decisionText), reportSha256: sha256(reportText) }));
  return decisions;
}

export async function verify(proofArg: string, inputArg: string, collectionArg?: string): Promise<Proof> {
  const proofPath = localPath(proofArg), input = localPath(inputArg);
  const snapshot = await sourceSnapshot(input);
  const verified = await verifyProofContents(proofPath, input, true);
  if (collectionArg !== undefined) await verifyCollectionContents(localPath(collectionArg), verified, true);
  await unchangedSources(input, snapshot);
  return verified.proof;
}
