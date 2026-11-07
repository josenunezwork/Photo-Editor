import { join } from 'node:path';
import { zipSync, unzipSync } from 'fflate';
import { inspectSource, decodeSource } from '../graphicsPack/decode';
import { decodedOutput } from '../graphicsPack/render';
import { createOutput, checkedOutput, outputIdentity } from '../graphicsPack/files';
import { exactKeys } from '../graphicsPack/contract';
import { complete } from '../campaignEditions/core/io';
import { localPath } from '../graphicsIntake/paths';
import { CAPS, TARGETS, SIZES, Hold, demand, parseRow, digest, sha256, json, type Row } from './contract';
import { load, read, fresh, fence, snapshot, unchanged, exactFiles, writeExclusive, parseJsonBytes, parseSavedPlan, type Inputs } from './io';
import { openRenderer, type RenderPlan } from './render';
import { annotated, annotatedCrops, proof, type Outcome } from './proof';
export interface RunOptions { partial: boolean; checkStop?: () => void }
type Writer = (name: string, bytes: string | Buffer) => Promise<void>;
interface FileRecord { name: string; bytes: number; sha256: string }
export interface Plan { version: 1; manifest: string; manifestSha256: string; fontSha256: string; implementation: string;
  designer: Inputs['job']['designer']; typography: 'editorial-v1'; partial: boolean; outcomes: Outcome[]; evidence: FileRecord[];
  sourceDecodes: number; renderWork: number }
