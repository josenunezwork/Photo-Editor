import { CAPS, demand, exactKeys, framing, hash, json, parse, targets, sha256, type Frame, type Photo } from './contract';
import { openArtifact, readFile, snapshot, sourceFence, localPath, type Pass } from './io';
import { geometry } from './geometry';
import type { Job, Render } from './workflow';

/** Historical artifacts supply inert starting marks, never execution or approval authority.
 * Only the explicitly supported v1 job/render/framing grammar is admitted. */
export interface DraftRequest { renderPath: string; framingPath: string }
export interface DraftRow { id: string; reason: 'matched-unapproved' | 'current-source-held' | 'duplicate-current-source' | 'duplicate-prior-source' | 'no-exact-prior-source' | 'prior-source-held' | 'prior-marks-empty'; frame: Frame | null }
export interface DraftSeed extends DraftRequest {
  version: 1; kind: 'photo-crop-draft-seed'; priorJobPath: string; priorJob: string; priorRender: string;
  priorJobSchema: 1; priorRenderSchema: 1; priorFramingSchema: 1; priorImplementation: string; framingSha256: string;
  rows: DraftRow[]; absentPriorPhotos: string[];
}
const sha = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v);
const key = (p: Photo): string => `${p.sha256}:${p.width}:${p.height}:${p.orientation}`;
function fileSet(files: { file: string }[], expected: string[]): void {
  demand(json(files.map(f => f.file).sort()) === json(expected.sort()), 'historical-file-set-mismatch');
}

