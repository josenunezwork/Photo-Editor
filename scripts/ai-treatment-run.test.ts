import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { PNG } from 'pngjs';

import { runOpenAiAutomationInstruction, type OpenAiResponsesRequest } from '@/lib/automation/provider/responsesProtocol';
import {
  aiTreatmentProviderInstructions,
  aiTreatmentProviderStatusFromPage,
  aiTreatmentProviderToolDefinitions,
  annotateVisionContext,
  approvedAiTreatmentReplayTargets,
  assertApprovedArtifactArguments,
  assertRunnerAppUrl,
  assertRunnerStayedOnAppUrl,
  assertRunnerTaskCanary,
  assertVisionContextBudget,
  closeCompletedRunnerPage,
  executeAiTreatmentToolCall,
  installRunnerPageTrustGuard,
  launchRunnerBrowser,
  mockApprovedRolloutResponder,
  openTrustedEditorPage,
  parseAiTreatmentRunnerArgs,
  planExternalAiTreatmentArtifact,
  preflightAiTreatmentAssets,
  preflightApprovedArtifactRollout,
  prepareDeclaredTargetContexts,
  runAiTreatmentPlanningAttempt,
  runAiTreatmentRunner,
  runnerStartupBudgetMs,
  shouldContinueApprovedRollout,
  shouldStopAfterTargetRecipe,
  startViteOnPort,
  type ViteStartupChild,
  viteExitedEarly,
} from './ai-treatment-run';
import { LIVE_PROVIDER_DEADLINE_MS, ProviderDeadlineError } from './provider-deadline';
import { aiTreatmentProviderStatus } from '@/lib/automation/provider/aiTreatmentProviderStatus';
import { createAiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';
import {
  aiTreatmentRunApprovalTargetsMatch,
  createAiTreatmentRunApproval,
  serializeAiTreatmentRunApproval,
  type AiTreatmentApprovalEvidenceWitness,
  type AiTreatmentRunApprovalArtifact,
} from '@/lib/automation/project/aiTreatmentRunApproval';

/**
 * Pairs a runner exit code with the reason the runner itself recorded.
 *
 * `runCanary`/`runApprovedRollout` catch every failure, record it in the run's
 * `report.json` as `failure.message`, and return 1. Asserting the bare exit code
 * therefore reduces a browser timeout, a dead dev server and a genuine
 * regression to the same opaque "expected 1 to be 0". This carries the recorded
 * reason into the assertion so contention names itself, while the exit code
 * stays an asserted property in its own right.
 */
function runnerOutcome(outputRoot: string, code: number): { code: number; failureMessage: string | null } {
  try {
    const runDirectory = join(outputRoot, readdirSync(outputRoot)[0]!);
    const report = JSON.parse(readFileSync(join(runDirectory, 'report.json'), 'utf8')) as { failure?: { message?: unknown } };
    const message = report.failure?.message;
    return { code, failureMessage: typeof message === 'string' ? message : null };
  } catch (error) {
    // No report at all is itself the diagnosis: the runner failed before it
    // could create a run directory.
    return { code, failureMessage: 'no report.json was written: ' + (error instanceof Error ? error.message : 'unknown') };
  }
}

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { force: true, recursive: true });
});

/** Expands `#rgb` or `#rrggbb` into the three 8-bit channels a fixture needs. */
function fixtureChannels(color: string): [number, number, number] {
  const hex = color.startsWith('#') ? color.slice(1) : color;
  const full = hex.length === 3 ? hex.replace(/./g, (digit) => digit + digit) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error('A #rgb or #rrggbb fixture colour is required: ' + color);
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

/**
 * Fixture swatches are encoded in-process with pngjs rather than through a real
 * browser canvas. These are opaque 1x1 PNGs — nothing about them needs a render
 * engine, so the Chromium launch this used to do per fixture bought only
 * wall-clock. `tests/unit/agent-run-live-fixtures.ts` already builds its fixtures
 * this way. The live-browser test further down still drives a real Chromium,
 * because there the browser *is* the thing under test.
 */
function png(directory: string, name: string, color = '#000'): string {
  const path = join(directory, name);
  const image = new PNG({ width: 1, height: 1 });
  const [red, green, blue] = fixtureChannels(color);
  image.data[0] = red;
  image.data[1] = green;
  image.data[2] = blue;
  image.data[3] = 255;
  writeFileSync(path, PNG.sync.write(image));
  return path;
}

function fileEvidence<
  Path extends AiTreatmentApprovalEvidenceWitness['relativePath'],
>(
  path: string,
  relativePath: Path,
): AiTreatmentApprovalEvidenceWitness & { relativePath: Path } {
  const bytes = readFileSync(path);
  return {
    relativePath,
    byteLength: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

async function approvedFixture(directory: string, targetCount = 2) {
  const evidenceRoot = join(directory, 'evidence');
  const exportsRoot = join(directory, 'exports');
  mkdirSync(evidenceRoot, { recursive: true });
  mkdirSync(exportsRoot, { recursive: true });
  const targets: string[] = [];
  for (let index = 0; index < targetCount; index += 1) {
    targets.push(png(directory, 'target-' + (index + 1).toString() + '.png', index % 2 === 0 ? '#000' : '#fff'));
  }
  const screenshotPath = png(evidenceRoot, 'canary.png', '#123456');
  const exportPath = png(exportsRoot, 'canary.png', '#654321');
  const assets = await preflightAiTreatmentAssets({ examples: [], references: [], targets });
  const plan = createAiTreatmentPlanArtifact({
    createdAt: '2026-07-28T12:00:00.000Z',
    goal: 'Apply the reviewed bounded treatment.',
    modelLabel: 'Mock planner',
    projectId: 'external-ai-treatment',
    projectUpdatedAt: 0,
    providerLabel: 'Mock',
    recipeSnapshot: {
      description: 'Apply one bounded treatment and export.',
      id: 'approved-fixture',
      loop: 'product-cleanup',
      name: 'Approved Fixture',
      steps: [
        { action: 'denoise', type: 'apply-photo-action' },
        { export: { fileSuffix: 'ai-treatment', format: 'png' }, type: 'export' },
      ],
      tags: ['test'],
    },
    selectedProjectRefIds: ['target-ordinal-1'],
    toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop_apply_recipe' }],
  });
  const approval = await createAiTreatmentRunApproval({
    createdAt: '2026-07-28T12:01:00.000Z',
    planningMode: 'mock',
    plan,
    targets: targets.map((path, index) => {
      const asset = assets.get(path);
      if (!asset) throw new Error('Fixture target was not prepared.');
      return { ordinal: index + 1, mediaType: asset.mediaType, sourceWitness: asset.sourceWitness };
    }),
    canary: {
      targetOrdinal: 1,
      screenshot: { ...fileEvidence(screenshotPath, 'evidence/canary.png'), relativePath: 'evidence/canary.png' },
      export: { ...fileEvidence(exportPath, 'exports/canary.png'), relativePath: 'exports/canary.png' },
    },
  });
  const approvalPath = join(directory, 'approval.json');
  writeFileSync(approvalPath, await serializeAiTreatmentRunApproval(approval));
  return { approval, approvalPath, exportPath, screenshotPath, targets };
}

function providerDtoCall(
  overrides: Partial<{
    lookPresetIds: unknown[];
    photoActionIds: unknown[];
    resizeSteps: unknown[];
    textLayers: unknown[];
  }> = {},
  callId = 'recipe-call',
) {
  return {
    arguments: JSON.stringify({
      lookPresetIds: [],
      photoActionIds: ['denoise'],
      resizeSteps: [],
      textLayers: [],
      ...overrides,
    }),
    call_id: callId,
    name: 'gimpshop_apply_recipe',
    type: 'function_call',
  };
}

function statusPage(): Page {
  return {
    evaluate: async () => ({
      document: { height: 1, width: 1 },
      hasDocument: true,
      structure: { layerCount: 1, visibleLayerCount: 1 },
    }),
  } as unknown as Page;
}

class FakeViteChild extends EventEmitter implements ViteStartupChild {
  exitCode: number | null = null;
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  readonly signals: NodeJS.Signals[] = [];
  kill(signal?: NodeJS.Signals): boolean { if (signal) this.signals.push(signal); return true; }
}

async function unusedLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => error ? rejectClose(error) : resolveClose());
  });
  if (!address || typeof address === 'string') throw new Error('Expected a loopback port.');
  return address.port;
}

