import { execFile } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isRecord } from '@/lib/guards';
import { detectPaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import {
  AI_KEYS_PROFILE, sanitizedOrchestratorEnv, type SingleCallPayload, type SingleCallReply,
} from '../engine-eval/imggenCoreFlowPilot';
import { geminiEditInput, geminiThinkingLevelForPatchKind } from './geminiEditInput';
import { geminiImageActualCost, geminiNoImageActualCost } from './imagePrices';

/**
 * Gemini Batch API (batchGenerateContent) for opt-in catalogue clean plates. Requests are collected per run, submitted as
 * one job, polled, and settled from reported usage at the batch rate. The batch endpoint speaks generateContent, not
 * Interactions, so this file builds that request shape from the same payload and edit input the synchronous path uses.
 * Shapes read from https://aistudio.google.com/docs/batch-api on 2026-12-06.
 */
export const GEMINI_BATCH_DISCOUNT = 0.5;
const API = 'https://generativelanguage.googleapis.com';

export function batchCeilingMicros(syncQuoteMicros: number): number {
  return Math.ceil(syncQuoteMicros * GEMINI_BATCH_DISCOUNT);
}

type RequestPart = { text: string } | { inlineData: { mimeType: string; data: string } };
export interface BatchGenerateContentRequest {
  readonly contents: readonly { readonly role: 'user'; readonly parts: readonly RequestPart[] }[];
  readonly generationConfig: {
    readonly responseModalities: readonly ['IMAGE'];
    readonly imageConfig: { readonly aspectRatio: string; readonly imageSize: '1K' | '2K' };
    readonly thinkingConfig: { readonly thinkingLevel: 'minimal' | 'medium' };
  };
}

export function buildBatchGenerateContentRequest(payload: SingleCallPayload): BatchGenerateContentRequest {
  const patchKind = payload.patchKind ?? detectPaidPatchKind(payload.prompt);
  const ref = payload.samePhotoReference;
  const parts = geminiEditInput({
    width: payload.carrierWidth, height: payload.carrierHeight, focused: true,
    sourcePngBase64: payload.sourcePngBase64, maskPngBase64: payload.maskPngBase64,
    ...(ref ? { context: [{ type: 'text', text: 'Same-photo reference crop (read-only context).' },
      { type: 'image', mime_type: 'image/png', data: ref.pngBase64 }] } : {}),
    prompt: payload.prompt, patchKind, regionalDefault: true,
  }).map((part): RequestPart => part.type === 'image'
    ? { inlineData: { mimeType: part.mime_type ?? 'image/png', data: part.data ?? '' } } : { text: part.text ?? '' });
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: payload.ratio, imageSize: payload.imageSize },
      thinkingConfig: { thinkingLevel: geminiThinkingLevelForPatchKind(patchKind, true) } },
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

/** Maps generateContent usageMetadata onto the Interactions usage shape the shared price functions validate. */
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

export type BatchSettlement = { readonly micros: number; readonly status: 'actual' | 'upper-bound' };

/** Half the standard cost of the reported usage; unreadable usage is held at the ceiling, never guessed low. */
export function batchSettlement(model: string, usageMetadata: unknown, size: '1K' | '2K', ceiling = 0, hasImage = true): BatchSettlement {
  const usage = standardUsage(usageMetadata);
  const standard = usage === null ? null : hasImage ? geminiImageActualCost(model, usage, size) : geminiNoImageActualCost(model, usage);
  if (!standard) return { micros: ceiling, status: 'upper-bound' };
  return { micros: Math.ceil(standard.chargedMicros * GEMINI_BATCH_DISCOUNT), status: 'actual' };
}

function reportedNumbers(meta: unknown): Readonly<Record<string, number>> | null {
  if (!isRecord(meta)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(meta)) if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  return Object.keys(out).length ? out : null;
}

export interface BatchResultEntry { readonly key: string; readonly response?: unknown; readonly error?: unknown }
export type ParsedBatchResult = { readonly reply: SingleCallReply; readonly micros: number; readonly status: string };

