import { randomBytes, createHash } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { Zip, ZipPassThrough } from 'fflate';
import { checkedOutput, type OutputFolder } from '../graphicsPack/files';
import { inspectSource, type Raster } from '../graphicsPack/decode';
import { planFit } from '../graphicsPack/render';
import type { Snapshot } from '../graphicsIntake/paths';
import { CAPS, demand, exactKeys, targets, framing, selection, hash, sha256, json, parse, type Photo, type Target, type Framing, type Row, type Selection } from './contract';
import { Artifact, Pass, fresh, snapshot, unchanged, sourceFence, readFile, writeExclusive, openArtifact, implementation, localPath, outputIdentity } from './io';
import { admit, renderCrop } from './pixels';
import { geometry } from './geometry';
import { html, script, type View } from './presentation';
import { readHistorical, seedDraft, checkDraft, type DraftRequest, type DraftSeed } from './draftReuse';
export interface Job { version: 1 | 2; kind: 'photo-crop-job'; nonce: string; implementation: string; input: string; snapshot: Snapshot;
  approvedSrgb: true; grantCrop: true; targets: Target[]; photos: Photo[]; draft?: DraftSeed }
export interface Render { version: 1; kind: 'photo-crop-render'; implementation: string; jobPath: string; job: string;
  framingPath: string; framingSha256: string; framing: Framing; rows: Row[] }
interface Delivery { version: 1; kind: 'photo-crop-delivery'; implementation: string; renderPath: string; render: string;
  selectionPath: string; selectionSha256: string; selection: Selection; files: { name: string; sha256: string; bytes: number }[] }
