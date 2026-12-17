/**
 * Model adapters for turn-by-turn `project-capability-v1` authoring (`POST /v1/capability/author`).
 *
 * Supports OpenAI Responses API (`openai`), Codex CLI (`codex-cli`), and Antigravity CLI (`agy-cli`).
 * Every adapter re-validates the strict turn request before any outbound byte, includes sample
 * thumbnails ONLY when `turn.shareThumbnails === true`, exposes zero image-generation or tool
 * authority, and returns structured `{ source, setReducerSource? }` proposals plus settled usage.
 */
import { Buffer } from 'node:buffer';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isRecord } from '@/lib/guards';
import { ANSWERED_AS_ANOTHER_MODEL_MESSAGE, answeredModelName, createAnsweredModelGuard, recordableModelName } from './answeredModel';
import {
  parseProjectCapabilityAuthoringTurnRequest,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringRecipient,
  type ProjectCapabilityAuthoringTurnRequest,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import {
  AGY_CLI_DEFAULT_EXECUTABLE,
  AGY_CLI_PROFILE,
  runAgyCliProcess,
  verifyAgyExecutable,
  type AgyCliEffort,
  type AgyCliExecutableProfile,
} from './agyCliProcess';
import {
  AGY_CLI_DEFAULT_MODEL,
  type AgyPromptBlock,
} from './agyCliProtocol';
import {
  CODEX_CLI_DEFAULT_EXECUTABLE,
  CODEX_CLI_DEFAULT_SERVICE_TIER,
  CODEX_CLI_PROFILE,
  codexImageName,
  runCodexCliProcess,
  verifyCodexExecutable,
  type CodexCliEffort,
  type CodexCliExecutableProfile,
  type CodexCliServiceTier,
} from './codexCliProcess';
import { CODEX_CLI_DEFAULT_MODEL } from './codexCliProtocol';
import { readAgyAcpAnswer } from './agyAcpAnswer';
import { boundedGeminiJson } from './geminiProviderRouting';
import {
  resolveOpenAISol,
  OPENAI_MODEL_TOKEN_LIMITS,
  parseProviderUsage,
  readOpenAIModelIds,
  upperModelCostMicros,
} from './providerRouting';

export interface CapabilityAuthorUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens?: number;
  readonly cacheWriteTokens?: number;
}

export interface CapabilityAuthorTurnDispatchResult {
  readonly proposal: unknown;
  readonly actualMicros: number | null;
  readonly exceededTokenLimits?: boolean;
  readonly model?: string;
  readonly usage?: CapabilityAuthorUsage;
}

export interface CapabilityAuthorTransport {
  readonly recipient: ProjectCapabilityAuthoringRecipient;
  readonly model: string;
  readonly reserveMicros: number;
  dispatch(
    turn: ProjectCapabilityAuthoringTurnRequest,
    signal: AbortSignal,
    onPaidDispatch?: () => Promise<void>,
  ): Promise<CapabilityAuthorTurnDispatchResult>;
}

export class CapabilityAuthoringBeforePaidDispatch extends Error {
  constructor(message: string, readonly capExceeded = false) {
    super(message);
    this.name = 'CapabilityAuthoringBeforePaidDispatch';
  }
}

export const CAPABILITY_AUTHORING_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    source: { type: 'string', minLength: 1, maxLength: PROJECT_CAPABILITY_AUTHORING.maxSourceBytes },
    setReducerSource: {
      anyOf: [
        { type: 'string', minLength: 1, maxLength: PROJECT_CAPABILITY_AUTHORING.maxSourceBytes },
        { type: 'null' },
      ],
    },
  },
  required: ['source', 'setReducerSource'],
});

export interface ParsedCapabilityProposal {
  readonly source: string;
  readonly setReducerSource?: string;
}