export async function readHistorical(request: DraftRequest, pass: Pass) {
  const started = performance.now(), renderPath = localPath(request.renderPath), framingPath = localPath(request.framingPath);
  const rendered = await openArtifact(renderPath); pass.roots.push(renderPath);
  const r = rendered.plan;
  exactKeys(r, ['version', 'kind', 'implementation', 'jobPath', 'job', 'framingPath', 'framingSha256', 'framing', 'rows']);
  demand(r.version === 1 && r.kind === 'photo-crop-render', 'unsupported-historical-render-schema');
  demand(typeof r.jobPath === 'string' && typeof r.framingPath === 'string' && sha(r.implementation) && sha(r.job) && sha(r.framingSha256), 'invalid-historical-render');
  const previous = await openArtifact(localPath(r.jobPath)); pass.roots.push(previous.root.path);
  const j = previous.plan;
  exactKeys(j, ['version', 'kind', 'nonce', 'implementation', 'input', 'snapshot', 'approvedSrgb', 'grantCrop', 'targets', 'photos']);
  demand(j.version === 1 && j.kind === 'photo-crop-job', 'unsupported-historical-job-schema');
  demand(j.approvedSrgb === true && j.grantCrop === true && typeof j.nonce === 'string' && /^[a-f0-9]{32}$/u.test(j.nonce)
    && typeof j.input === 'string' && sha(j.implementation) && r.implementation === j.implementation && r.job === hash(j), 'invalid-historical-job');
  const state = await snapshot(localPath(j.input)), ts = targets(j.targets);
  demand(json(state) === json(j.snapshot), 'historical-source-snapshot-changed');
  demand(state.entries.length > 0 && state.entries.length <= CAPS.photos && state.entries.every(e => !e.directory && e.size <= CAPS.file)
    && state.entries.reduce((s, e) => s + e.size, 0) <= CAPS.bytes && state.entries.length * ts.length <= CAPS.pairs, 'historical-source-limit');
  demand(Array.isArray(j.photos) && j.photos.length === state.entries.length, 'invalid-historical-photos');
  for (const [i, p] of j.photos.entries()) {
    exactKeys(p, ['id', 'name', 'sha256', 'bytes', 'width', 'height', 'orientation', 'status', 'reason', 'preview']);
    demand(p.id === `photo-${String(i + 1).padStart(3, '0')}` && p.name === state.entries[i]!.name && p.bytes === state.entries[i]!.size && sha(p.sha256)
      && p.orientation === 1 && typeof p.width === 'number' && typeof p.height === 'number' && Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height)
      && p.width >= 0 && p.height >= 0 && (p.status !== 'admitted' || (p.width <= CAPS.side && p.height <= CAPS.side && p.width * p.height <= CAPS.sourcePixels)), 'invalid-historical-photo');
    demand(p.status === 'admitted' ? p.width > 0 && p.height > 0 && p.reason === null && ['png', 'jpg', 'webp'].some(e => p.preview === `proof/${p.id}.${e}`)
      : p.status === 'held' && p.preview === null && typeof p.reason === 'string' && p.reason.length > 0 && p.reason.length <= 400, 'invalid-historical-admission');
  }
  const job = j as unknown as Job;
  await sourceFence(job.input, state, job.photos);
  const bytes = await readFile(framingPath, CAPS.json);
  demand(sha256(bytes) === r.framingSha256, 'historical-framing-digest-mismatch');
  const supplied = parse(bytes);
  exactKeys(supplied, ['version', 'kind', 'job', 'photos']);
  demand(supplied.version === 1, 'unsupported-historical-framing-schema');
  const f = framing(supplied, hash(j), job.photos);
  demand(json(f) === json(r.framing), 'historical-framing-mismatch');
  const jobFiles = ['RUNNING.json', 'plan.json', 'review.html', 'review.js', 'accounting.json'];
  for (const p of job.photos) if (p.preview) {
    jobFiles.push(p.preview);
    for (const files of [previous.files, rendered.files]) demand(files.some(d => d.file === p.preview && d.sha256 === p.sha256 && d.bytes === p.bytes), 'historical-preview-mismatch');
  }
  // Jobs written before per-photo verdicts have no report.json.
  const own = (files: { file: string }[]) => files.filter(d => d.file !== 'report.json');
  fileSet(own(previous.files), jobFiles);
  const renderFiles = [...jobFiles];
  demand(Array.isArray(r.rows) && r.rows.length === job.photos.length * ts.length, 'historical-render-row-count');
  for (const [i, v] of r.rows.entries()) {
    exactKeys(v, ['id', 'photo', 'target', 'status', 'reason', 'crop', 'centered', 'file', 'sha256', 'pixels', 'bytes', 'oracleMaxError']);
    const p = job.photos[Math.floor(i / ts.length)]!, t = ts[i % ts.length]!, frame = f.photos[Math.floor(i / ts.length)]!;
    const id = `${p.id}-${String(i % ts.length + 1).padStart(2, '0')}-${t.name}`;
    demand(v.id === id && v.photo === p.id && json(v.target) === json(t), 'historical-render-row-binding');
    const g = p.status === 'held' ? { status: 'held', reason: p.reason } : !frame.grant ? { status: 'held', reason: 'no-explicit-photo-crop-grant' } : geometry(p, t, frame);
    demand(v.status === g.status, 'historical-render-status');
    if (g.status === 'ready' && 'crop' in g) {
      demand(v.reason === null && json(v.crop) === json(g.crop) && json(v.centered) === json(g.centered)
        && v.file === `deliverables/${id}.png` && sha(v.sha256) && sha(v.pixels) && Number.isSafeInteger(v.bytes) && Number(v.bytes) > 0
        && typeof v.oracleMaxError === 'number' && v.oracleMaxError >= 0 && v.oracleMaxError <= 1, 'invalid-historical-ready-row');
      demand(rendered.files.some(d => d.file === v.file && d.sha256 === v.sha256 && d.bytes === v.bytes), 'historical-output-binding');
      renderFiles.push(String(v.file), `proof/${id}-center.png`);
    } else demand(v.reason === ('reason' in g ? g.reason : null) && v.crop === null && v.centered === null && v.file === null && v.sha256 === null
      && v.pixels === null && v.bytes === 0 && v.oracleMaxError === null, 'invalid-historical-held-row');
  }
  fileSet(own(rendered.files), renderFiles);
  await pass.check();
  pass.metrics.historicalValidationCount++;
  pass.metrics.historicalValidationSeconds += (performance.now() - started) / 1000;
  pass.metrics.historicalValidationBytes += previous.files.reduce((s, d) => s + d.bytes, 0) + rendered.files.reduce((s, d) => s + d.bytes, 0) + bytes.length + state.entries.reduce((s, e) => s + e.size, 0);
  return { job, render: r as unknown as Render, framing: f, renderPath, framingPath };
}
export function seedDraft(prior: Awaited<ReturnType<typeof readHistorical>>, photos: Photo[]): DraftSeed {
  const old = prior.job.photos;
  const rows = photos.map((p): DraftRow => {
    const matches = old.map((v, i) => ({ v, i })).filter(({ v }) => key(v) === key(p));
    const reason: DraftRow['reason'] = p.status !== 'admitted' ? 'current-source-held'
      : photos.filter(v => key(v) === key(p)).length !== 1 ? 'duplicate-current-source'
        : matches.length > 1 ? 'duplicate-prior-source' : !matches.length ? 'no-exact-prior-source'
          : matches[0]!.v.status !== 'admitted' ? 'prior-source-held'
            : !prior.framing.photos[matches[0]!.i]!.regions.length ? 'prior-marks-empty' : 'matched-unapproved';
    const f = reason === 'matched-unapproved' ? prior.framing.photos[matches[0]!.i]! : null;
    return { id: p.id, reason, frame: f ? { id: p.id, sourceSha256: p.sha256, width: p.width, height: p.height, orientation: 1,
      regions: structuredClone(f.regions), focus: f.focus ? { ...f.focus } : null, margin: f.margin, scope: f.scope, grant: false } : null };
  });
  return { version: 1, kind: 'photo-crop-draft-seed', renderPath: prior.renderPath, framingPath: prior.framingPath,
    priorJobPath: prior.render.jobPath, priorJob: hash(prior.job), priorRender: hash(prior.render), priorJobSchema: 1, priorRenderSchema: 1, priorFramingSchema: 1,
    priorImplementation: prior.job.implementation, framingSha256: prior.render.framingSha256, rows,
    absentPriorPhotos: old.filter(p => !photos.some(v => key(v) === key(p))).map(p => p.id) };
}
export async function checkDraft(value: unknown, photos: Photo[], pass: Pass): Promise<void> {
  exactKeys(value, ['version', 'kind', 'renderPath', 'framingPath', 'priorJobPath', 'priorJob', 'priorRender', 'priorJobSchema', 'priorRenderSchema', 'priorFramingSchema', 'priorImplementation', 'framingSha256', 'rows', 'absentPriorPhotos']);
  demand(typeof value.renderPath === 'string' && typeof value.framingPath === 'string', 'invalid-draft-history-path');
  const prior = await readHistorical({ renderPath: value.renderPath, framingPath: value.framingPath }, pass);
  demand(json(seedDraft(prior, photos)) === json(value), 'draft-provenance-or-marks-changed');
}
