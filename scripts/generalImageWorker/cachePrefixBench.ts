/**
 * Offline prompt-cache prefix bench (no network, no paid calls).
 *
 * Rebuilds the OpenAI Responses body of every saved planner/critic turn of a lean-runner run from the
 * controller's saved worker request (controllers/<task>/model-request-N.json) and measures the identical
 * prefix that consecutive calls of the same task and role share, in the order OpenAI caches it:
 * text.format schema, then instructions, then the input parts. `--saved` measures the bodies the runner
 * actually sent (backend/<task>/model-N-request.json) instead, as the ground truth for the old layout.
 *
 *   npx vite-node -c vite.config.ts scripts/generalImageWorker/cachePrefixBench.ts -- <run dir> [--saved] [--json out.json]
 *
 * Token estimates: text is chars/4; a high-detail image is 85 + 170 x 512-px tiles after the provider's
 * 2048/768 downscale. OpenAI caches the longest identical prefix in 128-token blocks after the first 1024.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import * as contractModule from './modelContract';
import { bindGeneralImagePythonToolContext, type GeneralImageQualifiedPythonTools } from './pythonToolContext';

type Segment = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'image'; readonly url: string; readonly tokens: number };
interface Turn { readonly call: number; readonly role: string; readonly route: string; readonly segments: readonly Segment[]; readonly fidelity: boolean | null; readonly approximated?: boolean }

const args = process.argv.slice(2).filter(arg => arg !== '--');
const runDir = args.find(arg => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--json');
const saved = args.includes('--saved');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : undefined;
if (!runDir || !existsSync(path.join(runDir, 'controllers'))) throw new Error('usage: cachePrefixBench.ts <lean run dir> [--saved] [--json out.json]');

function imageTokens(dataUrl: string, detail?: 'low' | 'high'): number {
  if (detail === 'low') return 85;
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bytes = Buffer.from(base64.slice(0, 64), 'base64');
  let width = 512, height = 512;
  if (bytes.subarray(1, 4).toString('latin1') === 'PNG') { width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20); }
  let scale = Math.min(1, 2048 / Math.max(width, height));
  let w = width * scale, h = height * scale;
  scale = Math.min(1, 768 / Math.min(w, h)); w *= scale; h *= scale;
  return 85 + 170 * Math.ceil(w / 512) * Math.ceil(h / 512);
}
const textTokens = (text: string) => text.length / 4;
const segmentTokens = (segment: Segment) => segment.kind === 'text' ? textTokens(segment.text) : segment.tokens;
const segmentBytes = (segment: Segment) => segment.kind === 'text' ? segment.text.length : segment.url.length;

/** Provider-neutral parts in send order; the new contract exports its own builder, the old one is metadata then previews. */
type Part = { readonly text: string } | { readonly image: string; readonly detail?: 'low' | 'high' };
function contractParts(contract: ReturnType<typeof contractModule.prepareGeneralImageModelContract>): readonly Part[] {
  const builder = (contractModule as Record<string, unknown>).generalImageModelInputParts as ((value: typeof contract) => readonly Part[]) | undefined;
  if (builder) return builder(contract);
  return [{ text: contract.metadata }, ...contract.previews.flatMap(preview => [{ text: preview.metadata }, { image: preview.dataUrl }])];
}

function bodySegments(schema: unknown, instructions: string, parts: readonly Part[]): Segment[] {
  return [
    { kind: 'text', text: JSON.stringify({ type: 'json_schema', name: 'general_image_proposal', strict: true, schema }) },
    { kind: 'text', text: instructions },
    ...parts.map((part): Segment => 'text' in part ? { kind: 'text', text: part.text } : { kind: 'image', url: part.image, tokens: imageTokens(part.image, part.detail) }),
  ];
}

/** The runner records each call's bound Python tool context in its model-dispatch event; the saved request JSON cannot carry the in-memory binding. */
function dispatchedPythonTools(taskDir: string): ReadonlyMap<number, GeneralImageQualifiedPythonTools> {
  const file = path.join(taskDir, 'events.jsonl');
  if (!existsSync(file)) return new Map();
  return new Map(readFileSync(file, 'utf8').split('\n').flatMap(line => {
    if (!line.trim()) return [];
    const event = JSON.parse(line) as { kind?: string; call?: number; pythonTools?: GeneralImageQualifiedPythonTools | null };
    return event.kind === 'model-dispatch' && typeof event.call === 'number' && event.pythonTools ? [[event.call, event.pythonTools] as const] : [];
  }));
}

/**
 * Rebuilds one call at this checkout. A critic turn with a working-parent preview needs the worker's in-memory continuation
 * binding (pixels and digests), which no saved file reproduces; such a turn is approximated without the parent preview.
 */
