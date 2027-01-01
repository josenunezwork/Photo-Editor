/**
 * The engine's side of Ask's photo tools (docs/adr/2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md): the page asks, the engine alone holds the sign-in, the
 * key and the money. A question to Claude ends with the page's connection. A picture question goes on without the page:
 * `chainPaint.ts` keeps its reply on disk, and the page comes back for it under its key.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { PART_SHAPES } from '@/lib/automation/askChain/part';
import { inOrder } from '@/lib/automation/askChain/inOrder';
import { ASKED_FOR, CHANGES_EDGE, MOST_DESK_PICTURES, MOST_DESK_WORDS, NoAnswer, PAGE_WORTH_KEEPING, type PaintAsk, type Pixels } from '@/lib/automation/askChain/types';
import { GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS } from '@/lib/automation/generalImage/approvedReferences';
import { asksAtOnce } from '@/lib/automation/askSet/sideBySide';
import { paintKey, unpackedHole } from '@/lib/automation/generalImage/chainClient';
import type { GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { usedUpWords } from '@/lib/automation/askWay/usedUp';
import { isExactDataRecord } from '@/lib/automation/guards';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createAnsweredModelGuard, isAnsweredAsModel } from './answeredModel';
import { agyPainter } from './chainAgy';
import { chainPainter, type SendPicture } from './chainPaint';
import { PlannerExecutableChangedError, PlannerExecutableProfileError, recheckClaudeExecutable, verifyClaudeExecutable, type ClaudeCliExecutableProfile, type VerifiedClaudeExecutable } from './claudeCliProcess';
import { diagnoseClaudeFailureStream } from './claudeCliProtocol';
import { planBackAt } from './claudePlanLimit';
import { codexCliEnvironment } from './codexCliProcess';
import { ensureDurableJournalDirectory } from './durableJournalDirectory';
import { boundedErrorBodyAllowNonOk, GEMINI_GENERATION_BLOCK_CODES, MAX_CATALOG_BYTES, MAX_RESPONSE_BYTES } from './chainReply';
import type { AgyImageService } from './agyImageService';
import type { GeminiInteractions } from './geminiImageService';
import { IMAGE_PROVIDER_COOLDOWN_MS } from './imageProviderFallback';
import { readGeminiJpegGeometry } from './geminiJpegGeometry';
import { IMAGE_ESCALATION_RECIPIENTS } from './imageEscalationReceipt';
import { geminiDirectPictureCostBound, geminiImageActualCost, geminiImagePublishedPrice, geminiNoImageActualCost, geminiTotalsOnlyCost } from './imagePrices';
import type { ImageReservationLedger } from './imageReservationLedger';
import { DEFAULT_IMAGE_FAILURE_MESSAGE, ImageServiceFailure, imageFailureForStatus } from './imageServiceFailure';
import type { GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import { attachAdapterSettlementEvidence, type AdapterSettlementEvidence, type PaidImageCallOutcome, type PaidImageCallRunner } from './paidImageCall';
import { CLAUDE_ALONE } from '../../desktop/src/claudeAlone';
import { spawnTied } from '../../desktop/src/spawnTied';

/** What this engine was started with. `google`: the one door to Google, or why there is none. */
export interface ChainMeans {
  readonly claude: { readonly path: string; readonly profile?: ClaudeCliExecutableProfile } | null;
  readonly google: GeminiInteractions | 'no key' | 'off';
  /** The person's own Antigravity, where it is chosen for pictures. `isAgyFirst`: before Google's key, where both are. */
  readonly agy?: Pick<AgyImageService, 'draw' | 'status'>;
  readonly isAgyFirst?: boolean;
  readonly maxCostMicros: number;
}
export interface ChainHost {
  readonly means: ChainMeans | undefined;
  /** Paid pictures are kept beside the spending record, in the engine's own data folder. An engine without one paints nothing. */
  readonly ledgerPath: string | undefined;
  readonly ledger: () => ImageReservationLedger;
  readonly calls: PaidImageCallRunner;
  /** A place among the image calls that run at once; the answer gives it back. */
  readonly slot: (signal: AbortSignal) => Promise<() => void>;
}
export interface ChainExchange {
  readonly signal: AbortSignal;
  readonly read: (maximum: number) => Promise<unknown>;
  readonly setDeadline: (deadline: number) => void;
  /** False once the page is gone or the time is over. */
  readonly live: () => boolean;
  readonly send: (status: number, body: unknown) => void;
}
interface Reply { readonly status: number; readonly body: Readonly<Record<string, unknown>> }
interface Job { /** What is to stay is no part of the key: the paid reply is the same, how it is laid over is not. */ readonly question: PaintAsk; done: Reply | null; /** The page has had the answer, with its cost. */ isTold: boolean; /** Nothing left, so the same question may be sent. */ isUnsent: boolean }

