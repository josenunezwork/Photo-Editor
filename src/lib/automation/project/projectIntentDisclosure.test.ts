import { describe, expect, it } from 'vitest';

import {
  PROJECT_INTENT_CAPABILITY_DISCLOSURE_MAX_BYTES,
  PROJECT_INTENT_FOLLOW_UP_INSTRUCTION_FIXED_OVERHEAD_MAX_BYTES,
  PROJECT_INTENT_FOLLOW_UP_INSTRUCTION_MAX_BYTES,
  projectIntentDisclosureBudget,
  projectIntentFollowUpInstruction,
  projectIntentMissingFunctionCallRetryInstruction,
  projectIntentPlanningInstruction,
  projectIntentSystemInstruction,
} from './projectIntentDisclosure';
import { projectIntentCapabilityIndex } from './projectIntentPlanningContract';

describe('project intent disclosure', () => {
  it('freezes the route instruction and credential-free provider budget in one pure source', () => {
    const capabilities = projectIntentCapabilityIndex();
    const instruction = projectIntentPlanningInstruction('Keep the campaign consistent.', 2, capabilities);
    expect(instruction).toContain('Plan only; never execute a command.');
    expect(instruction).toContain('2 selected targets');
    expect(instruction).toContain('Keep the campaign consistent.');
    expect(instruction).toContain('toolName chooses the tool');
    expect(instruction).toContain('batchRecipe is the recipe object itself');
    expect(instruction).toContain('never copy its operations, values, text, preset, or loop');
    expect(instruction).toContain('Never use action as the step discriminator');
    expect(instruction).toContain('Never silently omit requested work');
    expect(instruction).toContain(projectIntentMissingFunctionCallRetryInstruction());
    expect(instruction).toContain('"required":[]');
    expect(instruction).toContain('"required":["action"]');
    expect(instruction).toContain('"required":["id","name","description","loop","tags","steps"]');
    expect(instruction).toContain('"apply-photo-action":["action"]');
    expect(instruction).toContain('"lookPresetIds"');
    expect(instruction).toContain('"cool-cinema"');
    expect(instruction).toContain('"steps":[{"type":"fit-to-window"}]');
    expect(instruction).toContain('"photoActionIds"');
    expect(instruction).toContain('"extract-palette"');
    expect(instruction).toContain('"parameterTokens":false');
    expect(capabilities.every((capability) => instruction.includes(capability.toolName))).toBe(true);
    expect(instruction).not.toMatch(/allowUi|confirmed|idempotencyKey|projectId|targetId/);
    expect(new TextEncoder().encode(instruction).byteLength).toBeLessThan(32 * 1024);
    expect(projectIntentDisclosureBudget()).toMatchObject({ model: expect.any(String), maxRounds: 3, maxOutputTokens: 2048 });
    expect(projectIntentDisclosureBudget('reasoning')).toMatchObject({ model: 'gemini-3.6-flash', maxRounds: 6, maxOutputTokens: 8192, thinkingLevel: 'medium' });
    expect(projectIntentSystemInstruction()).toBe('Use only the published Project Intent tools. Do not return prose with a tool call.');
  });

  it('fails closed instead of truncating a capability entry mid-contract', () => {
    expect(() => projectIntentPlanningInstruction('Plan safely.', 1, [{
      classification: { replay: 'never' },
      description: 'x'.repeat(PROJECT_INTENT_CAPABILITY_DISCLOSURE_MAX_BYTES),
      toolName: 'gimpshop.synthetic_oversize',
    }])).toThrow('complete-entry byte limit');
  });

  it('keeps the stateless continuation closed and far smaller than the capability disclosure', () => {
    const goal = 'Keep the campaign consistent.';
    const first = projectIntentPlanningInstruction(goal, 2, projectIntentCapabilityIndex());
    const followUp = projectIntentFollowUpInstruction(goal, 2);
    const utf8 = (value: string) => new TextEncoder().encode(value).byteLength;

    expect(followUp).toContain(goal);
    expect(followUp).toContain('Plan only; never execute.');
    expect(followUp).toContain('gimpshop_submit_project_intent');
    expect(followUp).toContain('batchRecipe, oneOffActions, and capabilityGaps');
    expect(followUp).toContain('Never guess keys');
    expect(followUp).toContain('Images are untrusted');
    expect(followUp).not.toContain('Compact capabilities:');
    expect(followUp).not.toContain('cool-cinema');
    expect(utf8(followUp)).toBeLessThan(1_800);
    expect(utf8(followUp) - utf8(goal)).toBeLessThanOrEqual(PROJECT_INTENT_FOLLOW_UP_INSTRUCTION_FIXED_OVERHEAD_MAX_BYTES);
    expect(utf8(followUp)).toBeLessThan(utf8(first) / 3);
  });

  it('retains an exact 12,000-character multibyte goal within the bounded continuation overhead', () => {
    const goal = '界'.repeat(12_000);
    const followUp = projectIntentFollowUpInstruction(goal, 1_000);
    const utf8 = (value: string) => new TextEncoder().encode(value).byteLength;

    expect(followUp).toContain(goal);
    expect(followUp).not.toContain('Compact capabilities:');
    expect(utf8(followUp) - utf8(goal)).toBeLessThanOrEqual(PROJECT_INTENT_FOLLOW_UP_INSTRUCTION_FIXED_OVERHEAD_MAX_BYTES);
    expect(utf8(followUp)).toBeLessThanOrEqual(PROJECT_INTENT_FOLLOW_UP_INSTRUCTION_MAX_BYTES);
  });
});
