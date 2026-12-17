import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { isRecord } from '@/lib/guards';
import { AGY_CLI_DEFAULT_EXECUTABLE, runAgyCliProcess, verifyAgyExecutable } from '../generalImageWorker/agyCliProcess';
import {
  AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_EFFORT, AGY_ACP_ID_SET_MODEL,
  agyCliModelUsage, extractAgyJsonText, type AgyPromptBlock,
} from '../generalImageWorker/agyCliProtocol';
import { runClaudeCliProcess, verifyClaudeExecutable } from '../generalImageWorker/claudeCliProcess';
import { parseClaudeStream } from '../generalImageWorker/claudeCliProtocol';
import { CODEX_CLI_DEFAULT_EXECUTABLE, codexProcessRefusalCause, runCodexCliProcess, verifyCodexExecutable, type CodexProcessResult } from '../generalImageWorker/codexCliProcess';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import { CODEX_JUDGE_MODEL, prepareJudgeEvidence, type JudgeInput } from './judge';
import type { RecordedModelUsage } from './types';

export const JUDGE_FAMILIES = ['codex-cli', 'agy-cli', 'claude-cli'] as const;
export type JudgeFamily = typeof JUDGE_FAMILIES[number];
export type CheckLabel = 'pass' | 'fail' | 'uncertain';

export const CALIBRATION_MODELS: Readonly<Record<JudgeFamily, string>> = {
  'codex-cli': CODEX_JUDGE_MODEL,
  'agy-cli': 'gemini-4-neon-medium',
  'claude-cli': 'claude-opus-5-5',
};
const TIMEOUT_MS = 120_000;
const INSTRUCTIONS = 'You are an independent commercial photo-retouching quality judge. Judge only the provided images. Do not use tools. Output strict JSON only.';
const SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  required: ['checks'],
  properties: {
    checks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'label', 'reason'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string', enum: ['pass', 'fail', 'uncertain'] },
          reason: { type: 'string' },
        },
      },
    },
  },
});

export interface CalibrationCheck {
  readonly id: string;
  readonly label: CheckLabel;
  readonly reason: string;
}

export function calibrationEvidence(input: JudgeInput, blindId: string) {
  const offset = createHash('sha256').update(blindId).digest().readUInt32BE() % 100;
  const evidence = prepareJudgeEvidence(input, number => `image-${String((offset + 37 * number) % 100).padStart(2, '0')}.png`);
  return {
    ...evidence,
    prompt: [
      INSTRUCTIONS, evidence.prompt,
      'Use pass when the full check is visibly met, fail when visibly contradicted, and uncertain when the evidence cannot resolve it.',
      `Output schema: ${SCHEMA}`,
    ].join('\n\n'),
  };
}

export function parseCalibrationChecks(answer: string, requiredIds: readonly string[]): CalibrationCheck[] {
  const raw: unknown = JSON.parse(answer);
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !Array.isArray(raw.checks)) throw new Error('Invalid judge response envelope.');
  const byId = new Map<string, CalibrationCheck>();
  for (const check of raw.checks) {
    if (!isRecord(check) || Object.keys(check).length !== 3 || typeof check.id !== 'string' || !requiredIds.includes(check.id)
      || byId.has(check.id) || !['pass', 'fail', 'uncertain'].includes(String(check.label)) || typeof check.label !== 'string'
      || typeof check.reason !== 'string' || !check.reason.trim()) throw new Error('Invalid judge check.');
    byId.set(check.id, { id: check.id, label: check.label as CheckLabel, reason: check.reason.trim() });
  }
  if (byId.size !== requiredIds.length) throw new Error('Judge omitted a check.');
  return requiredIds.map(id => byId.get(id)!);
}

type Evidence = Pick<ReturnType<typeof calibrationEvidence>, 'images' | 'prompt'>;

function imageParts(evidence: Evidence) {
  return evidence.images.map(image => ({ caption: image.caption, data: Buffer.from(image.bytes).toString('base64') }));
}