function rebuilt(taskDir: string, backendDir: string, call: number, tools: GeneralImageQualifiedPythonTools | undefined): Turn | { readonly call: number; readonly skipped: string } {
  const raw = JSON.parse(readFileSync(path.join(taskDir, `model-request-${call}.json`), 'utf8')) as Record<string, unknown>;
  const parse = (value: Record<string, unknown>) => {
    const request = (parseGeneralImageModelRequest(value) ?? structuredClone(value)) as GeneralImageModelRequest;
    if (tools) bindGeneralImagePythonToolContext(request, tools, () => true);
    return request;
  };
  let request = parse(raw), contract, approximated = false;
  try { contract = contractModule.prepareGeneralImageModelContract(request); } catch (error) {
    const previews = Array.isArray(raw.previews) ? raw.previews as { assetId?: string }[] : [];
    if (raw.role !== 'critic' || !previews.some(preview => preview.assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID)) return { call, skipped: (error as Error).message || 'prepare threw' };
    request = parse({ ...raw, previews: previews.filter(preview => preview.assetId !== GENERAL_IMAGE_CONTINUATION_PARENT_ID) });
    try { contract = contractModule.prepareGeneralImageModelContract(request); approximated = true; } catch (retry) { return { call, skipped: (retry as Error).message || 'prepare threw' }; }
  }
  const backendFile = path.join(backendDir, `model-${call}-request.json`);
  const sent = existsSync(backendFile) ? JSON.parse(readFileSync(backendFile, 'utf8')) as { input: { content: { type: string; image_url?: string }[] }[] } : null;
  // Pairing check: the rebuilt call carries exactly the preview images the runner sent for that call number.
  const sentImages = sent?.input[0]?.content.filter(part => part.type === 'input_image').map(part => part.image_url).join('|');
  const fidelity = sent && !approximated ? sentImages === contract.previews.map(preview => preview.dataUrl).join('|') : null;
  return { call, role: request.role, route: request.routing.route, segments: bodySegments(contract.schema, contract.instructions, contractParts(contract)), fidelity, approximated };
}

function sentTurn(backendDir: string, call: number): Turn {
  const body = JSON.parse(readFileSync(path.join(backendDir, `model-${call}-request.json`), 'utf8')) as { instructions: string; text: { format: { schema: unknown } }; input: { content: { type: string; text?: string; image_url?: string }[] }[]; prompt_cache_key?: string };
  const parts = body.input[0]!.content.map((part): Part => part.type === 'input_image' ? { image: part.image_url! } : { text: part.text! });
  const [, role = '?', route = '?'] = /^gi-(planner|critic)-(.+)-[0-9a-f]{16}$/.exec(body.prompt_cache_key ?? '') ?? [];
  return { call, role, route, segments: bodySegments(body.text.format.schema, body.instructions, parts), fidelity: null };
}

/** Shared prefix of two bodies, segment by segment, as bytes and estimated tokens. */
function shared(left: readonly Segment[], right: readonly Segment[]): { bytes: number; tokens: number } {
  let bytes = 0, tokens = 0;
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const a = left[index]!, b = right[index]!;
    if (a.kind !== b.kind) break;
    if (a.kind === 'image' && b.kind === 'image') { if (a.url !== b.url) break; bytes += a.url.length; tokens += a.tokens; continue; }
    const at = (a as { text: string }).text, bt = (b as { text: string }).text;
    if (at === bt) { bytes += at.length; tokens += textTokens(at); continue; }
    let n = 0; while (n < at.length && n < bt.length && at.charCodeAt(n) === bt.charCodeAt(n)) n += 1;
    bytes += n; tokens += textTokens(at.slice(0, n));
    break;
  }
  return { bytes, tokens };
}
const cacheable = (tokens: number) => tokens < 1024 ? 0 : 1024 + Math.floor((tokens - 1024) / 128) * 128;
const total = (segments: readonly Segment[]) => ({ bytes: segments.reduce((sum, segment) => sum + segmentBytes(segment), 0), tokens: segments.reduce((sum, segment) => sum + segmentTokens(segment), 0) });
/** Where the first difference falls: segment index and kind, for the divergence report. */
function divergence(left: readonly Segment[], right: readonly Segment[]): string {
  const names = (index: number) => index === 0 ? 'schema' : index === 1 ? 'instructions' : `input[${index - 2}]`;
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const a = left[index]!, b = right[index]!;
    if (a.kind !== b.kind || (a.kind === 'image' ? a.url !== (b as { url: string }).url : a.text !== (b as { text: string }).text)) return names(index);
  }
  return left.length === right.length ? 'identical' : 'length';
}

