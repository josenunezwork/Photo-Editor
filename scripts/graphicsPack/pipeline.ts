import { link, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { caseName, LIMITS, parseManifest, reason, sha256, type Manifest, type Target } from './contract';
import { decodeSource, inspectSource, type Raster, type SourceInfo } from './decode';
import { assertOutsideOutput, checkedOutput, createOutput, readBounded, sourcePath, writeExclusive } from './files';
import { checkPixels, planFit, render, type FitPlan } from './render';
import { METHOD, proofHtml, type Report, type Row } from './report';
import { digestFile, verifyPack, verifyRows, type Verification } from './verify';

interface Preflight { path: string; info: SourceInfo | null; error: string | null; plans: (FitPlan | string)[] }
const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';

async function preflight(manifest: Manifest, manifestPath: string, outputPath: string): Promise<Preflight[]> {
  const sources: Preflight[] = [];
  let totalWork = 0;
  for (const asset of manifest.assets) {
    const path = sourcePath(manifestPath, asset.path);
    const source: Preflight = { path, info: null, error: null, plans: [] };
    try {
      assertOutsideOutput(outputPath, path);
      const bytes = await readBounded(path, LIMITS.sourceBytes);
      if (sha256(bytes) !== asset.sha256) throw new Error('source-sha256-mismatch');
      source.info = inspectSource(bytes);
      for (const target of manifest.targets) {
        try {
          const plan = planFit(source.info, target);
          totalWork += plan.work; source.plans.push(plan);
        } catch (error) { source.plans.push(reason(error)); }
      }
    } catch (error) { source.error = reason(error); }
    sources.push(source);
  }
  if (totalWork > LIMITS.totalWork) throw new Error('batch-work-limit: split the manifest into smaller packs');
  return sources;
}

function preview(source: Raster): { bytes: Uint8Array; target: Target; plan: FitPlan; pixels: Uint8Array } {
  const scale = Math.min(1, 320 / Math.max(source.width, source.height));
  const target: Target = { id: 'source-preview', width: Math.max(1, Math.floor(source.width * scale)),
    height: Math.max(1, Math.floor(source.height * scale)), background: 'white' };
  const plan = planFit(source, target), pixels = render(source, plan);
  return { bytes: encodeRgba8Png({ width: target.width, height: target.height, data: pixels }), target, plan, pixels };
}

export async function runPack(manifestPath: string, outputPath: string): Promise<Report> {
  const started = performance.now();
  manifestPath = resolve(manifestPath); outputPath = resolve(outputPath);
  const input = await readBounded(manifestPath, LIMITS.manifestBytes);
  const parsed = parseManifest(JSON.parse(input.toString('utf8')) as unknown);
  const manifest: Manifest = { ...parsed, assets: parsed.assets.map(asset => ({ ...asset, path: sourcePath(manifestPath, asset.path) })) };
  const manifestText = json(manifest), manifestSha256 = sha256(manifestText);
  if (Buffer.byteLength(manifestText) > LIMITS.manifestBytes) throw new Error('saved-manifest-byte-limit');
  parseManifest(manifest);
  const sources = await preflight(manifest, manifestPath, outputPath);
  const reserve = manifest.assets.length * manifest.targets.reduce((n, t) => n + 5 * t.width * t.height + 1_048_576, 0);
  const folder = await createOutput(outputPath, reserve);
  const files = ['RUNNING.json', 'manifest.json'];
  await writeExclusive(folder, 'RUNNING.json', json({ schemaVersion: 1, planned: manifest.assets.length * manifest.targets.length,
    manifestSha256, startedAt: new Date().toISOString(), note: 'Incomplete unless COMPLETE.json and verification validate. Never resume into this folder.' }));
  await writeExclusive(folder, 'manifest.json', manifestText);
  const rows: Row[] = [], sourcePreviews: (string | null)[] = [];
  for (let ai = 0; ai < manifest.assets.length; ai++) {
    const asset = manifest.assets[ai]!, admission = sources[ai]!;
    let source: Raster | null = null, sourceError = admission.error;
    if (!sourceError && admission.plans.some(plan => typeof plan !== 'string')) {
      try {
        const bytes = await readBounded(admission.path, LIMITS.sourceBytes);
        if (sha256(bytes) !== asset.sha256) throw new Error('source-sha256-changed-after-preflight');
        source = await decodeSource(bytes);
      } catch (error) { sourceError = reason(error); }
    }
    let previewName: string | null = null;
    if (source) {
      // An extremely thin frame can have valid native delivery but no meaningful
      // small preview. Delivery admission never depends on a thumbnail.
      let small: ReturnType<typeof preview> | null = null;
      try { small = preview(source); } catch { /* The proof labels unavailable source previews explicitly. */ }
      if (small) {
        previewName = `source-${String(ai + 1).padStart(3, '0')}.png`;
        await writeExclusive(folder, previewName, small.bytes);
        checkPixels(await readBounded(await checkedOutput(folder, previewName), LIMITS.sourceBytes), small.pixels, source, small.target, small.plan);
        files.push(previewName);
      }
    }
    sourcePreviews.push(previewName);
    for (let ti = 0; ti < manifest.targets.length; ti++) {
      const target = manifest.targets[ti]!, plan = admission.plans[ti];
      const row: Row = { assetIndex: ai, targetIndex: ti, status: 'withheld', reason: sourceError ?? (typeof plan === 'string' ? plan : 'source-unavailable'),
        sourceSha256: asset.sha256, targetSha256: sha256(JSON.stringify(target)),
        bindingSha256: sha256(JSON.stringify({ sourceSha256: asset.sha256, target })), source: admission.info,
        fit: typeof plan === 'object' ? plan : null, output: null, outputSha256: null, bytes: 0, checks: null, elapsedMs: 0 };
      const rowStarted = performance.now();
      if (source && plan && typeof plan !== 'string') {
        const name = caseName(asset, target, ai, ti), pending = name + '.pending';
        let pendingOwned = false;
        try {
          const pixels = render(source, plan);
          const encoded = encodeRgba8Png({ width: target.width, height: target.height, data: pixels });
          await writeExclusive(folder, pending, encoded); pendingOwned = true;
          const diskBytes = await readBounded(await checkedOutput(folder, pending), target.width * target.height * 5 + 65536);
          if (sha256(diskBytes) !== sha256(encoded)) throw new Error('written-byte-mismatch');
          const checks = checkPixels(diskBytes, pixels, source, target, plan);
          // link creates the final name exclusively. rename would replace a
          // competing file silently on POSIX, so it is deliberately not used.
          await link(await checkedOutput(folder, pending), await checkedOutput(folder, name));
          row.status = 'passed'; row.reason = null; row.output = name; row.outputSha256 = sha256(diskBytes);
          row.bytes = diskBytes.length; row.checks = checks; files.push(name);
        } catch (error) { row.reason = reason(error); }
        finally { if (pendingOwned) await unlink(await checkedOutput(folder, pending)); }
      }
      row.elapsedMs = performance.now() - rowStarted; rows.push(row);
    }
  }
  const completed = rows.filter(row => row.status === 'passed').length;
  const elapsedSeconds = (performance.now() - started) / 1000;
  const report: Report = { schemaVersion: 1, status: completed === rows.length ? 'complete' : 'partial', manifestSha256,
    planned: rows.length, completed, withheld: rows.length - completed, outputBytes: rows.reduce((n, row) => n + row.bytes, 0),
    elapsedSeconds, secondsPerOutput: completed ? elapsedSeconds / completed : null, sourcePreviews, rows, method: METHOD };
  await writeExclusive(folder, 'report.json', json(report)); files.push('report.json');
  await writeExclusive(folder, 'proof.html', proofHtml(manifest, report)); files.push('proof.html');
  const checked = await verifyRows(folder);
  const digests = [];
  for (const file of files) digests.push(await digestFile(folder, file));
  await writeExclusive(folder, 'SHA256SUMS', digests.map(item => `${item.sha256}  ${item.file}\n`).join(''));
  digests.push(await digestFile(folder, 'SHA256SUMS'));
  const verification: Verification = { schemaVersion: 1, checkedOutputs: checked.checkedOutputs, checkedFiles: digests.length,
    outputBytes: checked.outputBytes, digests };
  const verificationText = json(verification);
  await writeExclusive(folder, 'verification.json', verificationText);
  await writeExclusive(folder, 'COMPLETE.json', json({ schemaVersion: 1, status: report.status, verificationSha256: sha256(verificationText) }));
  await verifyPack(folder.path);
  return report;
}
