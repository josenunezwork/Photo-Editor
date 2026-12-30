import { spawn } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from '@/lib/guards';
import { isAllowedEmptyImageFinishReason } from '@/lib/automation/generalImage/paidActionDisclosure';
import {
  AI_KEYS_PROFILE, buildGeminiInteractionsRequestBody, sanitizedOrchestratorEnv, type SingleCallPayload, type SingleCallReply,
} from '../engine-eval/imggenCoreFlowPilot';
import { machineSpendLogPath, spendCallKey, spendRunKey } from '../spendTotal/read';
import { recordSpend } from '../spendTotal/record';
import { geminiImageActualCost, geminiNoImageActualCost } from './imagePrices';

// Google does not confirm the 50% batch discount on job responses; reserve and settle at the full synchronous rate.
// GEMINI_BATCH_DISCOUNT is recorded for information only.
export const GEMINI_BATCH_DISCOUNT = 0.5;
// Google batch jobs expire after 48 h; a shorter window can leave a pending job that still bills.
export const GEMINI_BATCH_WINDOW_MS = 48 * 3_600_000;
export const GEMINI_BATCH_DEFAULT_WAIT_MS = 20 * 60_000;
const API = 'https://generativelanguage.googleapis.com';

type RequestPart = { text: string }
  | { inlineData: { mimeType: string; data: string }; imageMetadata?: { referenceType: 'BASE_IMAGE' | 'MASK' } };
export interface BatchGenerateContentRequest {
  readonly contents: readonly { readonly role: 'user'; readonly parts: readonly RequestPart[] }[];
  readonly generationConfig: {
    readonly responseModalities: readonly ['IMAGE'];
    readonly maxOutputTokens?: number;
    readonly imageConfig: { readonly aspectRatio?: string; readonly imageSize: '1K' | '2K'; readonly background?: 'OPAQUE' };
    readonly thinkingConfig: { readonly thinkingLevel: 'minimal' | 'medium' };
  };
}

export function buildBatchGenerateContentRequest(payload: SingleCallPayload): BatchGenerateContentRequest {
  return batchRequestFromInteractionsBody(buildGeminiInteractionsRequestBody(payload));
}

export function batchRequestFromInteractionsBody(body: string): BatchGenerateContentRequest {
  const sync = JSON.parse(body) as {
    input: { type: string; text?: string; mime_type?: string; data?: string; annotations?: { type: string; reference_type?: string }[] }[];
    generation_config: { max_output_tokens?: number; thinking_level: 'minimal' | 'medium' };
    response_format: { aspect_ratio?: string; image_size: '1K' | '2K'; background?: string };
  };
  const parts = sync.input.map((part): RequestPart => {
    if (part.type !== 'image') return { text: part.text ?? '' };
    const reference = part.annotations?.find(note => note.type === 'image_metadata')?.reference_type;
    if (reference !== undefined && reference !== 'base_image' && reference !== 'mask') throw new Error('Unknown image reference type.');
    return { inlineData: { mimeType: part.mime_type ?? 'image/png', data: part.data ?? '' },
      ...(reference ? { imageMetadata: { referenceType: reference === 'mask' ? 'MASK' as const : 'BASE_IMAGE' as const } } : {}) };
  });
  if (sync.response_format.background !== undefined && sync.response_format.background !== 'opaque') throw new Error('Unknown image background.');
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: { responseModalities: ['IMAGE'],
      ...(sync.generation_config.max_output_tokens === undefined ? {} : { maxOutputTokens: sync.generation_config.max_output_tokens }),
      imageConfig: { ...(sync.response_format.aspect_ratio === undefined ? {} : { aspectRatio: sync.response_format.aspect_ratio }),
        imageSize: sync.response_format.image_size, ...(sync.response_format.background ? { background: 'OPAQUE' as const } : {}) },
      thinkingConfig: { thinkingLevel: sync.generation_config.thinking_level } },
  };
}

export function buildBatchJsonl(entries: readonly { readonly key: string; readonly payload: SingleCallPayload }[]): string {
  const seen = new Set<string>();
  let out = '';
  for (const { key, payload } of entries) {
    if (seen.has(key)) throw new Error('Repeated batch key ' + key);
    seen.add(key);
    out += JSON.stringify({ key, request: buildBatchGenerateContentRequest(payload) }) + '\n';
  }
  return out;
}

