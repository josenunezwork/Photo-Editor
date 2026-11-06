import { extname, join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { caseName, exactKeys, LIMITS, parseManifest, reason, sha256, type Asset, type Target } from '../graphicsPack/contract';
import { inspectSource } from '../graphicsPack/decode';
import { createOutput, readBounded, writeExclusive } from '../graphicsPack/files';
import { planFit } from '../graphicsPack/render';
import { ASSERTION, TECHNICAL, plannedSummary, summary, withheldSummary } from './copy';
import { fold, localPath, MAX_TOTAL_BYTES, outputPath, safeName, snapshot, unchanged } from './paths';
import type { selectCatalog } from './catalog';

export interface Options {
  mode: 'folder' | 'batch' | 'catalog'; root: string; out: string; sizes: string[];
  approvedSrgbWhite: boolean; allowHeld: boolean;
}
export interface PredictedHold { source: string; target: string; output: string; reason: string }

// inspectSource validates PNG IHDR dimensions before these metadata refusals.
// The remaining chunks and pixels are unexamined; every target stays withheld.
// Early JPEG refusals cannot establish the same bounds.
const METADATA_HOLDS = new Set(['iCCP', 'gAMA', 'cHRM', 'cICP', 'mDCV', 'cLLI', 'eXIf']
  .map(chunk => 'png-colour-orientation-animation-unsupported: ' + chunk));
const FIT_HOLDS = new Set(['upscale-required', 'projected-frame-below-one-pixel']);
interface Audit {
  completed: number; held: number; unfinished: number;
  exceptions: { row: number; id: string; reasons: { field: string; code: string }[] }[];
  orphans: string[]; verifiedFiles: string[]; providerCalls: 0; providerSpend: 0;
}

function checkedAudit(value: unknown): Audit {
  exactKeys(value, ['completed', 'held', 'unfinished', 'exceptions', 'orphans', 'verifiedFiles', 'providerCalls', 'providerSpend']);
  const counts = [value.completed, value.held, value.unfinished];
  if (counts.some(n => typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
    || !Array.isArray(value.exceptions) || !Array.isArray(value.orphans) || !Array.isArray(value.verifiedFiles)
    || value.orphans.some(n => typeof n !== 'string') || value.verifiedFiles.some(n => typeof n !== 'string')
    || value.providerCalls !== 0 || value.providerSpend !== 0
    || value.verifiedFiles.length !== value.completed || value.exceptions.length !== value.held) {
    throw new Error('upstream-audit-contract-mismatch');
  }
  for (const exception of value.exceptions) {
    exactKeys(exception, ['row', 'id', 'reasons']);
    if (!Number.isSafeInteger(exception.row) || typeof exception.id !== 'string' || !Array.isArray(exception.reasons)) {
      throw new Error('upstream-exception-contract-mismatch');
    }
    for (const reason of exception.reasons) {
      exactKeys(reason, ['field', 'code']);
      if (typeof reason.field !== 'string' || typeof reason.code !== 'string') throw new Error('upstream-reason-contract-mismatch');
    }
  }
  return value as unknown as Audit;
}

async function auditBatch(root: string): Promise<Audit> {
  // This fixed same-checkout dependency lands with data:merge; no input chooses code or a receipt path.
  const dependency = '../dataMerge/producer.mjs';
  const producer: unknown = await import(dependency);
  if (!isRecord(producer) || typeof producer.audit !== 'function') throw new Error('data-merge-audit-unavailable');
  return checkedAudit(await producer.audit(root));
}

export function targetsFrom(sizes: string[]): Target[] {
  const seen = new Set<string>();
  return sizes.map(size => {
    const match = /^([a-zA-Z][a-zA-Z0-9_-]{0,35})=([1-9][0-9]{0,3})x([1-9][0-9]{0,3})$/u.exec(size);
    if (!match) throw new Error('size-must-be-name=WIDTHxHEIGHT');
    const id = match[1]!;
    if (seen.has(fold(id))) throw new Error('duplicate-target-name');
    seen.add(fold(id));
    return { id, width: Number(match[2]), height: Number(match[3]), background: 'white' };
  });
}

export async function prepare(options: Options): Promise<{
  out: string; planned: number; eligible: number; predictedWithheld: number; withheld: PredictedHold[];
  sources: number; held: number; manifestSha256: string;
  csv: { completed: number; held: number; unfinished: number } | null;
  catalog: { completed: number; held: number; approval: string } | null;
}> {
  if (!options.approvedSrgbWhite) throw new Error('explicit-approval-required: --approved-srgb-white');
  if (!['folder', 'batch', 'catalog'].includes(options.mode)) throw new Error('unknown-source-mode');
  const targets = targetsFrom(options.sizes);
  if (!targets.length || targets.length > LIMITS.targets) throw new Error('target-count-limit');
  const root = localPath(options.root), out = await outputPath(options.out, root);
  let catalog: Awaited<ReturnType<typeof selectCatalog>> | null = null;
  if (options.mode === 'catalog') catalog = await (await import('./catalog')).selectCatalog(root, options.allowHeld);
  const sourceRoot = catalog?.root ?? root;
  const before = catalog?.before ?? await snapshot(root);
  let audit: Audit | null = null;
  if (options.mode === 'batch') {
    if (before.entries.some(entry => entry.directory)) throw new Error('batch-subdirectory-refused');
    audit = await auditBatch(root);
    const counts = summary(audit.completed, audit.held, audit.unfinished);
    if (audit.unfinished || audit.orphans.length || (audit.held && !options.allowHeld)) {
      throw new Error(`${counts} Batch refused: ${audit.orphans.length} orphan files; held subset requires --allow-held. ${JSON.stringify(audit.orphans)}`);
    }
  }
  const selected = catalog ? catalog.selected : audit ? audit.verifiedFiles : before.entries
    .filter(entry => !entry.directory && /\.(png|jpe?g)$/iu.test(entry.name)).map(entry => entry.name);
  if (!selected.length || selected.length > LIMITS.assets || selected.length * targets.length > LIMITS.rows) {
    throw new Error('source-or-planned-count-limit');
  }
  const seen = new Set<string>();
  const assets: Asset[] = [], sourceReview: string[] = [], work: string[] = [];
  const withheld: PredictedHold[] = [];
  let totalBytes = 0, totalWork = 0;
  for (const name of selected) {
    safeName(name);
    if (name.length > 120 || seen.has(fold(name))) throw new Error('ambiguous-source-identifier');
    seen.add(fold(name));
    const entry = before.entries.find(item => item.name === name);
    if (!entry || entry.directory || (audit && extname(name).toLowerCase() !== '.png')) throw new Error('audited-file-outside-selected-root');
    totalBytes += entry.size;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error('aggregate-source-byte-limit');
    const path = join(sourceRoot, name);
    let bytes: Buffer;
    try { bytes = catalog ? await catalog.readCard(name) : await readBounded(path, LIMITS.sourceBytes); }
    catch (error) { throw new Error(`${JSON.stringify(name)}: ${reason(error)}`); }
    const asset: Asset = { id: name, ...catalog?.assetIdentity(name), path, sha256: sha256(bytes), approved: true, colorSpace: 'srgb' };
    let info: ReturnType<typeof inspectSource> | undefined, sourceHold: string | undefined;
    try { info = inspectSource(bytes); }
    catch (error) {
      if (catalog || !options.allowHeld || !(error instanceof Error) || !METADATA_HOLDS.has(error.message)) {
        throw new Error(`${JSON.stringify(name)}: ${reason(error)}`);
      }
      sourceHold = error.message;
    }
    assets.push(asset);
    sourceReview.push(`${name}\n  ${path}\n  SHA-256 ${asset.sha256}\n  ${bytes.length} bytes; ${info ? `${info.width} × ${info.height} px; ${info.format}` : `inspection withheld: ${sourceHold}`}`);
    for (let ti = 0; ti < targets.length; ti++) {
      const target = targets[ti]!;
      let hold = sourceHold;
      if (info) {
        try { totalWork += planFit(info, target).work; }
        catch (error) {
          if (!options.allowHeld || !(error instanceof Error) || !FIT_HOLDS.has(error.message)) {
            throw new Error(`${JSON.stringify(name)} → ${target.id}: ${reason(error)}`);
          }
          hold = error.message;
        }
      }
      const output = caseName(asset, target, assets.length - 1, ti);
      safeName(output);
      if (hold) withheld.push({ source: name, target: target.id, output, reason: hold });
      work.push(`${name} → ${target.id} → ${output}; ${hold ? `predicted withheld: ${hold}` : 'eligible'}`);
    }
  }
  if (catalog) await catalog.assertUnchanged();
  if (totalWork > LIMITS.totalWork) throw new Error('batch-work-limit');
  const manifest = parseManifest({ schemaVersion: 1, assets, targets });
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';
  if (Buffer.byteLength(manifestText) > LIMITS.manifestBytes) throw new Error('manifest-byte-limit');
  const manifestSha256 = sha256(manifestText);
  const eligible = work.length - withheld.length;
  const outputNames = assets.flatMap((asset, ai) => targets.map((target, ti) => fold(caseName(asset, target, ai, ti))));
  if (new Set(outputNames).size !== outputNames.length) throw new Error('planned-output-name-collision');
  const selectedNames = new Set(selected);
  const skipped = before.entries.filter(entry => !selectedNames.has(entry.name)).map(entry =>
    `${entry.name}: ${audit ? 'not an audited deliverable' : entry.directory ? 'subfolder (not traversed)' : 'unsupported extension'}`);
  const review = [
    'Local Graphics Source and Target Review', new Date().toISOString(),
    `Mode: ${options.mode}; selected root: ${root}`, `Manifest SHA-256: ${manifestSha256}`,
    ASSERTION, TECHNICAL, 'No cloud/provider calls or spending.',
    `${assets.length} sources × ${targets.length} named sizes = ${work.length} planned outputs.`,
    plannedSummary(work.length, eligible, withheld.length),
    `${totalBytes} source bytes; ${totalWork} estimated pack work units.`,
    ...(audit ? [summary(audit.completed, audit.held, audit.unfinished),
      `Checked subset opt-in: ${options.allowHeld}; upstream exceptions: ${audit.exceptions.length}; orphans: ${audit.orphans.length}.`,
      'Upstream exceptions: ' + JSON.stringify(audit.exceptions)] : []),
    ...(catalog ? catalog.review : []),
    '', 'SOURCES', ...sourceReview, '', 'TARGETS',
    ...targets.map(target => `${target.id}: ${target.width} × ${target.height} px; opaque white; full frame; no crop or upscale`),
    '', `SKIPPED (${skipped.length})`, ...skipped,
    '', `PREDICTED WITHHELD (${withheld.length})`, ...withheld.map(withheldSummary), '', 'PLANNED WORK', ...work,
    '', 'Pass manifest.json to graphics:pack, then inspect its proof and final output images.',
  ].join('\n') + '\n';
  if (catalog) await catalog.assertUnchanged(); else await unchanged(root, before);
  await outputPath(out, root);
  const folder = await createOutput(out, Buffer.byteLength(manifestText) + Buffer.byteLength(review));
  await writeExclusive(folder, 'review.txt', review);
  if (catalog) await catalog.assertUnchanged();
  await writeExclusive(folder, 'manifest.json', manifestText);
  return { out, planned: work.length, eligible, predictedWithheld: withheld.length, withheld,
    sources: assets.length, held: catalog?.held ?? audit?.held ?? 0, manifestSha256,
    csv: audit ? { completed: audit.completed, held: audit.held, unfinished: audit.unfinished } : null,
    catalog: catalog ? { completed: catalog.completed, held: catalog.held, approval: catalog.approval } : null };
}
