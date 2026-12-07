import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { SingleCallPayload } from '../engine-eval/imggenCoreFlowPilot';
import {
  GEMINI_BATCH_DISCOUNT, PaidBatch, batchCeilingMicros, batchSettlement, buildBatchGenerateContentRequest, buildBatchJsonl,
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
  expect(request.generationConfig).toEqual({ responseModalities: ['IMAGE'],
    imageConfig: { aspectRatio: '3:2', imageSize: '1K' }, thinkingConfig: { thinkingLevel: 'minimal' } });
  expect(JSON.stringify(request)).not.toMatch(/tools|store/u);
});

it('writes one JSONL line per request keyed by case id and refuses a repeated key', () => {
  const lines = buildBatchJsonl([{ key: 'v2-catalogue-mask-0001', payload: payload('1') },
    { key: 'v2-catalogue-mask-0002', payload: payload('2') }]).split('\n');
  expect(lines).toHaveLength(3);
  expect(lines[2]).toBe('');
  expect(JSON.parse(lines[1]!)).toMatchObject({ key: 'v2-catalogue-mask-0002', request: { contents: [{ role: 'user' }] } });
  expect(() => buildBatchJsonl([{ key: 'x', payload: payload() }, { key: 'x', payload: payload() }])).toThrow('Repeated batch key');
});

it('prices a result at exactly half the standard rate from reported usage', () => {
  expect(GEMINI_BATCH_DISCOUNT).toBe(0.5);
  // standard: ceil(1165*1.5 + 1372*30) = 42_908 micros
  expect(batchSettlement('gemini-nano-banana-2.1', usage, '1K')).toEqual({ micros: 21_454, status: 'actual' });
  expect(batchCeilingMicros(150_000)).toBe(75_000);
  expect(batchCeilingMicros(33_601)).toBe(16_801);
});

it('settles at the batch ceiling when usage is missing or malformed instead of guessing', () => {
  expect(batchSettlement('gemini-nano-banana-2.1', undefined, '1K', 70_000)).toEqual({ micros: 70_000, status: 'upper-bound' });
  expect(batchSettlement('gemini-nano-banana-2.1', { promptTokenCount: -1 }, '1K', 70_000)).toEqual({ micros: 70_000, status: 'upper-bound' });
});

it('turns a batch response into the synchronous reply shape the composition path reads', () => {
  const ok = parseBatchResponse(payload(), { response: imageResponse() }, 70_000);
  expect(ok.reply).toMatchObject({ ok: true, mimeType: 'image/jpeg', imageBase64: 'T1VU', costStatus: 'actual', chargedMicros: 21_454 });
  expect(ok.micros).toBe(21_454);
  const none = parseBatchResponse(payload(), { response: { candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [] } }],
    usageMetadata: { promptTokenCount: 1165, candidatesTokenCount: 0, totalTokenCount: 1165 } } }, 70_000);
  expect(none.reply.ok).toBe(false);
  expect(none.reply.errorClass).toBe('content-policy');
  const plain = parseBatchResponse(payload(), { response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'no' }] } }] } }, 70_000);
  expect(plain.reply).toMatchObject({ ok: false, errorClass: 'missing-image', costStatus: 'upper-bound', chargedMicros: 70_000 });
  const failed = parseBatchResponse(payload(), { error: { code: 400, message: 'bad' } }, 70_000);
  expect(failed).toMatchObject({ micros: 0, status: 'no-charge-reported', reply: { ok: false } });
});

const runnerOf = (outcome: (jsonl: string) => Promise<BatchJobOutcome>): BatchJobRunner => ({ run: vi.fn(async spec => outcome(await readFile(spec.jsonlPath, 'utf8'))) });
async function folder() {
  await mkdir('.tmp', { recursive: true });
  return mkdtemp(join(process.cwd(), '.tmp', 'batch-service-'));
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `v2-catalogue-mask-${String(i).padStart(4, '0')}`);

