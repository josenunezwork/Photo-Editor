import { Buffer } from 'node:buffer';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GEMINI_LATEST_MODEL } from '@/lib/automation/provider/providerDefaults';
import { isRecord } from '@/lib/guards';
import { boundedGeminiJson, geminiPlannerPricingReady, parseGeminiProviderUsage, upperGeminiModelCostMicros } from '../generalImageWorker/geminiProviderRouting';
import { CODEX_CLI_DEFAULT_EXECUTABLE, codexProcessRefusalCause, runCodexCliProcess, verifyCodexExecutable } from '../generalImageWorker/codexCliProcess';
import { codexCliModelUsage } from '../generalImageWorker/codexCliProtocol';
import type { CodexQuotaPause } from './codexQuota';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import type { EvalBudgetTracker } from './budget';
import { encodePngBytes, resizeRgbaBilinear, type RgbaImage } from './imageIo';
import { selectPreservationCrops } from './preservationCrops';
import { runEvalModelTurn, type EvalModelRefusal } from './modelRefusals';
import type { EvalTaskDefinition, JudgeCheckVerdict, JudgeResult, PreservationCropLocation } from './types';

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1/models/';
const GEMINI_MAX_INLINE_REQUEST_BYTES = 20_000_000;
const JUDGE_MAX_INPUT_TOKENS = 16_000;
const JUDGE_MAX_OUTPUT_TOKENS = 2048;
const JUDGE_MAX_LONG_EDGE = 1024;

export type EvalJudgeProvider = 'gemini' | 'codex-cli' | 'agy-cli';

export const CODEX_JUDGE_MODEL = 'gpt-6.2-sol';
const JUDGE_TIMEOUT_MS = 120_000;
const JUDGE_INSTRUCTIONS = 'You are an independent commercial photo-retouching quality judge. Compare Image 1 (SOURCE) and Image 2 (RESULT) objectively against every rubric check. Output strict JSON only.';

const JUDGE_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['overallPass', 'summary', 'checks'],
  properties: {
    overallPass: { type: 'boolean' },
    summary: { type: 'string' },
    checks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'pass', 'reason'],
        properties: {
          id: { type: 'string' },
          pass: { type: 'boolean' },
          reason: { type: 'string' },
        },
      },
    },
  },
};
// Gemini's response format uses uppercase type names. Codex requires closed JSON Schema objects.
const GEMINI_JUDGE_RESPONSE_SCHEMA: unknown = JSON.parse(JSON.stringify(JUDGE_RESPONSE_SCHEMA, (key, value: unknown) => {
  if (key === 'additionalProperties') return undefined;
  return key === 'type' && typeof value === 'string' ? value.toUpperCase() : value;
}));

function prepareJudgeImage(image: RgbaImage): Uint8Array {
  const longEdge = Math.max(image.width, image.height);
  const scaled = longEdge > JUDGE_MAX_LONG_EDGE
    ? resizeRgbaBilinear(
        image,
        Math.max(1, Math.round((image.width * JUDGE_MAX_LONG_EDGE) / longEdge)),
        Math.max(1, Math.round((image.height * JUDGE_MAX_LONG_EDGE) / longEdge)),
      )
    : image;
  return encodePngBytes(scaled);
}

export function judgeHoldMicros(model: string = GEMINI_LATEST_MODEL): number {
  if (!geminiPlannerPricingReady({ model })) throw new Error('Gemini judge model price is unavailable.');
  return upperGeminiModelCostMicros(model, JUDGE_MAX_INPUT_TOKENS, JUDGE_MAX_OUTPUT_TOKENS);
}

export interface JudgeInput {
  readonly strictChecks?: boolean;
  readonly task: EvalTaskDefinition;
  readonly runKey: string;
  readonly source: RgbaImage;
  readonly result: RgbaImage;
  readonly original?: RgbaImage;
  readonly quota?: {
    readonly signal: AbortSignal;
    readonly onRefusal: (status: 402 | 429 | null) => void;
    readonly onProcessFailure?: (label: string) => void;
  };
  readonly scoreModelFailure?: (refusal: EvalModelRefusal, willRetry: boolean) => void;
  readonly codexQuota?: CodexQuotaPause;
  readonly signal?: AbortSignal;
}

interface JudgeImage {
  readonly name: string;
  readonly caption: string;
  readonly bytes: Uint8Array;
}