const MODELS: Readonly<Record<string, string>> = { small: 'claude-haiku-5-5', large: 'claude-sonnet-5-6', /** Only the desk, which works in many steps. */ lead: 'claude-opus-5-6' };
const PAINTER = 'gemini-nano-banana-3';
const MOST_PICTURES = 12, MOST_EDGE = 1000, MOST_PART_EDGE = 2048, LARGE_PART_EDGE = 1100, MOST_PAGE = 120_000, MOST_WORDS = 60_000, MOST_PAINT_WORDS = 8000, MOST_BODY = 40 * 1024 * 1024;
const ASK_MS = 240_000, REPLY_MS = 240_000, CHECK_MS = 30_000, MOST_ASKS = asksAtOnce(totalmem()), MOST_PAINTS = 4, MOST_KEPT = 6, MOST_SAID = 4 * 1024 * 1024;
/** After a refused sign-in or a used-up plan `can` says no for so long; a question that is answered ends it at once. */
const TROUBLE_MS = 60_000;
/** Whose way to the image model: the engine's key for Google, or the person's own Antigravity. */
type Painter = 'gemini' | 'agy';
const NEVER_STOPS = new AbortController().signal;
const NO_ROOM = 'The spending limit of the engine leaves no room for this picture.';
const NO_AGY = 'Pictures through Antigravity are switched off in this engine.';
const NOT_TWICE = 'It counts as paid, and only a new attempt is sent.';

const refused = (status: number, say: string, more: object = {}): Reply => ({ status, body: { say, ...more } });
const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= most;
/** `isRefusal`: it is not about what was asked, so other words do not help. */
const unsent = (say: string, usd = 0, isRefusal = true): Error => Object.assign(new Error(say), { notSent: true, usd, isRefusal });

/**
 * From what the engine was started with. `door`: the way to Google, opened by the launcher, which has the key; null without
 * one. `agy`: the person's Antigravity, made by the launcher (launcherAgy.ts). An engine whose planner and critic are other tools has no
 * approved `claude`.
 */
export function chainMeans(
  configuration: GeneralImageLauncherBackendConfiguration,
  door: GeminiInteractions | null,
  agy: AgyImageService | null = null,
): ChainMeans {
  const { criticExecutable, criticExecutableProfile, criticProvider, imageCost, imageProvider, imageProviders, plannerExecutable, plannerExecutableProfile, plannerProvider } = configuration;
  const [path, approved] = plannerProvider === 'claude-cli' ? [plannerExecutable, plannerExecutableProfile] : criticProvider === 'claude-cli' ? [criticExecutable, criticExecutableProfile] : [];
  const order = imageProviders ?? [imageProvider], isOn = imageCost !== null && order.includes('gemini');
  return {
    claude: path === undefined ? null : { path, ...(approved ? { profile: { version: 'approved at launch', bytes: approved.bytes, sha256: approved.sha256 } } : {}) },
    google: isOn ? door ?? 'no key' : 'off',
    ...(agy ? { agy, isAgyFirst: !isOn || order.indexOf('agy') < order.indexOf('gemini') } : {}),
    maxCostMicros: imageCost ?? 0,
  };
}

// ── A question to Claude ──
interface Question { readonly isDesk: boolean; /** The desk plans several steps ahead; every other question is one look. */ readonly effort: 'low' | 'medium'; readonly model: string; readonly page: string; readonly words: string; readonly jpegs: readonly string[] }
/** The question, or what is wrong with it. */
function questionIn(value: unknown): Question | string {
  if (!isExactDataRecord(value) || !Array.isArray(value.pictures)) return 'This is no question.';
  const { for: what, model, page, pictures, words } = value;
  if (typeof model !== 'string' || !Object.hasOwn(MODELS, model)) return 'Only the small and the large model can be asked.';
  if (model === 'lead' && what !== 'desk') return 'Only the small and the large model can be asked.';
  if (typeof what !== 'string' || !(ASKED_FOR as readonly string[]).includes(what) || !isText(page, MOST_PAGE) || !isText(words, what === 'desk' ? MOST_DESK_WORDS : MOST_WORDS)) return 'This is no question.';
  const most = what === 'desk' ? MOST_DESK_PICTURES : MOST_PICTURES;
  if (pictures.length > most) return `At most ${most.toString()} pictures go with a question.`;
  const jpegs: string[] = [], edge = what === 'changes' || what === 'desk' ? CHANGES_EDGE : MOST_EDGE;
  for (const one of pictures as unknown[]) {
    const bytes = isRecord(one) && typeof one.jpeg === 'string' ? Buffer.from(one.jpeg, 'base64') : null, size = bytes && readGeminiJpegGeometry(bytes);
    if (!bytes || !size) return 'A picture cannot be read.';
    if (Math.max(size.width, size.height) > edge) return `A picture of ${size.width.toString()}x${size.height.toString()} is too large: at most ${edge.toString()} on the long edge.`;
    jpegs.push(bytes.toString('base64'));
  }
  return { isDesk: what === 'desk', effort: what === 'desk' ? 'medium' : 'low', model: MODELS[model]!, page, words, jpegs };
}