/** Strict parser for the model's JSON proposal `{ source, setReducerSource? }`. */
export function parseCapabilityAuthoringProposal(raw: unknown): ParsedCapabilityProposal | null {
  const rec = readExactDataRecord(raw, { required: ['source'], optional: ['setReducerSource'] });
  if (!rec || typeof rec.source !== 'string') return null;
  const source = rec.source.trim();
  if (!source || Buffer.byteLength(source, 'utf8') > PROJECT_CAPABILITY_AUTHORING.maxSourceBytes) return null;
  if (rec.setReducerSource === undefined || rec.setReducerSource === null) {
    return { source };
  }
  if (typeof rec.setReducerSource !== 'string') return null;
  const setReducerSource = rec.setReducerSource.trim();
  if (!setReducerSource) return { source };
  if (Buffer.byteLength(setReducerSource, 'utf8') > PROJECT_CAPABILITY_AUTHORING.maxSourceBytes) return null;
  return { source, setReducerSource };
}

export function buildCapabilityAuthoringInstructions(turn: ProjectCapabilityAuthoringTurnRequest): string {
  const lines = [
    'Author one sandboxed capability-js-v1 program for GIMPshop Web from only the provided sample metadata and feedback.',
    'Return ONLY a JSON object matching the schema with "source" (a capability-js-v1 `function run(photo, std, summary)`) and "setReducerSource" (null unless `task.useSetSummary` is true, in which case a `function reduceSet(rasters, std)`).',
    'No image generation, no tools, no network, no external references, no credentials.',
    'Printable ASCII only. Do not use strings, regexes, object literals, array literals, `new`, `var`, `try/catch`, `async/await`, or recursion; brace every if/for/while body.',
    turn.languageReference,
  ];
  if (turn.task.outputKind === 'exclusion-mask') {
    lines.push(
      'Exclusion-mask guidance: the host rejects any mask whose 4 px exterior ring lands on anti-aliased ink fringes or product pixels. Dilate detected mark ink by 2-4 px onto clean plain background while keeping the mask clear of the product and strictly within any declared regionBound.',
    );
  }
  return lines.join('\n');
}

export function buildCapabilityAuthoringMetadataText(turn: ProjectCapabilityAuthoringTurnRequest): string {
  return JSON.stringify({
    operation: 'author-project-capability',
    attempt: turn.attempt,
    maxAttempts: turn.maxAttempts,
    languageVersion: turn.languageVersion,
    stdRevision: turn.stdRevision,
    task: turn.task,
    samples: turn.samples,
    previousAttempt: turn.previousAttempt,
    imageGeneration: false,
  });
}

function decodeDataUrlBytes(dataUrl: string): { readonly mimeType: 'image/png' | 'image/jpeg'; readonly ext: 'png' | 'jpg'; readonly base64: string; readonly bytes: Uint8Array } {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new CapabilityAuthoringBeforePaidDispatch('Invalid sample preview encoding.');
  const mimeType = match[1] as 'image/png' | 'image/jpeg';
  const base64 = match[2]!;
  return {
    mimeType,
    ext: mimeType === 'image/png' ? 'png' : 'jpg',
    base64,
    bytes: new Uint8Array(Buffer.from(base64, 'base64')),
  };
}

