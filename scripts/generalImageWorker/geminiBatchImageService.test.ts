import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { SingleCallPayload } from '../engine-eval/imggenCoreFlowPilot';
import { buildGeminiInteractionsRequestBody } from '../engine-eval/imggenCoreFlowPilot';
import { GEMINI_SAME_PHOTO_REFERENCE_LABEL } from './geminiSelectedReferenceContext';
import {
  BATCH_RATE_UNCONFIRMED, GEMINI_BATCH_DISCOUNT, GEMINI_BATCH_DEFAULT_WAIT_MS, GEMINI_BATCH_WINDOW_MS, PaidBatch, collectBatchJob, parseWorkerLine, pendingBatchJobs, batchSettlement, buildBatchGenerateContentRequest, buildBatchJsonl,
  parseBatchResponse, runGeminiBatchJob, type BatchJobOutcome, type BatchJobRunner,
} from './geminiBatchImageService';

const payload = (tag = 'a'): SingleCallPayload => ({ provider: 'gemini', model: 'gemini-nano-banana-2.1', prompt: `remove ${tag}`,
  patchKind: 'remove', carrierWidth: 768, carrierHeight: 512, ratio: '3:2', imageSize: '1K', quality: 'low',
  sourcePngBase64: 'U09VUkNF', maskPngBase64: 'TUFTSw==' });
const usage = { promptTokenCount: 1165, candidatesTokenCount: 1372, totalTokenCount: 2537,
  promptTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }, { modality: 'TEXT', tokenCount: 45 }],
  candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] };
const imageResponse = (data = 'T1VU') => ({ candidates: [{ finishReason: 'STOP', content: { parts: [
  { thoughtSignature: 'sig' }, { inlineData: { mimeType: 'image/jpeg', data } }] } }], usageMetadata: usage,
modelVersion: 'gemini-nano-banana-2.1' });

it('builds a generateContent request with the removal order, aspect ratio and no tools', () => {
  const request = buildBatchGenerateContentRequest(payload());
  const parts = request.contents[0]!.parts;
  expect(request.contents[0]!.role).toBe('user');
  expect(parts[0]).toEqual({ text: 'remove a' });
  expect(parts.filter(part => 'inlineData' in part)).toEqual([
    { inlineData: { mimeType: 'image/png', data: 'U09VUkNF' } }, { inlineData: { mimeType: 'image/png', data: 'TUFTSw==' } }]);
  expect(request.generationConfig).toEqual({ responseModalities: ['IMAGE'], maxOutputTokens: 3072,
    imageConfig: { aspectRatio: '3:2', imageSize: '1K' }, thinkingConfig: { thinkingLevel: 'minimal' } });
  expect(JSON.stringify(request)).not.toMatch(/tools|store/u);
});

it('sends exactly the content the synchronous request sends, including an admitted same-photo reference', () => {
  const hex = 'a'.repeat(64);
  const withRef = { ...payload(), samePhotoReference: { rect: { x: 0, y: 0, width: 64, height: 64 }, width: 64, height: 64, sourcePixelSha256: hex, pixelSha256: hex, pngBase64: 'UkVG' } };
  const sync = JSON.parse(buildGeminiInteractionsRequestBody(withRef)) as { input: { type: string; text?: string; data?: string }[]; generation_config: { max_output_tokens: number } };
  const parts = buildBatchGenerateContentRequest(withRef).contents[0]!.parts;
  expect(parts.map(part => 'text' in part ? part.text : part.inlineData.data))
    .toEqual(sync.input.map(part => part.type === 'text' ? part.text : part.data));
  expect(parts.some(part => 'text' in part && part.text.includes(GEMINI_SAME_PHOTO_REFERENCE_LABEL))).toBe(true);
  expect(buildBatchGenerateContentRequest(withRef).generationConfig.maxOutputTokens).toBe(sync.generation_config.max_output_tokens);
  expect(() => buildBatchGenerateContentRequest({ ...withRef, samePhotoReference: { ...withRef.samePhotoReference, pixelSha256: 'nope' } }))
    .toThrow('not admitted');
});

it('writes one JSONL line per request keyed by case id and refuses a repeated key', () => {
  const lines = buildBatchJsonl([{ key: 'v2-catalogue-mask-0001', payload: payload('1') },
    { key: 'v2-catalogue-mask-0002', payload: payload('2') }]).split('\n');
  expect(lines).toHaveLength(3);
  expect(lines[2]).toBe('');
  expect(JSON.parse(lines[1]!)).toMatchObject({ key: 'v2-catalogue-mask-0002', request: { contents: [{ role: 'user' }] } });
  expect(() => buildBatchJsonl([{ key: 'x', payload: payload() }, { key: 'x', payload: payload() }])).toThrow('Repeated batch key');
});