function endGroup(pid: number | undefined, how: NodeJS.Signals): void { if (pid !== undefined) try { process.kill(-pid, how); } catch { /* It is gone. */ } }

/**
 * What was read is kept for the next question up to the last piece. By itself the command puts a piece of its own there, with the folder and
 * the day, and then the next question of the same talk is read anew from its first word to its last: CLAUDE_ALONE leaves that piece out. Steps
 * follow within seconds, so five minutes are enough: an hour costs three fifths more.
 */
const KEPT_WHOLE = { FORCE_PROMPT_CACHING_5M: '1' };
/** What the command wrote and how it ended. Its whole group ends with the signal: it starts helpers of its own. */
async function commandSays(command: VerifiedClaudeExecutable, args: readonly string[], given: string, isKept: boolean, signal: AbortSignal): Promise<{ readonly code: number | null; readonly out: Buffer }> {
  const desk = await mkdtemp(join(await realpath(tmpdir()), 'gia-chain-'));
  try {
    await recheckClaudeExecutable(command, signal, performance.now() + CHECK_MS);
    return await new Promise((resolve, reject) => {
      // Only listed variables: no key of the engine reaches the command.
      const env = { ...codexCliEnvironment(process.env, command.requestedPath), CLAUDE_CODE_MAX_RETRIES: '2', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '16000', DISABLE_AUTOUPDATER: '1', ...CLAUDE_ALONE, ...(isKept ? KEPT_WHOLE : { DISABLE_PROMPT_CACHING: '1' }) };
      if (process.env.CLAUDE_CONFIG_DIR) Object.assign(env, { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR });
      const child = spawnTied(command.path, args, { cwd: desk, env, stdio: ['pipe', 'pipe', 'ignore'] }), pieces: Buffer[] = [];
      let size = 0, late: ReturnType<typeof setTimeout> | undefined;
      const stop = (): void => { endGroup(child.pid, 'SIGTERM'); late ??= setTimeout(() => { endGroup(child.pid, 'SIGKILL'); }, 2000); };
      const over = (): void => { clearTimeout(late); signal.removeEventListener('abort', stop); };
      child.stdout.on('data', (piece: Buffer) => { size += piece.length; if (size > MOST_SAID) stop(); else pieces.push(piece); });
      child.once('error', (error) => { over(); reject(error); });
      child.once('close', (code) => { over(); endGroup(child.pid, 'SIGKILL'); resolve({ code: size > MOST_SAID ? null : code, out: Buffer.concat(pieces) }); });
      child.stdin.on('error', () => undefined).end(given);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
    });
  } finally { await rm(desk, { recursive: true, force: true }); }
}

