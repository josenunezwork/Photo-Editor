import { describe, expect, it } from 'vitest';

import { automationAgentKit, automationManifestPayload } from './agentKit';
import { validateAutomationBriefText, validateAutomationCommandText, validateAutomationJobSheetText } from './validation';

function kitFile(path: string): string {
  const file = automationAgentKit('2026-01-01T00:00:00.000Z').files.find((candidate) => candidate.path === path);

  if (!file) {
    throw new Error('Missing agent kit file: ' + path);
  }

  return file.content;
}

describe('automation agent kit', () => {
  it('publishes agent-kit entrypoints through the shared manifest payload', () => {
    const manifest = automationManifestPayload('2026-01-01T00:00:00.000Z');

    expect(manifest.generatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(manifest.localAgentKit.command).toBe('npm run automation:agent-kit -- --out-dir ./automation-agent-kit');
    expect(manifest.localAgentKit.files).toContain('prompts/llm-automation-prompt.md');
    expect(manifest.localAgentKit.files).toContain('browser/dom-event-plan-creative-brief.js');
    expect(manifest.localAgentKit.files).toContain('browser/window-api-plan-creative-brief.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-edit-preflight.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-mock-ai-edit-smoke.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-mock-source-image-ai-edit-smoke.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-mock-run-ai-edit.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-live-ai-edit-smoke.js');
    expect(manifest.localAgentKit.files).toContain('browser/openai-run-ai-edit.js');
    expect(manifest.localAgentKit.files).toContain('manifest/agent-capabilities.json');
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
    expect(manifest.localCreativeBriefs.schema.title).toBe('GIMPshop Automation Creative Brief');
    expect(manifest.localJobSheets.schema.title).toBe('GIMPshop Automation Job Sheet');
    expect(manifest.localToolCalls.command).toBe('npm run automation:tool-call --');
    expect(manifest.localToolCalls.supportedTools).toContain('gimpshop.plan_creative_brief');
    expect(manifest.localToolCalls.apiSafeToolNames).toContain('gimpshop_plan_creative_brief');
    expect(manifest.apiToolDefinitions.map((tool) => tool.name)).toContain('gimpshop_plan_creative_brief');
    expect(manifest.localToolCalls.supportedTools).toContain('gimpshop.apply_photo_action');
    expect(manifest.localToolCalls.apiSafeToolNames).toContain('gimpshop_apply_photo_action');
    expect(manifest.apiToolDefinitions.map((tool) => tool.name)).toContain('gimpshop_apply_photo_action');
    expect(manifest.agentCapabilities.map((capability) => capability.command)).toContain('plan-creative-brief');
    expect(manifest.agentCapabilities.map((capability) => capability.command)).toContain('run-recipe-json-variants');
  });

  it('exports a portable folder contract for LLM and browser-agent handoff', () => {
    const kit = automationAgentKit('2026-01-01T00:00:00.000Z');

    expect(kit.files.map((file) => file.path)).toEqual([
      'README.md',
      'manifest/agent-capabilities.json',
      'manifest/openai-tools.json',
      'manifest/gimpshop-automation-tools.json',
      'playbook/agent-playbook.md',
      'prompts/llm-automation-prompt.md',
      'browser/README.md',
      'browser/window-api-plan-creative-brief.js',
      'browser/openai-edit-preflight.js',
      'browser/openai-mock-ai-edit-smoke.js',
      'browser/openai-mock-source-image-ai-edit-smoke.js',
      'browser/openai-mock-run-ai-edit.js',
      'browser/openai-live-ai-edit-smoke.js',
      'browser/openai-run-ai-edit.js',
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
      'examples/openai-edit-agent-command.json',
      'examples/openai-mock-edit-agent-command.json',
      'examples/automation-job-sheet.json',
      'examples/social-launch-agent-command.json',
      'validation/commands.md',
      'validation/openai-smoke-report.example.json',
      'validation/preflight-report.json',
      'agent-kit-summary.json',
    ]);
    expect(kit.summary).toEqual({
      apiToolCount: 19,
      capabilityCount: 26,
      fileCount: 33,
      generatedAt: '2026-01-01T00:00:00.000Z',
      promptBytes: kitFile('prompts/llm-automation-prompt.md').length,
      recipeCount: 5,
      taskPackCount: 4,
    });
    expect(kitFile('README.md')).toContain('This folder is a local, offline handoff');
    expect(kitFile('README.md')).toContain('manifest/agent-capabilities.json');
    expect(kitFile('README.md')).toContain('manifest/openai-tools.json');
    expect(kitFile('README.md')).toContain('automation:tool-call');
    expect(kitFile('README.md')).toContain('automation:openai-smoke');
    expect(kitFile('README.md')).toContain('automation:openai-edit');
    expect(kitFile('README.md')).toContain('examples/creative-brief-agent-command.json');
    expect(kitFile('README.md')).toContain('examples/tool-call-apply-photo-action.json');
    expect(kitFile('README.md')).toContain('examples/photo-action-agent-command.json');
    expect(kitFile('README.md')).toContain('examples/openai-edit-agent-command.json');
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
        command: 'get-openai-edit-status',
        producesRunReport: false,
        sideEffect: 'none',
      }),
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
        command: 'run-openai-edit',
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
    expect(kitFile('browser/README.md')).toContain('openai-edit-preflight.js');
    expect(kitFile('browser/README.md')).toContain('window-api-plan-creative-brief.js');
    expect(kitFile('browser/README.md')).toContain('openai-mock-ai-edit-smoke.js');
    expect(kitFile('browser/README.md')).toContain('openai-mock-source-image-ai-edit-smoke.js');
    expect(kitFile('browser/README.md')).toContain('openai-mock-run-ai-edit.js');
    expect(kitFile('browser/README.md')).toContain('openai-live-ai-edit-smoke.js');
    expect(kitFile('browser/README.md')).toContain('openai-run-ai-edit.js');
    expect(kitFile('browser/window-api-plan-creative-brief.js')).toContain('window.gimpshopAutomation');
    expect(kitFile('browser/openai-edit-preflight.js')).toContain('getOpenAiEditStatus');
    expect(kitFile('browser/openai-edit-preflight.js')).toContain('data-automation-openai-readiness');
    expect(kitFile('browser/openai-edit-preflight.js')).toContain('data-automation-openai-run-source-image-name');
    expect(kitFile('browser/openai-edit-preflight.js')).toContain('data-automation-openai-source-file-name');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('runOpenAiMockSmoke');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('gimpshop_apply_photo_action');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('apply-photo-action');
    expect(kitFile('browser/openai-mock-ai-edit-smoke.js')).toContain('panelReportUpdated');
    expect(kitFile('browser/openai-mock-source-image-ai-edit-smoke.js')).toContain('runOpenAiMockSourceImageSmoke');
    expect(kitFile('browser/openai-mock-source-image-ai-edit-smoke.js')).toContain('openai-mock-source.png');
    expect(kitFile('browser/openai-mock-source-image-ai-edit-smoke.js')).toContain('data-automation-openai-run-source-image-name');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('runOpenAiMockEdit');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('GIMPSHOP_OPENAI_EDIT_INSTRUCTION');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('GIMPSHOP_OPENAI_EDIT_SOURCE_IMAGE');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('openai-mock-source.png');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('panelRunSourceImageName === sourceImageName');
    expect(kitFile('browser/openai-mock-run-ai-edit.js')).toContain('Source: mock');
    expect(kitFile('browser/openai-live-ai-edit-smoke.js')).toContain('runOpenAiLiveSmoke');
    expect(kitFile('browser/openai-live-ai-edit-smoke.js')).toContain('provider: \'openai\'');
    expect(kitFile('browser/openai-live-ai-edit-smoke.js')).toContain('panelReportUpdated');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('runOpenAiEdit');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('GIMPSHOP_OPENAI_EDIT_INSTRUCTION');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('GIMPSHOP_OPENAI_EDIT_SOURCE_IMAGE');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('includeImageContext');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('data-automation-openai-run-source-image-name');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('sourceImageVerified');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('panelRunSourceImageName === sourceImageName');
    expect(kitFile('browser/openai-run-ai-edit.js')).toContain('Source image: ');
    expect(kitFile('browser/dom-event-plan-creative-brief.js')).toContain('gimpshop:automation-command');
    expect(kitFile('browser/visible-fallback-plan-creative-brief.js')).toContain('data-automation-agent-command');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:brief -- --config ./creative-brief.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:validate -- --command ./creative-brief-agent-command.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:openai-smoke -- --mock');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:openai-smoke -- --mock --out ./openai-smoke-report.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:openai-edit -- --mock --instruction-file ./edit-instructions.txt');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:openai-edit -- --mock --queue ./openai-edit-queue.json --out-dir ./openai-edit-runs');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:openai-edit -- --image ./sample.png');
    expect(kitFile('validation/commands.md')).toContain('--instruction-file ./edit-instructions.txt');
    expect(kitFile('validation/commands.md')).toContain('--command-out ./openai-edit-agent-command.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:validate -- --command ./openai-mock-edit-agent-command.json');
    expect(kitFile('validation/commands.md')).toContain('--browser-command-out ./browser-openai-edit-command.json');
    expect(kitFile('validation/commands.md')).toContain('npm run automation:validate -- --job-sheet');
  });

  it('ships examples and preflight reports that validate offline', () => {
    const briefText = kitFile('examples/creative-brief.json');
    const creativeBriefCommandText = kitFile('examples/creative-brief-agent-command.json');
    const openAiEditCommandText = kitFile('examples/openai-edit-agent-command.json');
    const openAiMockEditCommandText = kitFile('examples/openai-mock-edit-agent-command.json');
    const photoActionAgentCommandText = kitFile('examples/photo-action-agent-command.json');
    const photoActionToolCallText = kitFile('examples/tool-call-apply-photo-action.json');
    const toolCallText = kitFile('examples/tool-call-plan-creative-brief.json');
    const socialCommandText = kitFile('examples/social-launch-agent-command.json');
    const jobSheetText = kitFile('examples/automation-job-sheet.json');
    const capabilitiesText = kitFile('manifest/agent-capabilities.json');
    const apiToolsText = kitFile('manifest/openai-tools.json');
    const manifestText = kitFile('manifest/gimpshop-automation-tools.json');
    const preflight = JSON.parse(kitFile('validation/preflight-report.json')) as {
      briefValidation: { ok: boolean };
      browserSnippetValidation: { ok: boolean; snippetCount: number };
      creativeBriefCommandValidation: { ok: boolean };
      jobSheetValidation: { ok: boolean };
      manifestValidation: { ok: boolean };
      openAiEditCommandValidation: { ok: boolean };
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
    expect(validateAutomationCommandText(openAiEditCommandText).ok).toBe(true);
    expect(validateAutomationCommandText(openAiMockEditCommandText).ok).toBe(true);
    expect(JSON.parse(toolCallText)).toMatchObject({ name: 'gimpshop_plan_creative_brief' });
    expect(JSON.parse(photoActionToolCallText)).toMatchObject({ name: 'gimpshop_apply_photo_action', arguments: { action: 'denoise' } });
    expect(validateAutomationCommandText(photoActionAgentCommandText).ok).toBe(true);
    expect(validateAutomationCommandText(socialCommandText).ok).toBe(true);
    expect(validateAutomationJobSheetText(jobSheetText).ok).toBe(true);
    expect(JSON.parse(capabilitiesText)).toHaveLength(26);
    expect(JSON.parse(apiToolsText)).toHaveLength(19);
    expect(JSON.parse(creativeBriefCommandText)).toMatchObject({
      command: 'plan-creative-brief',
      payload: { title: 'Northstar launch creative queue' },
    });
    expect(JSON.parse(openAiEditCommandText)).toMatchObject({
      command: 'run-openai-edit',
      payload: {
        includeImageContext: true,
        maxRounds: 4,
        sourceImage: {
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD5Ip3+AAAADElEQVQIHWOY2loPAANMAZrhlbjBAAAAAElFTkSuQmCC',
          mode: 'open',
          name: 'openai-source.png',
        },
      },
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
      browserSnippetValidation: expect.objectContaining({ ok: true, snippetCount: 10 }),
      creativeBriefCommandValidation: expect.objectContaining({ ok: true }),
      jobSheetValidation: expect.objectContaining({ ok: true }),
      manifestValidation: expect.objectContaining({ ok: true }),
      openAiEditCommandValidation: expect.objectContaining({ ok: true }),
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
    expect(summary.apiToolCount).toBe(19);
    expect(summary.capabilityCount).toBe(26);
    expect(summary.fileCount).toBe(33);
  });
});