export function prepareJudgeEvidence(input: JudgeInput, blindName?: (imageNumber: number) => string) {
  const crops = selectPreservationCrops(input.task, input.source, input.result);
  const images: JudgeImage[] = [];
  const attach = (label: string, bytes: Uint8Array) => {
    const number = images.length + 1;
    const name = blindName?.(number) ?? `image-${String(number).padStart(2, '0')}.png`;
    images.push({ name, caption: `Image ${number} (${name}): ${label}`, bytes });
  };
  attach(input.original ? 'Whole first draft (SOURCE)' : 'Whole SOURCE photo', prepareJudgeImage(input.source));
  attach(input.original ? 'Whole corrected draft (RESULT)' : 'Whole RESULT photo', prepareJudgeImage(input.result));
  for (const crop of crops) {
    attach(`SOURCE crop — ${crop.location.label}`, encodePngBytes(crop.source));
    attach(`RESULT crop — ${crop.location.label}`, encodePngBytes(crop.result));
  }
  const cropImages = images.slice(2);
  if (input.original) attach('Original photo before either edit', prepareJudgeImage(input.original));
  return {
    images,
    crops: Object.freeze(crops.map(crop => crop.location)),
    prompt: judgePrompt(input, cropImages, input.original ? images.at(-1) : undefined, blindName !== undefined),
  };
}

function judgePrompt(input: JudgeInput, cropImages: readonly JudgeImage[], originalImage?: JudgeImage, blind = false): string {
  const rubricLines = input.task.rubric.map(item => `- ${item.id}: ${item.check}`).join('\n');
  return [
    ...(!blind ? [`Task ID: ${input.task.id} (${input.task.category})`] : []),
    `User request: "${input.task.prompt}"`,
    `Source native dimensions: ${input.source.width}x${input.source.height}`,
    `Result native dimensions: ${input.result.width}x${input.result.height}`,
    '',
    ...(originalImage && input.task.followup ? [
      `The first request was: "${input.task.followup.originalGoal}"`,
      'Image 1 is the saved first draft. Image 2 is the second draft after one correction. Each SOURCE crop is from the first draft.',
      `- ${originalImage.caption}`,
      'Give credit only if the corrected draft visibly improves the specific issue the follow-up names while keeping the successful parts of the first draft. Use the original to check preservation.',
    ] : ['Image 1 is the SOURCE photo. Image 2 is the RESULT photo.']),
    'Evaluate strictly as a meticulous commercial photo retoucher. Do not give credit for partial or fake fixes.',
    'If the task asks to preserve the product/people/background, fail any check where unintended collateral edits, blurs, smears, or invented details occurred.',
    ...(cropImages.length > 0 ? [
      '',
      'Inspect every labelled native-resolution SOURCE/RESULT crop pair as well as the whole photos.',
      'Fail any rubric check contradicted by a crop, even if the whole photos appear to pass. Explain the visible defect in that check’s reason.',
      ...cropImages.map(image => `- ${image.caption}`),
      '',
    ] : []),
    'Return strict JSON with one entry in "checks" for every rubric id below, with a single-sentence reason each.',
    '',
    'Rubric checks:',
    rubricLines,
  ].join('\n');
}

function parseJudgeVerdict(text: string, task: EvalTaskDefinition, strict = false): Pick<JudgeResult, 'overallPass' | 'checks' | 'summary'> {
  if (!text.trim()) throw new Error('Judge returned empty text.');

  const parsed = JSON.parse(text) as unknown;
  if (!isRecord(parsed) || !Array.isArray(parsed.checks)) throw new Error('Judge JSON missing checks array.');
  if (strict) {
    const ids = parsed.checks.map(check => isRecord(check) && typeof check.pass === 'boolean'
      && typeof check.reason === 'string' && check.reason.trim() ? check.id : null);
    if (ids.length !== task.rubric.length || task.rubric.some(check => !ids.includes(check.id))) {
      throw new Error('Judge did not return one verdict per requested check.');
    }
  }

  const verdictById = new Map<string, JudgeCheckVerdict>();
  for (const rawCheck of parsed.checks) {
    if (isRecord(rawCheck) && typeof rawCheck.id === 'string' && typeof rawCheck.pass === 'boolean' && typeof rawCheck.reason === 'string') {
      verdictById.set(rawCheck.id, Object.freeze({
        id: rawCheck.id,
        pass: rawCheck.pass,
        reason: rawCheck.reason.trim(),
      }));
    }
  }
  const checks: JudgeCheckVerdict[] = task.rubric.map(item =>
    verdictById.get(item.id) ?? Object.freeze({ id: item.id, pass: false, reason: 'Judge omitted this rubric check.' }),
  );
  const overallPass = typeof parsed.overallPass === 'boolean'
    ? parsed.overallPass && checks.every(c => c.pass)
    : checks.every(c => c.pass);
  const summary = typeof parsed.summary === 'string' && parsed.summary.trim()
    ? parsed.summary.trim()
    : `${checks.filter(c => c.pass).length}/${checks.length} checks passed.`;

  return { overallPass, checks: Object.freeze(checks), summary };
}