it('reserves each image at the batch ceiling and trims a batch larger than the remaining cap', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async jsonl => ({ state: 'succeeded', jobName: 'batches/1', latencyMs: 5,
      results: jsonl.split('\n').filter(Boolean).map(line => ({ key: JSON.parse(line).key, response: imageResponse() })) }));
    const batch = new PaidBatch({ capMicros: 160_000, directory: dir, runner });
    const admitted = ids(4).map(id => batch.enqueue(id, payload(id), 75_000_000 / 1000 * 1));
    // ceiling 37_500 each: four would hold 150_000 <= 160_000, so use a quote that forces trimming below
    expect(admitted).toEqual([true, true, true, true]);
    const tight = new PaidBatch({ capMicros: 100_000, directory: dir, runner });
    const trimmed = ids(4).map(id => tight.enqueue(id, payload(id), 75_000));
    expect(trimmed).toEqual([true, true, false, false]);
    expect(tight.snapshot()).toMatchObject({ capMicros: 100_000, openReservedMicros: 75_000, attempted: 2 });
    const outcomes = await tight.dispatch();
    expect([...outcomes.keys()]).toEqual(ids(4).slice(0, 2));
    expect(runner.run).toHaveBeenCalledOnce();
    expect((await readFile((vi.mocked(runner.run).mock.calls[0]![0]).jsonlPath, 'utf8')).split('\n').filter(Boolean)).toHaveLength(2);
    expect(tight.snapshot()).toMatchObject({ settledMicros: 42_908, openReservedMicros: 0, stopped: false });
    expect(tight.snapshot().settledMicros).toBeLessThanOrEqual(100_000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('records an over-ceiling result truthfully and halts instead of hiding the spend', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async jsonl => ({ state: 'succeeded', jobName: 'batches/2', latencyMs: 1,
      results: jsonl.split('\n').filter(Boolean).map(line => ({ key: JSON.parse(line).key,
        response: { ...imageResponse(), usageMetadata: { ...usage, candidatesTokenCount: 4096, totalTokenCount: 5261 } } })) }));
    const batch = new PaidBatch({ capMicros: 50_000, directory: dir, runner });
    expect(batch.enqueue(ids(1)[0]!, payload(), 60_000)).toBe(true); // ceiling 30_000
    const out = await batch.dispatch();
    expect(out.get(ids(1)[0]!)).toMatchObject({ status: 'over-ceiling', micros: 62_314 });
    expect(batch.snapshot()).toMatchObject({ settledMicros: 62_314, openReservedMicros: 0, stopped: true });
    expect(batch.enqueue(ids(2)[1]!, payload(), 60_000)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it.each([['failed'], ['expired'], ['cancelled']] as const)('falls back to on-device results with no charge when the job %s', async state => {
  const dir = await folder();
  try {
    const runner = runnerOf(async () => ({ state, jobName: 'batches/3', latencyMs: 9 }));
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    for (const id of ids(2)) batch.enqueue(id, payload(id), 75_000);
    const out = await batch.dispatch();
    for (const id of ids(2)) expect(out.get(id)).toMatchObject({ fallback: `clean-plate-batch-${state}`, micros: 0 });
    expect(batch.snapshot()).toMatchObject({ settledMicros: 0, openReservedMicros: 0, stopped: false });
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
    for (const id of ids(2)) expect(out.get(id)).toMatchObject({ fallback: 'clean-plate-batch-unknown', micros: 37_500 });
    expect(batch.snapshot()).toMatchObject({ settledMicros: 75_000, openReservedMicros: 0, stopped: true });
    expect(runner.run).toHaveBeenCalledOnce();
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

it('records a result that has no entry for a queued key as an upper-bound hold, not a free pass', async () => {
  const dir = await folder();
  try {
    const runner = runnerOf(async () => ({ state: 'succeeded', jobName: 'batches/4', latencyMs: 2, results: [] }));
    const batch = new PaidBatch({ capMicros: 300_000, directory: dir, runner });
    batch.enqueue(ids(1)[0]!, payload(), 75_000);
    const out = await batch.dispatch();
    expect(out.get(ids(1)[0]!)).toMatchObject({ fallback: 'clean-plate-batch-missing-result', micros: 37_500 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('uploads the JSONL, creates the job, polls to success and downloads keyed results', async () => {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const states = ['JOB_STATE_PENDING', 'JOB_STATE_RUNNING', 'JOB_STATE_SUCCEEDED'];
  const resultsFile = JSON.stringify({ key: 'k1', response: imageResponse() }) + '\n';
  const fetchStub = vi.fn(async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown }) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: typeof init.body === 'string' ? init.body : undefined });
    if (url.includes('/upload/v1beta/files')) {
      return new Response('{}', { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/session1' } });
    }
    if (url === 'https://upload.example/session1') return Response.json({ file: { name: 'files/in1', uri: 'u' } });
    if (url.endsWith(':batchGenerateContent')) return Response.json({ name: 'batches/job1' });
    if (url.endsWith('/batches/job1')) {
      const state = states.shift()!;
      return Response.json(state === 'JOB_STATE_SUCCEEDED' ? { name: 'batches/job1', done: true, state, dest: { fileName: 'files/out1' } }
        : { name: 'batches/job1', metadata: { state } });
    }
    if (url.includes('files/out1:download')) return new Response(resultsFile, { status: 200 });
    throw new Error('Unexpected URL ' + url);
  });
  const waits: number[] = [];
  const outcome = await runGeminiBatchJob({ apiKey: 'test-key', model: 'gemini-nano-banana-2.1', jsonl: '{"key":"k1","request":{}}\n',
    displayName: 'test', pollIntervalMs: 7, maxWaitMs: 1000 },
  { fetch: fetchStub as never, sleep: async ms => { waits.push(ms); }, now: (() => { let t = 0; return () => (t += 10); })() });
  expect(outcome).toMatchObject({ state: 'succeeded', jobName: 'batches/job1' });
  expect(outcome.results).toEqual([{ key: 'k1', response: imageResponse() }]);
  expect(waits).toEqual([7, 7]);
  const create = calls.find(call => call.url.endsWith(':batchGenerateContent'))!;
  expect(create.url).toContain('/v1beta/models/gemini-nano-banana-2.1:batchGenerateContent');
  expect(JSON.parse(create.body!)).toEqual({ batch: { display_name: 'test', input_config: { file_name: 'files/in1' } } });
  expect(calls.every(call => call.headers['x-goog-api-key'] === 'test-key' || call.url.startsWith('https://upload.example'))).toBe(true);
});

it('reports a terminal failed state and a wait timeout without results, and cancels on timeout', async () => {
  const make = (stateOf: () => string) => vi.fn(async (url: string, init: { method?: string }) => {
    if (url.includes('/upload/v1beta/files')) return new Response('{}', { headers: { 'x-goog-upload-url': 'https://upload.example/s' } });
    if (url === 'https://upload.example/s') return Response.json({ file: { name: 'files/in2' } });
    if (url.endsWith(':batchGenerateContent')) return Response.json({ name: 'batches/job2' });
    if (url.endsWith(':cancel')) return Response.json({});
    if (url.endsWith('/batches/job2') && (init.method ?? 'GET') === 'GET') return Response.json({ name: 'batches/job2', state: stateOf() });
    throw new Error('Unexpected URL ' + url);
  });
  const base = { apiKey: 'k', model: 'm', jsonl: '{}\n', displayName: 'd', pollIntervalMs: 1, maxWaitMs: 50 };
  const failed = await runGeminiBatchJob(base, { fetch: make(() => 'JOB_STATE_FAILED') as never, sleep: async () => {}, now: () => 0 });
  expect(failed).toMatchObject({ state: 'failed', jobName: 'batches/job2' });
  expect(failed.results).toBeUndefined();
  let t = 0;
  const slow = make(() => 'JOB_STATE_RUNNING');
  const timedOut = await runGeminiBatchJob(base, { fetch: slow as never, sleep: async () => {}, now: () => (t += 30) });
  expect(timedOut).toMatchObject({ state: 'timeout', jobName: 'batches/job2' });
  expect(slow.mock.calls.some(([url]) => String(url).endsWith(':cancel'))).toBe(true);
});
