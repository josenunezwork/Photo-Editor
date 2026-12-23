/**
 * Live comparison of the removal request's old and new wording on the same saved pictures. Both arms send the saved
 * request's own JPEG and settings; only the text differs.
 *
 *   npx vite-node scripts/engine-eval/nb3/nameObjectCompare.ts -- <cases.json> --out <dir>          (prints, sends nothing)
 *   <key wrapper> -- npx vite-node scripts/engine-eval/nb3/nameObjectCompare.ts -- <cases.json> --out <dir> --pay
 *
 * cases.json = [{ ...SavedRemovalCall, group: 'failing' | 'control', dir }] where `dir` is the saved call's folder.
 * Spending: each call's full price bound is held before it is sent and a call is refused when settled cost, holds in
 * flight and its own bound would pass COMPARE_CAP_USD. No option raises that. A call whose cost is not reported keeps its
 * whole hold. The ledger in --out carries over, so a rerun continues the same budget and skips finished calls.
 */
import { createHash } from 'node:crypto';
import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { geminiEditInput, geminiMaskBox, geminiMaskFreeBrief, geminiRegionalCoreBox, geminiRegionalPromptBytes } from '../../generalImageWorker/geminiEditInput';
import { focusWindowFrameCutSides } from '../../generalImageWorker/geminiFrameMapping';
import { geminiRegionalLowCostBound, geminiTotalsOnlyCost } from '../../generalImageWorker/imagePrices';
import { machineSpendLogPath, spendCallKey, spendRunKey } from '../../spendTotal/read';
import { recordSpend } from '../../spendTotal/record';
import { currentBrief, type SavedRemovalCall } from './nameObjectRequests';

export const COMPARE_CAP_USD = 3;
export const COMPARE_REPEATS = 3;
const MODEL = 'gemini-nano-banana-3';
/** The product's bound is a fair quote, not a ceiling, because this model takes no output limit; a 2K-sized reply is. */
const MIN_HOLD_USD = 0.15;
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'] as const;

export interface CompareCase extends SavedRemovalCall { readonly group: 'failing' | 'control'; readonly dir: string }
export interface CompareCall {
  readonly id: string; readonly code: string; readonly caseId: string; readonly group: CompareCase['group'];
  readonly arm: 'old' | 'new'; readonly repeat: number; readonly goal: string; readonly text: string; readonly body: string; readonly holdUsd: number;
}

function openPath(path: string): string {
  if (/holdout|heldout/iu.test(path)) throw new Error('Held-out material is never read here.');
  return path;
}

function aspectRatio(width: number, height: number): string {
  const off = (ratio: string) => { const [w, h] = ratio.split(':').map(Number); return Math.abs(Math.log(width * h! / (height * w!))); };
  const best = [...RATIOS].sort((a, b) => off(a) - off(b))[0]!;
  if (off(best) > 0.03) throw new Error(`No supported ratio for ${width}x${height}.`);
  return best;
}

/** The two texts as the worker would deliver them at the carrier's size, with the same place and frame edges. */
export function armTexts(call: SavedRemovalCall, carrier: Readonly<{ width: number; height: number }>, place: Parameters<typeof geminiMaskFreeBrief>[1],
  frame: Readonly<{ width: number; height: number }>, frameEdges: ReturnType<typeof focusWindowFrameCutSides>): Readonly<{ old: string; new: string }> {
  const current = paidPatchPrompt(currentBrief(call), { kind: 'remove', ...carrier, frameEdges });
  const edge = / Leave anything cut off by .+$/u.exec(current)?.[0] ?? '';
  const sent = call.sent.replace(/ Leave anything cut off by .+$/u, '').replace(/\d+x\d+ px/u, `${carrier.width}x${carrier.height} px`) + edge;
  const deliver = (text: string) => {
    const brief = geminiMaskFreeBrief(text, place, frame.width, frame.height);
    if (brief === null) throw new Error(`${call.id}: the request cannot travel without its mask picture.`);
    return brief;
  };
  return { old: deliver(sent), new: deliver(current) };
}

interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** The crop's part of a saved full-photo RGBA plane. */
function crop(plane: Readonly<{ width: number; data: Uint8Array | Uint8ClampedArray }>, box: Box): Uint8Array {
  const out = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y += 1) {
    const from = ((box.y + y) * plane.width + box.x) * 4;
    out.set(plane.data.subarray(from, from + box.width * 4), y * box.width * 4);
  }
  return out;
}