async function build(i: Inputs, options: RunOptions, write: Writer): Promise<Plan> {
  const outcomes: Outcome[] = [], evidence: FileRecord[] = [];
  let sourceDecodes = 0, renderWork = 0, outputBytes = 0;
  const renderer = await openRenderer(i.font);
  const boundedWrite: Writer = async (name, bytes) => {
    outputBytes += Buffer.byteLength(bytes); demand(outputBytes <= CAPS.output, 'aggregate output byte cap');
    options.checkStop?.(); await write(name, bytes);
  };
  try {
    for (const input of i.job.rows) {
      options.checkStop?.();
      const supplied = input as Row, plans: RenderPlan[] = [];
      const scope = Object.hasOwn(supplied, 'heroKeepClear') ? { requestedHeroKeepClear: supplied.heroKeepClear } : {};
      let source, row: Row;
      try {
        if (!i.photoState.entries.some(e => e.name === supplied.photo)) throw new Hold('photo missing');
        const bytes = await read(join(i.photoRoot, supplied.photo), CAPS.photo);
        if (sha256(bytes) !== supplied.sha256) throw new Hold('photo SHA-256 mismatch');
        let info;
        try { info = inspectSource(bytes); }
        catch (error) { throw new Hold(`photo unsupported: ${(error as Error).message}`); }
        row = parseRow(input, info.width, info.height);
        try { sourceDecodes++; source = await decodeSource(bytes); }
        catch (error) { throw new Hold(`photo decode refused: ${(error as Error).message}`); }
        // Strict photographs are opaque. Transparency would introduce a new background treatment.
        for (let p = 3; p < source.data.length; p += 4) if (source.data[p] !== 255) throw new Hold('transparent photo requires approved opaque source');
        for (const feature of row.features) {
          let lo = 255, hi = 0;
          const r = feature.region;
          for (let y = r.top; y < r.bottom; y++) for (let x = r.left; x < r.right; x++) {
            const p = (y * source.width + x) * 4;
            const luminance = (source.data[p]! + source.data[p + 1]! + source.data[p + 2]!) / 3;
            lo = Math.min(lo, luminance); hi = Math.max(hi, luminance);
          }
          if (hi - lo < 6) throw new Hold('evidence region has insufficient visible variation');
        }
      } catch (error) {
        if (!(error instanceof Hold)) throw error;
        for (const target of TARGETS) outcomes.push({ key: `${supplied.id}:${target}`, id: supplied.id, target, status: 'hold', reason: error.message, ...scope });
        continue;
      }
      for (const target of TARGETS) {
        options.checkStop?.();
        const key = `${row.id}:${target}`;
        try {
          const result = await renderer.render(row, source, target); renderWork += result.plan.work;
          demand(renderWork <= CAPS.work, 'aggregate resample work cap');
          const file = `${row.id}-${target}.png`;
          const pixels = decodedOutput(result.bytes, { id: target, ...SIZES[target], background: 'white' });
          demand(sha256(pixels) === result.plan.pixelSha256, 'final PNG pixel mismatch');
          await boundedWrite(file, result.bytes); plans.push(result.plan);
          for (const f of annotatedCrops(row, result.bytes, result.plan)) {
            await boundedWrite(f.name, f.bytes); evidence.push({ name: f.name, bytes: f.bytes.length, sha256: sha256(f.bytes) });
          }
          outcomes.push({ key, id: row.id, target, status: 'ready', ...scope, file, bytes: result.bytes.length, sha256: sha256(result.bytes), plan: result.plan });
        } catch (error) {
          if (!(error instanceof Hold)) throw error;
          outcomes.push({ key, id: row.id, target, status: 'hold', reason: error.message, ...scope });
        }
      }
      // The annotated image is deliberately private and contains only a bounded local preview.
      if (plans.length) {
        const name = `source-${row.id}.svg`, bytes = Buffer.from(annotated(row, source, plans));
        await boundedWrite(name, bytes); evidence.push({ name, bytes: bytes.length, sha256: sha256(bytes) });
      }
    }
    await fence(i); options.checkStop?.();
    return { version: 1, manifest: i.manifest, manifestSha256: i.manifestSha256, fontSha256: i.job.font.sha256,
      implementation: i.implementation, designer: i.job.designer, typography: i.job.typography, partial: options.partial,
      outcomes, evidence, sourceDecodes, renderWork };
  } finally { await renderer.close(); }
}
export async function prepare(job: string, out: string, options: RunOptions) {
  const start = performance.now(), inputs = await load(job), folder = await fresh(out, inputs);
  const plan = await build(inputs, options, (name, bytes) => writeExclusive(folder, name, bytes));
  const reviewDigest = digest(plan), page = proof(plan.outcomes, reviewDigest, plan.partial);
  await writeExclusive(folder, 'plan.json', json(plan)); await writeExclusive(folder, 'proof.html', page);
  await fence(inputs); options.checkStop?.();
  const receipt = { version: 1, reviewDigest, proofSha256: sha256(page), sourceDecodes: plan.sourceDecodes, elapsedMs: Math.round(performance.now() - start) };
  await complete(folder, receipt, async () => {
    const files = [...plan.outcomes.filter(o => o.status === 'ready').map(o => ({ name: o.file!, bytes: o.bytes!, sha256: o.sha256! })), ...plan.evidence,
      { name: 'plan.json', bytes: Buffer.byteLength(json(plan)), sha256: sha256(json(plan)) },
      { name: 'proof.html', bytes: Buffer.byteLength(page), sha256: sha256(page) }];
    await exactFiles(folder.path, [...files.map(f => f.name), 'COMPLETE.json']);
    for (const f of files) {
      const bytes = await read(await checkedOutput(folder, f.name), 32 * CAPS.json);
      demand(bytes.length === f.bytes && sha256(bytes) === f.sha256, 'prepared artifact changed');
    }
    await fence(inputs); options.checkStop?.();
  });
  return { ...receipt, work: folder.path, ready: plan.outcomes.filter(o => o.status === 'ready').length, holds: plan.outcomes.filter(o => o.status === 'hold').length };
}
export async function verify(work: string, checkStop?: () => void) {
  const folder = await outputIdentity(localPath(work)), before = await snapshot(folder.path);
  demand(before.entries.every(e => !e.directory && e.size <= 32 * CAPS.json)
    && before.entries.reduce((sum, e) => sum + e.size, 0) <= CAPS.output, 'work byte or shape cap');
  const saved = parseSavedPlan(await read(join(folder.path, 'plan.json'), 16 * CAPS.json));
  exactKeys(saved, ['version', 'manifest', 'manifestSha256', 'fontSha256', 'implementation', 'designer', 'typography', 'partial', 'outcomes', 'evidence', 'sourceDecodes', 'renderWork']);
  demand(saved.version === 1 && typeof saved.manifest === 'string' && typeof saved.partial === 'boolean', 'invalid saved plan');
  const i = await load(saved.manifest);
  demand(i.manifestSha256 === saved.manifestSha256 && i.implementation === saved.implementation && i.job.font.sha256 === saved.fontSha256, 'saved input or producer binding changed');
  const seen = ['plan.json', 'proof.html', 'COMPLETE.json'];
  const assert: Writer = async (name, bytes) => {
    demand((await read(join(folder.path, name), 32 * CAPS.json)).equals(Buffer.from(bytes)), `reconstructed artifact mismatch: ${name}`); seen.push(name);
  };
  const plan = await build(i, { partial: saved.partial, checkStop }, assert);
  demand((await read(join(folder.path, 'plan.json'), 16 * CAPS.json)).equals(Buffer.from(json(plan))), 'reconstructed plan mismatch');
  const reviewDigest = digest(plan), page = proof(plan.outcomes, reviewDigest, plan.partial);
  demand((await read(join(folder.path, 'proof.html'), 16 * CAPS.json)).equals(Buffer.from(page)), 'proof page mismatch');
  const receipt = parseJsonBytes(await read(join(folder.path, 'COMPLETE.json'), CAPS.json));
  exactKeys(receipt, ['version', 'reviewDigest', 'proofSha256', 'sourceDecodes', 'elapsedMs']);
  demand(receipt.version === 1 && receipt.reviewDigest === reviewDigest && receipt.proofSha256 === sha256(page)
    && receipt.sourceDecodes === plan.sourceDecodes && typeof receipt.elapsedMs === 'number' && Number.isSafeInteger(receipt.elapsedMs) && receipt.elapsedMs >= 0, 'completion mismatch');
  await exactFiles(folder.path, seen); await unchanged(folder.path, before); await fence(i); checkStop?.();
  return { folder, before, inputs: i, plan, reviewDigest };
}
export interface Approval { version: 1; reviewDigest: string; selected: string[]; acknowledgeHolds: boolean }
function selection(plan: Plan, selected: string[], ack: boolean): Outcome[] {
  demand(selected.length > 0 && selected.length <= CAPS.rows * 2 && new Set(selected).size === selected.length, 'empty or duplicate selection');
  const held = plan.outcomes.some(o => o.status === 'hold');
  demand(!held || (plan.partial && ack), 'holds require a prepared partial job and explicit acknowledgement');
  return selected.map(key => {
    const row = plan.outcomes.find(o => o.key === key); demand(row && row.status === 'ready', 'selection is not a ready target'); return row;
  });
}
export async function review(work: string, out: string, selected: string[], acknowledgeHolds: boolean, expectedReviewDigest: string, checkStop?: () => void) {
  const verified = await verify(work, checkStop);
  demand(expectedReviewDigest === verified.reviewDigest, 'exact reviewed proof digest mismatch');
  selection(verified.plan, selected, acknowledgeHolds);
  const approval: Approval = { version: 1, reviewDigest: verified.reviewDigest, selected: [...selected].sort(), acknowledgeHolds };
  const folder = await fresh(out, verified.inputs, [verified.folder.path]);
  await unchanged(verified.folder.path, verified.before); await fence(verified.inputs); checkStop?.();
  await writeExclusive(folder, 'approval.json', json(approval));
  return { approval: join(folder.path, 'approval.json'), approvalDigest: digest(approval), reviewDigest: verified.reviewDigest };
}
async function approved(work: string, approvalPath: string, expectedDigest: string, checkStop?: () => void) {
  approvalPath = localPath(approvalPath);
  const bytes = await read(approvalPath, CAPS.json);
  demand(/^[a-f0-9]{64}$/u.test(expectedDigest) && sha256(bytes) === expectedDigest, 'exact approval digest mismatch');
  const v = parseJsonBytes(bytes);
  exactKeys(v, ['version', 'reviewDigest', 'selected', 'acknowledgeHolds']);
  demand(v.version === 1 && Array.isArray(v.selected) && v.selected.every(s => typeof s === 'string') && typeof v.acknowledgeHolds === 'boolean', 'invalid approval');
  const verified = await verify(work, checkStop);
  demand(v.reviewDigest === verified.reviewDigest, 'approval belongs to different review');
  const files = selection(verified.plan, v.selected, v.acknowledgeHolds);
  demand((await read(approvalPath, CAPS.json)).equals(bytes), 'approval changed');
  return { ...verified, files, approvalBytes: bytes };
}
export async function publish(work: string, approvalPath: string, expectedDigest: string, out: string, checkStop?: () => void) {
  const v = await approved(work, approvalPath, expectedDigest, checkStop);
  const folder = await fresh(out, v.inputs, [v.folder.path]), client = await createOutput(await checkedOutput(folder, 'client'), 0);
  const entries: Record<string, Uint8Array> = {}, files: FileRecord[] = [];
  let total = 0;
  for (const f of v.files) {
    checkStop?.(); const bytes = await read(join(v.folder.path, f.file!), 32 * CAPS.json);
    demand(sha256(bytes) === f.sha256 && bytes.length === f.bytes, 'approved output changed');
    total += bytes.length; demand(total <= 256 * CAPS.json, 'ZIP and staging byte cap');
    decodedOutput(bytes, { id: f.target, ...SIZES[f.target], background: 'white' });
    await writeExclusive(client, f.file!, bytes); entries[f.file!] = bytes; files.push({ name: f.file!, bytes: bytes.length, sha256: f.sha256! });
  }
  const zip = Buffer.from(zipSync(entries, { level: 0, mtime: new Date('2026-01-01T00:00:00Z') }));
  await writeExclusive(folder, 'client.zip', zip);
  await unchanged(v.folder.path, v.before); await fence(v.inputs);
  demand((await read(approvalPath, CAPS.json)).equals(v.approvalBytes), 'approval changed'); checkStop?.();
  await complete(folder, { version: 1, approvalDigest: expectedDigest, reviewDigest: v.reviewDigest, files, zipSha256: sha256(zip) }, async () => {
    await checkPublished(folder.path, files, zip, expectedDigest, v.reviewDigest);
    await unchanged(v.folder.path, v.before); await fence(v.inputs);
    demand((await read(approvalPath, CAPS.json)).equals(v.approvalBytes), 'approval changed'); checkStop?.();
  });
  return { published: folder.path, files: files.length, client: client.path, zip: join(folder.path, 'client.zip') };
}
async function checkPublished(path: string, files: FileRecord[], expectedZip: Buffer, approvalDigest: string, reviewDigest: string) {
  path = localPath(path);
  const before = await snapshot(path), clientBefore = await snapshot(join(path, 'client'));
  await exactFiles(path, ['client', 'client.zip', 'COMPLETE.json']); await exactFiles(join(path, 'client'), files.map(f => f.name));
  for (const f of files) {
    const bytes = await read(join(path, 'client', f.name), 32 * CAPS.json);
    demand(bytes.length === f.bytes && sha256(bytes) === f.sha256, 'published PNG mismatch');
  }
  const zip = await read(join(path, 'client.zip'), 260 * CAPS.json);
  demand(zip.equals(expectedZip), 'published ZIP mismatch');
  const unpacked = unzipSync(zip);
  demand(Object.keys(unpacked).sort().join(',') === files.map(f => f.name).sort().join(','), 'ZIP member mismatch');
  for (const f of files) demand(sha256(unpacked[f.name]!) === f.sha256, 'ZIP member bytes mismatch');
  demand((await read(join(path, 'COMPLETE.json'), CAPS.json)).equals(Buffer.from(json({ version: 1, approvalDigest, reviewDigest, files, zipSha256: sha256(zip) }))), 'publication completion mismatch');
  await unchanged(path, before); await unchanged(join(path, 'client'), clientBefore);
}
export async function verifyPublished(work: string, approval: string, expectedDigest: string, path: string, checkStop?: () => void) {
  const v = await approved(work, approval, expectedDigest, checkStop), entries: Record<string, Uint8Array> = {}, files: FileRecord[] = [];
  let total = 0;
  for (const f of v.files) {
    const bytes = await read(join(v.folder.path, f.file!), 32 * CAPS.json); total += bytes.length;
    demand(total <= 256 * CAPS.json, 'ZIP byte cap'); entries[f.file!] = bytes;
    files.push({ name: f.file!, bytes: bytes.length, sha256: f.sha256! });
  }
  await checkPublished(path, files, Buffer.from(zipSync(entries, { level: 0, mtime: new Date('2026-01-01T00:00:00Z') })), expectedDigest, v.reviewDigest);
  await unchanged(v.folder.path, v.before); await fence(v.inputs); checkStop?.();
  return { verified: path, files: files.length, reviewDigest: v.reviewDigest };
}