/** OpenAI Responses API adapter: text/JSON only, no image generation, preflight token/cost bound before paid dispatch. */
export function createOpenAICapabilityAuthor(options: {
  readonly key: string;
  readonly fetcher?: typeof fetch;
}): CapabilityAuthorTransport {
  const fetcher = options.fetcher ?? fetch;
  const { reserveMicros } = PROJECT_CAPABILITY_AUTHORING;
  let resolved: string | undefined;
  const answered = createAnsweredModelGuard();

  return {
    recipient: 'openai',
    model: 'Sol-latest',
    reserveMicros,
    async dispatch(rawTurn, signal, onPaidDispatch) {
      let paidDispatch = false;
      try {
        const turn = parseProjectCapabilityAuthoringTurnRequest(rawTurn);
        if (!turn || turn.recipient !== 'openai') {
          throw new CapabilityAuthoringBeforePaidDispatch('Capability authoring turn request is invalid.');
        }
        if (!options.key) {
          throw new CapabilityAuthoringBeforePaidDispatch('Capability author provider unavailable.');
        }
        const model = resolved ?? resolveOpenAISol(await readOpenAIModelIds(fetcher, options.key, signal))?.model;
        if (!model) {
          throw new CapabilityAuthoringBeforePaidDispatch('The latest Sol model has no reviewed authoring price.');
        }
        const { input: maxInputTokens, output: maxOutputTokens } = OPENAI_MODEL_TOKEN_LIMITS;
        const upperCostMicros = (inputTokens: number) => upperModelCostMicros(model, inputTokens, maxOutputTokens);
        resolved ??= model;
        if (answered.replaced(model)) throw new CapabilityAuthoringBeforePaidDispatch(ANSWERED_AS_ANOTHER_MODEL_MESSAGE);

        const instructions = buildCapabilityAuthoringInstructions(turn);
        const metadataText = buildCapabilityAuthoringMetadataText(turn);
        const content: Array<Record<string, unknown>> = [{ type: 'input_text', text: metadataText }];
        if (turn.shareThumbnails && turn.sampleThumbnails) {
          for (const thumb of turn.sampleThumbnails) {
            content.push({
              type: 'input_text',
              text: JSON.stringify({ photoId: thumb.photoId, width: thumb.width, height: thumb.height, role: 'sample' }),
            });
            content.push({
              type: 'input_image',
              image_url: thumb.dataUrl,
              detail: 'low',
            });
          }
        }

        const body = {
          model,
          instructions,
          input: [{ role: 'user', content }],
          text: {
            format: {
              type: 'json_schema',
              name: 'project_capability',
              strict: true,
              schema: CAPABILITY_AUTHORING_SCHEMA,
            },
          },
          max_output_tokens: maxOutputTokens,
          service_tier: 'default',
          store: false,
        };
        const headers = { Authorization: `Bearer ${options.key}`, 'Content-Type': 'application/json' };

        const post = async (endpoint: string, value: unknown, maximum = 512 * 1024) => {
          signal.throwIfAborted();
          if (endpoint.endsWith('/responses')) {
            await onPaidDispatch?.();
            paidDispatch = true;
          }
          const response = await fetcher(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(value),
            redirect: 'error',
            signal,
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error(`Capability author request refused (HTTP ${response.status}).`);
          }
          return boundedGeminiJson(response, maximum);
        };

        const count = await post(
          'https://api.openai.com/v1/responses/input_tokens',
          { model, instructions: body.instructions, input: body.input, text: body.text },
          65_536,
        );
        if (!isRecord(count) || typeof count.input_tokens !== 'number' || !Number.isSafeInteger(count.input_tokens) || count.input_tokens < 0) {
          throw new CapabilityAuthoringBeforePaidDispatch('Capability author token count was unavailable.');
        }
        if (count.input_tokens > maxInputTokens || upperCostMicros(count.input_tokens) > reserveMicros) {
          throw new CapabilityAuthoringBeforePaidDispatch('Capability author input exceeds its token or cost limit.', true);
        }

        if (answered.replaced(model)) throw new CapabilityAuthoringBeforePaidDispatch(ANSWERED_AS_ANOTHER_MODEL_MESSAGE);
        const raw = await post('https://api.openai.com/v1/responses', body);
        const sentModel = isRecord(raw) ? raw.model : undefined;
        const responseModel = answeredModelName(model, sentModel);
        const redirected = answered.record(model, sentModel);

        let actualMicros: number | null = null;
        let exceededTokenLimits = false;
        let usage: CapabilityAuthorUsage | undefined;
        if (isRecord(raw) && responseModel && raw.service_tier === 'default' && isRecord(raw.usage)) {
          const details = raw.usage.input_tokens_details;
          const reported = details === undefined || isRecord(details)
            ? parseProviderUsage(raw.usage, model, 10_000_000, 10_000_000)
            : null;
          if (reported) {
            const { estimatedCostMicros, ...tokens } = reported;
            usage = tokens;
            exceededTokenLimits = reported.inputTokens > maxInputTokens || reported.outputTokens > maxOutputTokens;
            actualMicros = estimatedCostMicros;
          }
        }

        let proposal: unknown = null;
        if (isRecord(raw) && responseModel && raw.status === 'completed') {
          const output = raw.output;
          const closed = output === undefined || (Array.isArray(output) && output.every(item =>
            isRecord(item) && (
              item.type === 'reasoning'
              || (item.type === 'message'
                && item.role === 'assistant'
                && Array.isArray(item.content)
                && item.content.every(part => isRecord(part) && part.type === 'output_text'))
            ),
          ));
          const outputText = typeof raw.output_text === 'string'
            ? raw.output_text
            : Array.isArray(output)
              ? output.flatMap(item =>
                  isRecord(item) && item.type === 'message' && Array.isArray(item.content)
                    ? item.content.flatMap(part => isRecord(part) && part.type === 'output_text' && typeof part.text === 'string' ? [part.text] : [])
                    : [],
                ).join('')
              : '';
          if (closed && outputText.length <= 65_536) {
            try {
              proposal = JSON.parse(outputText);
            } catch {
              // The ledger settles reported usage even when the proposal is malformed.
            }
          }
        }

        return {
          proposal,
          actualMicros,
          // The call records the name the provider sent; a reply from another model keeps the whole reservation.
          model: recordableModelName(responseModel ?? (redirected ? sentModel : null)) ?? model,
          exceededTokenLimits,
          ...(usage ? { usage } : {}),
        };
      } catch (error) {
        if (paidDispatch || error instanceof CapabilityAuthoringBeforePaidDispatch) throw error;
        throw new CapabilityAuthoringBeforePaidDispatch(
          error instanceof Error ? error.message : 'Capability author could not start.',
        );
      }
    },
  };
}

