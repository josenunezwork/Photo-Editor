import { describe, expect, it } from 'vitest';

import { AGENT_CAPABILITY_CATALOG_V1, agentProviderCapabilitySummaryV1 } from './capability/agentCapabilityCatalog';
import { automationAgentKit, automationManifestPayload } from './agentKit';
import { AGENT_RASTER_TRANSFORM_TOOL_V1 } from './agentRasterTransform';
import { agentProviderTurnToolDefinitionsForGoalV1, agentProviderTurnToolDefinitionsV1, MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 } from './agentProviderTurn';
import {
  AGENT_RUN_PROFILE,
  AGENT_RUN_PROTOCOL_VERSION,
  AGENT_TOOL_NAMES,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
} from './agentRunProtocol';
import { validateAutomationBriefText, validateAutomationCommandText, validateAutomationJobSheetText } from '@/lib/automation/recipe/validation';
import { APP_SHORT_NAME } from '@/lib/brand';

function kitFile(path: string): string {
  const file = automationAgentKit('2026-01-01T00:00:00.000Z').files.find((candidate) => candidate.path === path);

  if (!file) {
    throw new Error('Missing agent kit file: ' + path);
  }

  return file.content;
}

describe('automation agent kit', () => {
  it('keeps private home paths and key-wrapper locations out of every generated file', () => {
    const files = automationAgentKit('2026-01-01T00:00:00.000Z').files;
    expect(files.map(({ path }) => path)).toContain('prompts/headless-antigravity.md');
    const leaks = files.filter(({ content }) => /\/Users\/|\.config\/ai-keys/u.test(content)).map(({ path }) => path);
    expect(leaks).toEqual([]);
  });

  it('publishes agent-kit entrypoints through the shared manifest payload', () => {
    const manifest = automationManifestPayload('2026-01-01T00:00:00.000Z');

    expect(manifest.generatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(manifest.localAgentKit.command).toBe('npm run automation:agent-kit -- --out-dir ./automation-agent-kit');
    expect(manifest.localAgentKit.files).toContain('prompts/llm-automation-prompt.md');
    expect(manifest.localAgentKit.files).toContain('browser/dom-event-plan-creative-brief.js');
    expect(manifest.localAgentKit.files).toContain('browser/window-api-plan-creative-brief.js');
    expect(manifest.localAgentKit.files).not.toContain('browser/openai-edit-preflight.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-mock-ai-edit-smoke.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-mock-source-image-ai-edit-smoke.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-mock-run-ai-edit.js');
    expect(manifest.localAgentKit.files).not.toContain('browser/openai-live-ai-edit-smoke.js');
    expect(manifest.localAgentKit.files).not.toContain('browser/openai-run-ai-edit.js');
    expect(manifest.localAgentKit.files).toContain('manifest/agent-capabilities.json');
    expect(manifest.localAgentKit.files).toContain('manifest/agent-run-capabilities.json');
    expect(manifest.localAgentKit.files).toContain('manifest/openai-tools.json');
    expect(manifest.localAgentKit.files).toContain('agent-kit-summary.json');
    expect(manifest.localAgentKit.files).toContain('examples/creative-brief.json');
    expect(manifest.localAgentKit.files).toContain('examples/tool-call-plan-creative-brief.json');
    expect(manifest.localAgentKit.files).toContain('examples/tool-call-apply-photo-action.json');
    expect(manifest.localAgentKit.files).toContain('examples/photo-action-agent-command.json');
    expect(manifest.localAgentKit.files).toContain('examples/creative-brief-agent-command.json');
    expect(manifest.localAgentKit.files).toContain('validation/openai-smoke-report.example.json');
    expect(manifest.localValidation.modes).toContain('--brief path/to/creative-brief.json');
    expect(manifest.localValidation.modes).toContain('--job-sheet path/to/automation-job-sheet.json');
    expect(manifest.localCreativeBriefs.schema.title).toBe(`${APP_SHORT_NAME} Automation Creative Brief`);
    expect(manifest.localJobSheets.schema.title).toBe(`${APP_SHORT_NAME} Automation Job Sheet`);
    expect(manifest.localToolCalls.command).toBe('npm run automation:tool-call --');
    expect(manifest.localToolCalls.supportedTools).toContain('gimpshop.plan_creative_brief');
    expect(manifest.localToolCalls.apiSafeToolNames).toContain('gimpshop_plan_creative_brief');
    expect(manifest.apiToolDefinitions.map((tool) => tool.name)).toContain('gimpshop_plan_creative_brief');
    expect(manifest.localToolCalls.supportedTools).toContain('gimpshop.apply_photo_action');
    expect(manifest.localToolCalls.apiSafeToolNames).toContain('gimpshop_apply_photo_action');
    expect(manifest.apiToolDefinitions.map((tool) => tool.name)).toContain('gimpshop_apply_photo_action');
    expect(manifest.agentCapabilities.map((capability) => capability.command)).toContain('plan-creative-brief');
    expect(manifest.agentCapabilities.map((capability) => capability.command)).toContain('run-recipe-json-variants');
    expect(manifest.agentCapabilities.map((capability) => capability.command)).toContain('run-project-batch');
    expect(manifest.localToolCalls.supportedTools).toContain('gimpshop.run_project_batch');
  });

  it('exports a portable folder contract for LLM and browser-agent handoff', () => {
    const kit = automationAgentKit('2026-01-01T00:00:00.000Z');

    expect(kit.files.map((file) => file.path)).toEqual([
      'README.md',
      'AGENT_RULES.md',
      'prompts/headless-task.md',
      'prompts/headless-codex.md',
      'prompts/headless-antigravity.md',
      'prompts/run-headless.mjs',
      'manifest/agent-capabilities.json',
      'manifest/agent-run-capabilities.json',
      'manifest/openai-tools.json',
      'manifest/gimpshop-automation-tools.json',
      'playbook/agent-playbook.md',
      'prompts/llm-automation-prompt.md',
      'browser/README.md',
      'browser/window-api-plan-creative-brief.js',
      'browser/openai-mock-ai-edit-smoke.js',
      'browser/openai-mock-source-image-ai-edit-smoke.js',
      'browser/openai-mock-run-ai-edit.js',
      'browser/dom-event-plan-creative-brief.js',
      'browser/visible-fallback-plan-creative-brief.js',
      'schemas/automation-creative-brief.schema.json',
      'schemas/automation-recipe.schema.json',
      'schemas/automation-job-sheet.schema.json',
      'schemas/visible-agent-command.schema.json',
      'examples/creative-brief.json',
      'examples/tool-call-plan-creative-brief.json',
      'examples/tool-call-apply-photo-action.json',
      'examples/photo-action-agent-command.json',
      'examples/creative-brief-agent-command.json',
      'examples/openai-mock-edit-agent-command.json',
      'examples/automation-job-sheet.json',
      'examples/social-launch-agent-command.json',
      'validation/commands.md',
      'validation/openai-smoke-report.example.json',
      'validation/preflight-report.json',
      'agent-kit-summary.json',
    ]);
    expect(kit.summary).toEqual({
      apiToolCount: 43,
      capabilityCount: 59,
      fileCount: 35,
      generatedAt: '2026-01-01T00:00:00.000Z',
      promptBytes: kitFile('prompts/llm-automation-prompt.md').length,
      recipeCount: 5,
      taskPackCount: 4,
    });
    expect(kitFile('README.md')).toContain('This folder is a local, offline handoff');
    expect(kitFile('README.md')).toContain('manifest/agent-capabilities.json');
    expect(kitFile('README.md')).toContain('manifest/agent-run-capabilities.json');
    expect(kitFile('README.md')).toContain('not a browser command bridge or provider tool schema');
    expect(kitFile('README.md')).toContain('manifest/openai-tools.json');
    expect(kitFile('README.md')).toContain('automation:tool-call');
    expect(kitFile('README.md')).toContain('automation:ai-smoke');
    expect(kitFile('README.md')).toContain('automation:ai-edit');
    expect(kitFile('README.md')).toContain('gemini-4-carbon');
    expect(kitFile('README.md')).toContain('examples/creative-brief-agent-command.json');
    expect(kitFile('README.md')).toContain('examples/tool-call-apply-photo-action.json');
    expect(kitFile('README.md')).toContain('examples/photo-action-agent-command.json');
    expect(kitFile('README.md')).not.toContain('examples/openai-edit-agent-command.json');
    expect(kitFile('README.md')).toContain('examples/openai-mock-edit-agent-command.json');
    expect(kitFile('README.md')).toContain('validation/openai-smoke-report.example.json');
    expect(JSON.parse(kitFile('examples/tool-call-plan-creative-brief.json'))).toMatchObject({
      name: 'gimpshop_plan_creative_brief',
      arguments: { title: 'Northstar launch creative queue' },
    });
    expect(JSON.parse(kitFile('manifest/openai-tools.json'))).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'function',
        name: 'gimpshop_plan_creative_brief',
        x_gimpshopToolName: 'gimpshop.plan_creative_brief',
      }),
      expect.objectContaining({
        type: 'function',
        name: 'gimpshop_apply_photo_action',
        x_gimpshopToolName: 'gimpshop.apply_photo_action',
      }),
    ]));
    expect(JSON.parse(kitFile('manifest/agent-capabilities.json'))).toEqual(expect.arrayContaining([
      expect.objectContaining({
        command: 'plan-creative-brief',
        producesRunReport: false,
        sideEffect: 'planning',
      }),
      expect.objectContaining({
        command: 'create-and-run-recipe-json-variants',
        producesRunReport: true,
        sideEffect: 'document',
      }),
      expect.objectContaining({
        command: 'run-openai-mock-edit',
        producesRunReport: true,
        sideEffect: 'document',
      }),
      expect.objectContaining({
        command: 'open-image-data-url',
        producesRunReport: false,
        sideEffect: 'document',
      }),
    ]));
    expect(kitFile('browser/README.md')).not.toContain('openai-edit-preflight.js');
    expect(kitFile('browser/README.md')).toContain('window-api-plan-creative-brief.js');
    expect(kitFile('browser/README.md')).toContain('openai-mock-ai-edit-smoke.js');
    expect(kitFile('browser/README.md')).toContain('openai-mock-source-image-ai-edit-smoke.js');
    expect(kitFile('browser/README.md')).toContain('openai-mock-run-ai-edit.js');
    expect(kitFile('browser/README.md')).not.toContain('openai-live-ai-edit-smoke.js');
    expect(kitFile('browser/README.md')).not.toContain('openai-run-ai-edit.js');
    expect(kitFile('browser/window-api-plan-creative-brief.js')).toContain('window.gimpshopAutomation');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('runOpenAiMockSmoke');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('gimpshop_invoke_tool');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain("capabilityCommands.includes('run-recipe-json')");
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('apply-photo-action');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('result.browserRun');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('mutationVerification');
    expect(kitFile('browser/openai-mock-source-image-ai-edit-smoke.js')).toContain('runOpenAiMockSourceImageSmoke');
    expect(kitFile('browser/openai-mock-source-image-ai-edit-smoke.js')).toContain('openai-mock-source.png');
    expect(kitFile('browser/openai-mock-source-image-ai-edit-smoke.js')).toContain('run.sourceImageName === expectedSourceImageName');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('runOpenAiMockEdit');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('GIMPSHOP_OPENAI_EDIT_INSTRUCTION');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('GIMPSHOP_OPENAI_EDIT_SOURCE_IMAGE');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('openai-mock-source.png');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('run.sourceImageName === requestedSourceImageName');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain("run.source === 'mock'");
    expect(kitFile('browser/dom-event-plan-creative-brief.js')).toContain('gimpshop:automation-command');
    expect(kitFile('browser/visible-fallback-plan-creative-brief.js')).toContain('data-automation-agent-command');
    expect(kitFile('browser/visible-fallback-plan-creative-brief.js')).toContain("closest('details')");
    expect(kitFile('browser/visible-fallback-plan-creative-brief.js')).toContain('disclosure.open = true');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:brief -- --config ./creative-brief.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:validate -- --command ./creative-brief-agent-command.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:ai-smoke -- --mock');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:ai-smoke -- --mock --out ./ai-smoke-report.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:ai-edit -- --mock --instruction-file ./edit-instructions.txt');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:ai-edit -- --mock --queue ./ai-edit-queue.json --out-dir ./ai-edit-runs');
    expect(kitFile('validation/commands.md')).toContain('GEMINI_API_KEY=... npm run automation:ai-edit -- --live --allow-remote-content --image ./sample.png');
    expect(kitFile('validation/commands.md')).toContain('--instruction-file ./edit-instructions.txt');
    expect(kitFile('validation/commands.md')).toContain('--command-out ./gemini-edit-agent-command.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:validate -- --command ./openai-mock-edit-agent-command.json');
    expect(kitFile('validation/commands.md')).not.toContain('--browser-command-out ./browser-openai-edit-command.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:validate -- --job-sheet');
  });

  it('emits event-driven browser snippets with no sleeps and no panel scraping', () => {
    const snippets = automationAgentKit('2026-01-01T00:00:00.000Z').files
      .filter((file) => file.path.startsWith('browser/') && file.path.endsWith('.js'));

    expect(snippets).toHaveLength(6);

    for (const snippet of snippets) {
      // A bare `setTimeout(resolve, n)` is a sleep. Bounded rejection timeouts
      // (`setTimeout(() => { ... reject(...) })`) stay allowed.
      expect(snippet.content, snippet.path + ' must not sleep').not.toMatch(/setTimeout\(\s*resolve\b/u);
      expect(snippet.content, snippet.path + ' must not sleep').not.toMatch(/setTimeout\(\s*\(\s*\)\s*=>\s*resolve\b/u);
      // Panel DOM is a human surface, never the agent result contract.
      expect(snippet.content, snippet.path + ' must not scrape the AI Edit panel')
        .not.toContain('data-automation-openai');
      expect(snippet.content, snippet.path + ' must await readiness').toMatch(/await waitFor(?:GimpshopAutomation|AutomationBridgeRoot|AutomationElement)\(/u);
    }

    const windowApiSnippets = [
      'browser/window-api-plan-creative-brief.js',
      'browser/openai-mock-ai-edit-smoke.js',
      'browser/openai-mock-source-image-ai-edit-smoke.js',
      'browser/openai-mock-run-ai-edit.js',
    ];

    for (const path of windowApiSnippets) {
      expect(kitFile(path)).toContain('await waitForGimpshopAutomation({ methods: [');
      expect(kitFile(path)).toContain("getAttribute('data-gimpshop-automation')");
    }

    // The globals-hidden transport waits on the DOM marker only.
    expect(kitFile('browser/dom-event-plan-creative-brief.js')).toContain('await waitForAutomationBridgeRoot()');
    expect(kitFile('browser/dom-event-plan-creative-brief.js')).not.toContain('window.gimpshopAutomation');
    expect(kitFile('browser/visible-fallback-plan-creative-brief.js'))
      .toContain("await waitForAutomationElement('[data-automation-agent-command=\"ready\"]')");

    expect(kitFile('browser/README.md')).toContain('No snippet sleeps.');
    expect(kitFile('browser/README.md')).toContain('Return values are the contract');
    expect(kitFile('browser/README.md')).toContain('mutationVerification');
  });

  it('ships examples and preflight reports that validate offline', () => {
    const briefText = kitFile('examples/creative-brief.json');
    const creativeBriefCommandText = kitFile('examples/creative-brief-agent-command.json');
    const openAiMockEditCommandText = kitFile('examples/openai-mock-edit-agent-command.json');
    const photoActionAgentCommandText = kitFile('examples/photo-action-agent-command.json');
    const photoActionToolCallText = kitFile('examples/tool-call-apply-photo-action.json');
    const toolCallText = kitFile('examples/tool-call-plan-creative-brief.json');
    const socialCommandText = kitFile('examples/social-launch-agent-command.json');
    const jobSheetText = kitFile('examples/automation-job-sheet.json');
    const capabilitiesText = kitFile('manifest/agent-capabilities.json');
    const agentRunCapabilitiesText = kitFile('manifest/agent-run-capabilities.json');
    const apiToolsText = kitFile('manifest/openai-tools.json');
    const manifestText = kitFile('manifest/gimpshop-automation-tools.json');
    const preflight = JSON.parse(kitFile('validation/preflight-report.json')) as {
      briefValidation: { ok: boolean };
      browserSnippetValidation: { ok: boolean; snippetCount: number };
      creativeBriefCommandValidation: { ok: boolean };
      jobSheetValidation: { ok: boolean };
      manifestValidation: { ok: boolean };
      openAiMockEditCommandValidation: { ok: boolean };
      photoActionAgentCommandValidation: { ok: boolean };
      photoActionToolCallConversionValidation: { ok: boolean };
      socialCommandValidation: { ok: boolean };
      toolCallConversionValidation: { ok: boolean };
    };
    const openAiSmokeReport = JSON.parse(kitFile('validation/openai-smoke-report.example.json')) as {
      commands: Array<{ actionIds: string[]; command: string; stepTypes: string[]; tool: string }>;
      expectedAction: string;
      imageEditCommandCount: number;
      ok: boolean;
      toolCallCount: number;
    };
    const summary = JSON.parse(kitFile('agent-kit-summary.json')) as { apiToolCount: number; capabilityCount: number; fileCount: number };

    expect(validateAutomationBriefText(briefText).ok).toBe(true);
    expect(validateAutomationCommandText(creativeBriefCommandText).ok).toBe(true);
    expect(validateAutomationCommandText(openAiMockEditCommandText).ok).toBe(true);
    expect(JSON.parse(toolCallText)).toMatchObject({ name: 'gimpshop_plan_creative_brief' });
    expect(JSON.parse(photoActionToolCallText)).toMatchObject({ name: 'gimpshop_apply_photo_action', arguments: { action: 'denoise' } });
    expect(validateAutomationCommandText(photoActionAgentCommandText).ok).toBe(true);
    expect(validateAutomationCommandText(socialCommandText).ok).toBe(true);
    expect(validateAutomationJobSheetText(jobSheetText).ok).toBe(true);
    const capabilities = JSON.parse(capabilitiesText);
    expect(capabilities).toHaveLength(59);
    expect(capabilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ command: 'compile-layer-program', browserMethod: 'compileLayerProgram(request)' }),
      expect.objectContaining({ command: 'run-layer-program', browserMethod: 'runLayerProgram(request)' }),
    ]));
    expect(JSON.parse(agentRunCapabilitiesText)).toMatchObject({ surfaceVersion: 'agent-run-v2', protocolVersion: AGENT_RUN_PROTOCOL_VERSION, profile: AGENT_RUN_PROFILE });
    expect(JSON.parse(apiToolsText)).toHaveLength(43);
    expect(JSON.parse(creativeBriefCommandText)).toMatchObject({
      command: 'plan-creative-brief',
      payload: { title: 'Northstar launch creative queue' },
    });
    expect(JSON.parse(openAiMockEditCommandText)).toMatchObject({
      command: 'run-openai-mock-edit',
      payload: {
        includeImageContext: true,
        instruction: 'Remove haze from this foggy product photo and keep the result editable.',
        maxRounds: 4,
        sourceImage: {
          mode: 'open',
          name: 'openai-mock-source.png',
        },
      },
    });
    expect(JSON.parse(photoActionAgentCommandText)).toMatchObject({
      command: 'create-and-run-recipe-json',
      payload: {
        json: {
          id: 'openai-harness-browser-smoke',
          steps: [
            { type: 'apply-photo-action', action: 'denoise' },
            { type: 'operator-note', note: 'Browser smoke confirmed the OpenAI image-action runtime path.' },
            { type: 'fit-to-window' },
          ],
        },
      },
    });
    expect(JSON.parse(manifestText)).toMatchObject({
      apiToolDefinitions: expect.arrayContaining([
        expect.objectContaining({ name: 'gimpshop_plan_creative_brief' }),
        expect.objectContaining({ name: 'gimpshop_apply_photo_action' }),
      ]),
    });
    expect(JSON.parse(manifestText)).toMatchObject({
      localAgentKit: { command: 'npm run automation:agent-kit -- --out-dir ./automation-agent-kit' },
    });
    expect(preflight).toEqual({
      briefValidation: expect.objectContaining({ ok: true }),
      browserSnippetValidation: expect.objectContaining({ ok: true, snippetCount: 7 }),
      creativeBriefCommandValidation: expect.objectContaining({ ok: true }),
      jobSheetValidation: expect.objectContaining({ ok: true }),
      manifestValidation: expect.objectContaining({ ok: true }),
      openAiMockEditCommandValidation: expect.objectContaining({ ok: true }),
      photoActionAgentCommandValidation: expect.objectContaining({ ok: true }),
      photoActionToolCallConversionValidation: expect.objectContaining({ ok: true }),
      socialCommandValidation: expect.objectContaining({ ok: true }),
      toolCallConversionValidation: expect.objectContaining({ ok: true }),
    });
    expect(openAiSmokeReport).toMatchObject({
      commands: [
        {
          actionIds: ['denoise'],
          command: 'run-recipe-json',
          stepTypes: ['apply-photo-action'],
          tool: 'gimpshop_apply_photo_action',
        },
      ],
      expectedAction: 'denoise',
      imageEditCommandCount: 1,
      ok: true,
      toolCallCount: 1,
    });
    expect(summary.apiToolCount).toBe(43);
    expect(summary.capabilityCount).toBe(59);
    expect(summary.fileCount).toBe(35);
  });

  it('publishes the v2 Agent Run surface with exact protocol/provider parity and authority boundaries', () => {
    const agentRunManifest = JSON.parse(kitFile('manifest/agent-run-capabilities.json')) as {
      boundaries: {
        agentWithReview: { authority: string; catalogIds: string[]; rule: string };
        checkedLocal: { authority: string; catalogIds: string[]; rule: string };
        humanGestureRequired: { authority: string; catalogIds: string[]; rule: string };
        humanTargetAndReview: { authority: string; catalogIds: string[]; rule: string };
      };
      budgets: { maxJournalEntries: number; maxMutations: number; maxTurns: number; maxVisualObservations: number };
      groups: Array<{ id: string; items: Array<{ availability: string; authority: string; description: string; id: string; intent: string; operations?: string[]; title: string }> }>;
      profile: string;
      protocolToolNames: string[];
      protocolVersion: string;
      providerFunctionCatalogNames: string[];
      providerFunctionSelection: {
        maxDeclarationsPerRequest: number;
        planDeclarationHeadroom: number;
        rasterLayerFlipFunctionNames: string[];
        strategy: string;
      };
      providerFunctionNames: string[];
      providerCapabilitySummary: string;
      remoteProvider: { maxOutputTokensPerRequest: number; maxProviderRequestsPerRun: number; maxProviderRequestsPerUiTurn: number; model: string; thinking: string };
      surfaceVersion: string;
      toolNames: string[];
      version: string;
    };
    const publishedItems = agentRunManifest.groups.flatMap((group) => group.items);
    const expectedItems = AGENT_CAPABILITY_CATALOG_V1.map((item) => ({
      id: item.id,
      intent: item.intent,
      title: item.title,
      description: item.description,
      availability: item.availability,
      authority: item.authority,
      ...(item.operations ? { operations: [...item.operations] } : {}),
    }));

    expect(agentRunManifest.version).toBe('agent-run-v2');
    expect(agentRunManifest.surfaceVersion).toBe('agent-run-v2');
    expect(agentRunManifest.protocolVersion).toBe(AGENT_RUN_PROTOCOL_VERSION);
    expect(agentRunManifest.profile).toBe(AGENT_RUN_PROFILE);
    expect(agentRunManifest.budgets).toEqual({
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      maxJournalEntries: MAX_AGENT_JOURNAL_ENTRIES,
    });
    expect(agentRunManifest.toolNames).toEqual(AGENT_TOOL_NAMES);
    expect(agentRunManifest.protocolToolNames).toEqual(AGENT_TOOL_NAMES);
    expect(agentRunManifest.toolNames).toContain(AGENT_RASTER_TRANSFORM_TOOL_V1);
    expect(agentRunManifest.providerFunctionCatalogNames).toEqual(agentProviderTurnToolDefinitionsV1().map((definition) => definition.name));
    expect(agentRunManifest.providerFunctionNames).toEqual(agentRunManifest.providerFunctionCatalogNames);
    expect(agentRunManifest.providerFunctionCatalogNames).toHaveLength(agentProviderTurnToolDefinitionsV1().length);
    expect(agentRunManifest.providerFunctionSelection).toEqual({
      strategy: 'fixed-goal-independent',
      maxDeclarationsPerRequest: MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1,
      planDeclarationHeadroom:
        MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 -
        (agentProviderTurnToolDefinitionsV1().length + 1),
      rasterLayerFlipFunctionNames: agentProviderTurnToolDefinitionsForGoalV1('Flip the active layer horizontally').map((definition) => definition.name),
    });
    // ADR 0032: the per-goal selection IS the catalog now; the retained flip
    // sample equaling it is the artifact-level proof the keyword routing died.
    expect(agentRunManifest.providerFunctionSelection.rasterLayerFlipFunctionNames).toEqual(agentRunManifest.providerFunctionCatalogNames);
    expect(agentRunManifest.providerFunctionSelection.rasterLayerFlipFunctionNames.length).toBeLessThanOrEqual(agentRunManifest.providerFunctionSelection.maxDeclarationsPerRequest);
    expect(agentRunManifest.protocolToolNames).toHaveLength(19);
    expect(agentRunManifest.protocolToolNames).toContain('gimpshop.update_text_content');
    expect(agentRunManifest.protocolToolNames).toContain('gimpshop.inspect_rect');
    expect(agentRunManifest.remoteProvider).toEqual({
      model: 'gemini-4-carbon',
      thinking: 'medium',
      maxProviderRequestsPerUiTurn: 2,
      // Derived from the wire turn ceiling the same manifest publishes, so a
      // budget change moves both together instead of leaving this understated.
      maxProviderRequestsPerRun: MAX_AGENT_TURNS * 2,
      maxOutputTokensPerRequest: 4096,
    });
    expect(agentRunManifest.providerCapabilitySummary).toBe(agentProviderCapabilitySummaryV1());
    expect([...publishedItems].sort((left, right) => left.id.localeCompare(right.id))).toEqual(
      [...expectedItems].sort((left, right) => left.id.localeCompare(right.id)),
    );
    expect(publishedItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'raster-layer-flip', authority: 'checked-local', availability: 'agent-run' }),
    ]));
    for (const [key, authority] of Object.entries({
      agentWithReview: 'agent-with-review',
      checkedLocal: 'checked-local',
      humanTargetAndReview: 'human-target-and-review',
      humanGestureRequired: 'human-gesture-required',
    })) {
      const boundary = agentRunManifest.boundaries[key as keyof typeof agentRunManifest.boundaries];
      expect(boundary.authority).toBe(authority);
      expect(boundary.catalogIds).toEqual(AGENT_CAPABILITY_CATALOG_V1.filter((item) => item.authority === authority).map((item) => item.id));
    }
    expect(agentRunManifest.boundaries.humanTargetAndReview.rule).toContain('cannot choose');
    expect(agentRunManifest.boundaries.humanGestureRequired.rule).toContain('cannot perform');
    expect(kitFile('manifest/agent-run-capabilities.json').length).toBeLessThan(32_768);
  });

  it('does not disclose Agent Run transport authority or local document material', () => {
    const content = kitFile('manifest/agent-run-capabilities.json');

    expect(content).not.toMatch(/data:image|localBinding|documentId|layerId|callId|thoughtSignature|sha256|"(?:x|y|path|seed)"\s*:/iu);
    expect(content).not.toContain('window.gimpshopAutomation');
    expect(content).not.toContain('gimpshop:automation-command');
    expect(content).not.toContain('gimpshop:automation-result');
  });
});
