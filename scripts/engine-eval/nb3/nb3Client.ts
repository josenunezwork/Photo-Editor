/**
 * Eval-only Nano Banana 3 request runner for the nb3 probes (cutout alpha, depth/normals, hard-mask
 * graphic, direct upscale). It is NOT a product path: the product calls go through
 * scripts/generalImageWorker/geminiImageService.ts. Conventions copied from that service: v1beta
 * Interactions endpoint, `Api-Revision` header, `store: false`, `tools: []`, key only in the
 * `x-goog-api-key` header, no `max_output_tokens` (documented as unsupported for Nano Banana models).
 *
 * Usage (under the key wrapper, which supplies GEMINI_API_KEY):
 *   npx vite-node scripts/engine-eval/nb3/nb3Client.ts -- <job.json> [--concurrency 3] [--dry-run]
 * job.json = { outDir, ledger, capUsd, calls: [{ id, parts: [...], responseFormat, generationConfig?, thinkingLevel? }] }
 * A part is { text } or { image: <path>, mime?, role?: 'base_image' | 'mask' }.
 *
 * Spend: each call is priced from reported usage at the published Standard rates. Before dispatch the
 * runner refuses any call whose upper-bound quote would push the ledger total past `capUsd`.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { machineSpendLogPath, spendCallKey, spendRunKey } from '../../spendTotal/read';
import { recordSpend } from '../../spendTotal/record';

const INTERACTIONS = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';
export const NB3_MODEL = 'gemini-nano-banana-3';
const REQUEST_TIMEOUT_MS = 300_000;

/** Published Standard rates, USD per 1M tokens (same as 2.1). */
export const NB3_RATES = { input: 1.5, textOut: 7.5, imageOut: 30 } as const;
/** Upper-bound quote used only to refuse a call that could cross the cap (2K image, 4 inputs, 6k thought tokens). */
const CALL_UPPER_BOUND_USD = (4 * 1100 * NB3_RATES.input + 6000 * NB3_RATES.textOut + 2 * 1680 * NB3_RATES.imageOut) / 1e6;

export interface Nb3Part { readonly text?: string; readonly image?: string; readonly mime?: string; readonly role?: 'base_image' | 'mask' }
export interface Nb3Call {
  readonly id: string;
  readonly parts: readonly Nb3Part[];
  readonly responseFormat: Readonly<Record<string, unknown>>;
  readonly generationConfig?: Readonly<Record<string, unknown>>;
}
export interface Nb3Job { readonly outDir: string; readonly ledger: string; readonly capUsd: number; readonly calls: readonly Nb3Call[] }

export interface Nb3Usage { readonly inputTokens: number; readonly textOutTokens: number; readonly imageOutTokens: number; readonly thoughtTokens: number }

function refuseHeldOut(path: string): string {
  if (/holdout|heldout/i.test(path)) throw new Error(`refusing held-out path: ${path}`);
  return path;
}

function num(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) ? value : 0; }

/** Reads the Interactions usage block; thought tokens bill at the text-output rate. */
export function parseUsage(usage: unknown): Nb3Usage | null {
  if (!usage || typeof usage !== 'object') return null;
  const u = usage as Record<string, unknown>;
  let imageOut = 0, textOut = 0;
  const byModality = Array.isArray(u.output_tokens_by_modality) ? u.output_tokens_by_modality : [];
  for (const row of byModality) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (r.modality === 'image') imageOut += num(r.tokens); else textOut += num(r.tokens);
  }
  if (byModality.length === 0) imageOut = num(u.total_output_tokens);
  return { inputTokens: num(u.total_input_tokens), textOutTokens: textOut, imageOutTokens: imageOut, thoughtTokens: num(u.total_thought_tokens) };
}

export function usageCostUsd(usage: Nb3Usage): number {
  return (usage.inputTokens * NB3_RATES.input + (usage.textOutTokens + usage.thoughtTokens) * NB3_RATES.textOut
    + usage.imageOutTokens * NB3_RATES.imageOut) / 1e6;
}