export function readAgyCalibrationAnswer(stdout: Uint8Array, observeUsage?: (usage: RecordedModelUsage | null) => void): string {
  const replies = new Set<number>();
  const required = [AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_MODEL, AGY_ACP_ID_PROMPT];
  const expected = [...required, AGY_ACP_ID_SET_EFFORT];
  const parts: string[] = [];
  let session: string | undefined;
  let usage: RecordedModelUsage | null = null;
  for (const line of new TextDecoder('utf-8', { fatal: true }).decode(stdout).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const frame: unknown = JSON.parse(line);
    if (!isRecord(frame) || frame.jsonrpc !== '2.0' || frame.error !== undefined || replies.has(AGY_ACP_ID_PROMPT)) throw new Error('Invalid ACP frame.');
    if (frame.method === 'session/update' && isRecord(frame.params) && isRecord(frame.params.update)) {
      const { update, sessionId } = frame.params;
      if ((session !== undefined && sessionId !== session) || typeof update.sessionUpdate !== 'string'
        || update.sessionUpdate.startsWith('tool_')) throw new Error('Unexpected ACP session activity.');
      if (update.sessionUpdate === 'agent_message_chunk') {
        if (!isRecord(update.content) || update.content.type !== 'text' || typeof update.content.text !== 'string') throw new Error('Invalid ACP content.');
        parts.push(update.content.text);
      }
      continue;
    }
    if (frame.method !== undefined || typeof frame.id !== 'number' || !expected.includes(frame.id) || replies.has(frame.id)
      || !isRecord(frame.result)) throw new Error('Unexpected ACP reply.');
    if (frame.id === AGY_ACP_ID_SESSION_NEW) {
      if (typeof frame.result.sessionId !== 'string' || !frame.result.sessionId) throw new Error('Missing ACP session.');
      session = frame.result.sessionId;
    }
    if (frame.id === AGY_ACP_ID_PROMPT) {
      if (frame.result.stopReason !== 'end_turn') throw new Error('ACP turn incomplete.');
      usage = agyCliModelUsage(frame.result.usage);
    }
    replies.add(frame.id);
  }
  const answer = extractAgyJsonText(parts.join(''));
  if (!session || !required.every(id => replies.has(id)) || answer === null) throw new Error('Incomplete ACP transcript.');
  observeUsage?.(usage);
  return answer;
}

export function readClaudeCalibrationAnswer(stdout: Uint8Array, model: string): string {
  const stream = parseClaudeStream(new TextDecoder('utf-8', { fatal: true }).decode(stdout), model);
  const { item } = stream;
  if (stream.terminalCount !== 1 || stream.malformedEvents || stream.toolAttempts || stream.postTerminalMessages
    || stream.postAcknowledgementAssistantFrames || stream.assistantModelMismatch || stream.assistantFrames < 1 || stream.serializationCalls === 0
    || stream.acknowledgementCount !== 1 || !item || item.subtype !== 'success' || item.is_error !== false
    || item.stop_reason !== 'tool_use' || item.terminal_reason !== 'completed' || item.num_turns !== stream.serializationCalls + 1
    || !Array.isArray(item.permission_denials) || item.permission_denials.length !== 0
    || (isRecord(item.subagent_stats) && item.subagent_stats.spawned !== 0)
    || !isRecord(item.structured_output) || !isDeepStrictEqual(stream.toolInput, item.structured_output)) {
    throw new Error('Invalid Claude judge transcript.');
  }
  return JSON.stringify(item.structured_output);
}

// rejudge.ts and judgeAgreement.ts halt at once on "subscription limit"; a used-up quota must keep tripping them.
export function codexCalibrationFailure(result: CodexProcessResult): string {
  const cause = codexProcessRefusalCause(result);
  return `Codex judge failed (${result.receipt.failure ?? (cause === 'provider-quota' ? 'subscription limit' : cause) ?? 'exit'}).`;
}

export interface CalibrationJudge {
  readonly family: JudgeFamily;
  readonly model: string;
  readonly executableProfile: string;
  readonly dispatch: (evidence: Evidence, signal: AbortSignal, observeUsage?: (usage: RecordedModelUsage | null) => void) => Promise<string>;
}

