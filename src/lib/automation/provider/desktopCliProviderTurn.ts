import type {
  CreativeCandidateProposalV1,
  CreativeCandidateTemplateIdV1,
  CreativeCritiquePortV1,
  CreativeCritiqueReplyV1,
  CreativeCritiqueRequestV1,
  CreativePlanningPortV1,
  CreativePlanningRequestV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import {
  parseCreativeCandidateProposalV1,
  parseCreativeCritiqueReplyV1,
  parseCreativeCritiqueRequestV1,
  parseCreativePlanningRequestV1,
} from '@/lib/automation/agent/creative/creativeCandidateProposal';
import {
  CREATIVE_PLANNER_CRITIQUE_INSTRUCTIONS_V1,
  CREATIVE_PLANNER_INSTRUCTIONS_V1,
} from '@/lib/automation/agent/creativePlanner/creativePlannerPrompt';
import { MAX_AGENT_TURNS } from '@/lib/automation/agent/run/agentRunLimits';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';

/**
 * docs/adr/0267-draft-adr-the-person-s-own-ai-command-line-tools-as-an-ask.md. A creative planner/critic turn answered by one of the person's own installed AI
 * command-line tools (codex, claude, agy) or a local model (ollama), through the desktop shell's `ai` section.
 *
 * What leaves the device: the request text and its preview images, sent by the chosen CLI to its own provider under
 * the login the person set up in that CLI. A local model sends nothing off the Mac.
 *
 * Consent and ceiling, as the BYO-key HTTP path (ADR 0046) and never borrowed from it: a CLI is a different recipient
 * from the browser providers, so it gets its own grant, bound to one run, one document and one source. The grant is
 * minted only during a live user activation (the person's click on the arming card), buys at most `maxTurns`
 * outbound turns, and spends one turn BEFORE dispatch that is never handed back, whatever the CLI did. That allowance
 * is the ceiling: a CLI reports no price, so every turn books the whole unit (the upper bound), never zero. A CLI
 * source is `own-account` (it may bill the person's subscription); a local model is `free`. A grant armed for a free
 * source never admits a paid one.
 *
 * Kept rule 3: this module and the recording compile (`recorded/recordedModelCompile.ts`, which spends this same grant;
 * docs/adr/0275-draft-adr-a-recorded-automation-may-ask-the-person-s-own.md) are the only renderer callers of `host.ai.run` (pinned by its test), with
 * one more behind the Mac app's program switch: the writer of a program for a wish (`program/writeProgram.ts`, docs/adr/2198-a-model-the-person-has-connected-may-write-a-program-for-a.md),
 * which spends this grant, too. No MCP or agent tool reaches any of them: the grant needs a person's click.
 */

export const DESKTOP_CLI_PROVIDER_GRANT_V1 = 'desktop-cli-provider-grant-v1' as const;
/** CLIs start slower than an HTTP call (process start, login check); the shell clamps to 1 s-600 s. */
export const DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1 = 120_000;
/** The shell's prompt cap (DESKTOP_MAX_AI_PROMPT_LENGTH), restated so this module imports no contract runtime. */
export const DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1 = 24_576;
/** One preview image, as the browser path's preview cap. */
export const DESKTOP_CLI_PROVIDER_MAX_IMAGE_BYTES_V1 = 1_048_576;

export type DesktopCliBillingV1 = 'own-account' | 'free';

/** A selectable source; `id` is what `ai.run` names. */
export interface DesktopCliSourceV1 {
  readonly id: string;
  readonly kind: 'cli' | 'local';
  readonly label: string;
  readonly billing: DesktopCliBillingV1;
  /**
   * `needs-check`: listed, but the shell checks its tools inside each consented run and may refuse it there (codex:
   * that check runs codex with the person's sign-in, so it never runs at listing). `offered`: runs as listed.
   */
  readonly availability: 'offered' | 'needs-check';
}

/**
 * Fallback only, for an older shell whose `ai.list` reply carries no per-CLI `status`: the CLIs such a shell lists
 * before their own-home tools check (desktop/src/aiCliCatalog.ts `needsCheck`). A current shell says so itself.
 */
const CHECKED_AT_RUN_FALLBACK: ReadonlySet<string> = new Set(['codex']);

const CLI_LABELS: Readonly<Record<'codex' | 'claude' | 'agy', string>> = Object.freeze({
  codex: 'Codex CLI (your ChatGPT or OpenAI sign-in)',
  claude: 'Claude Code CLI (your Claude sign-in)',
  agy: 'Antigravity CLI (your Google sign-in)',
});

/**
 * The sources a desktop person can pick: none on the web (no `host.ai`), none when the shell's catalogue fails.
 * Pass `getPlatformHost().ai`.
 */
export async function desktopCliProviderSourcesV1(ai: PlatformAiSection | null): Promise<readonly DesktopCliSourceV1[]> {
  if (ai === null) return Object.freeze([]);
  const reply = await ai.list({}).catch(() => null);
  if (reply === null || !reply.ok) return Object.freeze([]);
  return Object.freeze([
    ...reply.value.clis.map((cli) => {
      const needsCheck = cli.status === undefined ? CHECKED_AT_RUN_FALLBACK.has(cli.id) : cli.status === 'needs-check';
      return Object.freeze({
        id: cli.id, kind: 'cli' as const, billing: 'own-account' as const,
        label: `${CLI_LABELS[cli.id]} ${cli.version}${needsCheck ? ' (tools checked when you run it)' : ''}`,
        availability: needsCheck ? 'needs-check' as const : 'offered' as const,
      });
    }),
    ...reply.value.local.map(local => Object.freeze({ id: local.id, kind: 'local' as const, label: local.label, billing: 'free' as const, availability: 'offered' as const })),
  ]);
}

// --- Consent: one grant per run, document and source ------------------------------------------------

export interface DesktopCliProviderGrantDescriptorV1 {
  readonly version: typeof DESKTOP_CLI_PROVIDER_GRANT_V1;
  readonly runId: string;
  readonly documentId: string;
  readonly sourceId: string;
  readonly billing: DesktopCliBillingV1;
  readonly maxTurns: number;
}
export interface DesktopCliProviderConsumeContextV1 {
  readonly runId: string;
  readonly documentId: string;
  readonly source: DesktopCliSourceV1;
}
export type DesktopCliProviderConsumeResultV1 =
  | Readonly<{ ok: true; remainingTurns: number }>
  | Readonly<{ ok: false; reason: 'needs-human-provider-consent' | 'stale-run' | 'provider-mismatch' | 'grant-exhausted' }>;

interface GrantSecret { readonly descriptor: DesktopCliProviderGrantDescriptorV1; remaining: number; revoked: boolean }
const grants = new WeakMap<object, GrantSecret>();
const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;

function safeString(value: unknown, max: number): value is string {
  // eslint-disable-next-line no-control-regex -- control characters are what is refused.
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
}

function parseDescriptor(value: unknown): DesktopCliProviderGrantDescriptorV1 | null {
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return null;
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw).sort().join(',');
  if (keys !== 'billing,documentId,maxTurns,runId,sourceId,version') return null;
  if (raw.version !== DESKTOP_CLI_PROVIDER_GRANT_V1 || !safeString(raw.runId, 128) || !safeString(raw.documentId, 256)
    || typeof raw.sourceId !== 'string' || !SOURCE_ID.test(raw.sourceId)
    || (raw.billing !== 'own-account' && raw.billing !== 'free')
    || typeof raw.maxTurns !== 'number' || !Number.isSafeInteger(raw.maxTurns) || raw.maxTurns < 1 || raw.maxTurns > MAX_AGENT_TURNS) return null;
  return Object.freeze({
    version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId: raw.runId, documentId: raw.documentId,
    sourceId: raw.sourceId, billing: raw.billing, maxTurns: raw.maxTurns,
  });
}