/** Codex CLI subscription adapter (`OpenAI via Codex`); settles at $0 metered cost with nominal reservation. */
export function createCodexCliCapabilityAuthor(options: {
  readonly executablePath?: string;
  readonly executableProfile?: CodexCliExecutableProfile;
  readonly model?: string;
  readonly effort?: CodexCliEffort;
  readonly serviceTier?: CodexCliServiceTier;
  readonly turnTimeoutMs?: number;
} = {}): CapabilityAuthorTransport {
  const model = options.model ?? CODEX_CLI_DEFAULT_MODEL;
  const effort = options.effort ?? 'low';
  const serviceTier = options.serviceTier ?? CODEX_CLI_DEFAULT_SERVICE_TIER;
  const executablePath = options.executablePath ?? CODEX_CLI_DEFAULT_EXECUTABLE;
  const profile = options.executableProfile ?? CODEX_CLI_PROFILE;
  const turnTimeoutMs = options.turnTimeoutMs ?? 180_000;
  let verifiedPromise: ReturnType<typeof verifyCodexExecutable> | null = null;

  return {
    recipient: 'codex-cli',
    model,
    reserveMicros: 1_000,
    async dispatch(rawTurn, signal, onPaidDispatch) {
      const turn = parseProjectCapabilityAuthoringTurnRequest(rawTurn);
      if (!turn || turn.recipient !== 'codex-cli') {
        throw new CapabilityAuthoringBeforePaidDispatch('Capability authoring turn request is invalid.');
      }
      const deadline = performance.now() + turnTimeoutMs;
      let executable;
      try {
        verifiedPromise ??= verifyCodexExecutable(executablePath, signal, deadline, profile);
        executable = await verifiedPromise;
      } catch (error) {
        verifiedPromise = null;
        throw new CapabilityAuthoringBeforePaidDispatch(
          error instanceof Error ? error.message : 'Codex CLI is unavailable.',
        );
      }
      const prompt = `${buildCapabilityAuthoringInstructions(turn)}\n\n${buildCapabilityAuthoringMetadataText(turn)}`;
      const images = turn.shareThumbnails && turn.sampleThumbnails
        ? turn.sampleThumbnails.map((thumb, index) => {
            const decoded = decodeDataUrlBytes(thumb.dataUrl);
            return { name: codexImageName(index + 1, decoded.ext), bytes: decoded.bytes };
          })
        : [];
      await onPaidDispatch?.();
      const result = await runCodexCliProcess({
        executable,
        model,
        effort,
        serviceTier,
        prompt,
        schemaText: JSON.stringify(CAPABILITY_AUTHORING_SCHEMA),
        images,
        deadline,
      }, signal);
      if (result.receipt.failure || result.receipt.exitCode !== 0) {
        throw new Error(result.usageLimited ? 'Codex CLI reached its usage limit.' : 'Codex CLI turn failed.');
      }
      let proposal: unknown = null;
      const text = Buffer.from(result.lastMessage).toString('utf8').trim();
      if (text.length > 0 && text.length <= 65_536) {
        try { proposal = JSON.parse(text); } catch { /* Invalid JSON settles at $0 and returns proposal-rejected. */ }
      }
      return { proposal, actualMicros: 0, model };
    },
  };
}