async function buildCase(item: CompareCase): Promise<{ texts: Readonly<{ old: string; new: string }>; width: number; height: number; image: string }> {
  const at = (name: string) => openPath(join(resolve(item.dir), name));
  const bytes = await readFile(at('input-0.jpeg'));
  const { width, height } = jpeg.decode(bytes, { useTArray: true });
  const mask = await decodeRgba8Png(await readFile(at('replay-mask.png')));
  const { focus } = JSON.parse(await readFile(at('checks-0.json'), 'utf8')) as { focus: Box };
  const planes = existsSync(at('replay-soft-zone.png')) ? await decodeRgba8Png(await readFile(at('replay-soft-zone.png'))) : null;
  const core = planes && crop(planes, focus).filter((_, index) => index % 4 === 0);
  const place = (core && geminiRegionalCoreBox(Uint8Array.from(core, value => value > 127 ? 255 : 0), focus.width, focus.height))
    ?? geminiMaskBox(crop(mask, focus), focus.width, focus.height);
  if (!place) throw new Error(`${item.id}: the saved mask is empty.`);
  const edges = focusWindowFrameCutSides(Uint8Array.from(mask.data), mask.width, mask.height, focus);
  return { texts: armTexts(item, { width, height }, place, focus, edges), width, height, image: bytes.toString('base64') };
}

/** Old and new alternate, and which goes first swaps each time, so a drift in the service falls on both alike. */
export async function planCompare(cases: readonly CompareCase[], repeats = COMPARE_REPEATS): Promise<CompareCall[]> {
  const built = await Promise.all(cases.map(buildCase));
  const calls: CompareCall[] = [];
  for (let repeat = 0; repeat < repeats; repeat += 1) cases.forEach((item, index) => {
    const { texts, width, height, image } = built[index]!;
    for (const arm of (repeat + index) % 2 === 0 ? ['old', 'new'] as const : ['new', 'old'] as const) {
      const text = texts[arm], id = `${index}-${arm}-${repeat}`;
      const input = geminiEditInput({ width, height, focused: true, sourcePngBase64: image, sourceMimeType: 'image/jpeg', maskPngBase64: null, prompt: text, patchKind: 'remove', regionalDefault: true });
      const bound = geminiRegionalLowCostBound(MODEL, width, height, geminiRegionalPromptBytes(width, height, text), 'minimal', 0);
      if (bound === null) throw new Error('No reviewed price bound for this request.');
      calls.push({ id, code: createHash('sha256').update(`nameobject:${item.id}:${id}`).digest('hex').slice(0, 8), caseId: item.id, group: item.group, arm, repeat, goal: item.goal, text, holdUsd: Math.max(MIN_HOLD_USD, bound / 1e6),
        body: JSON.stringify({ model: MODEL, input, store: false, tools: [], generation_config: { thinking_level: 'minimal', tool_choice: 'none' },
          response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: aspectRatio(width, height), image_size: '1K' } }) });
    }
  });
  return calls;
}

interface LedgerRow { readonly id: string; readonly costUsd: number; readonly status: number; readonly images: number }
const readLedger = (path: string): LedgerRow[] => existsSync(path)
  ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as LedgerRow) : [];

function imagesOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(imagesOf);
  if (!value || typeof value !== 'object') return [];
  const row = value as Record<string, unknown>;
  return row.type === 'image' && typeof row.data === 'string' ? [row.data] : Object.values(row).flatMap(imagesOf);
}