/** It came to the most letters of one answer before its end. */
const wasCut = (out: Buffer): boolean => /"stop_reason":\s*"max_tokens"/u.test(out.toString('utf8'));
/** Whole or not at all: every line is read, the last one is the one result, and the model came to its end. */
function answerIn(out: Buffer): { readonly text: string; readonly usd: number } | null {
  let lines: unknown[];
  try { lines = out.toString('utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as unknown); } catch { return null; }
  const results = lines.filter((line) => isRecord(line) && line.type === 'result'), last = lines.at(-1);
  if (results.length !== 1 || !isRecord(last) || last !== results[0] || last.is_error === true || last.stop_reason === 'max_tokens' || typeof last.result !== 'string' || !last.result.trim()) return null;
  const usd = last.total_cost_usd;
  return { text: last.result, usd: typeof usd === 'number' && Number.isFinite(usd) && usd >= 0 ? usd : 0 };
}

// ── A question to the image model ──
/** The question, or what is wrong with it. Its size is read before it is unpacked. */
/** Other photos that go with a whole one, and how large they may be: the model only has to see what is meant. */
const MOST_BESIDE = GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount, MOST_BESIDE_EDGE = 1000, /** What reading one more of them costs at most, in millionths of a dollar. */ BESIDE_MICROS = 3100;
/** Its size is read before it is opened. */
async function pictureFrom(png: string, most: number): Promise<Pixels | string> {
  const bytes = Buffer.from(png, 'base64');
  if (bytes.length < 33 || bytes.toString('latin1', 12, 16) !== 'IHDR') return 'The part cannot be read.';
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (width < 1 || height < 1 || Math.max(width, height) > most) return `A part of ${width.toString()}x${height.toString()} is too large: at most ${most.toString()} on the long edge.`;
  try { return { width, height, data: new Uint8ClampedArray((await decodePngPixels(bytes)).data) }; } catch { return 'The part cannot be read.'; }
}
async function paintIn(value: unknown): Promise<PaintAsk | string> {
  if (!isExactDataRecord(value)) return 'This is no picture question.';
  const { asDrawn = false, attempt, by, hole: packed, keep: stays, others: beside = [], part: png, shape, whole = false, words } = value;
  if (typeof png !== 'string' || typeof packed !== 'string' || !isText(words, MOST_PAINT_WORDS) || typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 0) return 'This is no picture question.';
  if (by !== undefined && by !== 'agy') return 'This is no picture question.';
  if (typeof shape !== 'string' || !(PART_SHAPES as readonly string[]).includes(shape)) return 'The image model has no such shape.';
  if (typeof whole !== 'boolean' || typeof asDrawn !== 'boolean' || !Array.isArray(beside) || beside.length > (whole ? MOST_BESIDE : 0) || !beside.every((one) => typeof one === 'string')) return 'This is no picture question.';
  const part = await pictureFrom(png, MOST_PART_EDGE), others: Pixels[] = [];
  if (typeof part === 'string') return part;
  for (const one of beside as string[]) { const read = await pictureFrom(one, MOST_BESIDE_EDGE); if (typeof read === 'string') return read; others.push(read); }
  const { height, width } = part;
  const hole = unpackedHole(Buffer.from(packed, 'base64'), width * height);
  if (!hole?.some(Boolean)) return 'The hole is empty or of another size than the part.';
  const keep = typeof stays === 'string' ? unpackedHole(Buffer.from(stays, 'base64'), width * height) : null;
  if (stays !== undefined && !keep) return 'What is to stay is of another size than the part.';
  return { part, hole, ...(keep ? { keep } : {}), ...(whole ? { whole, others } : {}), ...(asDrawn ? { asDrawn } : {}), ...(by ? { by } : {}), words, shape, attempt };
}

/** The last picture anywhere in the steps of a reply: one before it may be a thought. */
function pictureIn(payload: unknown): { readonly bytes: Uint8Array; readonly mimeType: string } | null {
  let last: { bytes: Uint8Array; mimeType: string } | null = null;
  const look = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(look);
    else if (isRecord(value)) {
      if (value.type === 'image' && typeof value.data === 'string') last = { bytes: Buffer.from(value.data, 'base64'), mimeType: typeof value.mime_type === 'string' ? value.mime_type : 'image/jpeg' };
      else Object.values(value).forEach(look);
    }
  };
  if (isRecord(payload)) look(payload.steps ?? payload.outputs);
  return last;
}

type Size = '1K' | '2K';
interface Cost { readonly micros: number; /** No answer said what it cost: it is what it can have been. */ readonly isGuess: boolean; readonly evidence: AdapterSettlementEvidence }
/** Turned away for its key, its money or its number: nothing was drawn, so nothing is paid. */
const REFUSALS: ReadonlySet<number> = new Set([401, 402, 403, 404, 429]);
/** What was reported; else free where Google says so or turned it away; else one picture; else the whole hold. */
function costOf(payload: unknown, size: Size, quoteMicros: number, hasPicture: boolean, status: number, failureOf: () => AdapterSettlementEvidence['upstreamFailure']): Cost {
  const { error, model, usage: plain } = isRecord(payload) ? payload : {}, isOk = status === 200, usage = plain ?? (isRecord(error) ? error.usage : undefined);
  const isOurs = isAnsweredAsModel(PAINTER, model) || !isOk && model === undefined;
  const actual = isOurs ? geminiImageActualCost(PAINTER, usage, size) ?? (hasPicture ? null : geminiNoImageActualCost(PAINTER, usage)) : null, totals = isOurs && !actual ? geminiTotalsOnlyCost(PAINTER, usage) : null;
  const reported = actual ?? (totals && { ...totals, chargedMicros: Math.max(totals.chargedMicros, quoteMicros) });
  if (reported) return { micros: reported.chargedMicros, isGuess: false, evidence: { quoteMicros, reportedUsage: { ...reported, costStatus: 'actual' } } };
  if (usage !== undefined || hasPicture || isOk && !isOurs) return { micros: quoteMicros, isGuess: true, evidence: { quoteMicros, invalidUsageFlag: usage !== undefined } };
  const onePicture = geminiImagePublishedPrice(PAINTER, size)!, evidence = { quoteMicros, failedWithoutImage: true, failedNoImageEstimateMicros: onePicture, invalidUsageFlag: false };
  if (status !== 400 && status < 500 && !REFUSALS.has(status)) return { micros: onePicture, isGuess: true, evidence };
  return { micros: 0, isGuess: false, evidence: { ...evidence, notBilledPerProviderDocs: true, upstreamFailure: failureOf() } };
}

async function bodyOf(response: Response): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  if (response.body) for await (const piece of response.body as unknown as AsyncIterable<Uint8Array>) { size += piece.length; if (size > MAX_RESPONSE_BYTES) throw new Error('The reply is too large.'); pieces.push(piece); }
  return Buffer.concat(pieces);
}
const SPEND_CAP = /spend(?:ing)?[ -](?:cap|limit)/iu;
function sayOf(status: number, message: string | undefined): string {
  if (status === 401 || status === 403) return 'Google does not accept the Gemini key of the engine. Put in one that works, then ask again.';
  if (status === 402 || status === 429) return SPEND_CAP.test(message ?? '')
    ? 'Google draws no more pictures for now: the monthly spending limit is reached. Whoever looks after your Google AI Studio account can raise it there.'
    : 'Google draws no more pictures for now: there were too many, or the credit is used up. Wait a few minutes. If it stays so, whoever looks after your Google AI Studio account can see why there.';
  if (status >= 500) return 'The image model is out of order at the moment. Try again later.';
  return `The image model did not take the question${message ? `: ${message.slice(0, 200)}` : '.'}`;
}
/** The connection was never made, so nothing can have been paid. */
const isUnconnected = (error: unknown): boolean => { const cause = isRecord(error) ? error.cause : null; return isRecord(cause) && ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN'].includes(String(cause.code)); };

export function createChainRoutes({ calls, ledger, ledgerPath, means, slot }: ChainHost) {
  const agy = means?.agy ? agyPainter(means.agy, { calls, ledger, slot }) : null;
  /** Google turned the key away, and another way is there: new wishes are offered that one meanwhile. */
  let googleRest: { readonly say: string; readonly until: number } | null = null;
  const folder = ledgerPath === undefined ? null : join(dirname(ledgerPath), 'chain-paint');
  const jobs = new Map<string, Job>(), answered = createAnsweredModelGuard(), google = means?.google ?? 'off';
  let found: VerifiedClaudeExecutable | null = null, asking = 0, trouble: { readonly say: string; readonly until: number } | null = null;

  /** The command, as the build that was approved for this engine; a sentence when there is none. */
  async function command(signal: AbortSignal): Promise<VerifiedClaudeExecutable | string> {
    if (!means?.claude) return 'The engine was not told where the claude command is.';
    const { path, profile } = means.claude, until = performance.now() + CHECK_MS;
    try {
      try { if (found) await recheckClaudeExecutable(found, signal, until); } catch (error) { if (!(error instanceof PlannerExecutableChangedError)) throw error; found = null; }
      return found ??= await verifyClaudeExecutable(path, signal, until, profile);
    } catch (error) {
      signal.throwIfAborted();
      return error instanceof PlannerExecutableProfileError ? 'The claude command is another version than the one this engine may use.'
        : isRecord(error) && error.code === 'ENOENT' ? 'The claude command is not where the engine looks for it.' : 'The claude command cannot be used.';
    }
  }
  /** Why nothing can be painted that way, or null. */
  async function noPaint(by: Painter, signal: AbortSignal): Promise<string | null> {
    if (by === 'agy') { if (!agy) return NO_AGY; const no = await noBooks(signal); return no ?? agy.why(signal); }
    if (google === 'off') return 'Paid pictures are switched off in this engine.';
    if (google === 'no key') return 'The engine has no Gemini key, so nothing can be painted.';
    if (agy && googleRest && Date.now() < googleRest.until) return googleRest.say;
    if (answered.replaced(PAINTER)) return 'Google answered with another image model than the one the engine has a price for, so the engine asks for no more pictures.';
    return noBooks(signal);
  }
  /** Why the engine cannot write down what it sends and keep what comes, or null. */
  async function noBooks(signal: AbortSignal): Promise<string | null> {
    if (folder === null) return 'The engine has no folder to keep paid pictures in, so it asks for none.';
    if (ledger().health() === 'locked') await ledger().retryLock(signal);
    return ledger().health() === 'ready' ? null : ledger().healthMessage() ?? 'The spending record of the engine cannot be used.';
  }
  async function can(signal: AbortSignal): Promise<Reply> {
    const claude = await command(signal), noAsk = typeof claude === 'string' ? claude : trouble && Date.now() < trouble.until ? trouble.say : null, ways: readonly Painter[] = !agy ? ['gemini'] : google === 'off' ? ['agy'] : means?.isAgyFirst ? ['agy', 'gemini'] : ['gemini', 'agy'];
    let no: string | null = null, by: Painter | null = null;
    for (const way of ways) { const why = await noPaint(way, signal); if (why === null) { by = way; no = null; break; } no ??= why; }
    return { status: 200, body: { asks: MOST_ASKS, ask: noAsk === null, paint: by !== null, ...(by === 'agy' ? { by } : {}), say: [noAsk, no].filter(Boolean).join(' ') || 'Claude and the image model can be asked.' } };
  }

  async function ask(value: unknown, signal: AbortSignal): Promise<Reply> {
    const question = questionIn(value);
    if (typeof question === 'string') return refused(400, question);
    if (asking >= MOST_ASKS) return { status: 429, body: { code: 'busy' } };
    asking += 1;
    try {
      const claude = await command(signal);
      if (typeof claude === 'string') return refused(409, claude);
      const { effort, isDesk, jpegs, model, page, words } = question, from = Date.now(), late = AbortSignal.timeout(ASK_MS);
      const shown = jpegs.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }));
      const content = isDesk ? inOrder(words, shown.length).map((one) => (typeof one === 'number' ? shown[one]! : { type: 'text', text: one })) : [...shown, { type: 'text', text: words }];
      const args = ['--safe-mode', '--print', '--setting-sources', '', '--system-prompt', page, '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--no-session-persistence', '--no-chrome', '--prompt-suggestions', 'false',
        '--permission-mode', 'dontAsk', '--model', model, '--max-turns', '1', /** It writes the limit behind the last piece as well, and with one turn there is nothing that it could end. */ ...(isDesk ? [] : ['--max-budget-usd', '1']), '--effort', effort, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
      let said: Awaited<ReturnType<typeof commandSays>>;
      try { said = await commandSays(claude, args, `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`, page.length >= PAGE_WORTH_KEEPING, AbortSignal.any([signal, late])); } catch {
        signal.throwIfAborted();
        return refused(409, 'The claude command could not be started.');
      }
      signal.throwIfAborted();
      if (late.aborted) return refused(409, 'Claude did not answer in time.', { passing: true });
      const answer = said.code === 0 ? answerIn(said.out) : null;
      if (answer) { trouble = null; return { status: 200, body: { ...answer, ms: Date.now() - from } }; }
      const { cliCause, reportedCostUsd: usd, usageLimit } = diagnoseClaudeFailureStream(said.out, model);
      const say = usageLimit ? usedUpWords(planBackAt(said.out.toString('utf8'), Date.now())) : cliCause === 'not-signed-in' ? 'The claude command is not signed in. Run it once, sign in, and try again.' : null;
      if (say) trouble = { say, until: Date.now() + TROUBLE_MS };
      return refused(409, say ?? 'Claude gave no whole answer.', { ...(usd ? { usd } : {}), ...(say ? {} : wasCut(said.out) ? { cut: true } : { passing: true }) });
    } finally { asking -= 1; }
  }

  /** Hold, disclose, post, settle, by the engine's own books. The reply goes to the painter first and is settled once that has it on disk. */
  async function spend({ height, key, others, png, shape, whole, width, words }: Parameters<SendPicture>[0], isKept: Promise<void>): Promise<Awaited<ReturnType<SendPicture>>> {
    const missing = await noPaint('gemini', NEVER_STOPS);
    if (missing !== null || typeof google === 'string') throw unsent(missing ?? NO_ROOM);
    const size: Size = Math.max(width, height) > LARGE_PART_EDGE ? '2K' : '1K', bound = geminiDirectPictureCostBound(PAINTER, width, height, Buffer.byteLength(words)), quote = bound === null ? null : bound + others.length * BESIDE_MICROS;
    if (quote === null || quote > (means?.maxCostMicros ?? 0)) throw unsent('One picture could cost more than the engine may spend on one.');
    const body = JSON.stringify({
      model: PAINTER, input: [...[png, ...others].map((one) => ({ type: 'image' as const, mime_type: 'image/png' as const, data: Buffer.from(one).toString('base64') })), { type: 'text', text: words }],
      store: false, tools: [], generation_config: { tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: shape, image_size: size },
    });
    // Its own account: what an earlier sending of the same question cost must not block this one.
    const assignmentId = `chain-${key.slice(0, 24)}-${randomBytes(6).toString('hex')}`;
    let isPosted = false, /** Google turned down the question itself. */ isOfWords = false, free: () => void;
    try { free = await slot(NEVER_STOPS); } catch { throw unsent('Too many pictures are being made at once.'); }
    try {
      const reservationId = await ledger().ensureAssignment(assignmentId, quote) ? await calls.reserveSingle({ assignmentId, taskId: assignmentId, reservedMicros: quote }) : null;
      if (reservationId === null) throw unsent(ledger().healthMessage() ?? NO_ROOM);
      return await new Promise((give, fail) => {
        const dispatch = async (late: AbortSignal): Promise<GeneralImageServiceResult> => {
          const isWritten = await ledger().recordImageEscalation({
            recipient: IMAGE_ESCALATION_RECIPIENTS.gemini, model: PAINTER, executionRevision: 'chain-paint-1', requestBytes: Buffer.byteLength(body), crop: { x: 0, y: 0, width, height }, quotedMicros: quote, reservationId,
            consent: { intentEpoch: 0, editArea: whole ? 'whole-photo' : 'engine-mask', originalReference: false, approvedReferences: others.length },
          }, late);
          if (!isWritten || late.aborted) throw new ImageServiceFailure('billing', 'notSent', 'The engine could not write down what it was about to send.');
          isPosted = true;
          const upstream = AbortSignal.any([late, AbortSignal.timeout(REPLY_MS)]);
          let response: Response, raw: Uint8Array = new Uint8Array(), payload: unknown = null;
          try {
            response = await google.post(body, upstream);
            if (response.ok) raw = await bodyOf(response);
          } catch (error) { throw new ImageServiceFailure('unknown', isUnconnected(error) ? 'notSent' : 'unknown', isUnconnected(error) ? 'There is no connection to Google.' : 'The image model did not answer.'); }
          let rawText: string | null = null;
          if (response.ok) try { payload = JSON.parse(Buffer.from(raw).toString('utf8')) as unknown; } catch { /* Paid and no JSON: the painter keeps it as a refusal. */ }
          else ({ payload, rawText } = await boundedErrorBodyAllowNonOk(response, MAX_CATALOG_BYTES, upstream));
          const status = response.ok ? 200 : response.status, failed = google.failureOf, image = response.ok ? pictureIn(payload) : null;
          const { evidence, isGuess, micros } = costOf(payload, size, quote, image !== null, status, () => failed(status, payload, rawText)), usd = micros / 1e6;
          if (isRecord(payload)) answered.record(PAINTER, payload.model);
          const error = isRecord(payload) && isRecord(payload.error) ? payload.error : null, isBlocked = typeof error?.code === 'string' && GEMINI_GENERATION_BLOCK_CODES.has(error.code);
          isOfWords = status === 400;
          if (agy && REFUSALS.has(status) && status !== 404) googleRest = { say: sayOf(status, failed(status, payload, rawText).message), until: Date.now() + IMAGE_PROVIDER_COOLDOWN_MS };
          if (!response.ok && !isBlocked) throw attachAdapterSettlementEvidence(new ImageServiceFailure(imageFailureForStatus(status).kind, 'sent', sayOf(status, status === 400 || status === 402 || status === 429 ? failed(status, payload, rawText).message : undefined)), evidence);
          give({ raw: response.ok ? raw : Buffer.from(rawText ?? ''), image, usd, isGuess });
          await isKept;
          if (!image) throw attachAdapterSettlementEvidence(new ImageServiceFailure('content', 'sent', 'The model gave no picture.'), evidence);
          return attachAdapterSettlementEvidence({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'A part was painted for a job in steps.', measurements: {}, chargedMicros: micros, costStatus: 'upper-bound' }, evidence);
        };
        // After `give` nothing here reaches the painter any more.
        const over = (outcome: PaidImageCallOutcome): void => {
          if (outcome.kind === 'ok') { fail(new Error('The reply was lost.')); return; }
          const { failure: { message } } = outcome, say = message === DEFAULT_IMAGE_FAILURE_MESSAGE ? 'The engine is about to stop.' : message;
          fail(outcome.kind === 'unconfirmed' ? new Error(say) : unsent(say, outcome.kind === 'failed-settled' ? outcome.receipt.chargedMicros / 1e6 : 0, !isOfWords));
        };
        calls.dispatchReserved({ reservationId, assignmentId, reservedMicros: quote, signal: NEVER_STOPS, dispatch }).then(over, () => { fail(isPosted ? new Error('The spending record could not be written.') : unsent('The spending record could not be written.')); });
      });
    } catch (error) { throw isPosted || isRecord(error) && error.notSent === true ? error : unsent('The spending record could not be written.'); } finally { free(); }
  }

  /** Works without anybody waiting. `maySend` is false for one that only reads what is on disk. */
  function start(key: string, question: PaintAsk, home: string, maySend: boolean): void {
    const job: Job = { question, done: null, isTold: false, isUnsent: false };
    /** What it cost; null when nobody can know: it left, and no reply came. */
    let usd: number | null = 0, isGuess = false, over!: () => void;
    const isKept = new Promise<void>((done) => { over = done; });
    const send: SendPicture = async (one) => {
      try {
        if (!maySend) throw unsent('It was never sent.');
        // The yes was for one way: the other never takes its place.
        if (question.by === 'agy' && !agy) throw unsent(NO_AGY);
        const reply = await (question.by === 'agy' ? agy!.paint(one, isKept) : spend(one, isKept));
        ({ isGuess = false, usd } = reply);
        return reply;
      } catch (error) {
        const is = isRecord(error) ? error : {};
        job.isUnsent = is.notSent === true; usd = typeof is.usd === 'number' ? is.usd : null;
        throw error;
      }
    };
    jobs.set(key, job);
    void chainPainter({ folder: home, send })(question, NEVER_STOPS).then(({ patch: { data, height, width }, ...rest }): Reply => {
      const png = encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) });
      return { status: 200, body: { patch: Buffer.from(png).toString('base64'), ...rest, ...(isGuess ? { guess: true } : {}) } };
    }).catch((error: unknown): Reply => {
      // Paid earlier, and told to nobody yet.
      if (isRecord(error) && typeof error.usd === 'number') usd = error.usd;
      // An error of the file system names folders, which are nobody's business.
      const isDisk = isRecord(error) && 'syscall' in error, say = isDisk || !(error instanceof Error) ? `The engine could not keep its record of paid pictures.${usd === 0 ? '' : ` ${NOT_TWICE}`}` : error.message;
      return refused(409, say, { ...(usd === null ? {} : { usd }), ...(isGuess ? { guess: true } : {}), ...(isRecord(error) && error.isRefusal === true ? { refusal: true } : {}), ...(isRecord(error) && error.isLost === true ? { lost: true } : {}), ...(error instanceof NoAnswer || isDisk ? {} : { unusable: true }) });
    }).then((reply) => {
      job.done = reply;
      over();
      const done = [...jobs].filter(([, one]) => one.done);
      for (const [old] of done.slice(0, Math.max(0, done.length - MOST_KEPT))) jobs.delete(old);
    });
  }

  const isThere = (home: string, name: string): Promise<boolean> => lstat(join(home, name)).then(() => true, () => false);
  const wasAsked = async (home: string, key: string): Promise<boolean> => await isThere(home, `${key}.reply`) || await isThere(home, `${key}.json`);
  /** One question, and its reply is to be laid over in the same way. */
  const isSame = (one: PaintAsk, other: PaintAsk): boolean => one.asDrawn === other.asDrawn && Buffer.compare(one.keep ?? Buffer.alloc(0), other.keep ?? Buffer.alloc(0)) === 0;
  /** Under way or answered; not when it may be sent again, or is to be laid over in another way. */
  const isHere = (key: string, question: PaintAsk): boolean => { const job = jobs.get(key); return job !== undefined && !(job.done && (job.isUnsent || !isSame(job.question, question))); };

  async function paint(value: unknown, signal: AbortSignal): Promise<Reply> {
    const question = await paintIn(value);
    if (typeof question === 'string') return refused(400, question);
    const key = await paintKey(question), there: Reply = { status: 202, body: { key } };
    if (!isHere(key, question)) {
      // What was paid before is given without a key or room for more.
      const missing = folder !== null && await wasAsked(folder, key) ? null : await noPaint(question.by ?? 'gemini', signal);
      if (missing !== null || folder === null) return refused(409, missing ?? NO_ROOM);
      // The question is kept beside its reply, so that it can be laid over its part after a restart too.
      const path = join(folder, `${key}.ask`), scratch = `${path}.${randomUUID()}.tmp`;
      try {
        await ensureDurableJournalDirectory(folder);
        await writeFile(scratch, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
        await rename(scratch, path);
      } catch { await rm(scratch, { force: true }).catch(() => undefined); return refused(409, 'The engine could not keep the question, so nothing was sent.'); }
      signal.throwIfAborted();
    }
    // Nothing is waited for from here on: two pages with one question start it once.
    const job = jobs.get(key);
    if (job && !job.done && !isSame(job.question, question)) return { status: 429, body: { code: 'busy' } };
    if (!isHere(key, question)) {
      if (going() >= MOST_PAINTS) return { status: 429, body: { code: 'busy' } };
      if (folder !== null) { jobs.delete(key); start(key, question, folder, true); }
    } else if (job?.done && job.isTold) {
      // Asked again: the same answer, and its cost was told.
      job.done = { status: job.done.status, body: { ...job.done.body, usd: 0, ...(job.done.status === 200 ? { isNew: false } : {}) } };
    }
    return there;
  }

  async function painted(key: string): Promise<Reply> {
    if (!jobs.has(key)) {
      if (folder === null || !await wasAsked(folder, key)) return refused(404, 'This picture was never asked for.');
      let question: PaintAsk | string = 'gone';
      try { question = await paintIn(JSON.parse(await readFile(join(folder, `${key}.ask`), 'utf8'))); } catch { /* Said below. */ }
      if (typeof question === 'string' || await paintKey(question) !== key) return refused(409, `The engine no longer has the question of this picture. ${NOT_TWICE}`);
      if (!jobs.has(key)) start(key, question, folder, false);
    }
    const job = jobs.get(key)!;
    if (!job.done) return { status: 202, body: { key } };
    job.isTold = true;
    return job.done;
  }

  const going = (): number => [...jobs.values()].filter(({ done }) => !done).length;
  return {
    /** Pictures being made: the engine is in use although no page waits. */
    going,
    async serve(method: string | undefined, path: string, { live, read, send, setDeadline, signal }: ChainExchange): Promise<void> {
      const key = /^\/v1\/chain\/paint\/([0-9a-f]{64})$/u.exec(path)?.[1];
      let reply: Reply = refused(404, 'There is nothing here.');
      if (method === 'GET' && path === '/v1/chain/can') reply = await can(signal);
      else if (method === 'GET' && key !== undefined) reply = await painted(key);
      else if (method === 'POST' && path === '/v1/chain/ask') { setDeadline(Date.now() + ASK_MS + CHECK_MS); reply = await ask(await read(MOST_BODY), signal); }
      else if (method === 'POST' && path === '/v1/chain/paint') reply = await paint(await read(MOST_BODY), signal);
      if (live()) send(reply.status, reply.body);
    },
  };
}
