import { describe, expect, it } from 'vitest';

import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS } from './designerLoopTaskPacks';
import {
  automationTaskPackAgentHandoff,
  automationTaskPackBundle,
  automationTaskPackConfigFromUnknown,
  automationTaskPackCommandWithOverrides,
  automationTaskPackHandoffMarkdown,
  automationTaskPackIndex,
  automationTaskPackSummary,
  automationTaskPackVariantCount,
  findAutomationTaskPack,
} from './taskPacks';
import { validateAutomationCommandText } from './validation';

describe('automation task pack handoff helpers', () => {
  it('summarizes shipped task packs for local LLM discovery', () => {
    const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0];

    expect(pack).toBeDefined();

    const summary = automationTaskPackSummary(pack);

    expect(summary).toMatchObject({
      id: pack.id,
      title: pack.title,
      loop: pack.loop,
      command: pack.command.command,
      document: pack.command.payload.document,
      recipeId: pack.command.payload.json.id,
    });
    expect(summary.parameterIds).toEqual(pack.command.payload.json.parameters?.map((parameter) => parameter.id));
    expect(summary.variantCount).toBe(automationTaskPackVariantCount(pack));
    expect(summary.handoffChecks).not.toBe(pack.handoffChecks);
  });

  it('builds a compact index with copyable local commands', () => {
    const index = automationTaskPackIndex();

    expect(index.packs.map((pack) => pack.id)).toEqual(AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => pack.id));
    expect(index.usage.list).toBe('npm run automation:task-pack -- --list');
    expect(index.usage.bundle).toContain('--bundle-dir ./automation-handoff');
    expect(index.usage.emitCommand).toContain('--set headline="Launch Friday"');
    expect(index.usage.emitCommand).toContain('--format command');
    expect(index.usage.validateCommand).toContain('automation:validate');
  });

  it('returns a validated command handoff for a task pack id', () => {
    const pack = findAutomationTaskPack('social-launch-variant-pack');

    expect(pack).toBe(AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0]);

    if (!pack) {
      throw new Error('Expected social-launch-variant-pack to exist.');
    }

    const handoff = automationTaskPackAgentHandoff(pack);
    const command = JSON.parse(handoff.commandJson) as unknown;

    expect(validateAutomationCommandText(handoff.commandJson)).toMatchObject({
      ok: true,
      recipeId: 'agent-social-launch-variants',
      variantCount: 3,
    });
    expect(command).toEqual(pack.command);
    expect(handoff.nextSteps.join('\n')).toContain('data-automation-run-report="ready"');
    expect(handoff.visibleFallback.textareaLabel).toBe('Automation agent command');
  });

  it('renders a markdown handoff with embedded command JSON', () => {
    const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS[2];
    const markdown = automationTaskPackHandoffMarkdown(automationTaskPackAgentHandoff(pack));

    expect(markdown).toContain('# ' + pack.title);
    expect(markdown).toContain('## Agent Steps');
    expect(markdown).toContain('~~~json');
    expect(markdown).toContain('agent-brand-watermark-proof');
  });

  it('builds a complete automation bundle for agent handoff folders', () => {
    const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0];
    const handoff = automationTaskPackAgentHandoff(pack, {
      jobs: [{ index: 1, variables: { headline: 'Try It Today', suffix: 'try-it-today-teal' } }],
      variables: { accent: '#14b8a6' },
    });
    const validationReport = validateAutomationCommandText(handoff.commandJson);
    const bundle = automationTaskPackBundle(handoff, validationReport);

    expect(bundle.summary).toEqual({
      fileCount: 5,
      recipeId: 'agent-social-launch-variants',
      taskPackId: 'social-launch-variant-pack',
      title: 'Social Launch Variants',
    });
    expect(bundle.files.map((file) => file.path)).toEqual([
      'README.md',
      'agent-command.json',
      'handoff.json',
      'handoff.md',
      'validation.json',
    ]);
    expect(bundle.files.find((file) => file.path === 'README.md')?.content).toContain('data-automation-run-report="ready"');
    expect(bundle.files.find((file) => file.path === 'handoff.md')?.content).toContain('Try It Today');
    expect(JSON.parse(bundle.files.find((file) => file.path === 'validation.json')?.content ?? '{}')).toMatchObject({
      ok: true,
      recipeId: 'agent-social-launch-variants',
      variantCount: 3,
    });

    const command = JSON.parse(bundle.files.find((file) => file.path === 'agent-command.json')?.content ?? '{}') as {
      payload: { jobs: Array<{ variables: Record<string, string> }> };
    };

    expect(command.payload.jobs[0]?.variables.accent).toBe('#14b8a6');
    expect(command.payload.jobs[1]?.variables).toMatchObject({
      accent: '#14b8a6',
      headline: 'Try It Today',
      suffix: 'try-it-today-teal',
    });
  });

  it('applies global and per-variant overrides before emitting command JSON', () => {
    const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0];
    const command = automationTaskPackCommandWithOverrides(pack, {
      jobs: [{ index: 1, variables: { headline: 'Waitlist Open', suffix: 'waitlist-open' } }],
      variables: { accent: '#facc15' },
    });

    expect(command.command).toBe('create-and-run-recipe-json-variants');

    if (command.command !== 'create-and-run-recipe-json-variants') {
      throw new Error('Expected variant command.');
    }

    expect(command.payload.jobs[0]?.variables).toMatchObject({ accent: '#facc15', headline: 'Launching Friday' });
    expect(command.payload.jobs[1]?.variables).toMatchObject({ accent: '#facc15', headline: 'Waitlist Open', suffix: 'waitlist-open' });
    expect(validateAutomationCommandText(JSON.stringify(command))).toMatchObject({
      ok: true,
      recipeId: 'agent-social-launch-variants',
      variantCount: 3,
    });
  });

  it('parses compact task-pack config files for LLM-authored jobs', () => {
    const parsed = automationTaskPackConfigFromUnknown({
      taskPackId: 'social-launch-variant-pack',
      bundle: './automation-handoff',
      format: 'command',
      out: './agent-command.json',
      variables: { accent: '#facc15', enabled: true, count: 2 },
      jobs: [
        { index: 1, variables: { headline: 'Waitlist Open', suffix: 'waitlist-open' } },
      ],
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.config).toEqual({
      bundleDir: './automation-handoff',
      format: 'command',
      id: 'social-launch-variant-pack',
      jobs: [
        { index: 1, variables: { headline: 'Waitlist Open', suffix: 'waitlist-open' } },
      ],
      outPath: './agent-command.json',
      variables: { accent: '#facc15', count: 2, enabled: true },
    });
  });

  it('reports invalid task-pack config files without guessing', () => {
    expect(automationTaskPackConfigFromUnknown([])).toEqual({
      config: null,
      errors: ['Task-pack config must be an object.'],
    });

    const parsed = automationTaskPackConfigFromUnknown({
      format: 'pdf',
      bundle: '',
      jobs: [{ index: -1, variables: { headline: null } }],
      out: '',
      variables: [],
    });

    expect(parsed.config).toBeNull();
    expect(parsed.errors).toContain('id or taskPackId must be a non-empty string.');
    expect(parsed.errors).toContain('format must be json, markdown, or command when provided.');
    expect(parsed.errors).toContain('bundle or bundleDir must be a non-empty string when provided.');
    expect(parsed.errors).toContain('out or outPath must be a non-empty string when provided.');
    expect(parsed.errors).toContain('variables must be an object.');
    expect(parsed.errors).toContain('jobs[0].index must be a zero-based non-negative integer.');
    expect(parsed.errors).toContain('jobs[0].variables.headline must be a string, number, or boolean.');
  });

  it('applies single-run overrides and records customizations in the handoff', () => {
    const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS[2];
    const handoff = automationTaskPackAgentHandoff(pack, {
      variables: { brand: 'ACME', suffix: 'acme-proof' },
    });
    const command = JSON.parse(handoff.commandJson) as { payload: { variables: Record<string, string> } };

    expect(command.payload.variables).toMatchObject({ brand: 'ACME', suffix: 'acme-proof' });
    expect(handoff.customizations?.variables).toEqual({ brand: 'ACME', suffix: 'acme-proof' });
    expect(validateAutomationCommandText(handoff.commandJson)).toMatchObject({
      ok: true,
      recipeId: 'agent-brand-watermark-proof',
    });
  });

  it('rejects unsafe task-pack overrides before browser execution', () => {
    const variantPack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0];
    const singleRunPack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS[2];

    expect(() => automationTaskPackCommandWithOverrides(variantPack, {
      variables: { unknown: 'nope' },
    })).toThrow('Unknown task-pack parameter');

    expect(() => automationTaskPackCommandWithOverrides(variantPack, {
      variables: { accent: 'blue' },
    })).toThrow('Resolved automation recipe is invalid');

    expect(() => automationTaskPackCommandWithOverrides(variantPack, {
      jobs: [{ index: 99, variables: { headline: 'Missing job' } }],
    })).toThrow('Variant job index 99 does not exist');

    expect(() => automationTaskPackCommandWithOverrides(singleRunPack, {
      jobs: [{ index: 0, variables: { brand: 'ACME' } }],
    })).toThrow('Variant job overrides require a variant task pack');
  });

  it('does not find unknown task pack ids', () => {
    expect(findAutomationTaskPack('missing-pack')).toBeNull();
    expect(findAutomationTaskPack(' social-launch-variant-pack ')).toBe(AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0]);
  });
});