export function ledgerTotalUsd(ledgerPath: string): number {
  if (!existsSync(ledgerPath)) return 0;
  let total = 0;
  for (const line of readFileSync(ledgerPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { total += num((JSON.parse(line) as Record<string, unknown>).costUsd); } catch { /* skip a torn line */ }
  }
  return total;
}

function mimeOf(path: string, explicit?: string): string {
  if (explicit) return explicit;
  return /\.jpe?g$/i.test(path) ? 'image/jpeg' : 'image/png';
}

async function buildInput(parts: readonly Nb3Part[]): Promise<unknown[]> {
  const input: unknown[] = [];
  for (const part of parts) {
    if (part.text !== undefined) { input.push({ type: 'text', text: part.text }); continue; }
    if (!part.image) throw new Error('part needs text or image');
    const data = (await readFile(refuseHeldOut(resolve(part.image)))).toString('base64');
    input.push({
      type: 'image', mime_type: mimeOf(part.image, part.mime), data,
      ...(part.role ? { annotations: [{ type: 'image_metadata', reference_type: part.role }] } : {}),
    });
  }
  return input;
}

interface ImageBlock { readonly mime: string; readonly data: string }

function collectImages(payload: unknown): ImageBlock[] {
  const out: ImageBlock[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    const v = value as Record<string, unknown>;
    if (v.type === 'image' && typeof v.data === 'string') { out.push({ mime: typeof v.mime_type === 'string' ? v.mime_type : 'image/png', data: v.data }); return; }
    Object.values(v).forEach(walk);
  };
  const p = payload as Record<string, unknown> | null;
  walk(p && 'steps' in p ? p.steps : p);
  return out;
}

async function runCall(job: Nb3Job, call: Nb3Call, key: string, dryRun: boolean): Promise<void> {
  const callDir = join(job.outDir, call.id);
  await mkdir(callDir, { recursive: true });
  const body = {
    model: NB3_MODEL,
    input: await buildInput(call.parts),
    store: false,
    tools: [],
    generation_config: { tool_choice: 'none', ...(call.generationConfig ?? {}) },
    response_format: { type: 'image', ...call.responseFormat },
  };
  if (dryRun) {
    const redacted = JSON.stringify(body, (k, v: unknown) => (k === 'data' && typeof v === 'string' ? `<${v.length} b64>` : v), 1);
    console.log(call.id, redacted.slice(0, 1200));
    return;
  }
  const spent = ledgerTotalUsd(job.ledger);
  if (spent + CALL_UPPER_BOUND_USD > job.capUsd) {
    console.log(`${call.id} SKIPPED: cap ${job.capUsd} would be crossed (spent ${spent.toFixed(4)})`);
    await appendFile(job.ledger, JSON.stringify({ id: call.id, outDir: job.outDir, skipped: 'cap', costUsd: 0, at: new Date().toISOString() }) + '\n');
    return;
  }
  const heldAt = Date.now(), run = spendRunKey(dirname(job.ledger)), reservedMicros = Math.ceil(CALL_UPPER_BOUND_USD * 1e6);
  const share = (event: 'reserved' | 'settled' | 'unconfirmed', micros: number, at: string) => recordSpend(machineSpendLogPath(), { event, tool: 'eval-nb3', run,
    call: spendCallKey('eval-nb3', run, call.id, heldAt), micros, reservedMicros, model: NB3_MODEL, at });
  await share('reserved', reservedMicros, new Date(heldAt).toISOString());
  const started = Date.now();
  let status = 0, text = '';
  try {
    const response = await fetch(INTERACTIONS, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': API_REVISION },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify(body),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    text = JSON.stringify({ localError: String(error) });
  }
  const seconds = (Date.now() - started) / 1000;
  let payload: unknown = null;
  try { payload = JSON.parse(text); } catch { payload = { raw: text.slice(0, 2000) }; }
  const images = status === 200 ? collectImages(payload) : [];
  const files: string[] = [];
  for (const [k, image] of images.entries()) {
    const ext = image.mime.includes('jpeg') ? 'jpg' : image.mime.includes('svg') ? 'svg' : 'png';
    const file = join(callDir, `out-${k}.${ext}`);
    await writeFile(file, Buffer.from(image.data, 'base64'));
    files.push(file);
  }
  const redacted = JSON.stringify(payload, (k, v: unknown) => (k === 'data' && typeof v === 'string' ? `<${v.length} b64>` : (k === 'signature' && typeof v === 'string' ? `<sig ${v.length}>` : v)), 1);
  await writeFile(join(callDir, 'response.json'), redacted);
  const usage = parseUsage((payload as Record<string, unknown> | null)?.usage);
  // A failure without usage is treated as unbilled (Google: blocked outputs are not charged); a 200 without usage is priced at the image bound.
  const costUsd = usage ? usageCostUsd(usage) : status === 200 ? CALL_UPPER_BOUND_USD : 0;
  const entry = {
    id: call.id, outDir: job.outDir, status, seconds, images: files.length, files, usage, costUsd,
    costBasis: usage ? 'reported-usage-standard-rates' : status === 200 ? 'upper-bound-no-usage' : 'no-usage-unbilled',
    error: status === 200 ? undefined : redacted.slice(0, 600), at: new Date().toISOString(),
  };
  // No reply at all may still have been billed: the shared record keeps the hold, though this file prices it at zero.
  try { await appendFile(job.ledger, JSON.stringify(entry) + '\n'); }
  finally { await share(status === 0 ? 'unconfirmed' : 'settled', status === 0 ? reservedMicros : Math.ceil(costUsd * 1e6), entry.at); }
  console.log(`${call.id} status=${status} ${seconds.toFixed(1)}s images=${files.length} cost=$${costUsd.toFixed(4)} total=$${ledgerTotalUsd(job.ledger).toFixed(4)}${status === 200 ? '' : ' ' + redacted.slice(0, 300).replace(/\s+/g, ' ')}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter(a => a !== '--');
  const jobPath = args.find(a => !a.startsWith('--'));
  if (!jobPath) throw new Error('usage: nb3Client.ts <job.json> [--concurrency N] [--dry-run] [--only id,id]');
  const dryRun = args.includes('--dry-run');
  const ci = args.indexOf('--concurrency');
  const concurrency = ci >= 0 ? Math.max(1, Number(args[ci + 1]) || 1) : 3;
  const oi = args.indexOf('--only');
  const only = oi >= 0 ? new Set((args[oi + 1] ?? '').split(',')) : null;
  const job = JSON.parse(await readFile(refuseHeldOut(resolve(jobPath)), 'utf8')) as Nb3Job;
  await mkdir(job.outDir, { recursive: true });
  await mkdir(dirname(job.ledger), { recursive: true });
  const key = process.env.GEMINI_API_KEY ?? '';
  if (!dryRun && !key) throw new Error('GEMINI_API_KEY missing: run under the key wrapper');
  const calls = job.calls.filter(c => !only || only.has(c.id)).filter(c => dryRun || !existsSync(join(job.outDir, c.id, 'response.json')));
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < calls.length) {
      const call = calls[next++]!;
      await runCall(job, call, key, dryRun);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, calls.length) }, worker));
  console.log(`done: ${calls.length} calls, ledger total $${ledgerTotalUsd(job.ledger).toFixed(4)}`);
}

main().catch((error: unknown) => { console.error(String(error)); process.exitCode = 1; });
