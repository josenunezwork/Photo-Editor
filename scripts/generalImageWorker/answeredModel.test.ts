import { describe, expect, it } from 'vitest';
import { answeredModelName, createAnsweredModelGuard, isAnsweredAsModel, recordableModelName } from './answeredModel';

const models = ['gemini-4-carbon', 'gemini-nano-banana-3', 'gpt-6.2-sol'];
const ours = (m: string) => [m, `models/${m}`, `${m}-2026-11-17`, `${m}-20261117`, `${m}-001`, `${m}-999`, `models/${m}-2026-11-17`, `models/${m}-001`, `${m}-2024-02-29`];
const others = (m: string) => [
  `${m}-preview`, `${m}-latest`, `${m}-lite`, `${m}-flash`, `${m}-pro`, `${m}-mini`, `${m}-exp`, `${m}2`, `${m}x`, `${m}-`,
  `${m}-01`, `${m}-0011`, `${m}-1`, `${m}-2026-11`, `${m}-2026-1-17`, `${m}-202611170`, `${m}-2026-13-01`, `${m}-2026-02-30`, `${m}-20261340`, `${m}-2025-02-29`,
  `${m}-2026-11-17-preview`, `${m}-001-preview`, `${m}-2026-11-17-001`, `${m}-preview-2026-11-17`, `${m}-latest-001`,
  `models/models/${m}`, `model/${m}`, `publishers/google/models/${m}`, `models/`, m.toUpperCase(), ` ${m}`, `${m} `, `${m}\n`, m.slice(0, -1), '',
];

describe('the shared reply model-name rule', () => {
  for (const m of models) {
    it.each(ours(m))(`counts %s as ${m}`, answered => {
      expect(isAnsweredAsModel(m, answered)).toBe(true);
      expect(answeredModelName(m, answered)).toBe(answered.replace(/^models\//, ''));
    });
    it.each(others(m))(`counts %j as another model than ${m}`, answered => {
      expect(isAnsweredAsModel(m, answered)).toBe(false);
      expect(answeredModelName(m, answered)).toBeNull();
    });
  }
  it.each([
    ['gemini-4-carbon', 'gemini-3.8-flash'], ['gemini-4-carbon', 'gemini-5-carbon'], ['gemini-4-carbon', 'gemini-4-argon'], ['gemini-4-pro', 'gemini-4-flash'],
    ['gemini-nano-banana-3', 'gemini-nano-banana-3.1'], ['gemini-nano-banana-3', 'gemini-nano-banana-4'], ['gemini-nano-banana-3', 'gemini-3.1-flash-lite-image'],
    ['gpt-6.2-sol', 'gpt-6.2-terra'], ['gpt-6.2-sol', 'gpt-6.3-sol'], ['gpt-6.2-sol', 'gpt-6.1-sol-2026-11-17'], ['gpt-6.2', 'gpt-6.2-sol'],
  ])('counts a different model or number as another model (%s answered as %s)', (model, answered) => {
    expect(isAnsweredAsModel(model, answered)).toBe(false);
  });
  it.each([undefined, null, 42, {}, ['gpt-6.2-sol']])('never counts a non-string name (%j) as ours', answered => {
    expect(isAnsweredAsModel('gpt-6.2-sol', answered)).toBe(false);
  });
  it('never matches an empty requested model', () => {
    expect(isAnsweredAsModel('', '')).toBe(false);
    expect(isAnsweredAsModel('', '-001')).toBe(false);
  });
});

describe('the answered-model guard', () => {
  it('remembers only another model, with the name the provider sent', () => {
    const guard = createAnsweredModelGuard();
    for (const answered of [undefined, 7, 'gpt-6.2-sol', 'models/gpt-6.2-sol-2026-11-17', 'gpt-6.2-sol-001']) expect(guard.record('gpt-6.2-sol', answered)).toBe(false);
    expect(guard.replaced('gpt-6.2-sol')).toBe(false);
    expect(guard.record('gpt-6.2-sol', 'gpt-6.2-sol-preview')).toBe(true);
    expect(guard.record('gpt-6.2-sol', 'gpt-6.3-sol')).toBe(true);
    expect(guard.replaced('gpt-6.2-sol')).toBe(true);
    expect(guard.answeredAs('gpt-6.2-sol')).toBe('gpt-6.2-sol-preview');
    expect(guard.replaced('gpt-6.1-sol')).toBe(false);
    expect(guard.record('gpt-6.1-sol', 'x'.repeat(500))).toBe(true);
    expect(guard.answeredAs('gpt-6.1-sol')).toHaveLength(128);
  });
  it('stores a recordable name as a plain model id that never turns another model into ours', () => {
    expect(recordableModelName('models/gemini-4-carbon-001')).toBe('gemini-4-carbon-001');
    expect(recordableModelName('gpt-6.2-sol-2026-11-17')).toBe('gpt-6.2-sol-2026-11-17');
    expect(recordableModelName('models/models/gpt-6.2-sol')).toBe('models_gpt-6.2-sol');
    expect(recordableModelName('gpt-6.2-sol ')).toBe('gpt-6.2-sol_');
    expect(recordableModelName('publishers/x/models/y')).toBe('publishers_x_models_y');
    expect(recordableModelName('x'.repeat(101))).toBe('x'.repeat(100));
    for (const value of ['', 'models/', undefined, 3]) expect(recordableModelName(value)).toBeNull();
  });
});
