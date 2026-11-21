import { Buffer } from 'node:buffer';
import { GEMINI_LATEST_MODEL } from '@/lib/automation/provider/providerDefaults';
import { isRecord } from '@/lib/guards';
import { boundedGeminiJson, parseGeminiProviderUsage, upperGeminiModelCostMicros } from '../generalImageWorker/geminiProviderRouting';
import { CODEX_CLI_DEFAULT_EXECUTABLE, runCodexCliProcess, verifyCodexExecutable } from '../generalImageWorker/codexCliProcess';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import type { EvalBudgetTracker } from './budget';
import { encodePngBytes, resizeRgbaBilinear, type RgbaImage } from './imageIo';
import type { EvalTaskDefinition, JudgeCheckVerdict, JudgeResult } from './types';

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1/models/';
const JUDGE_MAX_INPUT_TOKENS = 16_000;
const JUDGE_MAX_OUTPUT_TOKENS = 2048;
const JUDGE_MAX_LONG_EDGE = 1024;

export type EvalJudgeProvider = 'gemini' | 'codex-cli';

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
  return upperGeminiModelCostMicros(model, JUDGE_MAX_INPUT_TOKENS, JUDGE_MAX_OUTPUT_TOKENS);
}

interface JudgeInput {
  readonly task: EvalTaskDefinition;
  readonly runKey: string;
  readonly source: RgbaImage;
  readonly result: RgbaImage;
  readonly signal?: AbortSignal;
}

function judgePrompt(input: JudgeInput): string {
  const rubricLines = input.task.rubric.map(item => `- ${item.id}: ${item.check}`).join('\n');
  return [
    `Task ID: ${input.task.id} (${input.task.category})`,
    `User request: "${input.task.prompt}"`,
    `Source native dimensions: ${input.source.width}x${input.source.height}`,
    `Result native dimensions: ${input.result.width}x${input.result.height}`,
    '',
    'Image 1 is the SOURCE photo. Image 2 is the RESULT photo.',
    'Evaluate strictly as a meticulous commercial photo retoucher. Do not give credit for partial or fake fixes.',
    'If the task asks to preserve the product/people/background, fail any check where unintended collateral edits, blurs, smears, or invented details occurred.',
    'Return strict JSON with one entry in "checks" for every rubric id below, with a single-sentence reason each.',
    '',
    'Rubric checks:',
    rubricLines,
  ].join('\n');
}

function parseJudgeVerdict(text: string, task: EvalTaskDefinition): Pick<JudgeResult, 'overallPass' | 'checks' | 'summary'> {
  if (!text.trim()) throw new Error('Judge returned empty text.');

  const parsed = JSON.parse(text) as unknown;
  if (!isRecord(parsed) || !Array.isArray(parsed.checks)) throw new Error('Judge JSON missing checks array.');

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
  try {
    signal.throwIfAborted();
    const path = CODEX_CLI_DEFAULT_EXECUTABLE;
    const [bytes, sha256, versionLine] = (await installedPlannerProfile('codex-cli', path, { PATH: process.env.PATH })).split(':');
    if (!bytes || !sha256 || !versionLine || !/^codex-cli [0-9.]+$/.test(versionLine)) throw new Error('Invalid Codex CLI version.');
    const executable = await verifyCodexExecutable(path, signal, deadline, { bytes: Number(bytes), sha256, versionLine, version: versionLine.slice('codex-cli '.length) });
    const processResult = await runCodexCliProcess({
      executable,
      model: CODEX_JUDGE_MODEL,
      effort: 'high',
      serviceTier: 'fast',
      subscriptionOnly: true,
      deadline,
      prompt: [JUDGE_INSTRUCTIONS, judgePrompt(input)].join('\n\n'),
      schemaText: JSON.stringify(JUDGE_RESPONSE_SCHEMA),
      images: [
        { name: 'image-01.png', bytes: prepareJudgeImage(input.source) },
        { name: 'image-02.png', bytes: prepareJudgeImage(input.result) },
      ],
    }, signal);
    if (processResult.usageLimited) throw new Error('Codex CLI subscription usage limit reached.');
    if (processResult.receipt.exitCode !== 0 || processResult.receipt.failure) {
      throw new Error(`Codex CLI judge failed (${processResult.receipt.failure ?? 'exit'}).`);
    }
    const verdict = parseJudgeVerdict(new TextDecoder('utf-8', { fatal: true }).decode(processResult.lastMessage), input.task);
    return Object.freeze({ ...receipt, ...verdict, durationMs: Date.now() - start, error: null });
  } catch (error) {
    const message = error instanceof SyntaxError ? 'Judge returned invalid JSON.' : error instanceof Error ? error.message : 'Judge call failed.';
    return Object.freeze({
      ...receipt,
      overallPass: false,
      checks: input.task.rubric.map(item => Object.freeze({ id: item.id, pass: false, reason: 'Judge call errored.' })),
      summary: message,
      durationMs: Date.now() - start,
      error: message,
    });
  }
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

  const holdMicros = judgeHoldMicros(model);
  const reserveInput = {
    taskRunId: input.budgetTaskRunId ?? input.runKey,
    kind: 'judge' as const,
    holdMicros,
    note: `judge ${model}`,
  };
  const callId = (input.waitForCapacityMs ?? 0) > 0
    ? await input.budget.reserveAtomicWaiting(reserveInput, {
        maxWaitMs: input.waitForCapacityMs,
        signal: input.signal,
      })
    : await input.budget.reserveAtomic(reserveInput);

  const sourceB64 = Buffer.from(prepareJudgeImage(input.source)).toString('base64');
  const resultB64 = Buffer.from(prepareJudgeImage(input.result)).toString('base64');

  const body = {
    systemInstruction: {
      parts: [{ text: JUDGE_INSTRUCTIONS }],
    },
    contents: [{
      role: 'user',
      parts: [
        { text: 'Image 1: SOURCE' },
        { inlineData: { mimeType: 'image/png', data: sourceB64 } },
        { text: 'Image 2: RESULT' },
        { inlineData: { mimeType: 'image/png', data: resultB64 } },
        { text: judgePrompt(input) },
      ],
    }],
    generationConfig: {
      responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: GEMINI_JUDGE_RESPONSE_SCHEMA } },
      maxOutputTokens: JUDGE_MAX_OUTPUT_TOKENS,
      thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false },
    },
    serviceTier: 'standard',
    store: false,
  };

  let settledMicros = holdMicros;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;

  try {
    const response = await fetcher(`${GEMINI_ENDPOINT}${model}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': input.apiKey.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: judgeSignal(input.signal),
    });

    if (!response.ok) {
      await response.body?.cancel();
      await input.budget.settleFailClosedAtomic(callId, `judge HTTP ${response.status}`);
      return Object.freeze({
        model,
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
