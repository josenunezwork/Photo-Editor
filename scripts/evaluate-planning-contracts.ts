import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { extractAiTreatmentRecipeProposal } from '../src/lib/automation/project/aiTreatmentPlan';
import { parseAiTreatmentPlanningDto } from '../src/lib/automation/project/aiTreatmentPlanningContract';
import { projectIntentFollowUpInstruction, projectIntentMissingFunctionCallRetryInstruction, projectIntentPlanningInstruction, projectIntentSystemInstruction } from '../src/lib/automation/project/projectIntentDisclosure';
import { compileProjectIntentPlanningDto, parseProjectIntentPlanningDto, projectIntentCapabilityIndex, projectIntentDescribeToolResult } from '../src/lib/automation/project/projectIntentPlanningContract';
import { resolveGeminiPlanningProfile } from '../src/lib/automation/provider/providerDefaults';
import { runOpenAiAutomationInstruction, type OpenAiResponsesRequest } from '../src/lib/automation/provider/responsesProtocol';
import { aiTreatmentPlanningToolDefinitionsForRound, projectIntentPlanningToolDefinitionsForRound } from '../src/lib/automation/recipe/toolCatalog';
import { createProjectIntentPlannerHarnessOptions } from './local-planning-harness-contract';
import { assertSingleLocalAiTreatmentFunctionCall, localAiTreatmentCompilerInstructions, localAiTreatmentPlannerHarnessOptions } from './local-ai-companion-plugin';

const root = resolve(import.meta.dirname, '..');
export const planningContractReportPath = resolve(root, 'automation-agent-kit/validation/planning-contract-report.json');
const encoder = new TextEncoder();
const forbiddenSentinel = 'FORBIDDEN_MATRIX_SENTINEL_7f8c';