function modalityList(details: unknown): { modality: 'text' | 'image'; tokens: number }[] | undefined {
  if (!Array.isArray(details)) return undefined;
  const out: { modality: 'text' | 'image'; tokens: number }[] = [];
  for (const entry of details) {
    if (!isRecord(entry) || typeof entry.modality !== 'string') return [{ modality: 'text', tokens: -1 }];
    const modality = entry.modality.toLowerCase();
    if (modality !== 'text' && modality !== 'image') return [{ modality: 'text', tokens: -1 }];
    out.push({ modality, tokens: typeof entry.tokenCount === 'number' ? entry.tokenCount : -1 });
  }
  return out;
}

function standardUsage(meta: unknown): Record<string, unknown> | null {
  if (!isRecord(meta)) return null;
  const input = meta.promptTokenCount, output = meta.candidatesTokenCount ?? 0, thought = meta.thoughtsTokenCount ?? 0;
  if (typeof input !== 'number' || typeof output !== 'number' || typeof thought !== 'number') return null;
  const inputBreakdown = modalityList(meta.promptTokensDetails), outputBreakdown = modalityList(meta.candidatesTokensDetails);
  return {
    total_input_tokens: input, total_output_tokens: output, total_thought_tokens: thought,
    total_tokens: input + output + thought,
    ...(inputBreakdown ? { input_tokens_by_modality: inputBreakdown } : {}),
    ...(outputBreakdown ? { output_tokens_by_modality: outputBreakdown } : {}),
  };
}

export const BATCH_RATE_UNCONFIRMED = 'estimated-batch-rate-unconfirmed';
export type BatchSettlement = { readonly micros: number; readonly status: typeof BATCH_RATE_UNCONFIRMED | 'upper-bound';
  readonly batchRateMicros?: number };

export function batchSettlement(model: string, usageMetadata: unknown, size: '1K' | '2K', reservation = 0, hasImage = true): BatchSettlement {
  const usage = standardUsage(usageMetadata);
  const standard = usage === null ? null : hasImage ? geminiImageActualCost(model, usage, size) : geminiNoImageActualCost(model, usage);
  if (!standard) return { micros: reservation, status: 'upper-bound' };
  return { micros: standard.chargedMicros, status: BATCH_RATE_UNCONFIRMED,
    batchRateMicros: Math.ceil(standard.chargedMicros * GEMINI_BATCH_DISCOUNT) };
}

function reportedNumbers(meta: unknown): Readonly<Record<string, number>> | null {
  if (!isRecord(meta)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(meta)) if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  return Object.keys(out).length ? out : null;
}

export interface BatchResultEntry { readonly key: string; readonly response?: unknown; readonly error?: unknown }
export type ParsedBatchResult = { readonly reply: SingleCallReply; readonly micros: number; readonly status: string; readonly batchRateMicros?: number };

// Only a confirmed 4xx per-request batch error is known to be unbilled; any other error holds the reservation.
function confirmedClientError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const code = error.code;
  return typeof code === 'number' && code >= 400 && code < 500;
}

export function parseBatchResponse(payload: SingleCallPayload, entry: Pick<BatchResultEntry, 'response' | 'error'>, reservation: number): ParsedBatchResult {
  if (!isRecord(entry.response)) {
    if (confirmedClientError(entry.error)) {
      return { micros: 0, status: 'no-charge-reported', reply: { ok: false, chargedMicros: 0, costStatus: 'no-charge-reported',
        reportedUsage: null, errorReason: 'gemini-batch-request-error', errorClass: 'invalid-request' } };
    }
    return { micros: reservation, status: 'upper-bound', reply: { ok: false, chargedMicros: reservation, costStatus: 'upper-bound',
      reportedUsage: null, errorReason: 'gemini-batch-request-error', errorClass: 'unknown' } };
  }
  const response = entry.response;
  const candidate = Array.isArray(response.candidates) && isRecord(response.candidates[0]) ? response.candidates[0] : undefined;
  const parts = candidate && isRecord(candidate.content) && Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
  const image = parts.find(part => isRecord(part) && part.thought !== true && isRecord(part.inlineData)
    && (part.inlineData.mimeType === 'image/jpeg' || part.inlineData.mimeType === 'image/png') && typeof part.inlineData.data === 'string');
  const reportedUsage = reportedNumbers(response.usageMetadata);
  const finishReason = candidate && typeof candidate.finishReason === 'string' ? candidate.finishReason : undefined;
  const settled = batchSettlement(payload.model, response.usageMetadata, payload.imageSize, reservation, image !== undefined);
  const costStatus = settled.status === 'upper-bound' ? 'upper-bound' as const : 'actual' as const;
  const extra = settled.batchRateMicros === undefined ? {} : { batchRateMicros: settled.batchRateMicros };
  if (image && isRecord(image) && isRecord(image.inlineData)) {
    const data = image.inlineData;
    return { micros: settled.micros, status: settled.status, ...extra, reply: { ok: true,
      mimeType: data.mimeType as 'image/jpeg' | 'image/png', imageBase64: data.data as string, chargedMicros: settled.micros,
      costStatus, reportedUsage, ...(finishReason ? { finishReason } : {}) } };
  }
  const blocked = isRecord(response.promptFeedback) && typeof response.promptFeedback.blockReason === 'string';
  const safety = blocked || (finishReason !== undefined && /SAFETY|PROHIBITED|BLOCK/u.test(finishReason));
  const empty = !safety && isAllowedEmptyImageFinishReason(finishReason);
  return { micros: settled.micros, status: settled.status, ...extra, reply: { ok: false, chargedMicros: settled.micros, costStatus,
    reportedUsage, errorReason: 'gemini-missing-image', errorClass: safety ? 'content-policy' : empty ? 'invalid-envelope' : 'missing-image',
    ...(finishReason ? { finishReason } : {}) } };
}

