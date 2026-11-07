import { join, relative, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { exactKeys } from '../graphicsPack/contract';
import { localPath } from '../graphicsIntake/paths';
import { CAPS, digest, hash, json, parsePlan, requireThat, sha256, source } from '../campaignEditions/core/contract';
import { checked } from '../campaignEditions/core/verified';
import { checkArtifact } from '../campaignEditions/core/artifacts';
import { stopped } from '../campaignEditions/core/producerRuntime';
import { proof, seal, type ProofVersion } from '../campaignEditions/core/proof';
import { assertJson, child, complete, exactFiles, fence, fresh, read, readJson, tree, writeExclusive } from '../campaignEditions/core/io';
import { compare, type Evidence, type EvidenceSide } from './model';
import { html } from './report';

const MAX_BYTES = CAPS.publicBytes * 2 + CAPS.json * 8;
const metadata = ['evidence.json', 'comparison.json', 'index.html'];
interface InventoryItem { path: string; bytes: number; sha256: string }
function disjoint(a: string, b: string): void {
  for (const [p, c] of [[a, b], [b, a]]) {
    const r = relative(p!, c!); requireThat(r === '..' || r.startsWith('..' + sep) || r.startsWith(sep), 'comparison-roots-must-be-disjoint');
  }
}
function validateSide(value: unknown): EvidenceSide {
  exactKeys(value, ['root', 'approval', 'plan', 'source', 'proofVersion', 'treeSha256']);
  requireThat(typeof value.root === 'string', 'invalid-evidence-root');
  const provenance = source(value.source), plan = parsePlan(value.plan, provenance);
  requireThat(value.proofVersion === 1 || value.proofVersion === 2 || value.proofVersion === 3, 'invalid-proof-version');
  const approval = hash(value.approval);
  requireThat(seal(plan, provenance, value.proofVersion).approval === approval, 'retained-identity-mismatch');
  return { root: localPath(value.root), approval, plan, source: provenance, proofVersion: value.proofVersion, treeSha256: hash(value.treeSha256) };
}
function evidenceRecord(value: unknown): Evidence {
  exactKeys(value, ['version', 'previous', 'current']); requireThat(value.version === 1, 'unknown-comparison-version');
  return { version: 1, previous: validateSide(value.previous), current: validateSide(value.current) };
}
function marker(receipt: string) { return { version: 1, kind: 'private-campaign-comparison', receipt }; }

/** Standalone verification reads only this worksheet; it never follows evidence source paths. */
export async function verify(destination: string, receipt: string, completed = true) {
  stopped(); const root = localPath(destination); hash(receipt);
  const before = await tree(root, MAX_BYTES);
  await exactFiles(root, [...metadata, 'inventory.json', 'assets', ...(completed ? ['COMPLETE.json'] : [])]);
  const evidence = evidenceRecord(await readJson(join(root, 'evidence.json')));
  await assertJson(join(root, 'evidence.json'), evidence);
  const report = compare(evidence);
  await assertJson(join(root, 'comparison.json'), report);
  const expectedHtml = Buffer.from(html(report, evidence));
  requireThat(expectedHtml.length <= CAPS.json && (await read(join(root, 'index.html'), CAPS.json)).equals(expectedHtml), 'worksheet-html-mismatch');
  await exactFiles(join(root, 'assets'), report.assets.map(a => a.path.slice('assets/'.length)));
  const inventory: InventoryItem[] = [];
  for (const path of metadata) {
    stopped(); const bytes = await read(join(root, path), CAPS.json); inventory.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
  }
  for (const asset of report.assets) {
    stopped(); const input = evidence[asset.side];
    const file = input.plan.files.find(f => f.path === asset.sourcePath)!;
    const bytes = await read(join(root, asset.path), file.kind === 'channel' ? CAPS.png : CAPS.pdf);
    checkArtifact(bytes, file, input.plan.pages.length);
    inventory.push({ path: asset.path, bytes: bytes.length, sha256: sha256(bytes) });
  }
  const record = { version: 1, previousApproval: evidence.previous.approval, currentDigest: evidence.current.approval, files: inventory };
  requireThat(digest(record) === receipt, 'worksheet-receipt-mismatch');
  await assertJson(join(root, 'inventory.json'), record);
  if (completed) await assertJson(join(root, 'COMPLETE.json'), marker(receipt));
  await fence(root, before); stopped();
  return { report, receipt, unchanged: () => fence(root, before) };
}

export async function create(options: { previous: string; previousApproval: string; current: string; currentDigest: string; out: string }) {
  const start = performance.now(), previousRoot = localPath(options.previous), currentRoot = localPath(options.current), out = localPath(options.out);
  hash(options.previousApproval); hash(options.currentDigest); disjoint(previousRoot, currentRoot); disjoint(previousRoot, out); disjoint(currentRoot, out);
  const before = { previous: await tree(previousRoot, MAX_BYTES), current: await tree(currentRoot, MAX_BYTES) };
  stopped(); const previous = await checked(previousRoot, 'release', options.previousApproval);
  stopped(); const current = await checked(currentRoot, 'plan', options.currentDigest);
  const validationMs = performance.now() - start;
  const evidence: Evidence = { version: 1, previous: {} as EvidenceSide, current: {} as EvidenceSide };
  for (const side of ['previous', 'current'] as const) {
    const checkedSide = side === 'previous' ? previous : current, root = side === 'previous' ? previousRoot : currentRoot;
    const bytes = await read(join(root, 'proof.html'), CAPS.json);
    const proofVersion = ([1, 2, 3] as ProofVersion[]).filter(v => checkedSide.plan.version === 1 ? v !== 3 : v === 3)
      .find(v => bytes.equals(Buffer.from(proof(checkedSide.plan, checkedSide.source, v))))!;
    evidence[side] = { root, approval: checkedSide.approval, plan: checkedSide.plan, source: checkedSide.source, proofVersion, treeSha256: digest(before[side]) };
  }
  const report = compare(evidence);
  // Compare actual buffers after canonical admission, one pair at a time; equal hashes are not a cross-ID association.
  for (const row of report.rows) for (const cell of row.channels) {
    stopped();
    if (cell.previousFile && cell.currentFile) {
      const a = await read(join(previousRoot, 'public', cell.previousFile.path), CAPS.png);
      const b = await read(join(currentRoot, 'public', cell.currentFile.path), CAPS.png);
      requireThat(sha256(a) === cell.previousFile.sha256 && sha256(b) === cell.currentFile.sha256, 'comparison-source-bytes-changed');
      requireThat(a.equals(b) === (cell.equality === 'equal'), 'comparison-equality-mismatch');
    }
  }
  const root = await fresh(out, [previousRoot, currentRoot]), assets = await child(root, 'assets');
  const inventory: InventoryItem[] = [];
  const documents = [json(evidence), json(report), html(report, evidence)];
  for (const [i, path] of metadata.entries()) {
    stopped(); const bytes = Buffer.from(documents[i]!); requireThat(bytes.length <= CAPS.json, 'worksheet-metadata-byte-cap');
    await writeExclusive(root, path, bytes); inventory.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
  }
  requireThat(report.summary.copiedBytes <= CAPS.publicBytes * 2, 'worksheet-assets-byte-cap');
  for (const asset of report.assets) {
    stopped(); const side = evidence[asset.side], file = side.plan.files.find(f => f.path === asset.sourcePath)!;
    const bytes = await read(join(side.root, 'public', file.path), file.kind === 'channel' ? CAPS.png : CAPS.pdf);
    checkArtifact(bytes, file, side.plan.pages.length);
    await writeExclusive(assets, asset.path.slice('assets/'.length), bytes);
    inventory.push({ path: asset.path, bytes: bytes.length, sha256: sha256(bytes) });
  }
  const record = { version: 1, previousApproval: previous.approval, currentDigest: current.approval, files: inventory }, receipt = digest(record);
  await writeExclusive(root, 'inventory.json', json(record));
  const staged = await verify(out, receipt, false);
  const sourceFence = async () => { await previous.unchanged(); await current.unchanged(); await fence(previousRoot, before.previous); await fence(currentRoot, before.current); stopped(); };
  await sourceFence(); await staged.unchanged();
  await complete(root, marker(receipt), async () => { const final = await verify(out, receipt); await sourceFence(); await final.unchanged(); });
  return { receipt, index: join(out, 'index.html'), summary: report.summary, validationMs, totalMs: performance.now() - start, providerCalls: 0, renders: 0 };
}

export async function main(args: string[], log: (text: string) => void = console.log): Promise<number> {
  const help = 'npm run campaign:compare -- create --previous RELEASE --previous-approval SHA256 --current PLAN --current-digest SHA256 --out NEW\nnpm run campaign:compare -- verify --out WORKSHEET --receipt SHA256\nNode 24. Private read-only comparison; no approval or publication. Retain the receipt separately. Exit 0 complete, 1 refused/interrupted.';
  if (args.length === 0 || (args.length === 1 && args[0] === '--help')) { log(help); return 0; }
  try {
    const command = args[0]; requireThat(command === 'create' || command === 'verify', 'unknown-command');
    const allowed = command === 'create' ? ['--previous', '--previous-approval', '--current', '--current-digest', '--out'] : ['--out', '--receipt'];
    const options = new Map<string, string>();
    for (let i = 1; i < args.length; i++) {
      const flag = args[i]!, value = args[++i];
      requireThat(allowed.includes(flag) && !options.has(flag) && value && !value.startsWith('--'), 'unknown-repeated-or-missing-argument'); options.set(flag, value);
    }
    const required = (flag: string): string => { const value = options.get(flag); requireThat(value, `required: ${flag}`); return value; };
    const result = command === 'create' ? await create({ previous: required('--previous'), previousApproval: required('--previous-approval'),
      current: required('--current'), currentDigest: required('--current-digest'), out: required('--out') })
      : await verify(required('--out'), required('--receipt')).then(r => ({ receipt: r.receipt, summary: r.report.summary, verified: true }));
    log(JSON.stringify(result, null, 2)); return 0;
  } catch (error) { log(`Campaign comparison refused: ${JSON.stringify(isRecord(error) && typeof error.message === 'string' ? error.message : error instanceof Error ? error.message : 'unknown-error')}`); return 1; }
}