const report: Record<string, unknown>[] = [];
interface Stats { pairs: number; byteFraction: number; tokenFraction: number; cacheableFraction: number; tokens: number; cachedTokens: number; calls: number; pastSourcePreview: number; divergences: Map<string, number> }
/** Grouped by role (the measurement asked for) and by role/route, which is the prompt_cache_key's own grouping. */
const groups = new Map<string, Stats>();
const statsFor = (key: string) => { const stats = groups.get(key) ?? { pairs: 0, byteFraction: 0, tokenFraction: 0, cacheableFraction: 0, tokens: 0, cachedTokens: 0, calls: 0, pastSourcePreview: 0, divergences: new Map() }; groups.set(key, stats); return stats; };
/** Identical leading segments: schema, instructions, stable metadata, then the first preview's metadata and image make five. */
function identicalSegments(left: readonly Segment[], right: readonly Segment[]): number {
  let index = 0;
  for (; index < Math.min(left.length, right.length); index += 1) {
    const a = left[index]!, b = right[index]!;
    if (a.kind !== b.kind || (a.kind === 'image' ? a.url !== (b as { url: string }).url : a.text !== (b as { text: string }).text)) break;
  }
  return index;
}
let fidelityChecked = 0, fidelityMatched = 0, skippedCalls = 0, approximatedCalls = 0;
const controllers = path.join(runDir, 'controllers'), backend = path.join(runDir, 'backend');
for (const task of readdirSync(controllers).sort()) {
  const taskDir = path.join(controllers, task), backendDir = path.join(backend, task);
  if (!existsSync(path.join(taskDir, 'model-request-1.json'))) continue;
  const calls = readdirSync(taskDir).flatMap(name => /^model-request-(\d+)\.json$/.exec(name)?.[1] ?? []).map(Number).sort((a, b) => a - b);
  const turns: Turn[] = [], tools = dispatchedPythonTools(taskDir);
  for (const call of calls) {
    if (saved) { if (existsSync(path.join(backendDir, `model-${call}-request.json`))) turns.push(sentTurn(backendDir, call)); continue; }
    const turn = rebuilt(taskDir, backendDir, call, tools.get(call));
    if ('skipped' in turn) { skippedCalls += 1; report.push({ task, call, skipped: turn.skipped }); continue; }
    if (turn.approximated) approximatedCalls += 1;
    if (turn.fidelity !== null) { fidelityChecked += 1; if (turn.fidelity) fidelityMatched += 1; }
    turns.push(turn);
  }
  for (const [index, turn] of turns.entries()) {
    const size = total(turn.segments);
    for (const [key, same] of [[turn.role, (other: Turn) => other.role === turn.role], [`${turn.role}/${turn.route}`, (other: Turn) => other.role === turn.role && other.route === turn.route]] as const) {
      const stats = statsFor(key);
      stats.calls += 1; stats.tokens += size.tokens;
      // Best case the provider keeps every earlier prefix of this group.
      const earlier = turns.slice(0, index).filter(same);
      stats.cachedTokens += Math.max(0, ...earlier.map(other => cacheable(shared(other.segments, turn.segments).tokens)));
      const previous = earlier.at(-1);
      if (!previous) continue;
      const prefix = shared(previous.segments, turn.segments);
      stats.pairs += 1; stats.byteFraction += prefix.bytes / size.bytes; stats.tokenFraction += prefix.tokens / size.tokens; stats.cacheableFraction += cacheable(prefix.tokens) / size.tokens;
      if (identicalSegments(previous.segments, turn.segments) >= 5) stats.pastSourcePreview += 1;
      const where = divergence(previous.segments, turn.segments);
      stats.divergences.set(where, (stats.divergences.get(where) ?? 0) + 1);
      if (key === turn.role) report.push({ task, call: turn.call, role: turn.role, route: turn.route, previousCall: previous.call, sharedBytes: prefix.bytes, bytes: size.bytes, sharedTokens: Math.round(prefix.tokens), tokens: Math.round(size.tokens), divergesAt: where });
    }
  }
}

const summary = Object.fromEntries([...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, stats]) => [key, {
  calls: stats.calls, pairs: stats.pairs,
  meanSharedByteFraction: +(stats.byteFraction / Math.max(1, stats.pairs)).toFixed(4),
  meanSharedTokenFraction: +(stats.tokenFraction / Math.max(1, stats.pairs)).toFixed(4),
  meanCacheableTokenFraction: +(stats.cacheableFraction / Math.max(1, stats.pairs)).toFixed(4),
  pairsSharingPastSourcePreview: stats.pastSourcePreview,
  estimatedTokens: Math.round(stats.tokens), estimatedCachedTokensBestCase: Math.round(stats.cachedTokens),
  bestCaseCachedFraction: +(stats.cachedTokens / Math.max(1, stats.tokens)).toFixed(4),
  divergesAt: Object.fromEntries([...stats.divergences].sort((a, b) => b[1] - a[1])),
}]));
const result = { runDir, mode: saved ? 'saved-bodies' : (contractModule as Record<string, unknown>).generalImageModelInputParts ? 'rebuilt-new-layout' : 'rebuilt-old-layout', skippedCalls, approximatedCalls, previewPairing: saved ? null : { checked: fidelityChecked, matchedSavedBody: fidelityMatched }, summary };
console.log(JSON.stringify(result, null, 2));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ ...result, turns: report }, null, 2));