interface UserActivationLike { readonly isActive: boolean }
const liveUserActivation = (): UserActivationLike | undefined =>
  (globalThis as { navigator?: { userActivation?: UserActivationLike } }).navigator?.userActivation;

/**
 * Call from the arming card's click handler only. Refuses (null) unless the browser reports a live user activation,
 * so a timer, an agent step or an MCP tool cannot mint one. The activation is read from the browser only; no caller
 * can supply it (tests stub `navigator.userActivation`).
 */
export function mintDesktopCliProviderGrantV1(input: { descriptor: unknown }): object | null {
  if (liveUserActivation()?.isActive !== true) return null;
  const descriptor = parseDescriptor(input.descriptor);
  if (!descriptor) return null;
  const grant = {};
  grants.set(grant, { descriptor, remaining: descriptor.maxTurns, revoked: false });
  return grant;
}

/** Spends one outbound turn, before the request is sent; a changed run, document or source revokes the grant. */
export function consumeDesktopCliProviderGrantV1(grant: object | null | undefined, context: DesktopCliProviderConsumeContextV1): DesktopCliProviderConsumeResultV1 {
  const secret = typeof grant === 'object' && grant !== null ? grants.get(grant) : undefined;
  if (!secret || secret.revoked) return { ok: false, reason: 'needs-human-provider-consent' };
  if (context.runId !== secret.descriptor.runId || context.documentId !== secret.descriptor.documentId) {
    secret.revoked = true;
    return { ok: false, reason: 'stale-run' };
  }
  if (context.source.id !== secret.descriptor.sourceId || context.source.billing !== secret.descriptor.billing) {
    secret.revoked = true;
    return { ok: false, reason: 'provider-mismatch' };
  }
  if (secret.remaining < 1) return { ok: false, reason: 'grant-exhausted' };
  secret.remaining -= 1;
  return { ok: true, remainingTurns: secret.remaining };
}