export type BatchJobState = 'succeeded' | 'failed' | 'expired' | 'cancelled' | 'timeout' | 'aborted';
export interface BatchJobOutcome {
  readonly state: BatchJobState;
  readonly jobName?: string;
  readonly latencyMs: number;
  readonly results?: readonly BatchResultEntry[];
}
export interface BatchJobSpec {
  readonly model: string;
  readonly jsonlPath: string;
  readonly resultsPath: string;
  readonly displayName: string;
  readonly pollIntervalMs: number;
  readonly maxWaitMs: number;
  readonly existingJobName?: string;
  readonly existingInputFile?: string;
}
export interface BatchJobHooks { onJob(jobName: string, inputFileName?: string): void | Promise<void>; readonly signal?: AbortSignal }
export interface BatchJobRunner { run(spec: BatchJobSpec, hooks?: BatchJobHooks): Promise<BatchJobOutcome> }

interface JobDeps {
  readonly fetch: (url: string, init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
}
const realDeps: JobDeps = { fetch: (url, init) => fetch(url, { ...init, body: init.body as BodyInit | undefined, redirect: 'error' }),
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), now: () => Date.now() };

const STATES: Readonly<Record<string, BatchJobState>> = Object.freeze({
  JOB_STATE_SUCCEEDED: 'succeeded', JOB_STATE_FAILED: 'failed', JOB_STATE_CANCELLED: 'cancelled', JOB_STATE_EXPIRED: 'expired',
  BATCH_STATE_SUCCEEDED: 'succeeded', BATCH_STATE_FAILED: 'failed', BATCH_STATE_CANCELLED: 'cancelled', BATCH_STATE_EXPIRED: 'expired',
});
const MAX_POLL_RETRIES = 8;
const MAX_BACKOFF_MS = 300_000;

function parseJsonl(text: string): BatchResultEntry[] {
  return text.split('\n').filter(line => line.trim()).map(line => {
    const row = JSON.parse(line) as unknown;
    if (!isRecord(row) || typeof row.key !== 'string') throw new Error('Batch result line has no key.');
    return { key: row.key, ...(row.response !== undefined ? { response: row.response } : {}),
      ...(row.error !== undefined ? { error: row.error } : {}) };
  });
}