function judgeSignal(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(JUDGE_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function failedJudgeVerdict(task: EvalTaskDefinition, message: string) {
  return {
    overallPass: false,
    checks: task.rubric.map(item => Object.freeze({ id: item.id, pass: false, reason: 'Judge call errored.' })),
    summary: message,
    error: message,
  };
}

/** Runs one subscription-funded judgement in the shared isolated CLI runner. */
export async function runCodexCliJudge(input: JudgeInput): Promise<JudgeResult> {
  const start = Date.now();
  const signal = judgeSignal(input.signal);
  const deadline = performance.now() + JUDGE_TIMEOUT_MS;
  const receipt = {
    provider: 'codex-cli' as const,
    model: CODEX_JUDGE_MODEL,
    usageStatus: 'subscription' as const,
    settledMicros: 0,
    inputTokens: null,
    outputTokens: null,
  };
  let sentPreservationCrops: readonly PreservationCropLocation[] = [];
  try {
    signal.throwIfAborted();
    const evidence = prepareJudgeEvidence(input);
    const path = CODEX_CLI_DEFAULT_EXECUTABLE;
    const [bytes, sha256, versionLine] = (await installedPlannerProfile('codex-cli', path, { PATH: process.env.PATH })).split(':');
    if (!bytes || !sha256 || !versionLine || !/^codex-cli [0-9.]+$/.test(versionLine)) throw new Error('Invalid Codex CLI version.');
    const executable = await verifyCodexExecutable(path, signal, deadline, { bytes: Number(bytes), sha256, versionLine, version: versionLine.slice('codex-cli '.length) });
    const dispatchSignal = AbortSignal.any([input.signal, input.quota?.signal].filter(value => value !== undefined));
    const codexQuota = input.codexQuota;
    let processFailure: string | undefined;
    const dispatch = async () => {
      processFailure = undefined;
      const attemptSignal = judgeSignal(input.signal);
      const result = await runCodexCliProcess({
        executable,
        model: CODEX_JUDGE_MODEL,
        effort: 'high',
        serviceTier: 'fast',
        subscriptionOnly: true,
        deadline: performance.now() + JUDGE_TIMEOUT_MS,
        beforeDispatch: () => dispatchSignal.throwIfAborted(),
        prompt: [JUDGE_INSTRUCTIONS, evidence.prompt].join('\n\n'),
        schemaText: JSON.stringify(JUDGE_RESPONSE_SCHEMA),
        images: evidence.images,
      }, attemptSignal);
      if (result.receipt.pid !== null) sentPreservationCrops = evidence.crops;
      if (result.receipt.exitCode === 0 && !result.receipt.failure) return result;
      const refusal = codexProcessRefusalCause(result);
      if (refusal === 'provider-quota' || refusal === 'provider-rate-limited') {
        if (codexQuota) {
          const detail = result.providerHttpStatus === 402 ? 'codex-cli:judge:402' : 'Codex CLI subscription usage limit reached.';
          throw new GeneralImageModelTurnError('provider-refused', null, detail, refusal);
        }
        input.quota?.onRefusal(result.providerHttpStatus === 402 || result.providerHttpStatus === 429 ? result.providerHttpStatus : null);
        throw new Error('Codex CLI subscription usage limit reached.');
      }
      const failure = result.receipt.failure ?? String(result.providerHttpStatus ?? 'exit');
      if (!attemptSignal.aborted) processFailure = failure;
      const detail = `Codex CLI judge failed (${failure}).`;
      if (result.receipt.failure === 'cleanup-uncertain') throw new Error(detail);
      throw new GeneralImageModelTurnError('provider-refused', null, detail, refusal);
    };
    const processResult = await runEvalModelTurn({
      signal: dispatchSignal,
      retry: input.scoreModelFailure !== undefined,
      onFailure: (_, refusal, willRetry) => {
        if (refusal) input.scoreModelFailure?.(refusal, willRetry);
        if (!willRetry && processFailure !== undefined) input.quota?.onProcessFailure?.(processFailure);
      },
      call: codexQuota ? () => codexQuota.run(dispatch, dispatchSignal) : dispatch,
    });
    const verdict = parseJudgeVerdict(new TextDecoder('utf-8', { fatal: true }).decode(processResult.lastMessage), input.task, input.strictChecks);
    const usage = readSolJudgeUsage(processResult.stdout);
    return Object.freeze({ ...receipt, ...verdict, sentPreservationCrops, durationMs: Date.now() - start, error: null,
      inputTokens: usage?.inputTokens ?? null, outputTokens: usage?.outputTokens ?? null, cachedInputTokens: usage?.cachedInputTokens ?? null });
  } catch (error) {
    const message = error instanceof GeneralImageModelTurnError ? error.detail ?? error.message
      : error instanceof SyntaxError ? 'Judge returned invalid JSON.' : error instanceof Error ? error.message : 'Judge call failed.';
    return Object.freeze({
      ...receipt,
      ...failedJudgeVerdict(input.task, message),
      sentPreservationCrops,
      durationMs: Date.now() - start,
    });
  }
}

function readSolJudgeUsage(stdout: Uint8Array) {
  for (const row of new TextDecoder().decode(stdout).split(/\r?\n/).reverse()) {
    try {
      const event: unknown = JSON.parse(row);
      if (isRecord(event) && event.type === 'turn.completed') return codexCliModelUsage(event, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    } catch {
      // A diagnostic line can coexist with the CLI's final usage event.
    }
  }
  return null;
}

function prepareGeminiJudgeRequest(input: JudgeInput) {
  const evidence = prepareJudgeEvidence(input);
  const body = JSON.stringify({
    systemInstruction: {
      parts: [{ text: JUDGE_INSTRUCTIONS }],
    },
    contents: [{
      role: 'user',
      parts: [
        ...evidence.images.flatMap(image => [
          { text: image.caption },
          { inlineData: { mimeType: 'image/png', data: Buffer.from(image.bytes).toString('base64') } },
        ]),
        { text: evidence.prompt },
      ],
    }],
    generationConfig: {
      responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: GEMINI_JUDGE_RESPONSE_SCHEMA } },
      maxOutputTokens: JUDGE_MAX_OUTPUT_TOKENS,
      thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false },
    },
    serviceTier: 'standard',
    store: false,
  });
  if (Buffer.byteLength(body) > GEMINI_MAX_INLINE_REQUEST_BYTES) {
    throw new Error('Judge evidence exceeds the Gemini inline request limit.');
  }
  return { body, crops: evidence.crops };
}

