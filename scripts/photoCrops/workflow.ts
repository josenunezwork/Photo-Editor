import { randomBytes, createHash } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { Zip, ZipPassThrough } from 'fflate';
import { checkedOutput, type OutputFolder } from '../graphicsPack/files';
import type { Raster } from '../graphicsPack/decode';
import type { Snapshot } from '../graphicsIntake/paths';
import { CAPS, demand, exactKeys, targets, framing, selection, hash, sha256, json, parse, type Photo, type Target, type Framing, type Row, type Selection } from './contract';
import { Artifact, Pass, fresh, snapshot, unchanged, sourceFence, readFile, readPhoto, writeExclusive, openArtifact, implementation, localPath, outputIdentity } from './io';
import { admitPhoto } from './admission';
import { assess, checkMarks, fenceMarks, readMarks, suppliedFraming, type Assessment, type MarkRequest, type SuppliedMarks, type Verdict } from './marks';
import { cutsThrough, planCrop, releaseRaster, renderCrop } from './pixels';
import { geometry } from './geometry';
import { html, script, type View } from './presentation';
import { readHistorical, seedDraft, checkDraft, type DraftRequest, type DraftSeed } from './draftReuse';
export interface Job { version: 1 | 2 | 3; kind: 'photo-crop-job'; nonce: string; implementation: string; input: string; snapshot: Snapshot;
  approvedSrgb: true; grantCrop: true; targets: Target[]; photos: Photo[]; draft?: DraftSeed; marks?: SuppliedMarks }
export interface Render { version: 1; kind: 'photo-crop-render'; implementation: string; jobPath: string; job: string;
  framingPath: string; framingSha256: string; framing: Framing; rows: Row[] }
interface Delivery { version: 1; kind: 'photo-crop-delivery'; implementation: string; renderPath: string; render: string;
  selectionPath: string; selectionSha256: string; selection: Selection; files: { name: string; sha256: string; bytes: number }[] }