/** Turns one batch result into the reply shape the synchronous clean-plate composition path reads. */
export function parseBatchResponse(payload: SingleCallPayload, entry: Pick<BatchResultEntry, 'response' | 'error'>, ceiling: number): ParsedBatchResult {
  if (!isRecord(entry.response)) {
    return { micros: 0, status: 'no-charge-reported', reply: { ok: false, chargedMicros: 0, costStatus: 'no-charge-reported',
      reportedUsage: null, errorReason: 'gemini-batch-request-error', errorClass: 'invalid-request' } };
  }
  const response = entry.response;
  const candidate = Array.isArray(response.candidates) && isRecord(response.candidates[0]) ? response.candidates[0] : undefined;
  const parts = candidate && isRecord(candidate.content) && Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
  const image = parts.find(part => isRecord(part) && part.thought !== true && isRecord(part.inlineData)
    && (part.inlineData.mimeType === 'image/jpeg' || part.inlineData.mimeType === 'image/png') && typeof part.inlineData.data === 'string');
  const reportedUsage = reportedNumbers(response.usageMetadata);
  const finishReason = candidate && typeof candidate.finishReason === 'string' ? candidate.finishReason : undefined;
  const settled = batchSettlement(payload.model, response.usageMetadata, payload.imageSize, ceiling, image !== undefined);
  if (image && isRecord(image) && isRecord(image.inlineData)) {
    const data = image.inlineData;
    return { micros: settled.micros, status: settled.status, reply: { ok: true, mimeType: data.mimeType as 'image/jpeg' | 'image/png',
      imageBase64: data.data as string, chargedMicros: settled.micros, costStatus: settled.status, reportedUsage,
      ...(finishReason ? { finishReason } : {}) } };
  }
  const blocked = isRecord(response.promptFeedback) && typeof response.promptFeedback.blockReason === 'string';
  const safety = blocked || (finishReason !== undefined && /SAFETY|PROHIBITED|BLOCK/u.test(finishReason));
  return { micros: settled.micros, status: settled.status, reply: { ok: false, chargedMicros: settled.micros, costStatus: settled.status,
    reportedUsage, errorReason: 'gemini-missing-image', errorClass: safety ? 'content-policy' : 'missing-image',
    ...(finishReason ? { finishReason } : {}) } };
}

// ── Job transport ──────────────────────────────────────────────────────────────
export type BatchJobState = 'succeeded' | 'failed' | 'expired' | 'cancelled' | 'timeout';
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
}
export interface BatchJobRunner { run(spec: BatchJobSpec): Promise<BatchJobOutcome> }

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

function parseJsonl(text: string): BatchResultEntry[] {
  return text.split('\n').filter(line => line.trim()).map(line => {
    const row = JSON.parse(line) as unknown;
    if (!isRecord(row) || typeof row.key !== 'string') throw new Error('Batch result line has no key.');
    return { key: row.key, ...(row.response !== undefined ? { response: row.response } : {}),
      ...(row.error !== undefined ? { error: row.error } : {}) };
  });
}

/** Never throws for a provider-reported state; a thrown error means the outcome is unknown (the job may exist and bill). */
export async function runGeminiBatchJob(input: { apiKey: string; model: string; jsonl: string; displayName: string;
  pollIntervalMs: number; maxWaitMs: number }, deps: JobDeps = realDeps): Promise<BatchJobOutcome> {
  const key = { 'x-goog-api-key': input.apiKey };
  const started = deps.now();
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
  if (!uploaded.ok || !fileName) throw new Error('Batch upload did not finish: HTTP ' + String(uploaded.status));
  const created = await deps.fetch(`${API}/v1beta/models/${input.model}:batchGenerateContent`, { method: 'POST',
    headers: { ...key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ batch: { display_name: input.displayName, input_config: { file_name: fileName } } }) });
  const job = await created.json() as unknown;
  const jobName = isRecord(job) && typeof job.name === 'string' && /^batches\/[\w-]+$/u.test(job.name) ? job.name : '';
  if (!created.ok || !jobName) throw new Error('Batch job was not created: HTTP ' + String(created.status));
  for (;;) {
    const polled = await deps.fetch(`${API}/v1beta/${jobName}`, { headers: key });
    const body = await polled.json() as unknown;
    if (!polled.ok || !isRecord(body)) throw new Error('Batch poll failed: HTTP ' + String(polled.status));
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
      return { state, jobName, latencyMs: deps.now() - started, results };
    }
    if (state) return { state, jobName, latencyMs: deps.now() - started };
    if (deps.now() - started >= input.maxWaitMs) {
      await deps.fetch(`${API}/v1beta/${jobName}:cancel`, { method: 'POST', headers: key }).catch(() => undefined);
      return { state: 'timeout', jobName, latencyMs: deps.now() - started };
    }
    await deps.sleep(input.pollIntervalMs);
  }
}