type Writer = (name: string, bytes: string | Uint8Array) => Promise<void>;
async function scan(input: string, state: Snapshot, pass: Pass, consume: (p: Photo, bytes: Buffer, raster: Raster | null) => Promise<void>): Promise<Photo[]> {
  demand(state.entries.length > 0 && state.entries.length <= CAPS.photos && state.entries.every(e => !e.directory && e.size > 0 && e.size <= CAPS.file)
    && state.entries.reduce((s, e) => s + e.size, 0) <= CAPS.bytes, 'flat-folder-count-or-byte-limit');
  await unchanged(input, state); const photos: Photo[] = []; let pixels = 0;
  for (const [i, e] of state.entries.entries()) {
    await pass.check(); const bytes = await readFile(join(input, e.name), CAPS.file, e.identity); pass.metrics.sourceBytes += bytes.length;
    const p: Photo = { id: `photo-${String(i + 1).padStart(3, '0')}`, name: e.name, sha256: sha256(bytes), bytes: bytes.length,
      width: 0, height: 0, orientation: 1, status: 'held', reason: null, preview: null };
    let raster: Raster | null = null;
    if (!/\.(png|jpe?g)$/iu.test(e.name)) p.reason = 'unsupported-extension';
    else {
      try { const info = inspectSource(bytes); p.width = info.width; p.height = info.height; }
      catch (error) { p.reason = error instanceof Error ? error.message.slice(0, 140) : 'source-container-refused'; }
      if (!p.reason) {
        pixels += p.width * p.height; demand(pixels <= CAPS.pixels, 'total-source-pixel-limit');
        const start = performance.now(); pass.metrics.decodeCount++;
        try { raster = await admit(bytes); }
        catch (error) { if (error instanceof RangeError) throw error; p.reason = error instanceof Error && error.message === 'source-alpha-not-opaque' ? error.message : 'strict-source-decode-refused'; }
        pass.metrics.decodeSeconds += (performance.now() - start) / 1000;
        if (raster) { p.status = 'admitted'; p.preview = `proof/${p.id}${raster.format === 'png' ? '.png' : '.jpg'}`; }
      }
    }
    photos.push(p); await consume(p, bytes, raster);
  }
  await sourceFence(input, state, photos); return photos;
}
function reserve(state: Snapshot, ts: Target[], render = false): number {
  demand(state.entries.length * ts.length <= CAPS.pairs, 'job-pair-limit');
  const bytes = state.entries.reduce((s, e) => s + e.size, 0) + 8 * CAPS.json
    + (render ? state.entries.length * ts.reduce((s, t) => s + 10 * t.width * t.height + 131072, 0) : 0);
  demand(bytes <= CAPS.output, 'job-disk-limit'); return bytes;
}
async function review(view: View, write: Writer): Promise<void> { await write('review.html', html(view)); await write('review.js', await script()); }
function status(rows: { status: string }[]): 0 | 2 { return rows.some(r => r.status === 'held') ? 2 : 0; }
async function folders(folder: OutputFolder): Promise<void> {
  await mkdir(join(folder.path, 'proof'), { mode: 0o700 }); await mkdir(join(folder.path, 'deliverables'), { mode: 0o700 });
}
async function fenceJob(job: Job, pass: Pass): Promise<void> {
  if (job.version === 2) await checkDraft(job.draft, job.photos, pass);
  await pass.check(); await sourceFence(job.input, job.snapshot, job.photos); demand(await implementation() === job.implementation, 'implementation-changed');
}
export async function prepare(inputPath: string, ts: Target[], out: string, draftRequest?: DraftRequest) {
  const pass = new Pass();
  try {
    const input = localPath(inputPath), state = await snapshot(input), targetList = targets(ts);
    const prior = draftRequest ? await readHistorical(draftRequest, pass) : null;
    const folder = await fresh(out, [input, ...(prior ? [prior.job.input, prior.render.jobPath, prior.renderPath] : [])], prior ? [prior.framingPath] : [], reserve(state, targetList)), artifact = new Artifact(folder, pass); await folders(folder);
    await artifact.write('RUNNING.json', json({ kind: 'photo-crop-job' }));
    const producer = await implementation();
    const photos = await scan(input, state, pass, async (p, bytes) => { if (p.preview) await artifact.write(p.preview, bytes); });
    const draft = prior ? seedDraft(prior, photos) : undefined;
    const job: Job = { version: draft ? 2 : 1, kind: 'photo-crop-job', nonce: randomBytes(16).toString('hex'), implementation: producer,
      input, snapshot: state, approvedSrgb: true, grantCrop: true, targets: targetList, photos, ...(draft ? { draft } : {}) };
    await artifact.write('plan.json', json(job)); await review({ mode: 'prepare', binding: hash(job), photos, targets: targetList, ...(draft ? { draft } : {}) }, artifact.write.bind(artifact));
    await fenceJob(job, pass); await artifact.write('accounting.json', json(pass.finish())); await artifact.seal(job);
    return { status: status(photos), job: hash(job), photos: photos.length, admitted: photos.filter(p => p.status === 'admitted').length, ...(draft ? { draftMatches: draft.rows.filter(r => r.frame).length, draftUnseeded: draft.rows.filter(r => !r.frame).length } : {}), ...pass.finish() };
  } finally { pass.close(); }
}
async function loadJob(path: string, pass: Pass): Promise<Job> {
  const { root, plan } = await openArtifact(path); pass.roots.push(root.path);
  exactKeys(plan, ['version', 'kind', 'nonce', 'implementation', 'input', 'snapshot', 'approvedSrgb', 'grantCrop', 'targets', 'photos'], ['draft']);
  demand(plan.version === 1 ? !('draft' in plan) : plan.version === 2 && 'draft' in plan, 'invalid-job-draft-schema');
  demand((plan.version === 1 || plan.version === 2) && plan.kind === 'photo-crop-job' && plan.approvedSrgb === true && plan.grantCrop === true
    && typeof plan.nonce === 'string' && /^[a-f0-9]{32}$/u.test(plan.nonce) && typeof plan.input === 'string' && plan.input === localPath(plan.input), 'invalid-prepared-job');
  targets(plan.targets); demand(plan.implementation === await implementation(), 'implementation-changed');
  const state = await snapshot(plan.input); demand(json(state) === json(plan.snapshot), 'source-snapshot-changed');
  reserve(state, targets(plan.targets));
  demand(Array.isArray(plan.photos) && plan.photos.length === state.entries.length, 'invalid-job-photos');
  const job = plan as unknown as Job;
  for (const [i, p] of job.photos.entries()) {
    exactKeys(p, ['id', 'name', 'sha256', 'bytes', 'width', 'height', 'orientation', 'status', 'reason', 'preview']);
    demand(p.id === `photo-${String(i + 1).padStart(3, '0')}` && p.name === state.entries[i]!.name && p.bytes === state.entries[i]!.size
      && p.orientation === 1 && /^[a-f0-9]{64}$/u.test(p.sha256) && ['admitted', 'held'].includes(p.status)
      && Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height) && p.width >= 0 && p.height >= 0 && p.width <= 8192 && p.height <= 8192
      && p.width * p.height <= 16_000_000, 'invalid-job-photo');
  }
  await fenceJob(job, pass); return job;
}
function verifier(root: OutputFolder, expected: Set<string>): Writer {
  return async (file, bytes) => { expected.add(file); const actual = await readFile(join(root.path, file), Math.max(1, Buffer.byteLength(bytes)));
    demand(actual.equals(Buffer.from(bytes)), 'reconstructed-artifact-mismatch: ' + file); };
}
async function exactInventory(path: string, expected: Set<string>): Promise<void> {
  const { files } = await openArtifact(path); const allowed = [...expected, 'accounting.json'].sort();
  demand(json(files.map(f => f.file).sort()) === json(allowed), 'noncanonical-file-set');
}
async function buildRender(job: Job, f: Framing, pass: Pass, write: Writer): Promise<Row[]> {
  const rows: Row[] = []; let work = 0;
  const photos = await scan(job.input, job.snapshot, pass, async (p, bytes, raster) => {
    const frame = f.photos.find(v => v.id === p.id)!;
    if (p.preview) await write(p.preview, bytes);
    for (const [i, t] of job.targets.entries()) {
      await pass.check();
      const r: Row = { id: `${p.id}-${String(i + 1).padStart(2, '0')}-${t.name}`, photo: p.id, target: t, status: 'held', reason: p.reason,
        crop: null, centered: null, file: null, sha256: null, pixels: null, bytes: 0, oracleMaxError: null };
      rows.push(r); if (!raster) continue;
      if (!frame.grant) { r.reason = 'no-explicit-photo-crop-grant'; continue; }
      const g = geometry(p, t, frame); if (g.status === 'held') { r.reason = g.reason; continue; }
      const nativeSize = { format: 'png' as const, width: g.crop.right - g.crop.left, height: g.crop.bottom - g.crop.top };
      const plan = planFit(nativeSize, { id: t.name, ...t, background: 'white' });
      work += plan.work * 2; demand(work <= CAPS.work, 'job-sampler-work-limit');
      demand(plan.scratchBytes + p.width * p.height * 4 + nativeSize.width * nativeSize.height * 4 <= 768 * 1024 ** 2, 'crop-scratch-limit');
      const started = performance.now(), result = renderCrop(raster, g.crop, t); pass.metrics.renderCount++;
      pass.metrics.renderSeconds += (performance.now() - started) / 1000; pass.metrics.outputBytes += result.bytes.length;
      r.status = 'ready'; r.reason = null; r.crop = g.crop; r.centered = g.centered; r.file = `deliverables/${r.id}.png`;
      r.sha256 = sha256(result.bytes); r.pixels = result.checks.pixelSha256; r.bytes = result.bytes.length; r.oracleMaxError = result.checks.oracleMaxError;
      await write(r.file, result.bytes);
      const centerStart = performance.now(), center = renderCrop(raster, g.centered, t); pass.metrics.renderCount++;
      pass.metrics.renderSeconds += (performance.now() - centerStart) / 1000; await write(`proof/${r.id}-center.png`, center.bytes);
    }
  });
  demand(json(photos) === json(job.photos), 'source-admission-changed'); return rows;
}
export async function render(jobPath: string, framingPath: string, out: string) {
  const pass = new Pass();
  try {
    jobPath = localPath(jobPath); framingPath = localPath(framingPath); const job = await loadJob(jobPath, pass);
    const bytes = await readFile(framingPath, CAPS.json), f = framing(parse(bytes), hash(job), job.photos);
    const folder = await fresh(out, [job.input, jobPath], [framingPath], reserve(job.snapshot, job.targets, true));
    const artifact = new Artifact(folder, pass); await folders(folder); await artifact.write('RUNNING.json', json({ kind: 'photo-crop-render' }));
    const rows = await buildRender(job, f, pass, artifact.write.bind(artifact));
    const plan: Render = { version: 1, kind: 'photo-crop-render', implementation: job.implementation, jobPath, job: hash(job), framingPath, framingSha256: sha256(bytes), framing: f, rows };
    await artifact.write('plan.json', json(plan)); await review({ mode: 'review', binding: hash(plan), photos: job.photos, targets: job.targets, rows, framing: f }, artifact.write.bind(artifact));
    await fenceJob(job, pass); demand(sha256(await readFile(framingPath, CAPS.json)) === plan.framingSha256, 'framing-changed');
    await artifact.write('accounting.json', json(pass.finish())); await artifact.seal(plan);
    return { status: status(rows), render: hash(plan), planned: rows.length, ready: rows.filter(r => r.status === 'ready').length, ...pass.finish() };
  } finally { pass.close(); }
}
async function verifyJob(path: string, pass: Pass): Promise<Job> {
  const job = await loadJob(path, pass), root = await outputIdentity(path), expected = new Set<string>(), write = verifier(root, expected);
  await write('RUNNING.json', json({ kind: job.kind }));
  const photos = await scan(job.input, job.snapshot, pass, async (p, bytes) => { if (p.preview) await write(p.preview, bytes); });
  demand(json(photos) === json(job.photos), 'source-admission-changed');
  await write('plan.json', json(job)); await review({ mode: 'prepare', binding: hash(job), photos, targets: job.targets, ...(job.draft ? { draft: job.draft } : {}) }, write);
  await exactInventory(path, expected); await fenceJob(job, pass); return job;
}
async function verifyRender(path: string, pass: Pass): Promise<{ plan: Render; job: Job }> {
  const { root, plan } = await openArtifact(path); pass.roots.push(root.path);
  exactKeys(plan, ['version', 'kind', 'implementation', 'jobPath', 'job', 'framingPath', 'framingSha256', 'framing', 'rows']);
  demand(plan.version === 1 && plan.kind === 'photo-crop-render' && typeof plan.jobPath === 'string' && typeof plan.framingPath === 'string', 'invalid-render-plan');
  const job = await loadJob(plan.jobPath, pass); demand(plan.job === hash(job) && plan.implementation === job.implementation, 'render-job-changed');
  const bytes = await readFile(localPath(plan.framingPath), CAPS.json); demand(sha256(bytes) === plan.framingSha256, 'framing-changed');
  const f = framing(parse(bytes), hash(job), job.photos); demand(json(f) === json(plan.framing), 'framing-mismatch');
  const expected = new Set<string>(), write = verifier(root, expected); await write('RUNNING.json', json({ kind: plan.kind }));
  const rows = await buildRender(job, f, pass, write); demand(json(rows) === json(plan.rows), 'render-rows-mismatch');
  await write('plan.json', json(plan)); await review({ mode: 'review', binding: hash(plan), photos: job.photos, targets: job.targets, rows, framing: f }, write);
  await exactInventory(path, expected); await fenceJob(job, pass);
  demand(sha256(await readFile(plan.framingPath, CAPS.json)) === plan.framingSha256, 'framing-changed'); return { plan: plan as unknown as Render, job };
}
async function zipBytes(files: Delivery['files'], root: string, pass: Pass, consume: (b: Uint8Array) => Promise<void>): Promise<void> {
  let chunks: Uint8Array[] = [], error: Error | null = null;
  const zip = new Zip((err, data) => { if (err) error = err; if (data?.length) chunks.push(data); });
  for (const f of files) {
    await pass.check(); const bytes = await readFile(join(root, 'deliverables', f.name), CAPS.file);
    demand(bytes.length === f.bytes && sha256(bytes) === f.sha256, 'selected-bytes-changed');
    const entry = new ZipPassThrough(f.name); entry.mtime = new Date(1980, 0, 1); zip.add(entry); entry.push(bytes, true);
    if (error) throw error; for (const b of chunks) await consume(b); chunks = [];
  }
  zip.end(); if (error) throw error; for (const b of chunks) await consume(b);
}
async function zipDigest(files: Delivery['files'], root: string, pass: Pass, consume: (b: Uint8Array) => Promise<void>) {
  const h = createHash('sha256'); let bytes = 0;
  await zipBytes(files, root, pass, async b => { bytes += b.length; demand(bytes <= CAPS.output, 'zip-byte-limit'); h.update(b); await consume(b); });
  return { file: 'delivery.zip', bytes, sha256: h.digest('hex') };
}
export async function publish(renderPath: string, selectionPath: string, out: string) {
  const pass = new Pass();
  try {
    renderPath = localPath(renderPath); selectionPath = localPath(selectionPath); const { plan: rendered, job } = await verifyRender(renderPath, pass);
    const bytes = await readFile(selectionPath, CAPS.json), choices = selection(parse(bytes), hash(rendered), rendered.rows);
    const files = choices.rows.flatMap((c, i) => c.decision === 'selected' ? [{ name: `${rendered.rows[i]!.id}.png`, sha256: c.sha256!, bytes: rendered.rows[i]!.bytes }] : []);
    demand(files.length > 0, 'no-selected-files');
    const folder = await fresh(out, [job.input, rendered.jobPath, renderPath], [selectionPath, rendered.framingPath], files.reduce((s, f) => s + f.bytes * 2, 8 * CAPS.json));
    const artifact = new Artifact(folder, pass); await mkdir(join(folder.path, 'deliverables'), { mode: 0o700 });
    await artifact.write('RUNNING.json', json({ kind: 'photo-crop-delivery' }));
    for (const f of files) { const b = await readFile(join(renderPath, 'deliverables', f.name), CAPS.file); demand(sha256(b) === f.sha256, 'selected-bytes-changed'); await artifact.write(`deliverables/${f.name}`, b); }
    const handle = await open(await checkedOutput(folder, 'delivery.zip'), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { artifact.files.push(await zipDigest(files, folder.path, pass, async b => { await handle.writeFile(b); })); await handle.sync(); } finally { await handle.close(); }
    const plan: Delivery = { version: 1, kind: 'photo-crop-delivery', implementation: rendered.implementation, renderPath, render: hash(rendered), selectionPath,
      selectionSha256: sha256(bytes), selection: choices, files };
    await artifact.write('plan.json', json(plan)); await fenceJob(job, pass); await openArtifact(renderPath);
    demand(sha256(await readFile(selectionPath, CAPS.json)) === plan.selectionSha256, 'selection-changed');
    pass.metrics.outputBytes = files.reduce((s, f) => s + f.bytes, 0); await artifact.write('accounting.json', json(pass.finish())); await artifact.seal(plan);
    return { status: files.length < rendered.rows.length ? 2 : 0, selected: files.length, planned: rendered.rows.length, ...pass.finish() };
  } finally { pass.close(); }
}
export async function verify(path: string) {
  const pass = new Pass();
  try {
    path = localPath(path); const { root, plan } = await openArtifact(path); exactKeys(plan, ['version', 'kind'], Object.keys(plan as object).filter(k => !['version', 'kind'].includes(k)));
    let result: { status: number; planned: number; ready?: number; selected?: number };
    if (plan.kind === 'photo-crop-job') { const job = await verifyJob(path, pass); result = { status: status(job.photos), planned: job.photos.length }; }
    else if (plan.kind === 'photo-crop-render') { const { plan: r } = await verifyRender(path, pass); result = { status: status(r.rows), planned: r.rows.length, ready: r.rows.filter(r => r.status === 'ready').length }; }
    else {
      exactKeys(plan, ['version', 'kind', 'implementation', 'renderPath', 'render', 'selectionPath', 'selectionSha256', 'selection', 'files']);
      demand(plan.version === 1 && plan.kind === 'photo-crop-delivery' && typeof plan.renderPath === 'string' && typeof plan.selectionPath === 'string', 'invalid-delivery');
      pass.roots.push(root.path); const { plan: r, job } = await verifyRender(plan.renderPath, pass);
      demand(plan.render === hash(r) && plan.implementation === r.implementation, 'delivery-render-changed');
      const bytes = await readFile(localPath(plan.selectionPath), CAPS.json); demand(sha256(bytes) === plan.selectionSha256, 'selection-changed');
      const s = selection(parse(bytes), hash(r), r.rows); demand(json(s) === json(plan.selection), 'selection-mismatch');
      const files = s.rows.flatMap((c, i) => c.decision === 'selected' ? [{ name: `${r.rows[i]!.id}.png`, sha256: c.sha256!, bytes: r.rows[i]!.bytes }] : []);
      demand(files.length > 0 && json(files) === json(plan.files), 'delivery-subset-mismatch');
      const expected = new Set<string>(), write = verifier(root, expected); await write('RUNNING.json', json({ kind: plan.kind })); await write('plan.json', json(plan));
      for (const f of files) await write(`deliverables/${f.name}`, await readFile(join(plan.renderPath, 'deliverables', f.name), CAPS.file));
      const zip = await zipDigest(files, root.path, pass, async () => {}), sealed = (await openArtifact(path)).files.find(f => f.file === 'delivery.zip');
      demand(json(zip) === json(sealed), 'zip-content-mismatch'); expected.add('delivery.zip'); await exactInventory(path, expected); await fenceJob(job, pass);
      demand(sha256(await readFile(plan.selectionPath, CAPS.json)) === plan.selectionSha256, 'selection-changed');
      result = { status: files.length < r.rows.length ? 2 : 0, planned: r.rows.length, selected: files.length };
    }
    await pass.check(); return { ...result, ...pass.finish() };
  } finally { pass.close(); }
}
export async function stop(path: string) {
  const root = await outputIdentity(localPath(path)); await writeExclusive(root, 'STOP.json', json({ version: 1, stopped: true })); return { status: 0, stopped: true };
}
