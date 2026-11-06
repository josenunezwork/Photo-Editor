import { readdir } from 'node:fs/promises';
import { isRecord } from '@/lib/guards';
import { caseName, exactKeys, LIMITS, parseManifest, sha256 } from './contract';
import { checkedOutput, outputIdentity, readBounded, type OutputFolder } from './files';
import { checkDiskPixels, decodedOutput, planFit } from './render';
import type { Report } from './report';

export interface Digest { file: string; bytes: number; sha256: string }
export interface Verification { schemaVersion: 1; checkedOutputs: number; checkedFiles: number; outputBytes: number; digests: Digest[] }

export async function digestFile(folder: OutputFolder, file: string): Promise<Digest> {
  const bytes = await readBounded(await checkedOutput(folder, file), 48 * 1024 ** 2);
  return { file, bytes: bytes.length, sha256: sha256(bytes) };
}

/** Reopens every delivered PNG and checks its manifest binding and decoded bytes. */
export async function verifyRows(folder: OutputFolder): Promise<{ checkedOutputs: number; outputBytes: number }> {
  const manifestBytes = await readBounded(await checkedOutput(folder, 'manifest.json'), LIMITS.manifestBytes);
  const manifest = parseManifest(JSON.parse(manifestBytes.toString('utf8')) as unknown);
  const reportValue: unknown = JSON.parse((await readBounded(await checkedOutput(folder, 'report.json'), 16 * 1024 ** 2)).toString('utf8'));
  if (!isRecord(reportValue) || !Array.isArray(reportValue.rows) || reportValue.rows.length !== manifest.assets.length * manifest.targets.length
    || reportValue.manifestSha256 !== sha256(manifestBytes)) throw new Error('report-manifest-mismatch');
  let checkedOutputs = 0, outputBytes = 0;
  for (let i = 0; i < reportValue.rows.length; i++) {
    const row: unknown = reportValue.rows[i];
    if (!isRecord(row)) throw new Error('invalid-row');
    const ai = Math.floor(i / manifest.targets.length), ti = i % manifest.targets.length;
    const asset = manifest.assets[ai]!, target = manifest.targets[ti]!;
    if (row.assetIndex !== ai || row.targetIndex !== ti || row.sourceSha256 !== asset.sha256
      || row.targetSha256 !== sha256(JSON.stringify(target))
      || row.bindingSha256 !== sha256(JSON.stringify({ sourceSha256: asset.sha256, target }))) throw new Error('row-binding-mismatch');
    if (row.status === 'withheld') {
      if (typeof row.reason !== 'string' || !row.reason || row.output !== null || row.outputSha256 !== null || row.bytes !== 0 || row.checks !== null) {
        throw new Error('withheld-row-misrepresented');
      }
      continue;
    }
    if (row.status !== 'passed' || row.output !== caseName(asset, target, ai, ti) || !isRecord(row.checks)
      || !isRecord(row.source) || typeof row.source.width !== 'number' || typeof row.source.height !== 'number'
      || (row.source.format !== 'png' && row.source.format !== 'jpeg') || row.reason !== null) throw new Error('invalid-pass-row');
    const expectedPlan = planFit({ format: row.source.format, width: row.source.width, height: row.source.height }, target);
    if (JSON.stringify(row.fit) !== JSON.stringify(expectedPlan)) throw new Error('fit-plan-mismatch');
    const bytes = await readBounded(await checkedOutput(folder, row.output), target.width * target.height * 5 + 65536);
    if (bytes.length !== row.bytes || sha256(bytes) !== row.outputSha256) throw new Error('output-file-digest-mismatch');
    const pixels = decodedOutput(bytes, target);
    if (sha256(pixels) !== row.checks.pixelSha256) throw new Error('output-pixel-digest-mismatch');
    const counts = checkDiskPixels(pixels, target, expectedPlan);
    const checks = row.checks;
    if (Object.entries(counts).some(([key, value]) => checks[key] !== value)
      || checks.oracleSamples !== 9 || typeof checks.oracleMaxError !== 'number' || !Number.isInteger(checks.oracleMaxError)
      || checks.oracleMaxError < 0 || checks.oracleMaxError > 1) throw new Error('output-check-evidence-mismatch');
    checkedOutputs++; outputBytes += bytes.length;
  }
  if (reportValue.planned !== reportValue.rows.length || reportValue.completed !== checkedOutputs
    || reportValue.withheld !== reportValue.rows.length - checkedOutputs || reportValue.outputBytes !== outputBytes
    || reportValue.status !== (checkedOutputs === reportValue.rows.length ? 'complete' : 'partial')) throw new Error('report-count-mismatch');
  return { checkedOutputs, outputBytes };
}

export async function verifyPack(path: string): Promise<{ status: Report['status']; checkedOutputs: number; checkedFiles: number }> {
  const folder = await outputIdentity(path);
  const complete: unknown = JSON.parse((await readBounded(await checkedOutput(folder, 'COMPLETE.json'), 4096)).toString('utf8'));
  exactKeys(complete, ['schemaVersion', 'status', 'verificationSha256']);
  if (complete.schemaVersion !== 1 || !['complete', 'partial'].includes(String(complete.status))) throw new Error('invalid-completion-marker');
  const bytes = await readBounded(await checkedOutput(folder, 'verification.json'), 2 * 1024 ** 2);
  if (sha256(bytes) !== complete.verificationSha256) throw new Error('verification-digest-mismatch');
  const verification: unknown = JSON.parse(bytes.toString('utf8'));
  exactKeys(verification, ['schemaVersion', 'checkedOutputs', 'checkedFiles', 'outputBytes', 'digests']);
  if (verification.schemaVersion !== 1 || !Array.isArray(verification.digests) || verification.digests.length > LIMITS.rows + LIMITS.assets + 10) {
    throw new Error('invalid-verification');
  }
  const names: string[] = [];
  for (const digest of verification.digests) {
    exactKeys(digest, ['file', 'bytes', 'sha256']);
    if (typeof digest.file !== 'string') throw new Error('invalid-digest');
    const actual = await digestFile(folder, digest.file);
    if (actual.bytes !== digest.bytes || actual.sha256 !== digest.sha256) throw new Error('file-digest-mismatch: ' + digest.file);
    names.push(digest.file);
  }
  const expectedNames = [...names, 'verification.json', 'COMPLETE.json'].sort();
  const actualNames = (await readdir(folder.path)).sort();
  if (new Set(names).size !== names.length || JSON.stringify(expectedNames) !== JSON.stringify(actualNames)
    || !['manifest.json', 'report.json', 'proof.html', 'SHA256SUMS', 'RUNNING.json'].every(name => names.includes(name))) throw new Error('pack-file-set-mismatch');
  const checked = await verifyRows(folder);
  const report: unknown = JSON.parse((await readBounded(await checkedOutput(folder, 'report.json'), 16 * 1024 ** 2)).toString('utf8'));
  if (!isRecord(report) || report.status !== complete.status || checked.checkedOutputs !== verification.checkedOutputs
    || checked.outputBytes !== verification.outputBytes || names.length !== verification.checkedFiles) throw new Error('verification-count-mismatch');
  return { status: complete.status === 'complete' ? 'complete' : 'partial', checkedOutputs: checked.checkedOutputs, checkedFiles: names.length + 2 };
}
