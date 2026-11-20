import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { imageServiceDisplayName, isPaidApiPlanner, plannerDisplayName } from './generalImageDisplayNames';

describe('generalImageDisplayNames', () => {
  it('maps known planner models and effort variants to plain names without raw ids', () => {
    expect(plannerDisplayName({ provider: 'codex-cli', model: 'gpt-6.2-sol' })).toBe('GPT-6.2 Sol');
    expect(plannerDisplayName({ provider: 'openai', model: 'gpt-6.1-terra' })).toBe('GPT-6.1 Terra');
    expect(plannerDisplayName({ provider: 'agy-cli', model: 'gemini-4-neon-low' })).toBe('Gemini 4 Neon');
    expect(plannerDisplayName({ provider: 'agy-cli', model: 'gemini-4-carbon-high' })).toBe('Gemini 4 Carbon');
    expect(plannerDisplayName({ provider: 'claude-cli', model: 'claude-opus-5-5' })).toBe('Claude Opus 5.5');
    expect(plannerDisplayName({ provider: 'claude-cli', model: 'claude-fable-5-2' })).toBe('Claude Fable 5.2');
  });

  it('falls back to the provider display name for unmapped models and returns null for unknown ids', () => {
    expect(plannerDisplayName({ provider: 'openai', model: 'gpt-test' })).toBe('OpenAI');
    expect(plannerDisplayName({ provider: 'codex-cli', model: 'unmapped-model' })).toBe('Codex');
    expect(plannerDisplayName({ provider: 'agy-cli', model: 'unmapped-model' })).toBe('Antigravity');
    expect(plannerDisplayName({ provider: 'custom-worker', model: 'internal-v9' })).toBeNull();
    expect(plannerDisplayName(null)).toBeNull();
  });

  it('maps known image services to plain provider names and hides raw model ids', () => {
    expect(imageServiceDisplayName({ provider: 'gemini', model: 'gemini-nano-banana-2.1' })).toBe('Gemini');
    expect(imageServiceDisplayName({ provider: 'openai', model: 'gpt-image-2.6-sunburst' })).toBe('OpenAI');
    expect(imageServiceDisplayName({ provider: 'fixture', model: 'fixture' })).toBeNull();
    expect(imageServiceDisplayName(null)).toBeNull();
  });

  it('classifies subscription CLIs as non-API planners and direct APIs (or unknown) as paid APIs', () => {
    expect(isPaidApiPlanner({ provider: 'codex-cli', modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, plannerProvider: 'codex-cli' } })).toBe(false);
    expect(isPaidApiPlanner({ provider: 'claude-cli', modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, plannerProvider: 'claude-cli' } })).toBe(false);
    expect(isPaidApiPlanner({ provider: 'agy-cli', modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, plannerProvider: 'agy-cli' } })).toBe(false);
    expect(isPaidApiPlanner({ provider: 'openai', modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, plannerProvider: 'openai' } })).toBe(true);
    expect(isPaidApiPlanner({ provider: 'gemini', modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, plannerProvider: 'gemini' } })).toBe(true);
    expect(isPaidApiPlanner(null)).toBe(false);
  });
});