it('settles at the full-rate cost of the reported usage and records the 50% figure for information only', () => {
  expect(GEMINI_BATCH_DISCOUNT).toBe(0.5);
  expect(GEMINI_BATCH_WINDOW_MS).toBeGreaterThanOrEqual(48 * 3_600_000);
  // standard: ceil(1165*1.5 + 1372*30) = 42_908 micros
  expect(batchSettlement('gemini-nano-banana-2.1', usage, '1K')).toEqual({ micros: 42_908, status: BATCH_RATE_UNCONFIRMED, batchRateMicros: 21_454 });
  expect(BATCH_RATE_UNCONFIRMED).toBe('estimated-batch-rate-unconfirmed');
});

it('settles at the reservation when usage is missing or malformed instead of guessing', () => {
  expect(batchSettlement('gemini-nano-banana-2.1', undefined, '1K', 70_000)).toEqual({ micros: 70_000, status: 'upper-bound' });
  expect(batchSettlement('gemini-nano-banana-2.1', { promptTokenCount: -1 }, '1K', 70_000)).toEqual({ micros: 70_000, status: 'upper-bound' });
});

it('turns a batch response into the synchronous reply shape the composition path reads', () => {
  const ok = parseBatchResponse(payload(), { response: imageResponse() }, 70_000);
  expect(ok.reply).toMatchObject({ ok: true, mimeType: 'image/jpeg', imageBase64: 'T1VU', costStatus: 'actual', chargedMicros: 42_908 });
  expect(ok).toMatchObject({ micros: 42_908, status: BATCH_RATE_UNCONFIRMED, batchRateMicros: 21_454 });
  const none = parseBatchResponse(payload(), { response: { candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [] } }],
    usageMetadata: { promptTokenCount: 1165, candidatesTokenCount: 0, totalTokenCount: 1165 } } }, 70_000);
  expect(none.reply.ok).toBe(false);
  expect(none.reply.errorClass).toBe('content-policy');
  const empty = parseBatchResponse(payload(), { response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'no' }] } }],
    usageMetadata: { promptTokenCount: 1165, candidatesTokenCount: 0, totalTokenCount: 1165 } } }, 70_000);
  expect(empty.reply).toMatchObject({ ok: false, errorClass: 'invalid-envelope', costStatus: 'actual' });
  const unpriced = parseBatchResponse(payload(), { response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'no' }] } }] } }, 70_000);
  expect(unpriced.reply).toMatchObject({ ok: false, costStatus: 'upper-bound', chargedMicros: 70_000 });
});

it('holds the reservation for a per-request error unless it is a confirmed 4xx', () => {
  expect(parseBatchResponse(payload(), { error: { code: 400, message: 'bad' } }, 70_000)).toMatchObject({ micros: 0, status: 'no-charge-reported' });
  for (const error of [{ code: 500, message: 'boom' }, { message: 'unknown' }, { code: 'INTERNAL' }, undefined]) {
    expect(parseBatchResponse(payload(), { error }, 70_000)).toMatchObject({ micros: 70_000, status: 'upper-bound' });
  }
});

const runnerOf = (outcome: (jsonl: string) => Promise<BatchJobOutcome>): BatchJobRunner => ({ run: vi.fn(async spec => outcome(await readFile(spec.jsonlPath, 'utf8'))) });
async function folder() {
  await mkdir('.tmp', { recursive: true });
  return mkdtemp(join(process.cwd(), '.tmp', 'batch-service-'));
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `v2-catalogue-mask-${String(i).padStart(4, '0')}`);

const okResults = (jsonl: string) => jsonl.split('\n').filter(Boolean).map(line => ({ key: JSON.parse(line).key, response: imageResponse() }));
const ledgerOf = async (dir: string) => (await readFile(join(dir, 'batch-ledger.jsonl'), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));