export function revokeDesktopCliProviderGrantV1(grant: object | null | undefined): void {
  const secret = typeof grant === 'object' && grant !== null ? grants.get(grant) : undefined;
  if (secret) secret.revoked = true;
}

/** For display only; an unknown or revoked grant reads as zero. */
export function desktopCliProviderGrantRemainingV1(grant: object | null | undefined): number {
  const secret = typeof grant === 'object' && grant !== null ? grants.get(grant) : undefined;
  return !secret || secret.revoked ? 0 : secret.remaining;
}

// --- The turn ---------------------------------------------------------------------------------------

export type DesktopCliProviderFailureCodeV1 =
  | 'provider-unavailable' | 'consent-required' | 'invalid-request' | 'invalid-response'
  | 'cancelled' | 'timeout' | 'provider-request-failed';
export class DesktopCliProviderFailureV1 extends Error {
  constructor(readonly code: DesktopCliProviderFailureCodeV1, readonly providerRequestCount = 0) {
    super(code);
    this.name = 'DesktopCliProviderFailureV1';
  }
}

const range = (minimum: number, maximum: number) => `an integer from ${minimum} to ${maximum}`;
/** The fields each template takes. */
export const DESKTOP_CLI_TEMPLATE_FIELDS_V1: Readonly<Record<CreativeCandidateTemplateIdV1, Readonly<Record<string, string>>>> = Object.freeze({
  'temperature-v1': { temperaturePermille: range(-1000, 1000) },
  'exposure-v1': { exposureMilliEv: range(-2000, 2000) },
  'exposure-temperature-v1': { exposureMilliEv: range(-2000, 2000), temperaturePermille: range(-1000, 1000) },
  'light-balance-v1': { balanceMillistops: range(-1000, 1000), liftMillistops: range(-1000, 1000) },
  'warm-color': {}, 'tonal-contrast': {}, 'soft-detail': {},
});

const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u;

function imageBytes(dataUrl: string): Uint8Array | null {
  const match = IMAGE_DATA_URL.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[1]!);
    if (binary.length === 0 || binary.length > DESKTOP_CLI_PROVIDER_MAX_IMAGE_BYTES_V1) return null;
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The whole prompt: the planner's own instructions, the reply shape, and the request (no local ids beyond it). */
export function desktopCliPromptV1(request: CreativePlanningRequestV1 | CreativeCritiqueRequestV1): string {
  const critique = request.version === 'creative-critique-request-v1';
  const body = critique
    ? { version: request.version, requestId: request.requestId, clauses: request.clauses }
    : { version: request.version, requestId: request.requestId, mode: request.mode, goal: request.goal,
      scope: request.scope, allowedTemplates: request.allowedTemplates, maxCandidates: request.maxCandidates };
  const images = request.images.map((image, index) => `IMAGE ${index + 1}: ${image.role === 'reference' ? 'before' : image.role === 'candidate' ? 'after' : 'current'}`);
  const shape = critique
    ? `{"version":"creative-critique-v1","requestId":${JSON.stringify(request.requestId)},"judgments":[{"clauseId":<one of the request's clauseId values>,"verdict":"supports"|"tradeoff"|"uncertain","observation":<1-500 characters>}]} with 1 to 4 judgments.`
    : `{"version":"creative-candidates-v1","requestId":${JSON.stringify(request.requestId)},"candidates":[...]} with 1 to ${request.maxCandidates} candidates, each one of: ${
      request.allowedTemplates.map(template => JSON.stringify({ templateId: template, ...DESKTOP_CLI_TEMPLATE_FIELDS_V1[template] })).join(' ')}`;
  return [
    critique ? CREATIVE_PLANNER_CRITIQUE_INSTRUCTIONS_V1 : CREATIVE_PLANNER_INSTRUCTIONS_V1,
    '',
    'Reply with exactly one JSON object and nothing else: no prose, no code fence. Its shape:',
    shape,
    '',
    `Attached images, in order: ${images.join('; ') || 'none'}.`,
    'Request:',
    JSON.stringify(body),
  ].join('\n');
}