/** Opens only subscription transports and pins each executable for the life of this run. */
export async function openCalibrationJudge(
  family: JudgeFamily, signal: AbortSignal, agyEffort: 'low' | 'medium' = 'medium',
): Promise<CalibrationJudge> {
  const model = family === 'agy-cli' && agyEffort === 'low' ? 'gemini-4-neon-low' : CALIBRATION_MODELS[family];
  const path = family === 'codex-cli' ? CODEX_CLI_DEFAULT_EXECUTABLE
    : family === 'agy-cli' ? AGY_CLI_DEFAULT_EXECUTABLE : join(homedir(), '.local', 'bin', 'claude');
  const deadline = performance.now() + TIMEOUT_MS;
  const profile = await installedPlannerProfile(family, path, { PATH: process.env.PATH });
  const [byteText, sha256, versionLine] = profile.split(':');
  if (!byteText || !sha256) throw new Error('Invalid CLI profile.');
  const bytes = Number(byteText);

  if (family === 'codex-cli') {
    if (!versionLine || !/^codex-cli [0-9.]+$/.test(versionLine)) throw new Error('Invalid Codex CLI version.');
    const executable = await verifyCodexExecutable(path, signal, deadline, { bytes, sha256, versionLine, version: versionLine.slice('codex-cli '.length) });
    return { family, model, executableProfile: profile, async dispatch(evidence, turnSignal) {
      const result = await runCodexCliProcess({
        executable, model, effort: 'high', serviceTier: 'fast', subscriptionOnly: true,
        deadline: performance.now() + TIMEOUT_MS, schemaText: SCHEMA, prompt: evidence.prompt, images: evidence.images,
      }, turnSignal);
      if (result.receipt.exitCode !== 0 || result.receipt.failure) {
        throw new Error(codexCalibrationFailure(result));
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(result.lastMessage);
    } };
  }

  if (family === 'agy-cli') {
    if (!versionLine || !/^[0-9.]+$/.test(versionLine) || !model.startsWith('gemini-')) throw new Error('Invalid agy Gemini configuration.');
    const executable = await verifyAgyExecutable(path, signal, deadline, { bytes, sha256, versionLine, version: versionLine });
    return { family, model, executableProfile: profile, async dispatch(evidence, turnSignal, observeUsage) {
      const promptBlocks: AgyPromptBlock[] = [{ type: 'text', text: evidence.prompt }];
      for (const part of imageParts(evidence)) {
        promptBlocks.push({ type: 'text', text: part.caption }, { type: 'image', mimeType: 'image/png', data: part.data });
      }
      const result = await runAgyCliProcess({
        executable, model, effort: agyEffort, systemAppend: INSTRUCTIONS, promptBlocks,
        deadline: performance.now() + TIMEOUT_MS,
      }, turnSignal);
      if (result.receipt.exitCode !== 0 || result.receipt.failure || result.receipt.permissionDenials) {
        throw new Error(`agy judge failed (${result.usageLimited ? 'subscription limit' : result.notSignedIn ? 'sign-in required' : result.receipt.failure ?? 'exit'}).`);
      }
      return readAgyCalibrationAnswer(result.stdout, observeUsage);
    } };
  }

  // Check the auth class in the same stripped environment used for Claude turns.
  const auth = await promisify(execFile)(path, ['auth', 'status', '--json'], {
    cwd: tmpdir(), env: { HOME: process.env.HOME, PATH: process.env.PATH, USER: process.env.USER, TMPDIR: process.env.TMPDIR },
    timeout: 15_000, maxBuffer: 16_384, signal,
  }).then(result => JSON.parse(result.stdout) as unknown, () => null);
  if (!isRecord(auth) || auth.loggedIn !== true || auth.authMethod !== 'claude.ai' || auth.apiProvider !== 'firstParty'
    || typeof auth.subscriptionType !== 'string' || !auth.subscriptionType) {
    throw new Error('Claude Code requires a signed-in first-party subscription.');
  }
  const executable = await verifyClaudeExecutable(path, signal, deadline, { bytes, sha256, version: 'installed' });
  return { family, model, executableProfile: profile, async dispatch(evidence, turnSignal) {
    const content: Record<string, unknown>[] = [{ type: 'text', text: evidence.prompt }];
    for (const part of imageParts(evidence)) {
      content.push({ type: 'text', text: part.caption }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: part.data } });
    }
    const result = await runClaudeCliProcess({
      executable, model, effort: 'low', maxOutputTokens: 2048, maxBudgetUsd: 1,
      system: INSTRUCTIONS, schemaText: SCHEMA, deadline: performance.now() + TIMEOUT_MS,
      input: JSON.stringify({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content } }) + '\n',
    }, turnSignal);
    if (result.receipt.exitCode !== 0 || result.receipt.failure) throw new Error(`Claude judge failed (${result.receipt.failure ?? 'exit'}).`);
    return readClaudeCalibrationAnswer(result.stdout, model);
  } };
}

export async function calibrateChecks(
  judge: CalibrationJudge, input: JudgeInput, blindId: string, signal: AbortSignal,
  observeUsage?: (usage: RecordedModelUsage | null) => void,
) {
  const evidence = calibrationEvidence(input, blindId);
  const answer = await judge.dispatch(evidence, signal, observeUsage);
  return parseCalibrationChecks(answer, input.task.rubric.map(check => check.id));
}

export async function preflightCalibrationJudge(judge: CalibrationJudge, signal: AbortSignal): Promise<void> {
  const width = 128;
  const height = 128;
  const raster = (edited: boolean) => ({
    width, height,
    data: Uint8Array.from({ length: width * height * 4 }, (_, i) => {
      const left = Math.floor(i / 4) % width < width / 2;
      return i % 4 === 3 || (left ? i % 4 === 0 : i % 4 === (edited ? 1 : 2)) ? 255 : 0;
    }),
  });
  const task: JudgeInput['task'] = {
    id: 'preflight', status: 'frontier', category: 'color-variant', photoPaths: [], approvedArea: 'engine-finds-it', cropBoxes: [],
    preservationCrops: [{ label: 'Right half', x: 64, y: 0, width: 64, height }],
    paidCallCap: 0, prompt: 'Change the right half from blue to green. Leave the left half unchanged.',
    rubric: [{ id: 'changed', check: 'The right half of RESULT is green.' }, { id: 'blue', check: 'The right half of RESULT is blue.' }],
  };
  const checks = await calibrateChecks(judge, {
    task, runKey: 'preflight', source: raster(false), result: raster(true),
  }, 'preflight', signal);
  if (checks[0]?.label !== 'pass' || checks[1]?.label !== 'fail') throw new Error('Judge image preflight did not identify the known crop colors.');
}
