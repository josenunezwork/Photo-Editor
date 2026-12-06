/**
 * Signed-in CLI adapters for `POST /v1/method/author`: Antigravity (`agy-cli`) and Codex (`codex-cli`).
 *
 * Both follow the OpenAI adapter's contract: the admitted sample copies are rechecked immediately before the one
 * image-bearing send, a turn is dispatched once with no retry of its own, and the method-author ledger counts it.
 * A subscription turn is not metered, so it holds the nominal reservation and settles at zero.
 */
import { Buffer } from 'node:buffer';
import { isRecord } from '@/lib/guards';
import { PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import {
  AGY_CLI_DEFAULT_EXECUTABLE, AGY_CLI_PROFILE, runAgyCliProcess, verifyAgyExecutable,
  type AgyCliEffort, type AgyCliExecutableProfile,
} from './agyCliProcess';
import {
  AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_EFFORT, AGY_ACP_ID_SET_MODEL,
  AGY_CLI_DEFAULT_MODEL, agyCliModelUsage, extractAgyJsonText,
  type AgyAcpExpectedIds, type AgyPromptBlock,
} from './agyCliProtocol';
import { compactCodexOutputSchema } from './codexCliOutputSchema';
import {
  CODEX_CLI_DEFAULT_EXECUTABLE, CODEX_CLI_DEFAULT_SERVICE_TIER, CODEX_CLI_PROFILE, runCodexCliProcess, verifyCodexExecutable,
  type CodexCliEffort, type CodexCliExecutableProfile, type CodexCliServiceTier,
} from './codexCliProcess';
import { CODEX_CLI_DEFAULT_MODEL } from './codexCliProtocol';
import {
  MethodAuthoringBeforePaidDispatch, prepareMethodAuthoringContract, projectMethodAuthoringImages,
  type MethodAuthoringAdmission, type MethodAuthorTransport, type MethodAuthorUsage,
} from './methodAuthoring';

const reserveMicros = PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS;
/** One turn's share of the run's time limit; the admission's own expiry always ends it sooner. */
export const METHOD_AUTHORING_CLI_TURN_TIMEOUT_MS = 300_000;
const MAX_ANSWER_CHARS = 150_000;

/** `performance.now()` deadline for one turn: the turn limit or the admission's expiry, whichever comes first. */
function turnDeadline(admission: MethodAuthoringAdmission, turnTimeoutMs: number): number {
  const remaining = admission.expiresAt - Date.now();
  if (remaining <= 0) throw new MethodAuthoringBeforePaidDispatch('The authoring time limit has passed.');
  return performance.now() + Math.min(turnTimeoutMs, remaining);
}

function parseAnswer(text: string | null): unknown {
  if (text === null || text.length === 0 || text.length > MAX_ANSWER_CHARS) return null;
  try { return JSON.parse(text) as unknown; } catch { return null; }
}

/**
 * Reads one closed ACP transcript. It returns the answer text only when the turn ran to `end_turn` without a tool
 * call, a permission request, a protocol error or an unexpected reply; anything else is not a proposal.
 */
export function readAgyMethodAuthorAnswer(stdout: Uint8Array, expectedIds?: AgyAcpExpectedIds): { readonly text: string | null; readonly usage?: MethodAuthorUsage } {
  const ids = expectedIds ?? { initializeId: AGY_ACP_ID_INITIALIZE, sessionNewId: AGY_ACP_ID_SESSION_NEW, setModelId: AGY_ACP_ID_SET_MODEL, setEffortId: AGY_ACP_ID_SET_EFFORT, promptId: AGY_ACP_ID_PROMPT };
  const required = [ids.initializeId, ids.sessionNewId, ids.setModelId, ids.promptId];
  const allowed = new Set<number>(ids.setEffortId === undefined || ids.setEffortId === null ? required : [...required, ids.setEffortId]);
  const replies = new Set<number>();
  const parts: string[] = [];
  let session = null as string | null;
  let usage = undefined as MethodAuthorUsage | undefined;
  const refused = { text: null };
  let transcript: string;
  try { transcript = new TextDecoder('utf-8', { fatal: true }).decode(stdout); } catch { return refused; }
  for (const line of transcript.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let frame: unknown;
    try { frame = JSON.parse(line); } catch { return refused; }
    if (!isRecord(frame) || frame.jsonrpc !== '2.0' || frame.error !== undefined || replies.has(ids.promptId)) return refused;
    if (frame.method === 'session/update') {
      const update = isRecord(frame.params) && isRecord(frame.params.update) ? frame.params.update : null;
      const sessionId = isRecord(frame.params) ? frame.params.sessionId : undefined;
      if (!update || typeof update.sessionUpdate !== 'string' || update.sessionUpdate.startsWith('tool_')
        || (session !== null && typeof sessionId === 'string' && sessionId !== session)) return refused;
      if (update.sessionUpdate === 'agent_message_chunk') {
        if (!isRecord(update.content) || update.content.type !== 'text' || typeof update.content.text !== 'string') return refused;
        parts.push(update.content.text);
      }
      continue;
    }
    // Any other server-to-client method, a permission request included, is an attempt to do more than answer.
    if (frame.method !== undefined || typeof frame.id !== 'number' || !allowed.has(frame.id) || replies.has(frame.id) || !isRecord(frame.result)) return refused;
    if (frame.id === ids.sessionNewId) {
      if (typeof frame.result.sessionId !== 'string' || !frame.result.sessionId) return refused;
      session = frame.result.sessionId;
    }
    if (frame.id === ids.promptId) {
      if (frame.result.stopReason !== 'end_turn') return refused;
      const reported = agyCliModelUsage(frame.result.usage);
      if (reported) {
        usage = { inputTokens: reported.inputTokens, outputTokens: reported.outputTokens,
          ...(reported.cachedInputTokens === undefined ? {} : { cachedInputTokens: reported.cachedInputTokens }),
          ...(reported.cacheWriteTokens === undefined ? {} : { cacheWriteTokens: reported.cacheWriteTokens }) };
      }
    }
    replies.add(frame.id);
  }
  if (session === null || !required.every(id => replies.has(id))) return refused;
  return { text: extractAgyJsonText(parts.join('')), ...(usage ? { usage } : {}) };
}

/** Antigravity CLI subscription adapter (`Google via Antigravity`). */
export function createAgyCliMethodAuthor(options: {
  readonly executablePath?: string;
  readonly executableProfile?: AgyCliExecutableProfile;
  readonly model?: string;
  readonly effort?: AgyCliEffort;
  readonly turnTimeoutMs?: number;
} = {}): MethodAuthorTransport {
  const model = options.model ?? AGY_CLI_DEFAULT_MODEL;
  const effort = options.effort ?? 'low';
  const executablePath = options.executablePath ?? AGY_CLI_DEFAULT_EXECUTABLE;
  const profile = options.executableProfile ?? AGY_CLI_PROFILE;
  const turnTimeoutMs = options.turnTimeoutMs ?? METHOD_AUTHORING_CLI_TURN_TIMEOUT_MS;
  let verified = null as ReturnType<typeof verifyAgyExecutable> | null;
  return {
    recipient: 'agy-cli', model, reserveMicros,
    async dispatch(admission, images, signal, onPaidDispatch) {
      let dispatched = false;
      try {
        // A grant for another recipient is refused here, before the executable is even looked at.
        const contract = prepareMethodAuthoringContract(admission, images, 'agy-cli');
        const deadline = turnDeadline(admission, turnTimeoutMs);
        verified ??= verifyAgyExecutable(executablePath, signal, deadline, profile);
        const executable = await verified.catch((error: unknown) => { verified = null; throw error; });
        const sampleMetadata = JSON.stringify(contract.images.map(({ dataUrl: _data, ...metadata }) => metadata));
        const promptBlocks: AgyPromptBlock[] = [{ type: 'text', text: [
          contract.instructions, contract.metadata, sampleMetadata,
          `Return ONLY one raw JSON object matching this JSON Schema (no prose, no markdown fences, no tool calls):\n${JSON.stringify(contract.schema)}`,
        ].join('\n\n') }];
        for (const image of contract.images) {
          promptBlocks.push(
            { type: 'text', text: `Sample image ${image.id} (${image.width}x${image.height})` },
            { type: 'image', mimeType: image.dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png', data: image.dataUrl.split(',')[1]! },
          );
        }
        // Recheck immediately before the one image-bearing send.
        prepareMethodAuthoringContract(admission, images, 'agy-cli');
        signal.throwIfAborted();
        await onPaidDispatch?.();
        dispatched = true;
        const result = await runAgyCliProcess({ executable, model, effort, systemAppend: contract.instructions, promptBlocks, deadline }, signal);
        if (result.receipt.failure || result.receipt.exitCode !== 0 || result.notSignedIn || result.usageLimited) {
          throw new Error(result.notSignedIn ? 'Antigravity CLI is not signed in.'
            : result.usageLimited ? 'Antigravity CLI reached its usage limit.' : 'Antigravity CLI turn failed.');
        }
        // A denied tool attempt or an unreadable transcript is a rejected proposal: nothing is admitted from it.
        const answer = result.receipt.permissionDenials > 0 ? { text: null } : readAgyMethodAuthorAnswer(result.stdout, result.expectedIds);
        return { method: parseAnswer(answer.text), actualMicros: 0, model, ...('usage' in answer && answer.usage ? { usage: answer.usage } : {}) };
      } catch (error) {
        if (dispatched || error instanceof MethodAuthoringBeforePaidDispatch) throw error;
        throw new MethodAuthoringBeforePaidDispatch(error instanceof Error ? error.message : 'Method author could not start.');
      }
    },
  };
}

/** Codex CLI subscription adapter (`OpenAI via Codex`); the ChatGPT sign-in is forced so no API key is billed. */
export function createCodexCliMethodAuthor(options: {
  readonly executablePath?: string;
  readonly executableProfile?: CodexCliExecutableProfile;
  readonly model?: string;
  readonly effort?: CodexCliEffort;
  readonly serviceTier?: CodexCliServiceTier;
  readonly turnTimeoutMs?: number;
} = {}): MethodAuthorTransport {
  const model = options.model ?? CODEX_CLI_DEFAULT_MODEL;
  const effort = options.effort ?? 'low';
  const serviceTier = options.serviceTier ?? CODEX_CLI_DEFAULT_SERVICE_TIER;
  const executablePath = options.executablePath ?? CODEX_CLI_DEFAULT_EXECUTABLE;
  const profile = options.executableProfile ?? CODEX_CLI_PROFILE;
  const turnTimeoutMs = options.turnTimeoutMs ?? METHOD_AUTHORING_CLI_TURN_TIMEOUT_MS;
  let verified = null as ReturnType<typeof verifyCodexExecutable> | null;
  return {
    recipient: 'codex-cli', model, reserveMicros,
    async dispatch(admission, images, signal, onPaidDispatch) {
      let dispatched = false;
      try {
        const projected = projectMethodAuthoringImages(admission, images, 'codex-cli');
        const deadline = turnDeadline(admission, turnTimeoutMs);
        verified ??= verifyCodexExecutable(executablePath, signal, deadline, profile);
        const executable = await verified.catch((error: unknown) => { verified = null; throw error; });
        const schemaText = compactCodexOutputSchema(JSON.parse(projected.schemaText) as Parameters<typeof compactCodexOutputSchema>[0], projected.schemaText);
        // Recheck immediately before the one image-bearing send.
        prepareMethodAuthoringContract(admission, images, 'codex-cli');
        signal.throwIfAborted();
        await onPaidDispatch?.();
        dispatched = true;
        const result = await runCodexCliProcess({ executable, model, effort, serviceTier, subscriptionOnly: true, deadline,
          prompt: projected.prompt, schemaText, images: projected.images }, signal);
        if (result.receipt.failure || result.receipt.exitCode !== 0) {
          throw new Error(result.usageLimited ? 'Codex CLI reached its usage limit.' : 'Codex CLI turn failed.');
        }
        let text = null as string | null;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(result.lastMessage)).trim(); } catch { /* Not a proposal. */ }
        return { method: parseAnswer(text), actualMicros: 0, model };
      } catch (error) {
        if (dispatched || error instanceof MethodAuthoringBeforePaidDispatch) throw error;
        throw new MethodAuthoringBeforePaidDispatch(error instanceof Error ? error.message : 'Method author could not start.');
      }
    },
  };
}
