/**
 * Signed-in CLI adapters for `POST /v1/method/author`: Antigravity (`agy-cli`) and Codex (`codex-cli`).
 *
 * Both follow the OpenAI adapter's contract: the admitted sample copies are rechecked immediately before the one
 * image-bearing send, a turn is dispatched once with no retry of its own, and the method-author ledger counts it.
 * A subscription turn is not metered, so it holds the nominal reservation and settles at zero.
 */
import { Buffer } from 'node:buffer';
import { PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import {
  AGY_CLI_DEFAULT_EXECUTABLE, AGY_CLI_PROFILE, runAgyCliProcess, verifyAgyExecutable,
  type AgyCliEffort, type AgyCliExecutableProfile,
} from './agyCliProcess';
import {
  AGY_CLI_DEFAULT_MODEL, type AgyPromptBlock,
} from './agyCliProtocol';
import { readAgyMethodAuthorAnswer } from './agyAcpAnswer';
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

export { readAgyMethodAuthorAnswer } from './agyAcpAnswer';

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