type Outcome = 'accepted' | 'capability-gap' | 'rejected';
interface MatrixEntry {
  configuredOutputTokenCeiling: number;
  /** Closed repair events, not ordinary provider continuations. */
  correctionCount: number;
  forbiddenSentinelLeak: boolean;
  /** Number of follow-up provider requests after the initial request. */
  followUpCount: number;
  imageRetained: boolean;
  liveProviderCalls: 0;
  outcome: Outcome;
  profile: 'fast' | 'reasoning';
  promptFingerprint: string;
  requests: number;
  route: 'ai-treatment' | 'project-intent';
  schemaFingerprint: string;
  terminalRound: number | null;
  toolNamesByRound: string[][];
  utf8RequestBytes: number[];
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex').slice(0, 16);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

/** Hash only metadata-safe closed tool contract material, never requests or outputs. */
export function closedSchemaFingerprint(requests: readonly Pick<OpenAiResponsesRequest, 'tool_choice' | 'tools'>[]): string {
  return fingerprint(requests.map((request) => ({
    toolChoice: request.tool_choice,
    tools: request.tools.map((tool) => ({ description: tool.description, name: tool.name, parameters: tool.parameters })),
  })));
}

function call(name: string, arguments_: unknown, id: string) {
  return { output: [{ arguments: JSON.stringify(arguments_), call_id: id, name, type: 'function_call' }] };
}

const validAi = { lookPresetIds: ['vivid'], photoActionIds: ['denoise'], resizeSteps: [], textLayers: [] };
const invalidAi = { ...validAi, unsafe: forbiddenSentinel };
const validProject = { capabilityGaps: [{ capability: 'Requires an unsupported local review step.' }], oneOffActions: [] };
const invalidProject = { capabilityGaps: [], oneOffActions: [{ arguments: { id: 42 }, toolName: 'gimpshop.run_editor_command' }] };
const projectContext = { project: { id: 'matrix-project', version: 1 }, representativeTargetId: 'matrix-target', targets: [{ id: 'matrix-target', version: 1 }] };

async function runCase(name: string, route: MatrixEntry['route'], profile: MatrixEntry['profile'], responses: unknown[]): Promise<[string, MatrixEntry]> {
  const planningRoute = resolveGeminiPlanningProfile(profile);
  const requests: OpenAiResponsesRequest[] = [];
  const correctionRounds = new Set<number>();
  const responder = async (request: OpenAiResponsesRequest) => {
    requests.push(request);
    const response = responses[requests.length - 1];
    if (!response) throw new Error('Synthetic matrix responder was called more times than configured.');
    return route === 'ai-treatment' ? assertSingleLocalAiTreatmentFunctionCall(response) : response;
  };
  const options = route === 'ai-treatment'
    ? {
      instruction: 'Synthetic AI Treatment contract matrix goal.',
      model: planningRoute.model,
      systemInstructions: localAiTreatmentCompilerInstructions(),
      ...localAiTreatmentPlannerHarnessOptions(planningRoute, aiTreatmentPlanningToolDefinitionsForRound, extractAiTreatmentRecipeProposal, parseAiTreatmentPlanningDto),
    }
    : {
      instruction: projectIntentPlanningInstruction('Synthetic Project Intent contract matrix goal.', 1, projectIntentCapabilityIndex()),
      model: planningRoute.model,
      followUpInstruction: projectIntentFollowUpInstruction('Synthetic Project Intent contract matrix goal.', 1),
      systemInstructions: projectIntentSystemInstruction(),
      ...createProjectIntentPlannerHarnessOptions({
        context: projectContext,
        dependencies: { capabilities: projectIntentCapabilityIndex, compile: compileProjectIntentPlanningDto, describe: projectIntentDescribeToolResult, parse: parseProjectIntentPlanningDto, toolDefinitionsForRound: projectIntentPlanningToolDefinitionsForRound },
        maxOutputTokens: planningRoute.maxOutputTokens,
        maxRounds: planningRoute.maxRounds,
        missingFunctionCallRetryInstruction: projectIntentMissingFunctionCallRetryInstruction(),
        onCompiledPlan: () => undefined,
      }),
    };
  let result: Awaited<ReturnType<typeof runOpenAiAutomationInstruction>> | null = null;
  try {
    result = await runOpenAiAutomationInstruction({
      ...options,
      imageContexts: [{ imageUrl: 'data:image/png;base64,AA==', role: 'target' }],
      onActivity: (activity) => {
        if (activity.stage === 'correction') correctionRounds.add(activity.round);
      },
      respond: responder,
    } as Parameters<typeof runOpenAiAutomationInstruction>[0]);
  } catch { /* Rejection is the tested terminal outcome. */ }
  const serialized = requests.map((request) => JSON.stringify(request));
  const tools = requests.map((request) => request.tools.map((tool) => tool.name));
  if (requests.some((request) => request.model !== planningRoute.model)) {
    throw new Error('Planning contract matrix request model drifted from the resolved ' + profile + ' route.');
  }
  const capabilityGap = result?.terminalFunctionCall?.name === 'gimpshop_report_capability_gap';
  const entry: MatrixEntry = {
    configuredOutputTokenCeiling: requests.length * planningRoute.maxOutputTokens,
    correctionCount: correctionRounds.size,
    // The harness retains same-provider function history deliberately. This
    // checks the replacement correction prompt, which must not echo rejected
    // provider arguments into newly authored instruction content.
    forbiddenSentinelLeak: requests.slice(1).some((request) => JSON.stringify(request.input[0]).includes(forbiddenSentinel)),
    followUpCount: Math.max(0, requests.length - 1),
    imageRetained: serialized.every((request) => request.includes('data:image/png;base64,AA==')),
    liveProviderCalls: 0,
    outcome: result ? (capabilityGap ? 'capability-gap' : 'accepted') : 'rejected',
    profile,
    promptFingerprint: fingerprint(options.instruction),
    requests: requests.length,
    route,
    schemaFingerprint: closedSchemaFingerprint(requests),
    terminalRound: result?.rounds ?? null,
    toolNamesByRound: tools,
    utf8RequestBytes: serialized.map((request) => encoder.encode(request).byteLength),
  };
  return [name, entry];
}

export async function evaluatePlanningContracts(): Promise<Record<string, MatrixEntry>> {
  const cases: Array<[string, MatrixEntry['route'], MatrixEntry['profile'], unknown[]]> = [
    ['ai-valid-first-round', 'ai-treatment', 'fast', [call('gimpshop_apply_recipe', validAi, 'ai-valid')]],
    ['ai-invalid-dto-valid', 'ai-treatment', 'fast', [call('gimpshop_apply_recipe', invalidAi, 'ai-invalid'), call('gimpshop_apply_recipe', validAi, 'ai-valid')]],
    ['ai-no-call-valid', 'ai-treatment', 'fast', [{ output: [], output_text: 'no call' }, call('gimpshop_apply_recipe', validAi, 'ai-valid')]],
    ['ai-no-call-invalid-third-not-consumed', 'ai-treatment', 'reasoning', [{ output: [], output_text: 'no call' }, call('gimpshop_apply_recipe', invalidAi, 'ai-invalid'), call('gimpshop_apply_recipe', validAi, 'must-not-consume')]],
    ['project-valid', 'project-intent', 'fast', [call('gimpshop_submit_project_intent', validProject, 'project-valid')]],
    ['project-describe-valid', 'project-intent', 'reasoning', [call('gimpshop_describe_tool', { tool: 'gimpshop.run_editor_command' }, 'describe'), call('gimpshop_submit_project_intent', validProject, 'project-valid')]],
    ['project-invalid-valid', 'project-intent', 'reasoning', [call('gimpshop_submit_project_intent', invalidProject, 'project-invalid'), call('gimpshop_submit_project_intent', validProject, 'project-valid')]],
    ['project-describe-invalid-valid', 'project-intent', 'reasoning', [call('gimpshop_describe_tool', { tool: 'gimpshop.run_editor_command' }, 'describe'), call('gimpshop_submit_project_intent', invalidProject, 'project-invalid'), call('gimpshop_submit_project_intent', validProject, 'project-valid')]],
    ['project-no-call-invalid-third-not-consumed', 'project-intent', 'reasoning', [{ output: [], output_text: 'no call' }, call('gimpshop_submit_project_intent', invalidProject, 'project-invalid'), call('gimpshop_submit_project_intent', validProject, 'must-not-consume')]],
    ['reject-prose-call', 'ai-treatment', 'fast', [{ ...call('gimpshop_apply_recipe', validAi, 'prose-call'), output_text: 'prose is rejected' }]],
    ['reject-nested-prose-with-empty-top-level', 'ai-treatment', 'fast', [{ output: [{ ...call('gimpshop_apply_recipe', validAi, 'nested-prose').output[0], }, { content: [{ text: 'nested provider prose', type: 'output_text' }], type: 'message' }], output_text: '' }]],
    ['reject-multiple-calls', 'ai-treatment', 'fast', [{ output: [...(call('gimpshop_apply_recipe', validAi, 'one').output), ...(call('gimpshop_apply_recipe', validAi, 'two').output)] }]],
    ['reject-unsafe-authority', 'project-intent', 'fast', [call('gimpshop_submit_project_intent', { ...validProject, project: { id: forbiddenSentinel } }, 'unsafe')]],
    ['reject-oversize', 'ai-treatment', 'fast', [call('gimpshop_apply_recipe', { ...validAi, textLayers: [{ content: 'x'.repeat(16_385) }] }, 'oversize')]],
  ];
  return Object.fromEntries(await Promise.all(cases.map(([name, route, profile, responses]) => runCase(name, route, profile, responses))));
}

export async function planningContractReportText(): Promise<string> {
  return JSON.stringify({ format: 1, matrix: await evaluatePlanningContracts(), note: 'Configured output-token ceilings are limits, not actual token usage, cost, or quality.', syntheticOnly: true }, null, 2) + '\n';
}

export function assertPlanningContractReportText(actual: string, expected: string): void {
  if (actual !== expected) throw new Error('Planning contract report is stale. Run npm run automation:planning-contracts.');
}

export async function writePlanningContractReport(check = false): Promise<void> {
  const payload = await planningContractReportText();
  if (check) {
    assertPlanningContractReportText(readFileSync(planningContractReportPath, 'utf8'), payload);
    return;
  }
  mkdirSync(dirname(planningContractReportPath), { recursive: true });
  writeFileSync(planningContractReportPath, payload);
}

if (process.env.PLANNING_CONTRACT_CLI === '1') {
  if (process.argv.includes('--check')) await writePlanningContractReport(true);
  else await writePlanningContractReport();
}