// ── Reservation and settlement ─────────────────────────────────────────────────
type LedgerEvent = { event: 'reserved' | 'settled'; id: string; micros: number; status?: string; timestamp: string };
type Queued = { readonly id: string; readonly payload: SingleCallPayload; readonly ceiling: number };
export type PaidBatchOutcome = { readonly reply?: SingleCallReply; readonly micros: number; readonly status: string;
  readonly fallback?: string; readonly jobName?: string; readonly latencyMs?: number };

/**
 * One run's batch. Every queued image holds the batch per-image ceiling inside the run cap, so a batch larger than the
 * remaining cap is trimmed at enqueue. A job that does not succeed never falls back to synchronous paid calls: the
 * caller keeps the on-device result. Unknown outcomes hold the full reservation and halt.
 */
export class PaidBatch {
  readonly #cap: number;
  readonly #dir: string;
  readonly #runner: BatchJobRunner;
  readonly #queue: Queued[] = [];
  readonly #poll: number;
  readonly #wait: number;
  #model: string | undefined;
  #settled = 0;
  #open = 0;
  #attempted = 0;
  #stopped = false;
  #info: { jobName?: string; state?: string; latencyMs?: number } = {};

  constructor(options: { capMicros: number; directory: string; runner: BatchJobRunner; pollIntervalMs?: number; maxWaitMs?: number }) {
    if (!Number.isSafeInteger(options.capMicros) || options.capMicros < 1) throw new Error('Invalid batch spend cap.');
    this.#cap = options.capMicros;
    this.#dir = options.directory;
    this.#runner = options.runner;
    this.#poll = options.pollIntervalMs ?? 30_000;
    this.#wait = options.maxWaitMs ?? 6 * 3_600_000;
  }

