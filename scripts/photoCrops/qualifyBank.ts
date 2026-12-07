import { homedir } from 'node:os';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, basename } from 'node:path';
import { prepare, type Job } from './workflow';
import { geometry } from './geometry';
import { sha256, json } from './contract';
interface Asset { id: string; source: string; sourceSha256: string; width: number; height: number; marks: number[][]; focalPoint: number[]; markScope: string;
  targets: Record<string, { target: number[]; expected: string }> }
const [independent, out] = process.argv.slice(2) as [string, string];
const rawBytes = await readFile(join(independent, 'BANK.json'));
if (sha256(rawBytes) !== 'ce6ee79adf17f70b549c785b9c418cb36f3a13f668a130e945c6dbd13a6bd7c2') throw Error('independent-bank-changed');
const bank = JSON.parse(rawBytes.toString()) as { assets: Asset[] };
await mkdir(out); const originals = join(out, 'originals'), canonical = join(out, 'canonical'); await mkdir(originals); await mkdir(canonical);
const publication = `${homedir()}/Projects/Photo Editor Research/camera-intake-20261106/qualification/appearance/integration-review-ready/alternate-release`;
const receiptPath = join(publication, 'report.json'), receiptBytes = await readFile(receiptPath);
const camera = JSON.parse(receiptBytes.toString()) as { rows: { sourceSha256: string; candidate: string | null; candidateSha256: string | null; status: string; width: number; height: number }[] };
const mappings: unknown[] = [], geometryRows: unknown[] = [];
for (const a of bank.assets) {
  const original = await readFile(a.source); if (sha256(original) !== a.sourceSha256) throw Error('original-byte-fence');
  await copyFile(a.source, join(originals, basename(a.source)), constants.COPYFILE_EXCL);
  const candidate = camera.rows.find(r => r.sourceSha256 === a.sourceSha256 && r.candidate && r.candidateSha256);
  const input = candidate ? join(publication, candidate.candidate!) : a.source;
  const name = basename(a.source).replace(/\.jpg$/u, candidate ? '.png' : '.jpg'), inputBytes = await readFile(input);
  if (candidate && sha256(inputBytes) !== candidate.candidateSha256) throw Error('canonical-byte-fence');
  await copyFile(input, join(canonical, name), constants.COPYFILE_EXCL);
  mappings.push({ id: a.id, original: a.source, originalSha256: a.sourceSha256, currentInput: join(canonical, name), sha256: sha256(inputBytes),
    cameraSource: candidate ? input : null, cameraReport: receiptPath, cameraReportSha256: sha256(receiptBytes), counterpart: !!candidate });
  for (const [name, t] of Object.entries(a.targets)) {
    const g = geometry(a, { width: t.target[0]!, height: t.target[1]! }, { regions: a.marks.map(b => ({ left: b[0]!, top: b[1]!, right: b[2]!, bottom: b[3]! })), focus: { x: a.focalPoint[0]!, y: a.focalPoint[1]! }, margin: 0 });
    if (g.status !== t.expected) throw Error('independent-geometry-status-mismatch');
    geometryRows.push({ photo: a.id, target: name, expected: t.expected, actual: g });
  }
}
const ts = [{ name: 'square', width: 600, height: 600 }, { name: 'landscape', width: 800, height: 600 }, { name: 'portrait', width: 600, height: 800 }];
const raw = await prepare(originals, ts, join(out, 'raw-job'));
const admitted = await prepare(canonical, ts, join(out, 'canonical-job'));
const primary = JSON.parse(await readFile(join(independent, 'PRIMARY-BANK.json'), 'utf8')) as { assets: { path: string; sha256: string }[] };
await mkdir(join(out, 'primary'));
for (const p of primary.assets) { if (sha256(await readFile(p.path)) !== p.sha256) throw Error('primary-byte-fence'); await copyFile(p.path, join(out, 'primary', basename(p.path)), constants.COPYFILE_EXCL); }
const studio = await prepare(join(out, 'primary'), ts, join(out, 'primary-job'));
const rawJob = JSON.parse(await readFile(join(out, 'raw-job/plan.json'), 'utf8')) as Job;
await writeFile(join(out, 'bank-receipt.json'), json({ bankSha256: sha256(rawBytes), mappings, geometryRows, raw, admitted, studio,
  rawHolds: rawJob.photos.map(p => ({ photo: p.name, sha256: p.sha256, reason: p.reason })), note: 'No crop returns injected. Prepared jobs require actual UI marks before rendering. Original bank marks and canonical mapping have separate authority.' }), { flag: 'wx' });
console.log(json({ raw, admitted, studio, independentGeometry: { ready: 10, total: 24 } }));