/** The one JSON object in a CLI's reply (a code fence or surrounding prose is tolerated); null otherwise. */
export function desktopCliReplyObjectV1(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)) as unknown; } catch { return null; }
}

function mintRunId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface DesktopCliProviderTurnOptionsV1 {
  /** `getPlatformHost().ai`; null on the web. */
  readonly ai: PlatformAiSection | null;
  readonly grant: object | null;
  readonly runId: string;
  readonly documentId: string;
  readonly source: DesktopCliSourceV1;
  /** Model name passed to the CLI (`-m`/`--model`); omitted, the CLI's own default. */
  readonly model?: string;
  /** Preview data URLs, one per `request.images` entry, in order. */
  readonly captures: readonly string[];
  /** May tighten but never lengthen the deadline. */
  readonly timeoutMs?: number;
}

/** How long past a run's own deadline this side still waits for the shell to report it, before giving up on it. */
export const DESKTOP_CLI_CLIENT_DEADLINE_GRACE_MS_V1 = 5_000;

type DesktopCliAiV1 = Pick<PlatformAiSection, 'run' | 'cancel'>;

/** The shell's longest run (DESKTOP_AI_MAX_TIMEOUT_MS), restated: also keeps a timer delay inside what timers accept. */
const SETTLING_MAX_TIMEOUT_MS_V1 = 600_000;

/** A run's deadline as a timer delay: the default for a value that is not a usable number, never above the shell's. */
function settlingDeadlineMsV1(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs)) return DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1;
  return Math.min(SETTLING_MAX_TIMEOUT_MS_V1, Math.max(1, timeoutMs));
}
type DesktopCliRunReplyV1 = Awaited<ReturnType<DesktopCliAiV1['run']>>;

/**
 * The same `run` / `cancel` adapter, except that `run` always settles: when its run is cancelled (answered as
 * `cancelled` at once) or when the shell has not answered by the run's own deadline plus a grace period (answered as
 * `timeout`, and the run is cancelled). Every cancel still reaches the wrapped adapter. A reply or rejection that
 * arrives after that is dropped, never read. Without this, a wedged CLI or an `ai.run` that never settles after
 * `ai.cancel` leaves "Stop waiting" doing nothing and whatever waits on the turn locked.
 */
export function settlingDesktopCliAiV1<A extends DesktopCliAiV1>(ai: A): A {
  const waiting = new Map<string, () => void>();
  const run: DesktopCliAiV1['run'] = (request) => {
    // One run per id, as the shell: a second would replace the first's cancel and leave it hanging.
    if (waiting.has(request.runId)) return Promise.resolve({ ok: false, code: 'exists' });
    let release: (reply: DesktopCliRunReplyV1) => void = () => undefined;
    const boundary = new Promise<DesktopCliRunReplyV1>((resolve) => { release = resolve; });
    const stop = () => release({ ok: false, code: 'cancelled' });
    waiting.set(request.runId, stop);
    const deadline = setTimeout(() => {
      release({ ok: false, code: 'timeout' });
      void Promise.resolve().then(() => ai.cancel({ runId: request.runId })).catch(() => undefined);
    }, settlingDeadlineMsV1(request.timeoutMs) + DESKTOP_CLI_CLIENT_DEADLINE_GRACE_MS_V1);
    // Started now, not in a later microtask, so the real adapter knows the run before any cancel can reach it.
    let reply: Promise<DesktopCliRunReplyV1>;
    try {
      reply = Promise.resolve(ai.run(request));
    } catch {
      reply = Promise.resolve({ ok: false, code: 'failed' });
    }
    reply = reply.catch((): DesktopCliRunReplyV1 => ({ ok: false, code: 'failed' }));
    return Promise.race([reply, boundary]).finally(() => {
      clearTimeout(deadline);
      if (waiting.get(request.runId) === stop) waiting.delete(request.runId);
    });
  };
  const cancel: DesktopCliAiV1['cancel'] = (request) => {
    waiting.get(request.runId)?.();
    return ai.cancel(request);
  };
  return Object.freeze({ ...ai, run, cancel }) as A;
}