const CHANGED = 'implementation-changed: The crop tool has changed since this job was prepared. Prepare it again into a new folder.';
type Writer = (name: string, bytes: string | Uint8Array) => Promise<void>;
async function scan(input: string, state: Snapshot, pass: Pass, consume: (p: Photo, bytes: Buffer, raster: Raster | null) => Promise<void>, colours = new Map<string, string>()): Promise<Photo[]> {
  const oversized = state.entries.find(e => e.size > CAPS.file);
  demand(state.entries.length > 0, 'no-photos-in-folder');
  demand(state.entries.length <= CAPS.photos, `too-many-photos: ${state.entries.length} in the folder, the limit is ${CAPS.photos}. Split them into several jobs.`);
  demand(!oversized, `file-too-large: ${JSON.stringify(oversized?.name)} is over ${CAPS.file / 1024 ** 2} MiB. Take it out of the folder or save a smaller copy.`);
  demand(state.entries.reduce((s, e) => s + e.size, 0) <= CAPS.bytes, `folder-too-large: The photos add up to more than ${CAPS.bytes / 1024 ** 3} GiB. Split them into several jobs.`);
  await unchanged(input, state); const photos: Photo[] = [];
  for (const [i, e] of state.entries.entries()) {
    await pass.check(); const bytes = await readPhoto(join(input, e.name), e.identity); pass.metrics.sourceBytes += bytes.length;
    const p: Photo = { id: `photo-${String(i + 1).padStart(3, '0')}`, name: e.name, sha256: sha256(bytes), bytes: bytes.length,
      width: 0, height: 0, orientation: 1, status: 'held', reason: null, preview: null };
    const start = performance.now(), admitted = await admitPhoto(bytes);
    pass.metrics.decodeCount++; pass.metrics.decodeSeconds += (performance.now() - start) / 1000;
    if (admitted.ok) {
      p.width = admitted.raster.width; p.height = admitted.raster.height; p.status = 'admitted'; p.preview = `proof/${p.id}.${admitted.preview}`;
      if (admitted.colorProfile) colours.set(p.id, admitted.colorProfile);
    } else { p.width = admitted.width; p.height = admitted.height; p.reason = admitted.reason; }
    photos.push(p); await consume(p, bytes, admitted.ok ? admitted.raster : null);
    // A decoded photo is up to 256 MB; drop it now, not whenever the next collection runs.
    if (admitted.ok) releaseRaster(admitted.raster);
  }
  await sourceFence(input, state, photos); return photos;
}
/** Per-photo verdicts, written as report.json and printed; `pass`, `look` and `held` mean the same in every shop command. */
interface PhotoReport { id: string; name: string; verdict: Verdict; reason: string | null; convertedFrom: string | null }
interface Report { version: 1; kind: 'photo-crop-report'; verdicts: Record<Verdict, number>; photos: PhotoReport[] }
function report(photos: Photo[], colours: Map<string, string>, judge: (p: Photo, i: number) => Assessment): Report {
  const verdicts = { pass: 0, look: 0, held: 0 };
  const rows = photos.map((p, i): PhotoReport => { const a = judge(p, i); verdicts[a.verdict]++; return { id: p.id, name: p.name, ...a, convertedFrom: colours.get(p.id) ?? null }; });
  return { version: 1, kind: 'photo-crop-report', verdicts, photos: rows };
}
const prepareReport = (job: Job, colours: Map<string, string>): Report => report(job.photos, colours, (p, i) => {
  const mark = job.marks?.rows[i]; return assess(p, mark?.frame ?? null, job.targets, mark?.reason ?? null);
});
const renderReport = (job: Job, f: Framing, colours: Map<string, string>, sliced: Map<string, string[]>): Report => report(job.photos, colours, (p, i) => {
  const a = assess(p, f.photos[i]!, job.targets, p.status === 'admitted' && !f.photos[i]!.grant ? job.marks?.rows[i]?.reason ?? 'no-explicit-photo-crop-grant: This photo has no approved marks.' : null);
  const names = sliced.get(p.id); if (!names || a.verdict === 'held') return a;
  return { verdict: 'look', reason: [a.reason, `crop-cuts-through-something: ${names.join(', ')}. The marks may have missed part of the product or another item.`].filter(Boolean).join(' ') };
});
function reserve(state: Snapshot, ts: Target[], render = false): number {
  demand(state.entries.length * ts.length <= CAPS.pairs, 'job-pair-limit');
  const bytes = state.entries.reduce((s, e) => s + e.size, 0) + 8 * CAPS.json
    + (render ? state.entries.length * ts.reduce((s, t) => s + 10 * t.width * t.height + 131072, 0) : 0);
  demand(bytes <= CAPS.output, 'job-disk-limit'); return bytes;
}
async function review(view: View, write: Writer): Promise<void> { await write('review.html', html(view)); await write('review.js', await script()); }
function status(rows: { status: string }[]): 0 | 2 { return rows.some(r => r.status === 'held') ? 2 : 0; }
async function writeJob(job: Job, verdicts: Report, write: Writer): Promise<void> {
  const binding = hash(job); await write('plan.json', json(job)); await write('report.json', json(verdicts));
  if (job.marks) await write('framing.json', json(suppliedFraming(job.marks, binding, job.photos)));
  await review({ mode: 'prepare', binding, photos: job.photos, targets: job.targets, ...(job.draft ? { draft: job.draft } : {}),
    ...(job.marks ? { marks: job.marks.rows.map((r, i) => ({ frame: r.frame, reason: verdicts.photos[i]!.reason })) } : {}) }, write);
}
async function folders(folder: OutputFolder): Promise<void> {
  await mkdir(join(folder.path, 'proof'), { mode: 0o700 }); await mkdir(join(folder.path, 'deliverables'), { mode: 0o700 });
}
async function fenceJob(job: Job, pass: Pass): Promise<void> {
  if (job.version === 2) await checkDraft(job.draft, job.photos, pass);
  if (job.marks) await fenceMarks(job.marks);
  await pass.check(); await sourceFence(job.input, job.snapshot, job.photos); demand(await implementation() === job.implementation, CHANGED);
}
export async function prepare(inputPath: string, ts: Target[], out: string, draftRequest?: DraftRequest, markRequest?: MarkRequest) {
  const pass = new Pass();
  try {
    const input = localPath(inputPath), state = await snapshot(input), targetList = targets(ts);
    demand(!draftRequest || !markRequest, 'choose-previous-framing-or-supplied-marks');
    const markFolder = markRequest?.maskDir ? await outputIdentity(localPath(markRequest.maskDir)).catch(() => null) : null;
    demand(!markRequest?.maskDir || markFolder, 'mask-folder-not-found');
    const prior = draftRequest ? await readHistorical(draftRequest, pass) : null;
    const folder = await fresh(out, [input, ...(markFolder ? [markFolder.path] : []), ...(prior ? [prior.job.input, prior.render.jobPath, prior.renderPath] : [])], prior ? [prior.framingPath] : [], reserve(state, targetList)), artifact = new Artifact(folder, pass); await folders(folder);
    await artifact.write('RUNNING.json', json({ kind: 'photo-crop-job' }));
    const producer = await implementation();
    const colours = new Map<string, string>();
    const photos = await scan(input, state, pass, async (p, bytes) => { if (p.preview) await artifact.write(p.preview, bytes); }, colours);
    const marks = markRequest ? await readMarks(markRequest, photos, targetList) : undefined;
    const draft = prior ? seedDraft(prior, photos) : undefined;
    const job: Job = { version: marks ? 3 : draft ? 2 : 1, kind: 'photo-crop-job', nonce: randomBytes(16).toString('hex'), implementation: producer,
      input, snapshot: state, approvedSrgb: true, grantCrop: true, targets: targetList, photos, ...(draft ? { draft } : {}), ...(marks ? { marks } : {}) };
    const verdicts = prepareReport(job, colours);
    await writeJob(job, verdicts, artifact.write.bind(artifact));
    await fenceJob(job, pass); await artifact.write('accounting.json', json(pass.finish())); await artifact.seal(job);
    return { status: verdicts.verdicts.held ? 2 : 0, job: hash(job), photos: photos.length, admitted: photos.filter(p => p.status === 'admitted').length, ...(draft ? { draftMatches: draft.rows.filter(r => r.frame).length, draftUnseeded: draft.rows.filter(r => !r.frame).length } : {}), verdicts: verdicts.verdicts, results: verdicts.photos, ...pass.finish() };
  } finally { pass.close(); }
}
async function loadJob(path: string, pass: Pass): Promise<Job> {
  const { root, plan } = await openArtifact(path); pass.roots.push(root.path);
  exactKeys(plan, ['version', 'kind', 'nonce', 'implementation', 'input', 'snapshot', 'approvedSrgb', 'grantCrop', 'targets', 'photos'], ['draft', 'marks']);
  demand('draft' in plan === (plan.version === 2) && 'marks' in plan === (plan.version === 3), 'invalid-job-draft-schema');
  demand((plan.version === 1 || plan.version === 2 || plan.version === 3) && plan.kind === 'photo-crop-job' && plan.approvedSrgb === true && plan.grantCrop === true
    && typeof plan.nonce === 'string' && /^[a-f0-9]{32}$/u.test(plan.nonce) && typeof plan.input === 'string' && plan.input === localPath(plan.input), 'invalid-prepared-job');
  targets(plan.targets); demand(plan.implementation === await implementation(), CHANGED);
  const state = await snapshot(plan.input); demand(json(state) === json(plan.snapshot), 'source-snapshot-changed');
  reserve(state, targets(plan.targets));
  demand(Array.isArray(plan.photos) && plan.photos.length === state.entries.length, 'invalid-job-photos');
  const job = plan as unknown as Job;
  for (const [i, p] of job.photos.entries()) {
    exactKeys(p, ['id', 'name', 'sha256', 'bytes', 'width', 'height', 'orientation', 'status', 'reason', 'preview']);
    demand(p.id === `photo-${String(i + 1).padStart(3, '0')}` && p.name === state.entries[i]!.name && p.bytes === state.entries[i]!.size
      && p.orientation === 1 && /^[a-f0-9]{64}$/u.test(p.sha256) && ['admitted', 'held'].includes(p.status)
      && Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height) && p.width >= 0 && p.height >= 0
      && (p.status === 'held' || (p.width <= CAPS.side && p.height <= CAPS.side && p.width * p.height <= CAPS.sourcePixels)), 'invalid-job-photo');
  }
  if (plan.version === 3) await checkMarks(plan.marks, job.photos, job.targets);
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
async function buildRender(job: Job, f: Framing, pass: Pass, write: Writer): Promise<{ rows: Row[]; verdicts: Report }> {
  const rows: Row[] = [], colours = new Map<string, string>(), sliced = new Map<string, string[]>(); let work = 0;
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
      work += planCrop({ width: g.crop.right - g.crop.left, height: g.crop.bottom - g.crop.top }, t).work * 2; demand(work <= CAPS.work, 'job-sampler-work-limit');
      if (cutsThrough(raster, g.crop)) sliced.set(p.id, [...sliced.get(p.id) ?? [], t.name]);
      const started = performance.now(), result = renderCrop(raster, g.crop, t); pass.metrics.renderCount++;
      pass.metrics.renderSeconds += (performance.now() - started) / 1000; pass.metrics.outputBytes += result.bytes.length;
      r.status = 'ready'; r.reason = null; r.crop = g.crop; r.centered = g.centered; r.file = `deliverables/${r.id}.png`;
      r.sha256 = sha256(result.bytes); r.pixels = result.checks.pixelSha256; r.bytes = result.bytes.length; r.oracleMaxError = result.checks.oracleMaxError;
      await write(r.file, result.bytes);
      const centerStart = performance.now(), center = renderCrop(raster, g.centered, t); pass.metrics.renderCount++;
      pass.metrics.renderSeconds += (performance.now() - centerStart) / 1000; await write(`proof/${r.id}-center.png`, center.bytes);
    }
  }, colours);
  demand(json(photos) === json(job.photos), 'source-admission-changed');
  const verdicts = renderReport(job, f, colours, sliced); await write('report.json', json(verdicts)); return { rows, verdicts };
}
/** Without a framing file, the marks supplied at prepare are used as they are. */
export async function render(jobPath: string, framingFile: string | null, out: string) {
  const pass = new Pass();
  try {
    jobPath = localPath(jobPath); const job = await loadJob(jobPath, pass);
    demand(framingFile !== null || job.marks, 'framing-required: This job has no supplied marks. Mark the photos on review.html and pass the download with --framing.');
    const framingPath = framingFile === null ? join(jobPath, 'framing.json') : localPath(framingFile);
    const bytes = await readFile(framingPath, CAPS.json), f = framing(parse(bytes), hash(job), job.photos);
    const folder = await fresh(out, [job.input, jobPath], [framingPath], reserve(job.snapshot, job.targets, true));
    const artifact = new Artifact(folder, pass); await folders(folder); await artifact.write('RUNNING.json', json({ kind: 'photo-crop-render' }));
    const { rows, verdicts } = await buildRender(job, f, pass, artifact.write.bind(artifact));
    const plan: Render = { version: 1, kind: 'photo-crop-render', implementation: job.implementation, jobPath, job: hash(job), framingPath, framingSha256: sha256(bytes), framing: f, rows };
    await artifact.write('plan.json', json(plan)); await review({ mode: 'review', binding: hash(plan), photos: job.photos, targets: job.targets, rows, framing: f }, artifact.write.bind(artifact));
    await fenceJob(job, pass); demand(sha256(await readFile(framingPath, CAPS.json)) === plan.framingSha256, 'framing-changed');
    await artifact.write('accounting.json', json(pass.finish())); await artifact.seal(plan);
    return { status: status(rows), render: hash(plan), planned: rows.length, ready: rows.filter(r => r.status === 'ready').length, verdicts: verdicts.verdicts, results: verdicts.photos, ...pass.finish() };
  } finally { pass.close(); }
}
async function verifyJob(path: string, pass: Pass): Promise<{ job: Job; verdicts: Report }> {
  const job = await loadJob(path, pass), root = await outputIdentity(path), expected = new Set<string>(), write = verifier(root, expected);
  await write('RUNNING.json', json({ kind: job.kind }));
  const colours = new Map<string, string>();
  const photos = await scan(job.input, job.snapshot, pass, async (p, bytes) => { if (p.preview) await write(p.preview, bytes); }, colours);
  demand(json(photos) === json(job.photos), 'source-admission-changed');
  const verdicts = prepareReport(job, colours); await writeJob(job, verdicts, write);
  await exactInventory(path, expected); await fenceJob(job, pass); return { job, verdicts };
}
async function verifyRender(path: string, pass: Pass): Promise<{ plan: Render; job: Job }> {
  const { root, plan } = await openArtifact(path); pass.roots.push(root.path);
  exactKeys(plan, ['version', 'kind', 'implementation', 'jobPath', 'job', 'framingPath', 'framingSha256', 'framing', 'rows']);
  demand(plan.version === 1 && plan.kind === 'photo-crop-render' && typeof plan.jobPath === 'string' && typeof plan.framingPath === 'string', 'invalid-render-plan');
  const job = await loadJob(plan.jobPath, pass); demand(plan.job === hash(job) && plan.implementation === job.implementation, 'render-job-changed');
  const bytes = await readFile(localPath(plan.framingPath), CAPS.json); demand(sha256(bytes) === plan.framingSha256, 'framing-changed');
  const f = framing(parse(bytes), hash(job), job.photos); demand(json(f) === json(plan.framing), 'framing-mismatch');
  const expected = new Set<string>(), write = verifier(root, expected); await write('RUNNING.json', json({ kind: plan.kind }));
  const { rows } = await buildRender(job, f, pass, write); demand(json(rows) === json(plan.rows), 'render-rows-mismatch');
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
    if (plan.kind === 'photo-crop-job') { const { job, verdicts } = await verifyJob(path, pass); result = { status: verdicts.verdicts.held ? 2 : 0, planned: job.photos.length }; }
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