const transientStatus = (status: number) => status === 429 || status >= 500;
const BATCH_JOB_NAME = /^batches\/[^\s/?#\\]+$/u;
const BATCH_INPUT_FILE_NAME = /^files\/[^\s/?#\\]+$/u;

function inputFilePath(name: string): string {
  if (!BATCH_INPUT_FILE_NAME.test(name)) throw new Error('Invalid batch input file name.');
  return 'files/' + encodeURIComponent(name.slice('files/'.length));
}

export async function runGeminiBatchJob(input: { apiKey: string; model: string; jsonl: string; displayName: string;
  pollIntervalMs: number; maxWaitMs: number; existingJob?: string; existingInputFile?: string;
  onCreated?: (jobName: string, inputFileName?: string) => void | Promise<void>; signal?: AbortSignal },
deps: JobDeps = realDeps): Promise<BatchJobOutcome> {
  const key = { 'x-goog-api-key': input.apiKey };
  const started = deps.now();
  let jobPath = '';
  let dropInput = async (): Promise<void> => undefined;
  if (input.existingJob !== undefined) {
    if (!BATCH_JOB_NAME.test(input.existingJob)) throw new Error('Invalid batch job name.');
    jobPath = 'batches/' + encodeURIComponent(input.existingJob.slice('batches/'.length));
    if (input.existingInputFile !== undefined) {
      const uploadedPath = inputFilePath(input.existingInputFile);
      dropInput = () => deps.fetch(`${API}/v1beta/${uploadedPath}`, { method: 'DELETE', headers: key }).then(() => undefined, () => undefined);
    }
  } else {
    const bytes = new TextEncoder().encode(input.jsonl);
    const begin = await deps.fetch(`${API}/upload/v1beta/files`, { method: 'POST', body: JSON.stringify({ file: { display_name: input.displayName } }),
      headers: { ...key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(bytes.length), 'X-Goog-Upload-Header-Content-Type': 'application/jsonl',
        'Content-Type': 'application/json' } });
    const uploadUrl = begin.headers.get('x-goog-upload-url');
    if (!begin.ok || !uploadUrl) throw new Error('Batch upload did not start: HTTP ' + String(begin.status));
    const uploaded = await deps.fetch(uploadUrl, { method: 'POST', body: bytes,
      headers: { 'Content-Length': String(bytes.length), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' } });
    const file = await uploaded.json() as unknown;
    const fileName = isRecord(file) && isRecord(file.file) && typeof file.file.name === 'string' ? file.file.name : '';
    if (!uploaded.ok || !BATCH_INPUT_FILE_NAME.test(fileName)) throw new Error('Batch upload did not finish: HTTP ' + String(uploaded.status));
    const uploadedPath = inputFilePath(fileName);
    dropInput = () => deps.fetch(`${API}/v1beta/${uploadedPath}`, { method: 'DELETE', headers: key }).then(() => undefined, () => undefined);
    const created = await deps.fetch(`${API}/v1beta/models/${input.model}:batchGenerateContent`, { method: 'POST',
      headers: { ...key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch: { display_name: input.displayName, input_config: { file_name: fileName } } }) });
    const job = await created.json() as unknown;
    const rawName = isRecord(job) && typeof job.name === 'string' ? job.name : '';
    const valid = /^batches\/[\w-]+$/u.test(rawName);
    if (created.ok && rawName && !valid) {
      await input.onCreated?.(rawName.slice(0, 200), fileName);
    }
    // Delete the uploaded input only on 4xx refusal; after a 5xx server error a job may still exist and read it.
    if (created.status >= 400 && created.status < 500) await dropInput();
    if (!created.ok || !valid) throw new Error('Batch job was not created: HTTP ' + String(created.status));
    jobPath = rawName;
    await input.onCreated?.(jobPath, fileName);
  }
  const jobName = input.existingJob ?? jobPath;
  let failures = 0;
  for (;;) {
    if (input.signal?.aborted) {
      const cancelled = await deps.fetch(`${API}/v1beta/${jobPath}:cancel`, { method: 'POST', headers: key }).catch(() => null);
      if (cancelled?.ok) await dropInput();
      return { state: 'aborted', jobName, latencyMs: deps.now() - started };
    }
    let body: unknown;
    let ok = false;
    let status = 0;
    try {
      const polled = await deps.fetch(`${API}/v1beta/${jobPath}`, { headers: key });
      status = polled.status;
      ok = polled.ok;
      body = ok ? await polled.json() as unknown : undefined;
    } catch {
      status = 599;
    }
    if (!ok) {
      if (!transientStatus(status) || ++failures > MAX_POLL_RETRIES) throw new Error('Batch poll failed: HTTP ' + String(status));
      await deps.sleep(Math.min(input.pollIntervalMs * 2 ** failures, MAX_BACKOFF_MS));
      continue;
    }
    failures = 0;
    if (!isRecord(body)) throw new Error('Batch poll returned no object.');
    const meta = isRecord(body.metadata) ? body.metadata : {};
    const rawState = typeof body.state === 'string' ? body.state : typeof meta.state === 'string' ? meta.state : '';
    const state = STATES[rawState];
    if (state === 'succeeded') {
      const response = isRecord(body.response) ? body.response : {};
      const dest = isRecord(body.dest) ? body.dest : {};
      const inline = (dest.inlinedResponses ?? response.inlinedResponses) as unknown;
      const outName = [dest.fileName, response.responsesFile].find((value): value is string => typeof value === 'string');
      let results: BatchResultEntry[];
      if (outName) {
        const download = await deps.fetch(`${API}/download/v1beta/${outName}:download?alt=media`, { headers: key });
        if (!download.ok) throw new Error('Batch results download failed: HTTP ' + String(download.status));
        results = parseJsonl(await download.text());
      } else if (Array.isArray(inline)) {
        results = inline.flatMap((row: unknown, index) => isRecord(row)
          ? [{ key: isRecord(row.metadata) && typeof row.metadata.key === 'string' ? row.metadata.key : String(index),
            ...(row.response !== undefined ? { response: row.response } : {}), ...(row.error !== undefined ? { error: row.error } : {}) }] : []);
      } else {
        throw new Error('Succeeded batch job named no result file.');
      }
      await dropInput();
      return { state, jobName, latencyMs: deps.now() - started, results };
    }
    if (state) {
      await dropInput();
      return { state, jobName, latencyMs: deps.now() - started };
    }
    if (deps.now() - started >= input.maxWaitMs) return { state: 'timeout', jobName, latencyMs: deps.now() - started };
    await deps.sleep(input.pollIntervalMs);
  }
}

type LedgerEvent = { event: 'reserved' | 'job' | 'settled' | 'pending' | 'interrupted'; id?: string; micros?: number; status?: string; jobName?: string;
  inputFileName?: string; round?: number; batchRateMicros?: number; timestamp: string };
type Queued = { readonly id: string; readonly payload: SingleCallPayload; readonly quote: number };
export type PaidBatchOutcome = { readonly reply?: SingleCallReply; readonly micros: number; readonly status: string;
  readonly batchRateMicros?: number; readonly fallback?: string; readonly jobName?: string; readonly latencyMs?: number };

export class PaidBatch {
  readonly #cap: number;
  readonly #dir: string;
  readonly #runner: BatchJobRunner;
  readonly #queue: Queued[] = [];
  readonly #poll: number;
  readonly #wait: number;
  readonly #signal: AbortSignal | undefined;
  #settled = 0;
  #open = 0;
  #attempted = 0;
  #rounds = 0;
  #stopped = false;
  #info: { jobName?: string; state?: string; latencyMs?: number } = {};
  readonly #jobs: { jobName?: string; state?: string; latencyMs?: number; model: string; round: number }[] = [];

  constructor(options: { capMicros: number; directory: string; runner: BatchJobRunner; pollIntervalMs?: number; maxWaitMs?: number;
    signal?: AbortSignal }) {
    if (!Number.isSafeInteger(options.capMicros) || options.capMicros < 1) throw new Error('Invalid batch spend cap.');
    this.#cap = options.capMicros;
    this.#dir = options.directory;
    this.#runner = options.runner;
    this.#poll = options.pollIntervalMs ?? 30_000;
    this.#wait = Math.max(options.maxWaitMs ?? GEMINI_BATCH_DEFAULT_WAIT_MS, 0);
    this.#signal = options.signal;
  }

  snapshot() {
    return { capMicros: this.#cap, settledMicros: this.#settled, openReservedMicros: this.#open, attempted: this.#attempted, stopped: this.#stopped };
  }

  get job() { return this.#jobs.length > 1 ? { ...this.#info, jobs: this.#jobs } : this.#info; }
  get stopped() { return this.#stopped; }

  enqueue(id: string, payload: SingleCallPayload, syncQuoteMicros: number): boolean {
    if (this.#stopped || payload.provider !== 'gemini' || !Number.isSafeInteger(syncQuoteMicros) || syncQuoteMicros < 1
      || this.#queue.some(item => item.id === id)
      || this.#settled + this.#open + syncQuoteMicros > this.#cap) return false;
    this.#open += syncQuoteMicros;
    this.#attempted += 1;
    this.#queue.push({ id, payload, quote: syncQuoteMicros });
    return true;
  }

  async #record(entry: Omit<LedgerEvent, 'timestamp'>) {
    await appendBatchLedger(this.#dir, entry);
  }

  async dispatch(): Promise<Map<string, PaidBatchOutcome>> {
    const out = new Map<string, PaidBatchOutcome>();
    if (!this.#queue.length) return out;
    const all = this.#queue.splice(0);
    if (this.#settled + all.reduce((sum, item) => sum + item.quote, 0) > this.#cap) throw new Error('Batch reservations exceed the run cap.');
    const models = [...new Set(all.map(item => item.payload.model))];
    for (const model of models) {
      const queue = all.filter(item => item.payload.model === model);
      if (this.#stopped) {
        for (const item of queue) {
          this.#open -= item.quote;
          out.set(item.id, { micros: 0, status: 'not-submitted', fallback: 'clean-plate-batch-not-submitted' });
        }
        continue;
      }
      await this.#dispatchModel(model, queue, out);
    }
    return out;
  }

  async #dispatchModel(model: string, queue: readonly Queued[], out: Map<string, PaidBatchOutcome>): Promise<void> {
    const round = ++this.#rounds;
    for (const item of queue) await this.#record({ event: 'reserved', id: item.id, micros: item.quote, round });
    const jsonlPath = join(this.#dir, round === 1 ? 'batch-requests.jsonl' : `batch-requests-${String(round)}.jsonl`);
    await writeFile(jsonlPath, buildBatchJsonl(queue.map(({ id, payload }) => ({ key: id, payload }))), { flag: 'wx', mode: 0o600 });
    const settle = async (item: Queued, outcome: PaidBatchOutcome, event: 'settled' | 'pending' | 'interrupted' = 'settled') => {
      this.#open -= item.quote;
      this.#settled += outcome.micros;
      if (outcome.micros > item.quote || this.#settled > this.#cap) this.#stopped = true;
      out.set(item.id, outcome);
      await this.#record({ event, id: item.id, micros: outcome.micros, status: outcome.status, round,
        ...(outcome.jobName ? { jobName: outcome.jobName } : {}),
        ...(outcome.batchRateMicros === undefined ? {} : { batchRateMicros: outcome.batchRateMicros }) });
    };
    let job: BatchJobOutcome | undefined;
    let named: string | undefined;
    if (this.#signal?.aborted) {
      this.#stopped = true;
      for (const item of queue) await settle(item, { micros: 0, status: 'not-submitted', fallback: 'clean-plate-batch-aborted' }, 'interrupted');
      return;
    }
    try {
      job = await this.#runner.run({ model, jsonlPath,
        resultsPath: join(this.#dir, round === 1 ? 'batch-results.jsonl' : `batch-results-${String(round)}.jsonl`),
        displayName: 'catalogue-clean-plates', pollIntervalMs: this.#poll, maxWaitMs: this.#wait },
      { signal: this.#signal, onJob: async (jobName, inputFileName) => {
        named = jobName;
        await this.#record({ event: 'job', jobName, ...(inputFileName ? { inputFileName } : {}), round });
      } });
    } catch {
      job = undefined;
    }
    const jobName = job?.jobName ?? named;
    this.#info = job ? { jobName, state: job.state, latencyMs: job.latencyMs } : { jobName, state: 'unknown' };
    this.#jobs.push({ ...this.#info, model, round });
    if (!job || job.state !== 'succeeded') {
      // An unsuccessful, unfinished, or unknown batch job may still bill; hold every reservation and never fall back to synchronous paid calls.
      this.#stopped = true;
      const fallback = !job ? 'clean-plate-batch-unknown' : job.state === 'timeout' ? 'clean-plate-batch-pending' : `clean-plate-batch-${job.state}`;
      const event = job?.state === 'aborted' || this.#signal?.aborted ? 'interrupted' as const
        : jobName && (!job || job.state === 'timeout') ? 'pending' as const : 'settled' as const;
      for (const item of queue) await settle(item, { micros: item.quote, status: 'upper-bound', fallback, ...(jobName ? { jobName } : {}),
        ...(job ? { latencyMs: job.latencyMs } : {}) }, event);
      return;
    }
    const byKey = new Map((job.results ?? []).map(result => [result.key, result]));
    for (const item of queue) {
      const result = byKey.get(item.id);
      if (!result) {
        await settle(item, { micros: item.quote, status: 'upper-bound', fallback: 'clean-plate-batch-missing-result', jobName });
        continue;
      }
      const parsed = parseBatchResponse(item.payload, result, item.quote);
      await settle(item, { reply: parsed.reply, micros: parsed.micros, status: parsed.micros > item.quote ? 'over-ceiling' : parsed.status,
        ...(parsed.batchRateMicros === undefined ? {} : { batchRateMicros: parsed.batchRateMicros }), jobName, latencyMs: job.latencyMs });
    }
  }
}

export async function appendBatchLedger(directory: string, entry: Omit<LedgerEvent, 'timestamp'>, spendLog: string | null = machineSpendLogPath()) {
  const at = new Date().toISOString();
  let written = false;
  try {
    await appendFile(join(directory, 'batch-ledger.jsonl'), JSON.stringify({ ...entry, timestamp: at }) + '\n', { mode: 0o600 });
    written = true;
  } finally {
    if (entry.id !== undefined && entry.event !== 'job' && (written || entry.event !== 'reserved')) {
      const run = spendRunKey(directory), micros = entry.micros ?? 0;
      await recordSpend(spendLog, { event: entry.event === 'reserved' || entry.event === 'settled' ? entry.event : entry.status === 'not-submitted' ? 'released' : 'unconfirmed',
        tool: 'clean-plate-batch', run, call: spendCallKey('clean-plate-batch', run, entry.round ?? 1, entry.id), micros, reservedMicros: micros, at });
    }
  }
}

export interface PendingBatchJob { readonly jobName: string; readonly inputFileName?: string; readonly round: number; readonly items: readonly { id: string; quote: number }[] }

async function readBatchLedger(directory: string): Promise<LedgerEvent[]> {
  const text = await readFile(join(directory, 'batch-ledger.jsonl'), 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line) as LedgerEvent]; } catch { return []; } });
}

export async function pendingBatchJobs(directory: string): Promise<PendingBatchJob[]> {
  const rows = await readBatchLedger(directory);
  const jobs = new Map<number, { jobName: string; inputFileName?: string }>();
  const reserved = new Map<number, { id: string; quote: number }[]>();
  const settled = new Set<string>();
  for (const row of rows) {
    const round = row.round ?? 1;
    if (row.event === 'job' && row.jobName) {
      jobs.set(round, { jobName: row.jobName, ...(typeof row.inputFileName === 'string' && row.inputFileName ? { inputFileName: row.inputFileName } : {}) });
    } else if (row.event === 'reserved' && row.id) reserved.set(round, [...reserved.get(round) ?? [], { id: row.id, quote: row.micros ?? 0 }]);
    else if (row.event === 'settled' && row.id) settled.add(`${String(round)}:${row.id}`);
  }
  return [...jobs].flatMap(([round, job]) => {
    const items = (reserved.get(round) ?? []).filter(item => !settled.has(`${String(round)}:${item.id}`));
    return items.length ? [{ jobName: job.jobName, ...(job.inputFileName ? { inputFileName: job.inputFileName } : {}), round, items }] : [];
  });
}

export async function batchLedgerSpend(directory: string): Promise<{ settledMicros: number; openReservedMicros: number }> {
  const rows = await readBatchLedger(directory);
  const settled = new Set<string>();
  let settledMicros = 0;
  for (const row of rows) if (row.event === 'settled' && row.id) {
    settled.add(`${String(row.round ?? 1)}:${row.id}`);
    settledMicros += row.micros ?? 0;
  }
  let open = 0;
  for (const row of rows) if (row.event === 'reserved' && row.id && !settled.has(`${String(row.round ?? 1)}:${row.id}`)) open += row.micros ?? 0;
  return { settledMicros, openReservedMicros: open };
}

export async function collectBatchJob(input: { directory: string; job: PendingBatchJob; runner: BatchJobRunner;
  payloadOf: (id: string) => Promise<SingleCallPayload | undefined> }): Promise<{ state: BatchJobState | 'unknown'; outcomes: Map<string, PaidBatchOutcome> }> {
  const outcomes = new Map<string, PaidBatchOutcome>();
  let job: BatchJobOutcome;
  try {
    job = await input.runner.run({ model: '', jsonlPath: '', displayName: 'catalogue-clean-plates-collect', pollIntervalMs: 30_000,
      maxWaitMs: 0, existingJobName: input.job.jobName,
      ...(input.job.inputFileName ? { existingInputFile: input.job.inputFileName } : {}),
      resultsPath: join(input.directory, `batch-results-collect-${String(Date.now())}-${String(input.job.round)}.jsonl`) });
  } catch {
    return { state: 'unknown', outcomes };
  }
  if (job.state === 'timeout' || job.state === 'aborted') return { state: job.state, outcomes };
  const byKey = new Map((job.results ?? []).map(result => [result.key, result]));
  for (const item of input.job.items) {
    const jobName = input.job.jobName;
    let outcome: PaidBatchOutcome;
    const result = byKey.get(item.id);
    const payload = job.state === 'succeeded' && result ? await input.payloadOf(item.id) : undefined;
    if (job.state !== 'succeeded') {
      outcome = { micros: item.quote, status: 'upper-bound', fallback: `clean-plate-batch-${job.state}`, jobName, latencyMs: job.latencyMs };
    } else if (!result || !payload) {
      outcome = { micros: item.quote, status: 'upper-bound', fallback: 'clean-plate-batch-missing-result', jobName };
    } else {
      const parsed = parseBatchResponse(payload, result, item.quote);
      outcome = { reply: parsed.reply, micros: parsed.micros, status: parsed.micros > item.quote ? 'over-ceiling' : parsed.status,
        ...(parsed.batchRateMicros === undefined ? {} : { batchRateMicros: parsed.batchRateMicros }), jobName, latencyMs: job.latencyMs };
    }
    outcomes.set(item.id, outcome);
    await appendBatchLedger(input.directory, { event: 'settled', id: item.id, micros: outcome.micros, status: outcome.status, round: input.job.round,
      jobName, ...(outcome.batchRateMicros === undefined ? {} : { batchRateMicros: outcome.batchRateMicros }) });
  }
  return { state: job.state, outcomes };
}

export function parseWorkerLine(line: string): ({ job?: string; inputFile?: string } & Partial<BatchJobOutcome>) | undefined {
  if (!line.startsWith('{')) return undefined;
  try {
    const row = JSON.parse(line) as unknown;
    return isRecord(row) ? row as { job?: string; inputFile?: string } & Partial<BatchJobOutcome> : undefined;
  } catch {
    return undefined;
  }
}

export function createAiKeysBatchRunner(): BatchJobRunner {
  return {
    run(spec, hooks) {
      const selfPath = fileURLToPath(import.meta.url);
      const child = spawn(join(homedir(), '.config', 'ai-keys', 'session-node'),
        [join(homedir(), '.config', 'ai-keys', 'session', 'cli.mjs'), 'run', '--profile', AI_KEYS_PROFILE, '--aliases', 'gemini', '--',
          'npx', '--no-install', 'vite-node', '--script', selfPath, '--internal-batch-job', '--', JSON.stringify(spec)],
        { env: sanitizedOrchestratorEnv(process.env), stdio: ['ignore', 'pipe', 'inherit'] });
      const abort = () => child.kill('SIGTERM');
      hooks?.signal?.addEventListener('abort', abort, { once: true });
      return new Promise<BatchJobOutcome>((resolve, reject) => {
        let buffered = '';
        let outcome: BatchJobOutcome | undefined;
        let pending: Promise<unknown> = Promise.resolve();
        child.stdout.on('data', (chunk: Buffer) => {
          buffered += chunk.toString('utf8');
          let newline = buffered.indexOf('\n');
          while (newline >= 0) {
            const line = buffered.slice(0, newline).trim();
            buffered = buffered.slice(newline + 1);
            newline = buffered.indexOf('\n');
            const row = parseWorkerLine(line);
            if (!row) {
              if (line) process.stderr.write(`Ignored a malformed batch worker line (${String(line.length)} characters).\n`);
              continue;
            }
            if (typeof row.job === 'string') {
              const name = row.job;
              const inputFile = typeof row.inputFile === 'string' ? row.inputFile : undefined;
              pending = pending.then(() => hooks?.onJob(name, inputFile));
              pending.catch(() => undefined);
            } else if (row.state) outcome = row as BatchJobOutcome;
          }
        });
        child.on('error', reject);
        child.on('close', code => {
          hooks?.signal?.removeEventListener('abort', abort);
          pending.then(async () => {
            if (!outcome) throw new Error('Batch worker exited ' + String(code) + ' without an outcome.');
            resolve(outcome.state === 'succeeded' ? { ...outcome, results: parseJsonl(await readFile(spec.resultsPath, 'utf8')) } : outcome);
          }).catch(reject);
        });
      });
    },
  };
}

async function internalBatchJob(spec: BatchJobSpec) {
  const apiKey = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim();
  if (!apiKey || process.env.IMGGEN_PILOT_AI_KEYS_WRAPPED !== '1') throw new Error('Batch job must run through the ai-keys wrapper.');
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort());
  const outcome = await runGeminiBatchJob({ apiKey, model: spec.model,
    jsonl: spec.existingJobName ? '' : await readFile(spec.jsonlPath, 'utf8'),
    displayName: spec.displayName, pollIntervalMs: spec.pollIntervalMs, maxWaitMs: spec.maxWaitMs, signal: controller.signal,
    ...(spec.existingJobName ? { existingJob: spec.existingJobName } : {}),
    ...(spec.existingInputFile ? { existingInputFile: spec.existingInputFile } : {}),
    onCreated: (jobName, inputFile) => {
      process.stdout.write(JSON.stringify({ job: jobName, ...(inputFile ? { inputFile } : {}) }) + '\n');
    } });
  if (outcome.results) {
    await writeFile(spec.resultsPath, outcome.results.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
  }
  const { results: _results, ...summary } = outcome;
  process.stdout.write(JSON.stringify(summary) + '\n');
}

if (!process.env.VITEST) {
  const flag = process.argv.indexOf('--internal-batch-job');
  const spec = flag >= 0 ? process.argv.slice(flag + 1).find(arg => arg.startsWith('{')) : undefined;
  if (spec) {
    internalBatchJob(JSON.parse(spec) as BatchJobSpec).catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : 'Batch job failed.'}\n`);
      process.exitCode = 2;
    });
  }
}