/** One closed request, one dispatch, no loop. The reply is parsed exactly as the browser path's. */
export async function runDesktopCliProviderTurnV1(
  options: DesktopCliProviderTurnOptionsV1 & { readonly request: unknown; readonly signal: AbortSignal },
): Promise<CreativeCandidateProposalV1 | CreativeCritiqueReplyV1> {
  const { ai } = options;
  if (ai === null) throw new DesktopCliProviderFailureV1('provider-unavailable');
  if (options.signal.aborted) throw new DesktopCliProviderFailureV1('cancelled');
  const planning = parseCreativePlanningRequestV1(options.request);
  const critique = planning ? null : parseCreativeCritiqueRequestV1(options.request);
  const request = planning ?? critique;
  if (!request) throw new DesktopCliProviderFailureV1('invalid-request');
  if (options.captures.length !== request.images.length) throw new DesktopCliProviderFailureV1('invalid-request');
  const images: Uint8Array[] = [];
  for (const capture of options.captures) {
    const bytes = typeof capture === 'string' ? imageBytes(capture) : null;
    if (!bytes) throw new DesktopCliProviderFailureV1('invalid-request');
    images.push(bytes);
  }
  const prompt = desktopCliPromptV1(request);
  if (prompt.length > DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1) throw new DesktopCliProviderFailureV1('invalid-request');

  // The turn is spent here, before anything is sent, and never given back.
  const consumed = consumeDesktopCliProviderGrantV1(options.grant, { runId: options.runId, documentId: options.documentId, source: options.source });
  if (!consumed.ok) throw new DesktopCliProviderFailureV1('consent-required');

  const runId = mintRunId();
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(1000, Math.min(DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1, Math.round(options.timeoutMs!)))
    : DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1;
  let cancelled = false;
  // Raced against the signal and a client deadline, so Stop and the deadline end the wait even if the shell never answers.
  const settling = settlingDesktopCliAiV1(ai);
  const onAbort = () => {
    cancelled = true;
    void Promise.resolve().then(() => settling.cancel({ runId })).catch(() => undefined);
  };
  options.signal.addEventListener('abort', onAbort, { once: true });
  try {
    const reply = await settling.run({
      runId, id: options.source.id, prompt, timeoutMs,
      ...(options.model !== undefined ? { model: options.model } : {}),
      ...(images.length > 0 ? { images } : {}),
    }).catch(() => ({ ok: false as const, code: 'failed' as const }));
    if (cancelled || options.signal.aborted) throw new DesktopCliProviderFailureV1('cancelled', 1);
    if (!reply.ok) {
      throw new DesktopCliProviderFailureV1(reply.code === 'timeout' ? 'timeout' : reply.code === 'cancelled' ? 'cancelled' : 'provider-request-failed', 1);
    }
    const object = desktopCliReplyObjectV1(reply.value.text);
    const parsed = planning
      ? parseCreativeCandidateProposalV1(object, planning)
      : parseCreativeCritiqueReplyV1(object, critique!);
    if (!parsed) throw new DesktopCliProviderFailureV1('invalid-response', 1);
    return parsed;
  } finally {
    options.signal.removeEventListener('abort', onAbort);
  }
}

/** The host creates this only after the person armed the source on its consent card. */
export function createDesktopCliProviderPortV1(
  options: Omit<DesktopCliProviderTurnOptionsV1, 'captures'> & {
    /** The preview data URLs for one request's `images`, in order. */
    readonly capture: (request: CreativePlanningRequestV1 | CreativeCritiqueRequestV1) => Promise<readonly string[]>;
  },
): CreativePlanningPortV1 & CreativeCritiquePortV1 {
  const { capture, ...rest } = options;
  const turn = async (request: CreativePlanningRequestV1 | CreativeCritiqueRequestV1, signal: AbortSignal) =>
    runDesktopCliProviderTurnV1({ ...rest, captures: await capture(request), request, signal });
  return Object.freeze({
    requestCandidates: (request: CreativePlanningRequestV1, signal: AbortSignal) => turn(request, signal),
    requestCritique: (request: CreativeCritiqueRequestV1, signal: AbortSignal) => turn(request, signal),
  });
}