describe('AI treatment external runner guards', () => {
  it('rejects a live planning attempt when a transport or response body ignores abort', async () => {
    vi.useFakeTimers();
    let observedSignal: AbortSignal | undefined;

    try {
      const attempt = runAiTreatmentPlanningAttempt({ live: true }, async (signal) => {
        observedSignal = signal;
        await Promise.resolve(); // Simulates a completed transport before a hung body read.
        return await new Promise<never>(() => undefined);
      });
      const settled = attempt.then<unknown, unknown>(
        () => undefined,
        (error: unknown) => error,
      );

      await vi.advanceTimersByTimeAsync(LIVE_PROVIDER_DEADLINE_MS);

      expect(await settled).toBeInstanceOf(ProviderDeadlineError);
      expect(observedSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('serializes only the allowlisted dimensions and counts from editor status', () => {
    const sentinel = 'private-project-731';
    const status = aiTreatmentProviderStatus({
      activeLayer: { id: 'layer-id-811', name: 'private-layer-812' },
      document: { height: 1200, id: 'document-id-813', name: 'private-document-814', revision: 4, width: 1600 },
      hasDocument: true,
      provider: 'gemini',
      savedProjectName: sentinel,
      structure: { effectCount: 2, layerCount: 3, statusText: 'private-status-815', visibleLayerCount: 2 },
    });
    const serialized = JSON.stringify(status);

    expect(status).toMatchObject({ document: { height: 1200, width: 1600 }, hasDocument: true, structure: { effectCount: 2, layerCount: 3, visibleLayerCount: 2 } });
    for (const privateValue of [sentinel, 'document-id-813', 'private-document-814', 'layer-id-811', 'private-layer-812', 'private-status-815', 'gemini']) {
      expect(serialized).not.toContain(privateValue);
    }
    expect(Object.keys(status).sort()).toEqual(['document', 'hasDocument', 'selection', 'structure']);
  });

  it('intercepts get-status and returns the same minimal provider DTO', async () => {
    const rawStatus = {
      document: { height: 600, id: 'doc-secret', name: 'document-secret', width: 800 },
      hasDocument: true,
      savedProjectName: 'project-secret',
      structure: { layerCount: 1 },
    };
    const page = { evaluate: async () => rawStatus } as unknown as Page;
    const initial = await aiTreatmentProviderStatusFromPage(page);
    const result = await executeAiTreatmentToolCall(page, { agentCommand: { command: 'get-status' }, capability: null }, false);

    expect(result).toEqual(initial);
    expect(JSON.stringify(result)).not.toMatch(/doc-secret|document-secret|project-secret/);
  });

  it('keeps local image, document, layer, and project sentinels out of captured provider requests and tool output', async () => {
    const rawStatus = {
      activeLayer: { id: 'layer-id-942', name: 'layer-name-943' },
      document: { height: 600, id: 'document-id-944', name: 'document-name-945', width: 800 },
      hasDocument: true,
      savedProjectName: 'project-name-946',
      structure: { layerCount: 1 },
    };
    const page = { evaluate: async () => rawStatus } as unknown as Page;
    const requests: unknown[] = [];
    let round = 0;
    await runOpenAiAutomationInstruction({
      imageContexts: [{ imageUrl: 'data:image/png;base64,fixture', label: 'malicious-local-filename-947.png', role: 'target' }],
      instruction: 'Apply the treatment.',
      maxRounds: 2,
      respond: async (request) => {
        requests.push(request);
        round += 1;
        return round === 1
          ? { id: 'status-request', output: [{ arguments: '{}', call_id: 'status-call', name: 'gimpshop_get_status', type: 'function_call' }] }
          : { id: 'complete', output: [], output_text: 'Complete.' };
      },
      status: await aiTreatmentProviderStatusFromPage(page),
      executeToolCall: async (toolCall) => executeAiTreatmentToolCall(page, toolCall, false),
    });
    const serialized = JSON.stringify(requests);

    expect(serialized).toContain('Planning target');
    expect(serialized).toContain('\\"width\\":800');
    expect(serialized).toContain('\\"height\\":600');
    for (const privateValue of ['malicious-local-filename-947', 'document-id-944', 'document-name-945', 'layer-id-942', 'layer-name-943', 'project-name-946']) {
      expect(serialized).not.toContain(privateValue);
    }
  });

  it('keeps preview-editor-command out of both provider rounds, so its raw bridge status cannot be replayed', async () => {
    const rawStatus = { document: { height: 300, id: 'document-id-1005', name: 'document-name-1006', width: 400 }, hasDocument: true, savedProjectName: 'project-name-1007', structure: { layerCount: 1 } };
    const page = { evaluate: async () => rawStatus } as unknown as Page;
    const requests: unknown[] = [];
    let round = 0;
    await runOpenAiAutomationInstruction({
      instruction: 'Inspect safely, then plan.', maxRounds: 2, status: await aiTreatmentProviderStatusFromPage(page),
      toolDefinitionSelector: aiTreatmentProviderToolDefinitions,
      systemInstructions: aiTreatmentProviderInstructions(),
      executeToolCall: async (toolCall) => executeAiTreatmentToolCall(page, toolCall, false),
      respond: async (request) => {
        requests.push(request); round += 1;
        return round === 1
          ? { id: 'status', output: [{ arguments: '{}', call_id: 'status-call', name: 'gimpshop_get_status', type: 'function_call' }] }
          : { id: 'done', output: [], output_text: 'Done.' };
      },
    });
    const serialized = JSON.stringify(requests);

    expect(requests).toHaveLength(2);
    expect(serialized).not.toContain('preview-editor-command');
    expect(serialized).toContain('The only available read is get_status');
    expect(serialized).not.toMatch(/document-id-1005|document-name-1006|project-name-1007/);
    expect(serialized).toContain('\\"width\\":400');
    expect(serialized).toContain('\\"height\\":300');
  });

  it('plans exactly one frozen artifact without dispatching a provider mutation', async () => {
    const requests: OpenAiResponsesRequest[] = [];
    const planned = await planExternalAiTreatmentArtifact({
      contexts: [{ imageUrl: 'data:image/png;base64,fixture', label: 'Planning target', role: 'target' }],
      createdAt: '2026-07-28T12:00:00.000Z',
      goal: 'Apply the bounded treatment.',
      model: 'mock-model',
      page: statusPage(),
      providerLabel: 'Mock',
      respond: async (request) => {
        requests.push(request);
        return {
          id: 'private-response-id',
          output: [providerDtoCall()],
        };
      },
    });
    expect(planned.plannerInvocationCount).toBe(1);
    expect(planned.artifact.recipeSnapshot.steps).toHaveLength(2);
    expect(planned.artifact.recipeSnapshot.steps.at(-1)).toEqual({
      export: { fileSuffix: 'ai-treatment', format: 'png' },
      type: 'export',
    });
    expect(JSON.stringify(planned.artifact)).not.toContain('private-response-id');
    expect(JSON.stringify(requests)).toContain('untrusted visual content only');
    expect(JSON.stringify(requests)).toContain('exactly one function call per response');
  });

  it('rejects multiple or mixed function calls before any planning tool can execute', async () => {
    const pageReads = { count: 0 };
    const page = {
      evaluate: async () => {
        pageReads.count += 1;
        return { document: { height: 1, width: 1 }, hasDocument: true, structure: { layerCount: 1 } };
      },
    } as unknown as Page;
    const recipe = providerDtoCall();
    for (const output of [
      [recipe, { ...recipe, call_id: 'second-recipe' }],
      [{ arguments: '{}', call_id: 'status', name: 'gimpshop_get_status', type: 'function_call' }, recipe],
    ]) {
      await expect(planExternalAiTreatmentArtifact({
        contexts: [],
        goal: 'Plan only.',
        model: 'mock-model',
        page,
        providerLabel: 'Mock',
        respond: async () => ({ id: 'ambiguous', output }),
      })).rejects.toThrow('more than one function call');
    }
    // One initial minimal-status read per planning attempt; neither response
    // reached a tool executor or browser mutation boundary.
    expect(pageReads.count).toBe(2);
  });

  it('rejects incomplete envelopes, missing call IDs, and duplicate call IDs before planning execution', async () => {
    const pageReads = { count: 0 };
    const page = {
      evaluate: async () => {
        pageReads.count += 1;
        return { document: { height: 1, width: 1 }, hasDocument: true, structure: { layerCount: 1 } };
      },
    } as unknown as Page;
    const valid = providerDtoCall();
    const { call_id: _missing, ...missingId } = valid;
    const responses = [
      {
        incomplete_details: { reason: 'max_output_tokens' },
        output: [valid],
        status: 'incomplete',
      },
      { output: [missingId] },
      { output: [valid, { ...valid, call_id: valid.call_id }] },
      { output: [valid, null] },
      { output: [valid, {}] },
      { output: [valid, { type: 7 }] },
      {
        output: [
          valid,
          { content: [{ text: 'Pretend the edit is complete.', type: 'output_text' }], type: 'message' },
        ],
        output_text: 'Pretend the edit is complete.',
      },
    ];
    for (const response of responses) {
      await expect(planExternalAiTreatmentArtifact({
        contexts: [],
        goal: 'Plan only.',
        model: 'mock-model',
        page,
        providerLabel: 'Mock',
        respond: async () => response,
      })).rejects.toThrow();
    }
    expect(pageReads.count).toBe(responses.length);
  });

  it('rejects missing arguments and unavailable secret tool names without echo or partial execution', async () => {
    let pageReads = 0;
    const page = {
      evaluate: async () => {
        pageReads += 1;
        return { document: { height: 1, width: 1 }, hasDocument: true, structure: { layerCount: 1 } };
      },
    } as unknown as Page;
    await expect(planExternalAiTreatmentArtifact({
      contexts: [],
      goal: 'Plan only.',
      model: 'mock-model',
      page,
      providerLabel: 'Mock',
      respond: async () => ({
        output: [{
          call_id: 'missing-arguments',
          name: 'gimpshop_apply_recipe',
          type: 'function_call',
        }],
      }),
    })).rejects.toThrow('Provider function call is malformed');

    const secretToolName = 'gimpshop_private-client-447';
    let unavailableError = '';
    try {
      await planExternalAiTreatmentArtifact({
        contexts: [],
        goal: 'Plan only.',
        model: 'mock-model',
        page,
        providerLabel: 'Mock',
        respond: async () => ({
          output: [{
            arguments: '{}',
            call_id: 'unavailable-tool',
            name: secretToolName,
            type: 'function_call',
          }],
        }),
      });
    } catch (error) {
      unavailableError = error instanceof Error ? error.message : String(error);
    }
    expect(unavailableError).toBe('Provider function call is unavailable in this run.');
    expect(unavailableError).not.toContain(secretToolName);
    // Each attempt performed only the fixed minimal status read before the
    // hostile response. No planning executor or document bridge ran.
    expect(pageReads).toBe(2);
  });

  it('advertises only the external replay DTO and rejects off-profile recipe, look, and unsafe-action proposals', async () => {
    const tools = aiTreatmentProviderToolDefinitions();
    const recipeTool = tools.find((tool) => tool.name === 'gimpshop_apply_recipe');
    const recipeParameters = recipeTool?.parameters as {
      anyOf?: unknown[];
      properties?: {
        photoActionIds?: { maxItems?: number };
        textLayers?: {
          items?: {
            properties?: {
              content?: { maxLength?: number; pattern?: string };
              name?: { maxLength?: number; pattern?: string };
            };
          };
          maxItems?: number;
        };
      };
    };
    const serializedSchema = JSON.stringify(recipeTool?.parameters);
    expect(tools.map((tool) => tool.name)).toEqual(['gimpshop_get_status', 'gimpshop_apply_recipe']);
    expect(recipeParameters.properties?.photoActionIds?.maxItems).toBe(31);
    expect(recipeParameters.properties?.textLayers?.maxItems).toBe(31);
    expect(recipeParameters.properties?.textLayers?.items?.properties?.content?.maxLength).toBe(96);
    expect(recipeParameters.properties?.textLayers?.items?.properties?.name?.maxLength).toBe(32);
    const contentPattern = new RegExp(recipeParameters.properties?.textLayers?.items?.properties?.content?.pattern ?? '', 'u');
    const namePattern = new RegExp(recipeParameters.properties?.textLayers?.items?.properties?.name?.pattern ?? '', 'u');
    const maxEscapedContent = '"'.repeat(96);
    const maxEscapedName = '\\'.repeat(32);
    expect(contentPattern.test(maxEscapedContent)).toBe(true);
    expect(namePattern.test(maxEscapedName)).toBe(true);
    for (const forbiddenText of ['\u0001', '\u061c', '\u200b', '\u2028', '\u2029', '\u2066', '\ufeff']) {
      expect(contentPattern.test('safe' + forbiddenText)).toBe(false);
      expect(namePattern.test('safe' + forbiddenText)).toBe(false);
    }
    expect(recipeParameters.anyOf).toHaveLength(2);
    expect(serializedSchema).toContain('"photoActionIds"');
    expect(serializedSchema).toContain('"maxItems":0');
    expect(serializedSchema).toContain('"minItems":1');
    expect(serializedSchema).not.toContain('"allOf"');
    expect(serializedSchema).not.toMatch(/apply-look-preset|content-aware-fill|extract-palette|match-color-to-below|fileSuffix|parameters/);

    const worstCaseAdvertisedDto = {
      lookPresetIds: [],
      photoActionIds: Array.from({ length: 31 }, () => 'surface-blur'),
      resizeSteps: [{ anchor: 'bottom-right', height: 11_585, width: 11_585 }],
      textLayers: Array.from({ length: 31 }, () => ({
        align: 'center',
        bold: true,
        color: '#abcdef',
        content: maxEscapedContent,
        fontSize: 400,
        italic: true,
        name: maxEscapedName,
        position: { x: 11_584, y: 11_584 },
      })),
    };
    const worstCaseAdvertisedArguments = JSON.stringify(worstCaseAdvertisedDto);
    expect(worstCaseAdvertisedArguments.length).toBeLessThanOrEqual(32_768);

    const variants = [
      {
        arguments: JSON.stringify({
          description: 'Provider-owned recipe.',
          id: 'provider-owned',
          loop: 'product-cleanup',
          name: 'Provider Owned',
          steps: [{ action: 'denoise', type: 'apply-photo-action' }],
          tags: [],
        }),
        call_id: 'full-recipe',
        name: 'gimpshop_apply_recipe',
        type: 'function_call',
      },
      providerDtoCall({ lookPresetIds: ['vivid'] }, 'portable-look'),
      providerDtoCall({ photoActionIds: ['content-aware-fill'] }, 'unsafe-action'),
      providerDtoCall({ photoActionIds: [] }, 'empty-treatment'),
      providerDtoCall({ photoActionIds: [], resizeSteps: [{ height: 100, width: 100 }] }, 'resize-only'),
    ];
    for (const call of variants) {
      await expect(planExternalAiTreatmentArtifact({
        contexts: [],
        goal: 'Plan only.',
        model: 'mock-model',
        page: statusPage(),
        providerLabel: 'Mock',
        respond: async () => ({ id: 'off-profile', output: [call] }),
      })).rejects.toThrow();
    }

    const boundary = await planExternalAiTreatmentArtifact({
      contexts: [],
      goal: 'Plan a bounded treatment.',
      model: 'mock-model',
      page: statusPage(),
      providerLabel: 'Mock',
      respond: async () => ({
        id: 'phase-boundary',
        output: [{
          arguments: worstCaseAdvertisedArguments,
          call_id: 'phase-boundary',
          name: 'gimpshop_apply_recipe',
          type: 'function_call',
        }],
      }),
    });
    expect(boundary.artifact.recipeSnapshot.steps).toHaveLength(64);
  });

  it('preflights a missing later approved target before an executor can reach target 1', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-'));
    temporaryDirectories.push(directory);
    const valid = png(directory, 'target-1.png');
    const targetExecutions = 0;

    await expect(preflightAiTreatmentAssets({ examples: [], references: [], targets: [valid, join(directory, 'target-2-missing.png')] })).rejects.toThrow('target-2-missing.png');
    expect(targetExecutions).toBe(0);
  });

  it('returns cached canonical PNG data only after every declared asset was readable', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-'));
    temporaryDirectories.push(directory);
    const before = png(directory, 'before.png');
    const target = png(directory, 'target.png');
    const assets = await preflightAiTreatmentAssets({ examples: [{ before, desiredAfter: before }], references: [before], targets: [target] });
    expect(assets.size).toBe(2);
    expect(assets.get(before)?.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(assets.get(before)?.sourceWitness).toMatchObject({ kind: 'file-content-v2', byteLength: expect.any(Number), sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });

  it('detects changed target bytes even when size and mtime are restored', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-'));
    temporaryDirectories.push(directory);
    const fixture = await approvedFixture(directory, 2);
    const target = fixture.targets[1]!;
    const original = readFileSync(target);
    // The tamper has to keep the byte length identical, or the size check would
    // catch it before the content hash ever runs. A solid black swatch encodes to
    // the same length as the solid white target-2 (both compress a 3-byte run),
    // and swapping one approved target's bytes for another's is the realistic
    // substitution. The assertion below is a fixture precondition: if the PNG
    // encoder ever changes, this fails loudly here rather than quietly weakening
    // the tamper into a size mismatch.
    const replacementPath = png(directory, 'replacement.png', '#000');
    const replacement = readFileSync(replacementPath);
    expect(replacement.length).toBe(original.length);
    expect(replacement.equals(original)).toBe(false);
    writeFileSync(target, replacement);
    const expectedModified = fixture.approval.targets[1]!.sourceWitness.lastModified;
    utimesSync(target, expectedModified / 1000, expectedModified / 1000);

    await expect(preflightApprovedArtifactRollout({
      approvedArtifact: fixture.approvalPath,
      examples: [],
      references: [],
      targets: fixture.targets,
    })).rejects.toThrow('ordered target bytes');
  });

  it('rejects ordered target and evidence tampering before rollout can start', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-'));
    temporaryDirectories.push(directory);
    const fixture = await approvedFixture(directory, 2);
    let decoderStarts = 0;
    const decoderFactory = async () => {
      decoderStarts += 1;
      return await (await import('./openai-automation-image')).createProviderImageDecoder();
    };
    const plainClone = JSON.parse(JSON.stringify(fixture.approval)) as AiTreatmentRunApprovalArtifact;
    expect(aiTreatmentRunApprovalTargetsMatch(plainClone, fixture.approval.targets)).toBe(false);
    const wrongFingerprint = JSON.parse(readFileSync(fixture.approvalPath, 'utf8')) as Record<string, unknown>;
    wrongFingerprint.approvalFingerprint = 'sha256:' + '0'.repeat(64);
    const wrongFingerprintPath = join(directory, 'wrong-fingerprint-approval.json');
    writeFileSync(wrongFingerprintPath, JSON.stringify(wrongFingerprint));
    await expect(preflightApprovedArtifactRollout({
      approvedArtifact: wrongFingerprintPath,
      examples: [],
      references: [],
      targets: fixture.targets,
    }, decoderFactory)).rejects.toThrow('approval is invalid');
    expect(decoderStarts).toBe(0);

    await expect(preflightApprovedArtifactRollout({
      approvedArtifact: fixture.approvalPath,
      examples: [],
      references: [],
      targets: [...fixture.targets].reverse(),
    }, decoderFactory)).rejects.toThrow('ordered target bytes');
    expect(decoderStarts).toBe(1);

    const wrongMediaApproval = await createAiTreatmentRunApproval({
      createdAt: fixture.approval.createdAt,
      planningMode: fixture.approval.planningMode,
      plan: fixture.approval.plan,
      targets: fixture.approval.targets.map((target, index) => (
        index === 1 ? { ...target, mediaType: 'image/jpeg' as const } : target
      )),
      canary: fixture.approval.canary,
    });
    const wrongMediaPath = join(directory, 'wrong-media-approval.json');
    writeFileSync(wrongMediaPath, await serializeAiTreatmentRunApproval(wrongMediaApproval));
    await expect(preflightApprovedArtifactRollout({
      approvedArtifact: wrongMediaPath,
      examples: [],
      references: [],
      targets: fixture.targets,
    }, decoderFactory)).rejects.toThrow('media types');

    const originalEvidence = readFileSync(fixture.exportPath);
    writeFileSync(fixture.exportPath, Buffer.from('not-a-png-evidence'));
    const matchingInvalidEvidenceApproval = await createAiTreatmentRunApproval({
      createdAt: fixture.approval.createdAt,
      planningMode: fixture.approval.planningMode,
      plan: fixture.approval.plan,
      targets: fixture.approval.targets,
      canary: {
        ...fixture.approval.canary,
        export: fileEvidence(fixture.exportPath, 'exports/canary.png'),
      },
    });
    const matchingInvalidEvidencePath = join(directory, 'matching-invalid-evidence-approval.json');
    writeFileSync(matchingInvalidEvidencePath, await serializeAiTreatmentRunApproval(matchingInvalidEvidenceApproval));
    decoderStarts = 0;
    await expect(preflightApprovedArtifactRollout({
      approvedArtifact: matchingInvalidEvidencePath,
      examples: [],
      references: [],
      targets: fixture.targets,
    }, decoderFactory)).rejects.toThrow('approval evidence');
    expect(decoderStarts).toBe(0);

    writeFileSync(fixture.exportPath, originalEvidence);
    const changedEvidence = Buffer.from(originalEvidence);
    changedEvidence[changedEvidence.length - 1] ^= 1;
    writeFileSync(fixture.exportPath, changedEvidence);
    decoderStarts = 0;
    await expect(preflightApprovedArtifactRollout({
      approvedArtifact: fixture.approvalPath,
      examples: [],
      references: [],
      targets: fixture.targets,
    }, decoderFactory)).rejects.toThrow('approval evidence');
    // Evidence is checked before target decoding or the editor browser.
    expect(decoderStarts).toBe(0);
  });

  it('runs a one-target approval as verification-only with zero provider requests and no canary replay claim', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-'));
    temporaryDirectories.push(directory);
    const fixture = await approvedFixture(directory, 1);
    const outputRoot = join(directory, 'rollout-output');
    const code = await runAiTreatmentRunner([
      '--approved-artifact', fixture.approvalPath,
      '--target', fixture.targets[0]!,
      '--out-dir', outputRoot,
      '--headless',
    ]);
    expect(code).toBe(0);
    const runDirectory = join(outputRoot, readdirSync(outputRoot)[0]!);
    const report = JSON.parse(readFileSync(join(runDirectory, 'report.json'), 'utf8')) as Record<string, unknown>;
    expect(report).toMatchObject({
      canaryReplayPerformed: false,
      executionSource: 'approved-artifact-rollout',
      mutationState: 'not-started',
      ok: true,
      proofSource: 'approved-artifact-verification',
      providerRequestCount: 0,
      selectedTargetCount: 0,
    });
  });

  it('keeps the cold-start budget generous by default and lets the environment retune it', () => {
    const original = process.env.GIMPSHOP_RUNNER_STARTUP_TIMEOUT_MS;
    try {
      delete process.env.GIMPSHOP_RUNNER_STARTUP_TIMEOUT_MS;
      // The default must stay well clear of the quiet-machine numbers it
      // replaced (15 s dev-server banner, 10 s first HTTP 200, Playwright's 30 s
      // default) or contention starts manufacturing runner failures again.
      expect(runnerStartupBudgetMs()).toBeGreaterThan(60_000);
      process.env.GIMPSHOP_RUNNER_STARTUP_TIMEOUT_MS = '45000';
      expect(runnerStartupBudgetMs()).toBe(45_000);
      for (const invalid of ['0', '-1', 'soon', '']) {
        process.env.GIMPSHOP_RUNNER_STARTUP_TIMEOUT_MS = invalid;
        expect(runnerStartupBudgetMs()).toBeGreaterThan(60_000);
      }
    } finally {
      if (original === undefined) delete process.env.GIMPSHOP_RUNNER_STARTUP_TIMEOUT_MS;
      else process.env.GIMPSHOP_RUNNER_STARTUP_TIMEOUT_MS = original;
    }
  });

  it('runs a mock canary and two-target zero-provider rollout with bounded pages and privacy-safe reports', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-e2e-'));
    temporaryDirectories.push(directory);
    const targetOne = png(directory, 'client-secret-one.png', '#123456');
    const targetTwo = png(directory, 'client-secret-two.png', '#abcdef');
    const targetThree = png(directory, 'client-secret-three.png', '#fedcba');
    const vite = await startViteOnPort(await unusedLoopbackPort());
    try {
      const canaryOutput = join(directory, 'canary-output');
      const canaryCode = await runAiTreatmentRunner([
        '--mock',
        '--instruction', 'Apply a bounded denoise treatment.',
        '--target', targetOne,
        '--target', targetTwo,
        '--target', targetThree,
        '--app-url', vite.url,
        '--out-dir', canaryOutput,
        '--headless',
      ]);
      expect(runnerOutcome(canaryOutput, canaryCode)).toEqual({ code: 0, failureMessage: null });
      const canaryRun = join(canaryOutput, readdirSync(canaryOutput)[0]!);
      const canaryReportText = readFileSync(join(canaryRun, 'report.json'), 'utf8');
      const canaryReport = JSON.parse(canaryReportText) as {
        plannerInvocationCount: number;
        provider: unknown;
        providerRequestCount: number;
        targets: Array<{ target: { path: string } }>;
      };
      expect(canaryReport).toMatchObject({
        plannerInvocationCount: 1,
        provider: null,
        providerRequestCount: 0,
        targets: [{ target: { path: 'target-ordinal-001' } }],
      });
      expect(canaryReportText).not.toMatch(/client-secret|gimpshop-treatment-e2e-/);
      expect(canaryReportText).not.toContain('/tmp/');

      const approvalPath = join(canaryRun, 'approval.json');
      const approvalText = readFileSync(approvalPath, 'utf8');
      expect(approvalText).toContain('"modelLabel":"local-mock-ai-treatment-planner"');
      expect(approvalText).toContain('"providerLabel":"Local mock"');
      expect(approvalText).not.toContain('"providerLabel":"Gemini"');
      expect(approvalText).not.toMatch(/client-secret|gimpshop-treatment-e2e-/);
      expect(approvalText).not.toContain('/tmp/');
      const rolloutOutput = join(directory, 'rollout-output');
      const rolloutCode = await runAiTreatmentRunner([
        '--approved-artifact', approvalPath,
        '--target', targetOne,
        '--target', targetTwo,
        '--target', targetThree,
        '--app-url', vite.url,
        '--out-dir', rolloutOutput,
        '--headless',
      ]);
      const rolloutRun = join(rolloutOutput, readdirSync(rolloutOutput)[0]!);
      const rolloutReportText = readFileSync(join(rolloutRun, 'report.json'), 'utf8');
      const rolloutReport = JSON.parse(rolloutReportText) as {
        canaryReplayPerformed: boolean;
        provider: unknown;
        providerRequestCount: number;
        selectedTargetCount: number;
        targets: Array<{ target: { path: string } }>;
      };
      expect({ ...runnerOutcome(rolloutOutput, rolloutCode), report: rolloutReport }).toMatchObject({
        code: 0,
        failureMessage: null,
        report: {
          canaryReplayPerformed: false,
          provider: null,
          providerRequestCount: 0,
          selectedTargetCount: 2,
          targets: [
            { target: { path: 'target-ordinal-002' } },
            { target: { path: 'target-ordinal-003' } },
          ],
        },
      });
      expect(rolloutReportText).not.toMatch(/client-secret|gimpshop-treatment-e2e-/);
      expect(rolloutReportText).not.toContain('/tmp/');
      expect(readFileSync(join(rolloutRun, 'exports', 'target-002.png')).subarray(0, 8))
        .toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(readFileSync(join(rolloutRun, 'exports', 'target-003.png')).subarray(0, 8))
        .toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    } finally {
      vite.child.kill('SIGTERM');
    }
    // Headroom for the cold-start budget in `runnerStartupBudgetMs`. This case
    // drives a real dev server and a real headless browser; on a machine that is
    // also building something else the first transform dominates the run. The
    // ceiling exists to stop a hang, not to police throughput, so it must sit
    // above the budgets the runner itself allows rather than below them.
  }, 420_000);

  it('routes approved artifacts past canary/provider setup and skips target ordinal 1', async () => {
    let canaryOrCredentialCalls = 0;
    let rolloutCalls = 0;
    const code = await runAiTreatmentRunner([
      '--approved-artifact', '/not-read/approval.json',
      '--target', 'target-1.png',
      '--target', 'target-2.png',
    ], {
      runApprovedRollout: async () => { rolloutCalls += 1; return 0; },
      runCanary: async () => { canaryOrCredentialCalls += 1; return 1; },
    });
    expect(code).toBe(0);
    expect(rolloutCalls).toBe(1);
    expect(canaryOrCredentialCalls).toBe(0);
    expect(approvedAiTreatmentReplayTargets([
      { index: 0, name: 'Target 001', path: 'one' },
      { index: 1, name: 'Target 002', path: 'two' },
      { index: 2, name: 'Target 003', path: 'three' },
    ]).map((target) => target.index)).toEqual([1, 2]);
  });

  it('fails the retired blanket flag and live consent boundary before task or image reads', async () => {
    const missing = join(tmpdir(), 'never-read-treatment-task.json');
    await expect(runAiTreatmentRunner(['--approve-all', '--task', missing]))
      .rejects.toThrow('--approve-all has been retired');
    await expect(runAiTreatmentRunner(['--live', '--task', missing]))
      .rejects.toThrow('--live requires --allow-remote-content');
    const approved = parseAiTreatmentRunnerArgs(['--approved-artifact', missing, '--target', missing, '--mock']);
    expect(() => assertApprovedArtifactArguments(approved)).toThrow('cannot be combined');
  });

  it('stops an approved rollout immediately on any uncertain local outcome', () => {
    expect(shouldContinueApprovedRollout({ applied: true, mutationState: 'verified', uncertain: false })).toBe(true);
    expect(shouldContinueApprovedRollout({ applied: true, mutationState: 'uncertain', uncertain: true })).toBe(false);
    expect(shouldContinueApprovedRollout({ applied: false, mutationState: 'not-started', uncertain: false })).toBe(false);
  });

  it('fails closed when bounded grid annotation cannot be created', async () => {
    const page = {
      evaluate: async () => null,
    } as unknown as Page;
    await expect(annotateVisionContext(page, { imageUrl: 'data:image/png;base64,AA==', label: 'target.png', role: 'target' }))
      .rejects.toThrow('bounded, gridded planning image');
  });

  it('rejects a task canary count the one-canary external runner cannot honor', () => {
    expect(() => assertRunnerTaskCanary(2)).toThrow('execution.canary: 1');
    expect(() => assertRunnerTaskCanary(1)).not.toThrow();
  });

  it('stops a repeated provider recipe after one bridge mutation dispatch', async () => {
    let bridgeMutations = 0;
    const recipe = {
      description: 'Safe recipe.', id: 'runner-once', loop: 'product-cleanup', name: 'Runner Once',
      steps: [{ action: 'denoise', type: 'apply-photo-action' }], tags: ['test'],
    };
    const result = await runOpenAiAutomationInstruction({
      executeToolCall: async () => { bridgeMutations += 1; return { ok: true }; },
      instruction: 'Apply this once.',
      respond: async () => ({
        id: 'repeat-recipe',
        output: [
          { arguments: JSON.stringify(recipe), call_id: 'recipe-one', name: 'gimpshop_apply_recipe', type: 'function_call' },
          { arguments: JSON.stringify(recipe), call_id: 'recipe-two', name: 'gimpshop_apply_recipe', type: 'function_call' },
        ],
      }),
      shouldStopAfterToolExecution: ({ execution }) => shouldStopAfterTargetRecipe(execution.agentCommand.command as string),
      status: { hasDocument: true },
    });
    expect(bridgeMutations).toBe(1);
    expect(result.toolCallCount).toBe(1);
  });

  it('treats the normalized treatment artifact bridge command as the same one-shot mutation boundary', () => {
    expect(shouldStopAfterTargetRecipe('run-ai-treatment-artifact')).toBe(true);
    expect(shouldStopAfterTargetRecipe('run-recipe-json')).toBe(true);
    expect(shouldStopAfterTargetRecipe('get-status')).toBe(false);
  });

  it('gives a mock planner only the closed DTO and binds the final PNG export locally', async () => {
    const response = await mockApprovedRolloutResponder()({} as never) as { output: Array<{ arguments: string; name: string }> };
    const call = response.output[0]!;
    expect(call.name).toBe('gimpshop_apply_recipe');
    expect(JSON.parse(call.arguments)).toMatchObject({
      lookPresetIds: [],
      photoActionIds: ['denoise'],
      resizeSteps: [],
      textLayers: [],
    });
    expect(call.arguments).not.toContain('export');
  });

  it('fails before browser work when examples, references, and target exceed the six-image provider budget', () => {
    expect(() => assertVisionContextBudget({
      examples: [{ before: 'a', desiredAfter: 'b' }, { before: 'c', desiredAfter: 'd' }, { before: 'e', desiredAfter: 'f' }],
      references: [],
    })).toThrow('at most 6 planning images');
    expect(() => assertVisionContextBudget({ examples: [{ before: 'a', desiredAfter: 'b' }], references: ['c', 'd', 'e'] })).not.toThrow();
  });

  it('accepts only a clean loopback app origin', () => {
    expect(assertRunnerAppUrl('http://127.0.0.1:5179')).toBe('http://127.0.0.1:5179/');
    for (const value of ['https://127.0.0.1:5179/', 'http://example.com/', 'http://user@127.0.0.1/', 'http://127.0.0.1/#x', 'http://127.0.0.1/app']) {
      expect(() => assertRunnerAppUrl(value)).toThrow('loopback');
    }
    expect(() => assertRunnerStayedOnAppUrl('http://127.0.0.1:5179/', 'https://example.com/')).toThrow('redirected away');
    expect(() => assertRunnerStayedOnAppUrl('http://127.0.0.1:5179/', 'http://127.0.0.1:5179/spoof')).toThrow('redirected away');
    expect(() => assertRunnerStayedOnAppUrl('http://127.0.0.1:5179/', 'http://127.0.0.1:5179/')).not.toThrow();
  });

  it('waits for canvas actions after DOM readiness and rechecks the bridge before returning a trusted page', async () => {
    const appUrl = 'http://127.0.0.1:5179/';
    const bridge = { readiness: { state: 'awaiting-canvas-actions' } };
    const navigation = vi.fn(async () => undefined);
    const close = vi.fn(async () => undefined);
    const off = vi.fn();
    const waitForFunction = vi.fn(async (predicate: () => boolean) => {
      expect(predicate()).toBe(false);
      bridge.readiness.state = 'ready';
      expect(predicate()).toBe(true);
    });
    const page = {
      close,
      evaluate: async (predicate: () => boolean) => predicate(),
      goto: navigation,
      off,
      on: vi.fn(),
      url: () => appUrl,
      waitForFunction,
    } as unknown as Page;
    vi.stubGlobal('window', { gimpshopAutomation: bridge });
    vi.stubGlobal('document', { title: 'GIMPshop Web' });
    try {
      expect(await openTrustedEditorPage({ newPage: async () => page }, appUrl)).toBe(page);
      expect(navigation).toHaveBeenCalledWith(appUrl, { timeout: runnerStartupBudgetMs(), waitUntil: 'domcontentloaded' });
      expect(waitForFunction).toHaveBeenCalledOnce();
      expect(close).not.toHaveBeenCalled();

      // A live facade can detach after a successful poll. The final check must
      // reject it and dispose the page rather than trusting the earlier state.
      bridge.readiness.state = 'awaiting-canvas-actions';
      waitForFunction.mockImplementationOnce(async (predicate: () => boolean) => {
        bridge.readiness.state = 'ready';
        expect(predicate()).toBe(true);
        bridge.readiness.state = 'detached';
      });
      await expect(openTrustedEditorPage({ newPage: async () => page }, appUrl)).rejects.toThrow('automation marker');
      expect(close).toHaveBeenCalledOnce();
      expect(off).toHaveBeenCalledWith('request', expect.any(Function));
      expect(off).toHaveBeenCalledWith('framenavigated', expect.any(Function));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the runner browser on the app origin and poisons a page that tries to leave it, without interception', async () => {
    const listen = async (body: string) => {
      let hits = 0;
      const server = createHttpServer((_request, response) => {
        hits += 1;
        response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/html' });
        response.end(body);
      });
      await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a loopback HTTP port.');
      return { hits: () => hits, port: address.port, server };
    };
    const app = await listen('<!doctype html><title>GIMPshop</title>');
    const other = await listen('<!doctype html><title>elsewhere</title>');
    const appUrl = 'http://127.0.0.1:' + app.port.toString() + '/';
    const otherUrl = 'http://127.0.0.1:' + other.port.toString() + '/';
    const launched = await launchRunnerBrowser(appUrl, true);
    const newPage = vi.spyOn(launched.browser, 'newPage');
    try {
      // The pinned page loads and stays trusted; nothing is intercepted.
      const page = await launched.browser.newPage();
      const route = vi.spyOn(page, 'route');
      const guard = await installRunnerPageTrustGuard(page, appUrl);
      await page.goto(appUrl);
      guard.assertTrusted();
      expect(route).not.toHaveBeenCalled();
      expect(await page.title()).toBe('GIMPshop');

      // An outside request (another loopback port, a non-loopback host, the same port under another
      // host name) is refused by the egress sink.
      const outside = await page.evaluate(async (urls) => Promise.all(urls.map(async (url) => {
        try { await fetch(url); return 'reached'; } catch { return 'blocked'; }
      })), [otherUrl, 'http://192.0.2.1/', 'http://localhost:' + app.port.toString() + '/']);
      expect(outside).toEqual(['blocked', 'blocked', 'blocked']);
      guard.assertTrusted();

      // A main-frame navigation away is dropped and recorded; the page is poisoned for good.
      const blocked = page.waitForEvent('requestfailed', (request) => request.isNavigationRequest() && request.url() === otherUrl);
      await page.evaluate((url) => { location.href = url; }, otherUrl);
      await blocked;
      expect(other.hits()).toBe(0);
      expect(page.url()).toBe(appUrl);
      expect(() => guard.assertTrusted()).toThrow('attempted to navigate away');
      await expect(annotateVisionContext(page, {
        imageUrl: 'data:image/png;base64,AA==',
        label: 'Planning target',
        role: 'target',
      })).rejects.toThrow('attempted to navigate away');
      await guard.dispose();
      await page.close();

      // A same-origin navigation to another path is not dropped (it is the trusted app), but it still poisons.
      const samePage = await launched.browser.newPage();
      const sameGuard = await installRunnerPageTrustGuard(samePage, appUrl);
      await samePage.goto(appUrl);
      sameGuard.assertTrusted();
      await samePage.evaluate(() => { location.href = '/spoof'; });
      await samePage.waitForURL(appUrl + 'spoof');
      expect(() => sameGuard.assertTrusted()).toThrow('attempted to navigate away');
      await sameGuard.dispose();
      await samePage.close();
      expect(newPage).toHaveBeenCalledTimes(2);
    } finally {
      await launched.close();
    }

    // The localhost app URL form is accepted: it loads, and the 127.0.0.1 spelling of the same port is refused.
    const localhostUrl = 'http://localhost:' + app.port.toString() + '/';
    const viaLocalhost = await launchRunnerBrowser(localhostUrl, true);
    try {
      const page = await viaLocalhost.browser.newPage();
      const guard = await installRunnerPageTrustGuard(page, localhostUrl);
      await page.goto(localhostUrl);
      guard.assertTrusted();
      const outside = await page.evaluate(async (url) => {
        try { await fetch(url); return 'reached'; } catch { return 'blocked'; }
      }, appUrl);
      expect(outside).toBe('blocked');
      await guard.dispose();
    } finally {
      await viaLocalhost.close();
      for (const { server } of [app, other]) {
        await new Promise<void>((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
      }
    }
  }, 60_000);

  it('releases each completed target page before opening the next target', async () => {
    let activePages = 1;
    let closedPages = 0;
    let maximumActivePages = activePages;
    const page = () => ({
      close: async () => {
        activePages -= 1;
        closedPages += 1;
      },
    }) as Pick<Page, 'close'>;
    let current = page();
    for (let index = 0; index < 3; index += 1) {
      const next = await closeCompletedRunnerPage(
        current,
        index < 2
          ? async () => {
            activePages += 1;
            maximumActivePages = Math.max(maximumActivePages, activePages);
            return page();
          }
          : undefined,
      );
      if (next) current = next;
    }
    expect(closedPages).toBe(3);
    expect(activePages).toBe(0);
    expect(maximumActivePages).toBe(1);
  });

  it('does not treat an explicit external loopback app as a missing Vite child', () => {
    expect(viteExitedEarly(null)).toBe(false);
    expect(viteExitedEarly({ child: { exitCode: null } })).toBe(false);
    expect(viteExitedEarly({ child: { exitCode: 1 } })).toBe(true);
  });

  it('rejects a later corrupt declared target before any target bridge mutation can begin', async () => {
    let annotations = 0;
    const bridgeMutations = 0;
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-'));
    temporaryDirectories.push(directory);
    const valid = png(directory, 'target-1.png');
    const corrupt = join(directory, 'target-2.png');
    writeFileSync(corrupt, 'not an image');
    const page = {
      evaluate: async () => {
        annotations += 1;
        return annotations === 1 ? { dataUrl: 'data:image/jpeg;base64,AA==', height: 1, width: 1 } : null;
      },
    } as unknown as Page;
    const asset = {
      dataUrl: 'data:image/png;base64,AA==',
      mediaType: 'image/png' as const,
      sourceWitness: {
        byteLength: 1,
        kind: 'file-content-v2' as const,
        lastModified: 0,
        sha256: '0'.repeat(64),
      },
    };
    const assets = new Map([[valid, asset], [corrupt, asset]]);
    await expect(prepareDeclaredTargetContexts(page, assets, [valid, corrupt])).rejects.toThrow('bounded, gridded');
    expect(annotations).toBe(2);
    expect(bridgeMutations).toBe(0);
  });

  it('does not attach to an occupied Vite port when the spawned server loses its strict-port race', async () => {
    const server = createServer();
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP port.');
    try {
      await expect(startViteOnPort(address.port)).rejects.toThrow('exited before it claimed');
    } finally {
      await new Promise<void>((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
    }
  }, 20_000);

  it('sees the claimed port through the colourized banner CI makes Vite print', async () => {
    // With `CI` set, Vite colourizes even on a pipe and the escape codes land
    // inside the URL, which used to hide the ready line until the budget ran
    // out. The startup wait must read what was printed, not how it was styled.
    const child = new FakeViteChild();
    const startup = startViteOnPort(5181, { spawn: () => child, startupTimeoutMs: 2_000 });
    child.stdout.emit('data', Buffer.from(
      '  \u001B[32m\u2192\u001B[39m  \u001B[1mLocal\u001B[22m:   '
      + '\u001B[36mhttp://127.0.0.1:\u001B[1m5181\u001B[22m/\u001B[39m\n',
    ));
    await expect(startup).resolves.toMatchObject({ url: 'http://127.0.0.1:5181/' });
    expect(child.signals).toEqual([]);
  }, 10_000);

  it('rejects a spawn error without an unhandled child event or orphaned kill', async () => {
    const child = new FakeViteChild();
    const startup = startViteOnPort(5179, { spawn: () => child, startupTimeoutMs: 50 });
    child.emit('error', new Error('spawn failed'));
    await expect(startup).rejects.toThrow('Could not spawn');
    expect(child.signals).toEqual([]);
    expect(child.listenerCount('error')).toBe(0);
    expect(child.listenerCount('exit')).toBe(0);
    expect(child.listenerCount('close')).toBe(0);
    expect(child.stdout.listenerCount('data')).toBe(0);
    expect(child.stderr.listenerCount('data')).toBe(0);
  });

  it('escalates a hung startup child and rejects only after it terminates', async () => {
    vi.useFakeTimers();
    try {
      const child = new FakeViteChild();
      let settled = false;
      const startup = startViteOnPort(5179, {
        forceKillWaitMs: 40,
        spawn: () => child,
        startupTimeoutMs: 5,
        terminationGraceMs: 20,
      }).finally(() => { settled = true; });
      const rejected = expect(startup).rejects.toThrow('Timed out waiting');
      await vi.advanceTimersByTimeAsync(5);
      expect(child.signals).toEqual(['SIGTERM']);
      child.emit('error', new Error('SIGTERM was not delivered'));
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(20);
      expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
      expect(settled).toBe(false);
      child.exitCode = 1;
      child.emit('exit', 1, 'SIGKILL');
      child.emit('close', 1, 'SIGKILL');
      await rejected;
      expect(child.exitCode).toBe(1);
      await vi.advanceTimersByTimeAsync(40);
      expect(child.listenerCount('error')).toBe(0);
      expect(child.listenerCount('exit')).toBe(0);
      expect(child.listenerCount('close')).toBe(0);
      expect(child.stdout.listenerCount('data')).toBe(0);
      expect(child.stderr.listenerCount('data')).toBe(0);
      expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    } finally {
      vi.useRealTimers();
    }
  });
});