/** Evaluates one result with Gemini, reserving and settling token costs against the bench budget. */
export async function runMultimodalJudge(input: JudgeInput & {
  readonly budgetTaskRunId?: string;
  readonly budget: EvalBudgetTracker;
  readonly apiKey: string;
  readonly model?: string;
  readonly fetcher?: typeof fetch;
  readonly waitForCapacityMs?: number;
}): Promise<JudgeResult> {
  const model = input.model ?? GEMINI_LATEST_MODEL;
  const fetcher = input.fetcher ?? fetch;
  const startedAt = Date.now();

  if (!input.apiKey.trim()) {
    return Object.freeze({
      model,
      sentPreservationCrops: [],
      overallPass: false,
      checks: input.task.rubric.map(r => Object.freeze({ id: r.id, pass: false, reason: 'Judge skipped: missing Gemini API key.' })),
      summary: 'Judge skipped: missing Gemini API key.',
      inputTokens: null,
      outputTokens: null,
      settledMicros: 0,
      durationMs: Date.now() - startedAt,
      error: 'missing-api-key',
    });
  }

  let request: ReturnType<typeof prepareGeminiJudgeRequest>;
  try {
    request = prepareGeminiJudgeRequest(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Judge evidence could not be prepared.';
    return Object.freeze({
      model,
      ...failedJudgeVerdict(input.task, message),
      sentPreservationCrops: [],
      inputTokens: null,
      outputTokens: null,
      settledMicros: 0,
      durationMs: Date.now() - startedAt,
    });
  }

  const holdMicros = judgeHoldMicros(model);
  const reserveInput = {
    taskRunId: input.budgetTaskRunId ?? input.runKey,
    kind: 'judge' as const,
    holdMicros,
    note: `judge ${model}`,
  };
  const admissionSignal = input.signal && input.quota
    ? AbortSignal.any([input.signal, input.quota.signal])
    : input.signal ?? input.quota?.signal;
  admissionSignal?.throwIfAborted();
  const callId = (input.waitForCapacityMs ?? 0) > 0
    ? await input.budget.reserveAtomicWaiting(reserveInput, {
        maxWaitMs: input.waitForCapacityMs,
        signal: admissionSignal,
      })
    : await input.budget.reserveAtomic(reserveInput);
  if (admissionSignal?.aborted) {
    await input.budget.releaseUnsentAtomic(callId, 'Stopped before judge dispatch');
    admissionSignal.throwIfAborted();
  }

  let settledMicros = holdMicros;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  const signal = judgeSignal(input.signal);
  const sentPreservationCrops = signal.aborted ? [] : request.crops;

  try {
    const response = await fetcher(`${GEMINI_ENDPOINT}${model}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': input.apiKey.trim(),
        'Content-Type': 'application/json',
      },
      body: request.body,
      redirect: 'error',
      signal,
    });

    if (!response.ok) {
      if (response.status === 402 || response.status === 429) input.quota?.onRefusal(response.status);
      await response.body?.cancel();
      await input.budget.settleFailClosedAtomic(callId, `judge HTTP ${response.status}`);
      return Object.freeze({
        model,
        sentPreservationCrops,
        overallPass: false,
        checks: input.task.rubric.map(r => Object.freeze({ id: r.id, pass: false, reason: `Judge HTTP ${response.status}.` })),
        summary: `Judge call failed with HTTP ${response.status}.`,
        inputTokens: null,
        outputTokens: null,
        settledMicros: holdMicros,
        durationMs: Date.now() - startedAt,
        error: `http-${response.status}`,
      });
    }

    const payload = await boundedGeminiJson(response, 1024 * 1024);
    if (!isRecord(payload)) throw new Error('Judge response was not a JSON object.');

    const usage = parseGeminiProviderUsage(payload.usageMetadata, model, 64_000, 8192);
    if (usage) {
      inputTokens = usage.inputTokens;
      outputTokens = usage.outputTokens;
      settledMicros = usage.estimatedCostMicros;
      await input.budget.settleAtomic(callId, settledMicros, `judge ${inputTokens}in/${outputTokens}out`);
    } else if (isRecord(payload.usageMetadata)) {
      const promptTok = typeof payload.usageMetadata.promptTokenCount === 'number' ? payload.usageMetadata.promptTokenCount : 0;
      const candTok = typeof payload.usageMetadata.candidatesTokenCount === 'number' ? payload.usageMetadata.candidatesTokenCount : 0;
      const thoughtTok = typeof payload.usageMetadata.thoughtsTokenCount === 'number' ? payload.usageMetadata.thoughtsTokenCount : 0;
      if (promptTok > 0 && candTok >= 0) {
        inputTokens = promptTok;
        outputTokens = candTok + thoughtTok;
        settledMicros = upperGeminiModelCostMicros(model, inputTokens, outputTokens);
        await input.budget.settleAtomic(callId, settledMicros, `judge fallback-usage ${inputTokens}in/${outputTokens}out`);
      } else {
        await input.budget.settleFailClosedAtomic(callId, 'judge missing usageMetadata');
      }
    } else {
      await input.budget.settleFailClosedAtomic(callId, 'judge missing usageMetadata');
    }

    const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
    const first = candidates[0];
    const content = isRecord(first) && isRecord(first.content) ? first.content : null;
    const parts = content && Array.isArray(content.parts) ? content.parts : [];
    const text = parts
      .filter((p): p is Record<string, unknown> => isRecord(p) && typeof p.text === 'string' && p.thought !== true)
      .map(p => p.text as string)
      .join('');
    return Object.freeze({
      model,
      ...parseJudgeVerdict(text, input.task),
      sentPreservationCrops,
      inputTokens,
      outputTokens,
      settledMicros,
      durationMs: Date.now() - startedAt,
      error: null,
    });
  } catch (error) {
    await input.budget.settleFailClosedAtomic(callId, error instanceof Error ? error.message.slice(0, 120) : 'judge-error');
    return Object.freeze({
      model,
      sentPreservationCrops,
      overallPass: false,
      checks: input.task.rubric.map(r => Object.freeze({ id: r.id, pass: false, reason: 'Judge call errored.' })),
      summary: error instanceof Error ? error.message : 'Judge call failed.',
      inputTokens,
      outputTokens,
      settledMicros: holdMicros,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : 'judge-error',
    });
  }
}