it('reserves the FULL synchronous quote per image so the cap holds even at the standard rate', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async jsonl => ({ state: 'succeeded', jobName: 'batches/1', latencyMs: 5, results: okResults(jsonl) }));
    const tight = new PaidBatch({ capMicros: 100_000, directory: dir, runner });
    expect(ids(4).map(id => tight.enqueue(id, payload(id), 75_000))).toEqual([true, false, false, false]);
    expect(tight.snapshot()).toMatchObject({ capMicros: 100_000, openReservedMicros: 75_000, attempted: 1 });
    const wide = new PaidBatch({ capMicros: 3_000_000, directory: dir, runner });
    const admitted = ids(40).map(id => wide.enqueue(id, payload(id), 150_000)).filter(Boolean).length;
    expect(admitted).toBe(20);
    expect(wide.snapshot().openReservedMicros).toBeLessThanOrEqual(3_000_000);
    const outcomes = await tight.dispatch();
    expect([...outcomes.keys()]).toEqual([ids(4)[0]]);
    expect(outcomes.get(ids(4)[0]!)).toMatchObject({ micros: 42_908, status: BATCH_RATE_UNCONFIRMED, batchRateMicros: 21_454 });
    expect(tight.snapshot()).toMatchObject({ settledMicros: 42_908, openReservedMicros: 0, stopped: false });
    const rows = await ledgerOf(dir);
    expect(rows.filter(row => row.event === 'reserved')).toEqual([expect.objectContaining({ micros: 75_000 })]);
    expect(rows.find(row => row.event === 'settled')).toMatchObject({ status: BATCH_RATE_UNCONFIRMED, batchRateMicros: 21_454 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('records an over-quote result truthfully and halts instead of hiding the spend', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async jsonl => ({ state: 'succeeded', jobName: 'batches/2', latencyMs: 1,
      results: jsonl.split('\n').filter(Boolean).map(line => ({ key: JSON.parse(line).key,
        response: { ...imageResponse(), usageMetadata: { ...usage, candidatesTokenCount: 4096, totalTokenCount: 5261 } } })) }));
    const batch = new PaidBatch({ capMicros: 150_000, directory: dir, runner });
    expect(batch.enqueue(ids(1)[0]!, payload(), 60_000)).toBe(true);
    const out = await batch.dispatch();
    expect(out.get(ids(1)[0]!)).toMatchObject({ status: 'over-ceiling', micros: 124_628 });
    expect(batch.snapshot()).toMatchObject({ settledMicros: 124_628, openReservedMicros: 0, stopped: true });
    expect(batch.enqueue(ids(2)[1]!, payload(), 10_000)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it.each([['failed'], ['expired'], ['cancelled'], ['aborted']] as const)('holds every reservation and stops paid work when the job %s', async state => {
  const dir = await folder();
  try {
    const runner = runnerOf(async () => ({ state, jobName: 'batches/3', latencyMs: 9 }));
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    for (const id of ids(2)) batch.enqueue(id, payload(id), 75_000);
    const out = await batch.dispatch();
    for (const id of ids(2)) expect(out.get(id)).toMatchObject({ fallback: `clean-plate-batch-${state}`, micros: 75_000, status: 'upper-bound' });
    expect(batch.snapshot()).toMatchObject({ settledMicros: 150_000, openReservedMicros: 0, stopped: true });
    expect(batch.enqueue('v2-catalogue-mask-0009', payload(), 10_000)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('records a job still running at the wait limit as pending with its reservation held', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async () => ({ state: 'timeout', jobName: 'batches/slow', latencyMs: 9 }));
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    const out = await batch.dispatch();
    expect(out.get(ids(1)[0]!)).toMatchObject({ fallback: 'clean-plate-batch-pending', micros: 75_000, jobName: 'batches/slow' });
    expect(batch.snapshot()).toMatchObject({ stopped: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('writes the job name to the ledger the moment it exists, even when the run then dies', async () => {
  const dir = await folder();
  try {
    const runner: BatchJobRunner = { run: vi.fn(async (_spec, hooks) => { await hooks?.onJob('batches/early'); throw new Error('killed'); }) };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    const out = await batch.dispatch();
    expect(out.get(ids(1)[0]!)).toMatchObject({ fallback: 'clean-plate-batch-unknown', micros: 75_000, jobName: 'batches/early' });
    const rows = await ledgerOf(dir);
    expect(rows.map(row => row.event)).toEqual(['reserved', 'job', 'pending']);
    expect(rows[1]).toMatchObject({ jobName: 'batches/early' });
    expect(batch.snapshot()).toMatchObject({ settledMicros: 75_000, stopped: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('holds the full reservation and halts when the job outcome is unknown, and never retries synchronously', async () => {
  const dir = await folder();
  try {
    const runner: BatchJobRunner = { run: vi.fn(async () => { throw new Error('socket closed'); }) };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    for (const id of ids(2)) batch.enqueue(id, payload(id), 75_000);
    const out = await batch.dispatch();
    for (const id of ids(2)) expect(out.get(id)).toMatchObject({ fallback: 'clean-plate-batch-unknown', micros: 75_000 });
    expect(batch.snapshot()).toMatchObject({ settledMicros: 150_000, openReservedMicros: 0, stopped: true });
    expect(runner.run).toHaveBeenCalledOnce();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('submits one job per model, each its own round and files, and sends nothing of a later model once a job has not succeeded', async () => {
  const dir = await folder();
  try {
    const three = (tag: string): SingleCallPayload => ({ ...payload(tag), model: 'gemini-nano-banana-3' });
    const [a, b, c] = ids(3) as [string, string, string];
    const seen: string[] = [];
    const runner: BatchJobRunner = { run: vi.fn(async (spec, hooks) => {
      seen.push(spec.model);
      const name = 'batches/' + String(seen.length);
      await hooks?.onJob(name);
      return { state: 'succeeded' as const, jobName: name, latencyMs: 5, results: okResults(await readFile(spec.jsonlPath, 'utf8')) };
    }) };
    const batch = new PaidBatch({ capMicros: 1_000_000, directory: dir, runner });
    expect([batch.enqueue(a, three(a), 115_000), batch.enqueue(b, payload(b), 132_000), batch.enqueue(c, three(c), 115_000)]).toEqual([true, true, true]);
    const outcomes = await batch.dispatch();
    expect(seen).toEqual(['gemini-nano-banana-3', 'gemini-nano-banana-2.1']);
    expect([...outcomes].map(([id, outcome]) => [id, outcome.jobName])).toEqual([[a, 'batches/1'], [c, 'batches/1'], [b, 'batches/2']]);
    expect((await readFile(join(dir, 'batch-requests.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(2);
    expect((await readFile(join(dir, 'batch-requests-2.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(1);
    const rows = await ledgerOf(dir);
    expect(rows.filter(row => row.event === 'reserved').map(row => [row.id, row.round])).toEqual([[a, 1], [c, 1], [b, 2]]);
    expect(batch.snapshot()).toMatchObject({ openReservedMicros: 0, attempted: 3, stopped: false });
    // The run record names every job, not only the last.
    expect(batch.job).toMatchObject({ jobName: 'batches/2', jobs: [{ jobName: 'batches/1', model: 'gemini-nano-banana-3', round: 1, state: 'succeeded' },
      { jobName: 'batches/2', model: 'gemini-nano-banana-2.1', round: 2, state: 'succeeded' }] });

    const failing: BatchJobRunner = { run: vi.fn(async (_spec, hooks) => {
      await hooks?.onJob('batches/late');
      return { state: 'timeout' as const, jobName: 'batches/late', latencyMs: 9 };
    }) };
    const other = await folder();
    try {
      const held = new PaidBatch({ capMicros: 1_000_000, directory: other, runner: failing });
      held.enqueue(a, three(a), 115_000);
      held.enqueue(b, payload(b), 132_000);
      const result = await held.dispatch();
      expect(failing.run).toHaveBeenCalledOnce();
      expect(result.get(a)).toMatchObject({ micros: 115_000, status: 'upper-bound', fallback: 'clean-plate-batch-pending' });
      expect(result.get(b)).toEqual({ micros: 0, status: 'not-submitted', fallback: 'clean-plate-batch-not-submitted' });
      expect(held.snapshot()).toMatchObject({ settledMicros: 115_000, openReservedMicros: 0, stopped: true });
      expect((await ledgerOf(other)).some(row => row.id === b)).toBe(false);
      expect(await pendingBatchJobs(other)).toEqual([{ jobName: 'batches/late', round: 1, items: [{ id: a, quote: 115_000 }] }]);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('makes no batch call and writes no file when nothing was queued', async () => {
  const dir = await folder();
  try {
    const runner: BatchJobRunner = { run: vi.fn() };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    expect((await batch.dispatch()).size).toBe(0);
    expect(runner.run).not.toHaveBeenCalled();
    expect(batch.snapshot()).toMatchObject({ settledMicros: 0, attempted: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('records a result that has no entry for a queued key as a held reservation, not a free pass', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async () => ({ state: 'succeeded', jobName: 'batches/4', latencyMs: 2, results: [] }));
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    const out = await batch.dispatch();
    expect(out.get(ids(1)[0]!)).toMatchObject({ fallback: 'clean-plate-batch-missing-result', micros: 75_000 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('runs a second round (the empty-reply retry) inside the same cap with its own files', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async jsonl => ({ state: 'succeeded', jobName: 'batches/r', latencyMs: 1, results: okResults(jsonl) }));
    const batch = new PaidBatch({ capMicros: 100_000, directory: dir, runner });
    expect(batch.enqueue(ids(1)[0]!, payload(), 60_000)).toBe(true);
    await batch.dispatch();
    expect(batch.enqueue(ids(1)[0]!, payload(), 60_000)).toBe(false); // 42_908 settled + 60_000 > cap
    const roomy = new PaidBatch({ capMicros: 200_000, directory: await folder(), runner });
    expect(roomy.enqueue(ids(1)[0]!, payload(), 60_000)).toBe(true);
    await roomy.dispatch();
    expect(roomy.enqueue(ids(1)[0]!, payload(), 60_000)).toBe(true);
    const second = await roomy.dispatch();
    expect(second.get(ids(1)[0]!)).toMatchObject({ status: BATCH_RATE_UNCONFIRMED });
    expect(roomy.snapshot()).toMatchObject({ settledMicros: 85_816, attempted: 2 });
    expect(vi.mocked(runner.run).mock.calls.at(-1)![0].jsonlPath).toMatch(/batch-requests-2\.jsonl$/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
const jobFetch = (calls: Call[], pollOf: (n: number) => Response | Error, results = JSON.stringify({ key: 'k1', response: imageResponse() }) + '\n') => {
  let polls = 0;
  return vi.fn(async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown }) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: typeof init.body === 'string' ? init.body : undefined });
    if (url.includes('/upload/v1beta/files')) return new Response('{}', { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/session1' } });
    if (url === 'https://upload.example/session1') return Response.json({ file: { name: 'files/in1', uri: 'u' } });
    if (url.endsWith(':batchGenerateContent')) return Response.json({ name: 'batches/job1' });
    if (url.endsWith('/batches/job1') && (init.method ?? 'GET') === 'GET') {
      const next = pollOf(polls++);
      if (next instanceof Error) throw next;
      return next;
    }
    if (url.endsWith(':cancel')) return Response.json({});
    if (url.endsWith('/files/in1') && init.method === 'DELETE') return Response.json({});
    if (url.includes('files/out1:download')) return new Response(results, { status: 200 });
    throw new Error('Unexpected URL ' + url);
  });
};
const done = () => Response.json({ name: 'batches/job1', done: true, state: 'JOB_STATE_SUCCEEDED', dest: { fileName: 'files/out1' } });
const running = (state = 'JOB_STATE_RUNNING') => Response.json({ name: 'batches/job1', metadata: { state } });
const base = { apiKey: 'test-key', model: 'gemini-nano-banana-2.1', jsonl: '{"key":"k1","request":{}}\n', displayName: 'test', pollIntervalMs: 7, maxWaitMs: 1000 };
const clock = (step = 10) => { let t = 0; return () => (t += step); };

it('uploads the JSONL, creates the job, polls to success, downloads keyed results and deletes the uploaded input', async () => {
  const calls: Call[] = [];
  const states = [() => running('JOB_STATE_PENDING'), () => running(), done];
  const fetchStub = jobFetch(calls, n => states[n]!());
  const waits: number[] = [];
  const named: string[] = [];
  const outcome = await runGeminiBatchJob({ ...base, onCreated: name => { named.push(name); } },
    { fetch: fetchStub as never, sleep: async ms => { waits.push(ms); }, now: clock() });
  expect(outcome).toMatchObject({ state: 'succeeded', jobName: 'batches/job1' });
  expect(outcome.results).toEqual([{ key: 'k1', response: imageResponse() }]);
  expect(waits).toEqual([7, 7]);
  expect(named).toEqual(['batches/job1']);
  const create = calls.find(call => call.url.endsWith(':batchGenerateContent'))!;
  expect(create.url).toContain('/v1beta/models/gemini-nano-banana-2.1:batchGenerateContent');
  expect(JSON.parse(create.body!)).toEqual({ batch: { display_name: 'test', input_config: { file_name: 'files/in1' } } });
  expect(calls.every(call => call.headers['x-goog-api-key'] === 'test-key' || call.url.startsWith('https://upload.example'))).toBe(true);
  expect(calls.some(call => call.method === 'DELETE' && call.url.endsWith('/v1beta/files/in1'))).toBe(true);
  expect(calls.findIndex(call => call.method === 'DELETE')).toBeGreaterThan(calls.findIndex(call => call.url.includes(':download')));
});

it('retries transient poll errors with backoff and gives up on a permanent one', async () => {
  const calls: Call[] = [];
  const steps = [() => new Error('network'), () => new Response('{}', { status: 503 }), done];
  const waits: number[] = [];
  const outcome = await runGeminiBatchJob(base, { fetch: jobFetch(calls, n => steps[n]!()) as never,
    sleep: async ms => { waits.push(ms); }, now: clock() });
  expect(outcome.state).toBe('succeeded');
  expect(waits).toEqual([14, 28]);
  await expect(runGeminiBatchJob(base, { fetch: jobFetch([], () => new Response('{}', { status: 404 })) as never,
    sleep: async () => {}, now: clock() })).rejects.toThrow('HTTP 404');
});

it('reports a terminal failed state without results and deletes the input', async () => {
  const calls: Call[] = [];
  const failed = await runGeminiBatchJob(base, { fetch: jobFetch(calls, () => running('JOB_STATE_FAILED')) as never, sleep: async () => {}, now: () => 0 });
  expect(failed).toMatchObject({ state: 'failed', jobName: 'batches/job1' });
  expect(failed.results).toBeUndefined();
  expect(calls.some(call => call.method === 'DELETE')).toBe(true);
});

it('reports a wait timeout WITHOUT cancelling, so the job is left running and recorded', async () => {
  const calls: Call[] = [];
  const outcome = await runGeminiBatchJob({ ...base, maxWaitMs: 50 }, { fetch: jobFetch(calls, () => running()) as never, sleep: async () => {}, now: clock(30) });
  expect(outcome).toMatchObject({ state: 'timeout', jobName: 'batches/job1' });
  expect(calls.some(call => call.url.endsWith(':cancel'))).toBe(false);
  expect(calls.some(call => call.method === 'DELETE')).toBe(false);
});

it('cancels the job and reports aborted when the run is interrupted', async () => {
  const calls: Call[] = [];
  const controller = new AbortController();
  const outcome = await runGeminiBatchJob({ ...base, signal: controller.signal }, { fetch: jobFetch(calls, () => running()) as never,
    sleep: async () => { controller.abort(); }, now: clock() });
  expect(outcome).toMatchObject({ state: 'aborted', jobName: 'batches/job1' });
  expect(calls.some(call => call.url.endsWith('batches/job1:cancel'))).toBe(true);
  expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: expect.stringMatching(/\/files\/in1$/u) as string });
});

it.each([[400, true], [503, false]])('after HTTP %i to the job request, deletes the uploaded photos: %s', async (status, deleted) => {
  const calls: Call[] = [];
  const answer = jobFetch(calls, () => running());
  const refusing = async (url: string, init: { method?: string }) => url.endsWith(':batchGenerateContent') ? new Response('{}', { status }) : answer(url, init);
  await expect(runGeminiBatchJob(base, { fetch: refusing as never, sleep: async () => {}, now: clock() })).rejects.toThrow('HTTP ' + String(status));
  expect(calls.some(call => call.method === 'DELETE')).toBe(deleted);
});

it('waits 20 minutes by default, not the 48 hour expiry', async () => {
  expect(GEMINI_BATCH_DEFAULT_WAIT_MS).toBe(20 * 60_000);
  const dir = await folder();
  try {
    const runner = runnerOf(async () => ({ state: 'timeout', jobName: 'batches/slow', latencyMs: 9 }));
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    await batch.dispatch();
    expect(vi.mocked(runner.run).mock.calls[0]![0].maxWaitMs).toBe(20 * 60_000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('records a timed-out job as a pending ledger row that pendingBatchJobs can collect', async () => {
  const dir = await folder();
  try {
    const runner: BatchJobRunner = { run: vi.fn(async (_spec, hooks) => {
      await hooks?.onJob('batches/slow');
      return { state: 'timeout', jobName: 'batches/slow', latencyMs: 9 } as BatchJobOutcome;
    }) };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    for (const id of ids(2)) batch.enqueue(id, payload(id), 75_000);
    await batch.dispatch();
    const rows = await ledgerOf(dir);
    expect(rows.filter(row => row.event === 'pending')).toHaveLength(2);
    expect(rows.some(row => row.event === 'settled')).toBe(false);
    expect(batch.snapshot()).toMatchObject({ settledMicros: 150_000, stopped: true });
    expect(await pendingBatchJobs(dir)).toEqual([{ jobName: 'batches/slow', round: 1,
      items: ids(2).map(id => ({ id, quote: 75_000 })) }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('records the raw job name when create returns 200 with a name the strict pattern rejects, then fails', async () => {
  const named: string[] = [];
  const fetchStub = jobFetch([], () => running());
  const wrapped = vi.fn(async (url: string, init: never) => url.endsWith(':batchGenerateContent')
    ? Response.json({ name: 'batches/Odd Name!' }) : (fetchStub as unknown as (u: string, i: never) => Promise<Response>)(url, init));
  await expect(runGeminiBatchJob({ ...base, onCreated: name => { named.push(name); } },
    { fetch: wrapped as never, sleep: async () => {}, now: clock() })).rejects.toThrow('not created');
  expect(named).toEqual(['batches/Odd Name!']);
});

it.each([{}, { name: 42 }, { name: '' }])('fails with an explicit error and records no ledger name when create returns 200 without a usable name (%j)', async body => {
  const named: string[] = [];
  const fetchStub = jobFetch([], () => running());
  const wrapped = vi.fn(async (url: string, init: never) => url.endsWith(':batchGenerateContent')
    ? Response.json(body) : (fetchStub as unknown as (u: string, i: never) => Promise<Response>)(url, init));
  await expect(runGeminiBatchJob({ ...base, onCreated: name => { named.push(name); } },
    { fetch: wrapped as never, sleep: async () => {}, now: clock() })).rejects.toThrow('Batch job was not created');
  expect(named).toEqual([]);
});

it('polls an existing job once without uploading or creating, and returns a timeout when it is unfinished', async () => {
  const calls: Call[] = [];
  const outcome = await runGeminiBatchJob({ ...base, jsonl: '', existingJob: 'batches/job1', maxWaitMs: 0 },
    { fetch: jobFetch(calls, () => running()) as never, sleep: async () => {}, now: clock() });
  expect(outcome).toMatchObject({ state: 'timeout', jobName: 'batches/job1' });
  expect(calls.map(call => call.method + ' ' + call.url.split('/v1beta/')[1])).toEqual(['GET batches/job1']);
  const finished = await runGeminiBatchJob({ ...base, jsonl: '', existingJob: 'batches/job1', maxWaitMs: 0 },
    { fetch: jobFetch([], () => done()) as never, sleep: async () => {}, now: clock() });
  expect(finished.state).toBe('succeeded');
});

it('writes an interrupted row with the job name when the run is aborted, so the ledger always ends settled or pending', async () => {
  const dir = await folder();
  try {
    const controller = new AbortController();
    const runner: BatchJobRunner = { run: vi.fn(async (_spec, hooks) => {
      await hooks?.onJob('batches/cut');
      controller.abort();
      return { state: 'aborted', jobName: 'batches/cut', latencyMs: 3 } as BatchJobOutcome;
    }) };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner, signal: controller.signal });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    const out = await batch.dispatch();
    expect(out.get(ids(1)[0]!)).toMatchObject({ fallback: 'clean-plate-batch-aborted', micros: 75_000, jobName: 'batches/cut' });
    expect((await ledgerOf(dir)).map(row => row.event)).toEqual(['reserved', 'job', 'interrupted']);
    expect((await ledgerOf(dir)).at(-1)).toMatchObject({ jobName: 'batches/cut' });
    expect((await pendingBatchJobs(dir))[0]).toMatchObject({ jobName: 'batches/cut' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('submits nothing and writes interrupted rows when the signal fires before the job is sent', async () => {
  const dir = await folder();
  try {
    const controller = new AbortController();
    const runner: BatchJobRunner = { run: vi.fn(async () => { throw new Error('must not run'); }) };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner, signal: controller.signal });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    controller.abort();
    const out = await batch.dispatch();
    expect(runner.run).not.toHaveBeenCalled();
    expect(out.get(ids(1)[0]!)).toMatchObject({ micros: 0, fallback: 'clean-plate-batch-aborted' });
    expect((await ledgerOf(dir)).map(row => row.event)).toEqual(['reserved', 'interrupted']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('collects a finished pending job like the normal path and leaves an unfinished one pending', async () => {
  const dir = await folder();
  try {
    const runner: BatchJobRunner = { run: vi.fn(async (_spec, hooks) => {
      await hooks?.onJob('batches/slow');
      return { state: 'timeout', jobName: 'batches/slow', latencyMs: 9 } as BatchJobOutcome;
    }) };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    for (const id of ids(2)) batch.enqueue(id, payload(id), 75_000);
    await batch.dispatch();
    const [job] = await pendingBatchJobs(dir);
    const payloadOf = async (id: string) => payload(id);
    const unfinished = await collectBatchJob({ directory: dir, job: job!, payloadOf,
      runner: runnerOf(async () => ({ state: 'timeout', jobName: 'batches/slow', latencyMs: 1 })) });
    expect(unfinished.outcomes.size).toBe(0);
    expect(await pendingBatchJobs(dir)).toHaveLength(1);
    const finished = await collectBatchJob({ directory: dir, job: job!, payloadOf, runner: {
      run: vi.fn(async spec => {
        expect(spec).toMatchObject({ existingJobName: 'batches/slow', maxWaitMs: 0 });
        return { state: 'succeeded', jobName: 'batches/slow', latencyMs: 1,
          results: [{ key: ids(2)[0]!, response: imageResponse() }] } as BatchJobOutcome;
      }) } });
    expect(finished.outcomes.get(ids(2)[0]!)).toMatchObject({ micros: 42_908, status: BATCH_RATE_UNCONFIRMED });
    // A missing result is held at its reservation, never a free pass.
    expect(finished.outcomes.get(ids(2)[1]!)).toMatchObject({ micros: 75_000, fallback: 'clean-plate-batch-missing-result' });
    expect(await pendingBatchJobs(dir)).toEqual([]);
    expect((await ledgerOf(dir)).filter(row => row.event === 'settled')).toHaveLength(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('ignores a malformed worker stdout line instead of throwing', () => {
  expect(parseWorkerLine('{not json')).toBeUndefined();
  expect(parseWorkerLine('hello')).toBeUndefined();
  expect(parseWorkerLine('{"job":"batches/a"}')).toEqual({ job: 'batches/a' });
  expect(parseWorkerLine('{"job":"batches/a","inputFile":"files/in1"}')).toEqual({ job: 'batches/a', inputFile: 'files/in1' });
  expect(parseWorkerLine('{"state":"timeout","latencyMs":1}')).toMatchObject({ state: 'timeout' });
});

it('records the uploaded file beside the job, never deletes it while running, and deletes it once after collection', async () => {
  const dir = await folder();
  const realFetch = vi.spyOn(globalThis, 'fetch');
  try {
    const calls: Call[] = [];
    let state: 'running' | 'done' = 'running';
    const standinFetch = jobFetch(calls, () => state === 'done' ? done() : running(), JSON.stringify({ key: ids(1)[0]!, response: imageResponse() }) + '\n');
    const runner: BatchJobRunner = {
      async run(spec, hooks) {
        const jsonl = spec.existingJobName ? '' : await readFile(spec.jsonlPath, 'utf8');
        return runGeminiBatchJob({
          apiKey: 'test-key', model: spec.model, jsonl, displayName: spec.displayName,
          pollIntervalMs: spec.pollIntervalMs, maxWaitMs: spec.maxWaitMs,
          ...(spec.existingJobName ? { existingJob: spec.existingJobName } : {}),
          ...(spec.existingInputFile ? { existingInputFile: spec.existingInputFile } : {}),
          onCreated: async (jobName, inputFileName) => { await hooks?.onJob(jobName, inputFileName); },
        }, { fetch: standinFetch as never, sleep: async () => {}, now: clock(30) });
      },
    };
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner, maxWaitMs: 50, pollIntervalMs: 10 });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    await batch.dispatch();
    const jobRow = (await ledgerOf(dir)).find(row => row.event === 'job');
    expect(jobRow).toMatchObject({ jobName: 'batches/job1', inputFileName: 'files/in1' });
    const pending = await pendingBatchJobs(dir);
    expect(pending).toEqual([{ jobName: 'batches/job1', inputFileName: 'files/in1', round: 1, items: [{ id: ids(1)[0]!, quote: 75_000 }] }]);

    // Unfinished collect poll: still running, zero deletes.
    const stillRunning = await collectBatchJob({ directory: dir, job: pending[0]!, runner, payloadOf: async () => payload() });
    expect(stillRunning.state).toBe('timeout');
    expect(calls.filter(call => call.method === 'DELETE')).toHaveLength(0);

    // Finished collect poll: downloads results, deletes the uploaded input once, and settles.
    state = 'done';
    const finished = await collectBatchJob({ directory: dir, job: pending[0]!, runner, payloadOf: async () => payload() });
    expect(finished.state).toBe('succeeded');
    expect(finished.outcomes.get(ids(1)[0]!)).toMatchObject({ micros: 42_908, status: BATCH_RATE_UNCONFIRMED });
    const deletes = calls.filter(call => call.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.url).toContain('/v1beta/files/in1');
    expect(calls.findIndex(call => call.method === 'DELETE')).toBeGreaterThan(calls.findIndex(call => call.url.includes(':download')));
    expect(await pendingBatchJobs(dir)).toEqual([]);

    // Also deletes once on a collected terminal failure and rejects unsafe file names.
    const failedCalls: Call[] = [];
    const failed = await runGeminiBatchJob({ ...base, jsonl: '', existingJob: 'batches/job1', existingInputFile: 'files/in1', maxWaitMs: 0 },
      { fetch: jobFetch(failedCalls, () => running('JOB_STATE_FAILED')) as never, sleep: async () => {}, now: clock() });
    expect(failed.state).toBe('failed');
    expect(failedCalls.filter(call => call.method === 'DELETE')).toHaveLength(1);
    await expect(runGeminiBatchJob({ ...base, jsonl: '', existingJob: 'batches/job1', existingInputFile: 'files/../evil', maxWaitMs: 0 },
      { fetch: jobFetch([], () => done()) as never, sleep: async () => {}, now: clock() })).rejects.toThrow('Invalid batch input file name');
    expect(realFetch).not.toHaveBeenCalled();
  } finally {
    realFetch.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps old ledger rows without an uploaded file name readable and collectable', async () => {
  const dir = await folder();
  const realFetch = vi.spyOn(globalThis, 'fetch');
  try {
    const legacyRows = [
      { event: 'reserved', id: ids(1)[0]!, micros: 75_000, round: 1, timestamp: '2026-12-01T00:00:00.000Z' },
      { event: 'job', jobName: 'batches/job1', round: 1, timestamp: '2026-12-01T00:00:01.000Z' },
      { event: 'pending', id: ids(1)[0]!, micros: 75_000, status: 'upper-bound', round: 1, jobName: 'batches/job1', timestamp: '2026-12-01T00:00:02.000Z' },
    ];
    await writeFile(join(dir, 'batch-ledger.jsonl'), legacyRows.map(row => JSON.stringify(row)).join('\n') + '\n');
    const pending = await pendingBatchJobs(dir);
    expect(pending).toEqual([{ jobName: 'batches/job1', round: 1, items: [{ id: ids(1)[0]!, quote: 75_000 }] }]);
    const calls: Call[] = [];
    const runner: BatchJobRunner = {
      async run(spec) {
        return runGeminiBatchJob({
          apiKey: 'test-key', model: spec.model, jsonl: '', displayName: spec.displayName,
          pollIntervalMs: spec.pollIntervalMs, maxWaitMs: spec.maxWaitMs,
          existingJob: spec.existingJobName, ...(spec.existingInputFile ? { existingInputFile: spec.existingInputFile } : {}),
        }, { fetch: jobFetch(calls, () => done(), JSON.stringify({ key: ids(1)[0]!, response: imageResponse() }) + '\n') as never, sleep: async () => {}, now: clock() });
      },
    };
    const collected = await collectBatchJob({ directory: dir, job: pending[0]!, runner, payloadOf: async () => payload() });
    expect(collected.state).toBe('succeeded');
    expect(calls.filter(call => call.method === 'DELETE')).toHaveLength(0);
    expect(await pendingBatchJobs(dir)).toEqual([]);
    expect(realFetch).not.toHaveBeenCalled();
  } finally {
    realFetch.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});