export async function runCompare(calls: readonly CompareCall[], options: Readonly<{ out: string; key: string; fetcher?: typeof fetch; concurrency?: number }>): Promise<{ spentUsd: number; sent: number; refused: number }> {
  const { out, key, fetcher = fetch, concurrency = 2 } = options;
  const ledger = join(out, 'ledger.jsonl');
  await mkdir(join(out, 'raw'), { recursive: true });
  await mkdir(join(out, 'blind'), { recursive: true });
  const done = readLedger(ledger);
  let committed = done.reduce((sum, row) => sum + row.costUsd, 0), sent = 0, refused = 0;
  const queue = calls.filter(call => !done.some(row => row.id === call.id));
  const worker = async () => {
    for (let call = queue.shift(); call; call = queue.shift()) {
      // Checked and held in one step with nothing awaited between, so parallel calls cannot both take the last of it.
      if (committed + call.holdUsd > COMPARE_CAP_USD) { refused += 1; continue; }
      committed += call.holdUsd;
      sent += 1;
      let status = 0, payload: unknown = null, costUsd = call.holdUsd, note = '';
      const { id, holdUsd } = call, started = Date.now(), run = spendRunKey(out);
      const share = (event: 'reserved' | 'settled' | 'unconfirmed', usd: number, at: string) => recordSpend(machineSpendLogPath(), { event, tool: 'eval-compare', run,
        call: spendCallKey('eval-compare', run, id, started), micros: Math.ceil(usd * 1e6), reservedMicros: Math.ceil(holdUsd * 1e6), model: MODEL, at });
      await share('reserved', holdUsd, new Date(started).toISOString());
      try {
        const response = await fetcher(ENDPOINT, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(300_000), body: call.body,
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' } });
        status = response.status;
        payload = await response.json();
        const billed = geminiTotalsOnlyCost(MODEL, (payload as Record<string, unknown> | null)?.usage);
        if (billed && status === 200) costUsd = billed.chargedMicros / 1e6;
      } catch (error) { note = error instanceof Error ? error.name : 'failed'; }
      committed += costUsd - call.holdUsd;
      const finishedAt = new Date().toISOString();
      await share(status === 0 ? 'unconfirmed' : 'settled', costUsd, finishedAt);
      const images = status === 200 ? imagesOf(payload) : [];
      for (const [index, data] of images.entries()) {
        const bytes = Buffer.from(data, 'base64');
        await writeFile(join(out, 'raw', `${call.id}-${index}.jpg`), bytes);
        if (index === 0) await writeFile(join(out, 'blind', `${call.code}.jpg`), bytes);
      }
      await writeFile(join(out, 'raw', `${call.id}.json`), JSON.stringify(payload, (name, value: unknown) => name === 'data' || name === 'signature' ? '<left out>' : value, 1) ?? 'null');
      await appendFile(ledger, `${JSON.stringify({ id: call.id, code: call.code, caseId: call.caseId, arm: call.arm, status, images: images.length, costUsd, heldUsd: call.holdUsd, note, at: finishedAt })}\n`);
      console.log(`${call.id} status ${status}, ${images.length} image(s), total $${committed.toFixed(3)}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { spentUsd: committed, sent, refused };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  const at = args.indexOf('--out');
  if (!args[0] || at < 0 || !args[at + 1]) throw new Error('usage: nameObjectCompare.ts <cases.json> --out <dir> [--pay]');
  const out = resolve(openPath(args[at + 1]!));
  const cases = JSON.parse(await readFile(openPath(resolve(args[0])), 'utf8')) as CompareCase[];
  const calls = await planCompare(cases);
  const hold = calls.reduce((sum, call) => sum + call.holdUsd, 0);
  if (!args.includes('--pay')) {
    for (const call of calls.filter(item => item.repeat === 0)) console.log(`${call.group} ${call.caseId} [${call.arm}]\n  ${call.text}`);
    console.log(`Dry run: ${calls.length} calls, held at most $${hold.toFixed(2)} in all, stop at $${COMPARE_CAP_USD}. Nothing was sent.`);
    return;
  }
  const key = process.env.GEMINI_API_KEY ?? '';
  if (!key) throw new Error('No Gemini key in the environment; run this under the key wrapper.');
  await mkdir(join(out, 'blind'), { recursive: true });
  for (const [index, item] of cases.entries()) await copyFile(openPath(join(resolve(item.dir), 'input-0.jpeg')), join(out, 'blind', `case-${index}-before.jpg`));
  // The judges get codes and the person's request; which wording made a picture is only in key.json.
  await writeFile(join(out, 'blind', 'index.json'), JSON.stringify([...calls].sort((a, b) => a.code.localeCompare(b.code)).map(call => ({ code: call.code, before: `case-${call.id.split('-')[0]}-before.jpg`, request: call.goal })), null, 1));
  await writeFile(join(out, 'key.json'), JSON.stringify(calls.map(({ code, id, caseId, group, arm, repeat, text }) => ({ code, id, caseId, group, arm, repeat, text })), null, 1));
  const result = await runCompare(calls, { out, key });
  console.log(`Sent ${result.sent}, refused at the stop ${result.refused}, spent $${result.spentUsd.toFixed(3)} of $${COMPARE_CAP_USD}.`);
}

if (!process.env.VITEST) main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