/** Antigravity CLI subscription adapter (`Google via Antigravity`); settles at $0 metered cost with nominal reservation. */
export function createAgyCliCapabilityAuthor(options: {
  readonly executablePath?: string;
  readonly executableProfile?: AgyCliExecutableProfile;
  readonly model?: string;
  readonly effort?: AgyCliEffort;
  readonly turnTimeoutMs?: number;
} = {}): CapabilityAuthorTransport {
  const model = options.model ?? AGY_CLI_DEFAULT_MODEL;
  const effort = options.effort ?? 'low';
  const executablePath = options.executablePath ?? AGY_CLI_DEFAULT_EXECUTABLE;
  const profile = options.executableProfile ?? AGY_CLI_PROFILE;
  const turnTimeoutMs = options.turnTimeoutMs ?? 180_000;
  let verifiedPromise: ReturnType<typeof verifyAgyExecutable> | null = null;

  return {
    recipient: 'agy-cli',
    model,
    reserveMicros: 1_000,
    async dispatch(rawTurn, signal, onPaidDispatch) {
      const turn = parseProjectCapabilityAuthoringTurnRequest(rawTurn);
      if (!turn || turn.recipient !== 'agy-cli') {
        throw new CapabilityAuthoringBeforePaidDispatch('Capability authoring turn request is invalid.');
      }
      const deadline = performance.now() + turnTimeoutMs;
      let executable;
      try {
        verifiedPromise ??= verifyAgyExecutable(executablePath, signal, deadline, profile);
        executable = await verifiedPromise;
      } catch (error) {
        verifiedPromise = null;
        throw new CapabilityAuthoringBeforePaidDispatch(
          error instanceof Error ? error.message : 'Antigravity CLI is unavailable.',
        );
      }
      const promptBlocks: AgyPromptBlock[] = [
        { type: 'text', text: `${buildCapabilityAuthoringMetadataText(turn)}\n\nOutput JSON matching schema:\n${JSON.stringify(CAPABILITY_AUTHORING_SCHEMA)}` },
      ];
      if (turn.shareThumbnails && turn.sampleThumbnails) {
        for (const thumb of turn.sampleThumbnails) {
          const decoded = decodeDataUrlBytes(thumb.dataUrl);
          promptBlocks.push({
            type: 'text',
            text: JSON.stringify({ photoId: thumb.photoId, width: thumb.width, height: thumb.height, role: 'sample' }),
          });
          promptBlocks.push({ type: 'image', mimeType: decoded.mimeType, data: decoded.base64 });
        }
      }
      await onPaidDispatch?.();
      const result = await runAgyCliProcess({
        executable,
        model,
        effort,
        systemAppend: buildCapabilityAuthoringInstructions(turn),
        promptBlocks,
        deadline,
      }, signal);
      if (result.receipt.failure || result.receipt.exitCode !== 0 || result.notSignedIn || result.usageLimited) {
        throw new Error(
          result.notSignedIn ? 'Antigravity CLI is not signed in.'
            : result.usageLimited ? 'Antigravity CLI reached its usage limit.'
            : 'Antigravity CLI turn failed.',
        );
      }
      let proposal: unknown = null;
      // A permission denial or any non-answer turn reads as no proposal.
      const extracted = result.receipt.permissionDenials > 0 ? null : readAgyAcpAnswer(result.stdout, result.expectedIds).text;
      if (extracted && extracted.length <= 65_536) {
        try { proposal = JSON.parse(extracted); } catch { /* Invalid JSON settles at $0 and returns proposal-rejected. */ }
      }
      return { proposal, actualMicros: 0, model };
    },
  };
}