  snapshot() {
    return { capMicros: this.#cap, settledMicros: this.#settled, openReservedMicros: this.#open, attempted: this.#attempted, stopped: this.#stopped };
  }

  get job() { return this.#info; }

  enqueue(id: string, payload: SingleCallPayload, syncQuoteMicros: number): boolean {
    const ceiling = batchCeilingMicros(syncQuoteMicros);
    if (this.#stopped || payload.provider !== 'gemini' || !Number.isSafeInteger(ceiling) || ceiling < 1
      || (this.#model !== undefined && this.#model !== payload.model) || this.#queue.some(item => item.id === id)
      || this.#settled + this.#open + ceiling > this.#cap) return false;
    this.#model ??= payload.model;
    this.#open += ceiling;
    this.#attempted += 1;
    this.#queue.push({ id, payload, ceiling });
    return true;
  }

  async #record(event: LedgerEvent['event'], id: string, micros: number, status?: string) {
    const entry: LedgerEvent = { event, id, micros, ...(status ? { status } : {}), timestamp: new Date().toISOString() };
    await appendFile(join(this.#dir, 'batch-ledger.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
  }

  async dispatch(): Promise<Map<string, PaidBatchOutcome>> {
    const out = new Map<string, PaidBatchOutcome>();
    if (!this.#queue.length) return out;
    for (const item of this.#queue) await this.#record('reserved', item.id, item.ceiling);
    const jsonlPath = join(this.#dir, 'batch-requests.jsonl');
    await writeFile(jsonlPath, buildBatchJsonl(this.#queue.map(({ id, payload }) => ({ key: id, payload }))), { flag: 'wx', mode: 0o600 });
    const settle = async (item: Queued, outcome: PaidBatchOutcome) => {
      this.#open -= item.ceiling;
      this.#settled += outcome.micros;
      if (outcome.micros > item.ceiling || this.#settled > this.#cap) this.#stopped = true;
      out.set(item.id, outcome);
      await this.#record('settled', item.id, outcome.micros, outcome.status);
    };
    let job: BatchJobOutcome | undefined;
    try {
      job = await this.#runner.run({ model: this.#model!, jsonlPath, resultsPath: join(this.#dir, 'batch-results.jsonl'),
        displayName: 'catalogue-clean-plates', pollIntervalMs: this.#poll, maxWaitMs: this.#wait });
    } catch {
      job = undefined;
    }
    this.#info = job ? { jobName: job.jobName, state: job.state, latencyMs: job.latencyMs } : { state: 'unknown' };
    const queue = this.#queue.splice(0);
    if (!job || job.state === 'timeout') {
      // The job may exist and bill. Hold every reservation in full and stop; never fall back to synchronous calls.
      this.#stopped = true;
      for (const item of queue) await settle(item, { micros: item.ceiling, status: 'upper-bound',
        fallback: job ? 'clean-plate-batch-timeout' : 'clean-plate-batch-unknown', ...(job ? { jobName: job.jobName } : {}) });
      return out;
    }
    if (job.state !== 'succeeded') {
      for (const item of queue) await settle(item, { micros: 0, status: 'no-charge-reported',
        fallback: `clean-plate-batch-${job.state}`, jobName: job.jobName, latencyMs: job.latencyMs });
      return out;
    }
    const byKey = new Map((job.results ?? []).map(result => [result.key, result]));
    for (const item of queue) {
      const result = byKey.get(item.id);
      if (!result) {
        await settle(item, { micros: item.ceiling, status: 'upper-bound', fallback: 'clean-plate-batch-missing-result', jobName: job.jobName });
        continue;
      }
      const parsed = parseBatchResponse(item.payload, result, item.ceiling);
      await settle(item, { reply: parsed.reply, micros: parsed.micros,
        status: parsed.micros > item.ceiling ? 'over-ceiling' : parsed.status, jobName: job.jobName, latencyMs: job.latencyMs });
    }
    return out;
  }
}

// ── Key-wrapped runner (the key lives only in the child) ───────────────────────
const execute = promisify(execFile);

export function createAiKeysBatchRunner(): BatchJobRunner {
  return {
    async run(spec) {
      const selfPath = fileURLToPath(import.meta.url);
      const { stdout } = await execute(join(homedir(), '.config', 'ai-keys', 'session-node'),
        [join(homedir(), '.config', 'ai-keys', 'session', 'cli.mjs'), 'run', '--profile', AI_KEYS_PROFILE, '--aliases', 'gemini', '--',
          'npx', '--no-install', 'vite-node', '--script', selfPath, '--internal-batch-job', '--', JSON.stringify(spec)],
        { env: sanitizedOrchestratorEnv(process.env), maxBuffer: 8 * 1024 * 1024 });
      const outcome = JSON.parse(stdout.trim().split('\n').at(-1)!) as BatchJobOutcome;
      return outcome.state === 'succeeded'
        ? { ...outcome, results: parseJsonl(await readFile(spec.resultsPath, 'utf8')) } : outcome;
    },
  };
}

async function internalBatchJob(spec: BatchJobSpec) {
  const apiKey = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim();
  if (!apiKey || process.env.IMGGEN_PILOT_AI_KEYS_WRAPPED !== '1') throw new Error('Batch job must run through the ai-keys wrapper.');
  const outcome = await runGeminiBatchJob({ apiKey, model: spec.model, jsonl: await readFile(spec.jsonlPath, 'utf8'),
    displayName: spec.displayName, pollIntervalMs: spec.pollIntervalMs, maxWaitMs: spec.maxWaitMs });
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
