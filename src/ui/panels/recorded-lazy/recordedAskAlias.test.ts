// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import {
  RECORDED_AUTOMATIONS_STORAGE_KEY,
  readRecordedAutomationInventory,
  saveRecordedAutomation,
} from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  canonicalRecordedAutomationJsonV1,
  parseStoredRecordedAutomationV1,
  recordedAutomationFileTextV1,
} from '@/lib/automation/recorded/recordedAutomationValidation';
import { applyRecordedCompileAnswerV1 } from '@/lib/automation/recorded/recordedModelCompile';

const savedAutomations: RecordedAutomationV1[] = [];

vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [
    { id: 'claude', kind: 'cli', label: 'Claude Code', billing: 'own-account', availability: 'offered' },
  ],
}));

vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<typeof import('@/lib/automation/recorded/recordedModelCompile')>()),
  mintRecordedSteerGrantV1: () => ({}),
  askModelToUnderstandSteerV1: async (input: { automation: RecordedAutomationV1; phrases: readonly string[] }) => {
    const textStep = input.automation.steps.find((step) => step.id === 'text-step-1');
    if (!textStep) return { status: 'answered', turns: 1, chips: [] };
    return {
      status: 'answered',
      turns: 1,
      chips: [
        {
          phraseIndex: 0,
          phrase: input.phrases[0]!,
          template: 'text-under-product',
          values: {},
          constraints: [
            {
              kind: 'pin',
              stepId: textStep.id,
              binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 },
            },
          ],
        },
      ],
    };
  },
}));

vi.mock('@/lib/automation/recorded/recordedAutomationStorage', async (original) => {
  const actual = await original<typeof import('@/lib/automation/recorded/recordedAutomationStorage')>();
  return {
    ...actual,
    saveRecordedAutomation: (automation: RecordedAutomationV1, storage?: Parameters<typeof actual.saveRecordedAutomation>[1]) => {
      if (storage) return actual.saveRecordedAutomation(automation, storage);
      savedAutomations.push(automation);
      const check = parseStoredRecordedAutomationV1(automation);
      return check.ok ? { status: 'saved' as const } : { status: 'invalid' as const };
    },
  };
});

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import {
  RECORDED_SHEET_COPY,
  RECORDED_STEER_ASK_COPY,
  recordedAutomationFromDraftV1,
  recordedCheckViewV1,
  recordedSteerSentTextV1,
  recordedSteerViewV1,
  withKeptModelRulesV1,
  withoutStepV1,
  type RecordedKeptModelRuleV1,
} from './recordedSheetModel';

function sample(): RecordedAutomationV1 {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture invalid');
  return parsed.automation;
}

function makeTextStep(id: string, say: string, historyIndex: number): RecordedStepV1 {
  return {
    id,
    say,
    from: { historyIndex, producer: 'operator-add-text' },
    kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'Sale' } },
    binding: { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.1, size: 0.4 },
    status: 'decided',
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

afterEach(() => {
  cleanup();
  savedAutomations.length = 0;
});

describe('rec-askalias (Finding 1 & class): zero object aliasing across decide/check and stored rows', () => {
  it('F1 repro: model-decided automation validates, exports, and saves beside an old-shape stored row unchanged', () => {
    const old = sample();
    const oldCanonical = canonicalRecordedAutomationJsonV1(old);
    expect(oldCanonical).not.toBeNull();
    const storage = memoryStorage({ [RECORDED_AUTOMATIONS_STORAGE_KEY]: '[' + oldCanonical! + ']' });

    const undecidedSteps = old.steps.map((step, index) =>
      index === 0 ? { ...step, status: 'needs-decision' as const } : step,
    );
    const target = undecidedSteps[0]!;
    const decidedSteps = applyRecordedCompileAnswerV1(undecidedSteps, {
      answers: [{ stepId: target.id, choice: 1 }],
    });
    const nextAutomation: RecordedAutomationV1 = { ...old, id: 'automation-decided-1', steps: decidedSteps };

    expect(parseStoredRecordedAutomationV1(nextAutomation).ok).toBe(true);
    expect(recordedAutomationFileTextV1(nextAutomation)).not.toBeNull();
    expect(saveRecordedAutomation(nextAutomation, storage)).toEqual({ status: 'saved' });

    // Old stored record reads back byte-identically alongside the newly saved model-decided automation.
    const inventory = readRecordedAutomationInventory(storage);
    if (inventory.status !== 'readable') throw new Error('unreadable');
    expect(inventory.automations).toHaveLength(2);
    expect(canonicalRecordedAutomationJsonV1(inventory.automations[0]!)).toBe(oldCanonical);
    expect(canonicalRecordedAutomationJsonV1(inventory.automations[1]!)).toBe(recordedAutomationFileTextV1(nextAutomation));
  });

  it('recordedCheckViewV1 clones candidate bindings so check-mode automations contain no aliases', () => {
    const base = sample();
    const checkSteps = recordedCheckViewV1(base.steps);
    const checked = checkSteps[0]!;
    expect(checked.status).toBe('needs-decision');
    expect(checked.candidates![0]).not.toBe(checked.binding);
    const checkAutomation: RecordedAutomationV1 = { ...base, steps: checkSteps };
    expect(parseStoredRecordedAutomationV1(checkAutomation).ok).toBe(true);
  });
});

describe('rec-askalias (Finding 7): kept step-bound steering rules drop dead constraints on step delete', () => {
  it('drops a kept pin constraint when its step is deleted, drops the empty rule from kept, restores unmapped, and validates', () => {
    const base = sample();
    const textStep = makeTextStep('text-step-1', 'Add text "Sale"', 9);
    const stepsWithText = [...base.steps, textStep];
    const phrase = 'keep wording near the bottom';
    const pin: RecordedConstraintV1 = {
      kind: 'pin',
      stepId: textStep.id,
      binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 },
    };
    const keptRules: readonly RecordedKeptModelRuleV1[] = [{ phrase, label: 'Always: Kept at the bottom centre of the product', constraints: [pin] }];

    // While the step exists, the kept rule replaces the unmapped phrase.
    const before = withKeptModelRulesV1(recordedSteerViewV1(phrase, stepsWithText, new Set()), keptRules);
    expect(before.kept).toHaveLength(1);
    expect(before.unmapped).toEqual([]);
    expect(before.constraints).toEqual([pin]);

    // After deleting the step, the dangling pin drops, the empty rule drops out of kept, and the phrase returns to unmapped.
    const stepsAfterDelete = withoutStepV1(stepsWithText, textStep.id);
    const after = withKeptModelRulesV1(recordedSteerViewV1(phrase, stepsAfterDelete, new Set()), keptRules);
    expect(after.kept).toEqual([]);
    expect(after.unmapped).toEqual([phrase]);
    expect(after.constraints).toEqual([{ kind: 'unmapped', text: phrase }]);
    expect(recordedSteerSentTextV1(phrase, stepsAfterDelete, after.constraints)).toBe('');

    const draft = recordedAutomationFromDraftV1({
      id: 'recorded-after-delete',
      name: 'After delete',
      createdAt: '2026-12-13T00:00:00.000Z',
      steerText: phrase,
      constraints: after.constraints,
      steps: stepsAfterDelete,
    });
    expect(parseStoredRecordedAutomationV1(draft).ok).toBe(true);
    expect(recordedAutomationFileTextV1(draft)).not.toBeNull();
  });

  it('drops dangling pin.color and tone.stepId constraints, preserves non-step rules, and handles partial deletion cleanly', () => {
    const base = sample();
    const text1 = makeTextStep('text-step-1', 'Add text "Sale"', 9);
    const text2 = makeTextStep('text-step-2', 'Add text "New"', 10);
    const allSteps = [...base.steps, text1, text2];

    const multiPinRule: RecordedKeptModelRuleV1 = {
      phrase: 'put words below',
      label: 'Always: Kept at the bottom centre of the product',
      constraints: [
        { kind: 'pin', stepId: text1.id, binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 } },
        { kind: 'pin', stepId: text2.id, binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 } },
      ],
    };
    const colorPinRule: RecordedKeptModelRuleV1 = {
      phrase: 'make backdrop pure white',
      label: 'Always use this colour: 255, 255, 255',
      constraints: [{ kind: 'pin', stepId: base.steps[0]!.id, color: { kind: 'explicit', rgb: [255, 255, 255] } }],
    };
    const toneStepRule: RecordedKeptModelRuleV1 = {
      phrase: 'even out that step',
      label: 'Match brightness across the set',
      constraints: [{ kind: 'tone', toneSync: 'set-median', stepId: base.steps[0]!.id }],
    };
    const globalRule: RecordedKeptModelRuleV1 = {
      phrase: 'keep small shots as they are',
      label: 'Never make photos bigger, Keep small photos at their size',
      constraints: [{ kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' }],
    };
    const steerText = 'put words below. make backdrop pure white. even out that step. keep small shots as they are';
    const kept = [multiPinRule, colorPinRule, toneStepRule, globalRule];

    // Delete text1 and the role-layer step (brighten); text2 survives.
    const reduced = withoutStepV1(withoutStepV1(allSteps, text1.id), base.steps[0]!.id);
    const view = withKeptModelRulesV1(recordedSteerViewV1(steerText, reduced, new Set()), kept);

    // colorPinRule and toneStepRule dropped out; multiPinRule keeps original object identity (for sheet Remove ×) and globalRule stays.
    expect(view.kept).toEqual([multiPinRule, globalRule]);
    expect(view.kept[0]).toBe(multiPinRule);
    expect(view.unmapped).toEqual(['make backdrop pure white', 'even out that step']);
    // Only text2's pin and the global policy (plus the two reverted unmapped phrases) remain in constraints.
    expect(view.constraints.some((c) => 'stepId' in c && (c.stepId === text1.id || c.stepId === base.steps[0]!.id))).toBe(false);
    expect(view.constraints.some((c) => c.kind === 'pin' && c.stepId === text2.id)).toBe(true);

    const draft = recordedAutomationFromDraftV1({
      id: 'recorded-partial-delete',
      name: 'Partial delete',
      createdAt: '2026-12-13T00:00:00.000Z',
      steerText,
      constraints: view.constraints,
      steps: reduced,
    });
    expect(parseStoredRecordedAutomationV1(draft).ok).toBe(true);

    // Deleting the second text step now drops multiPinRule completely too.
    const reducedFurther = withoutStepV1(reduced, text2.id);
    const afterBoth = withKeptModelRulesV1(recordedSteerViewV1(steerText, reducedFurther, new Set()), kept);
    expect(afterBoth.kept).toEqual([globalRule]);
    expect(afterBoth.unmapped).toEqual(['put words below', 'make backdrop pure white', 'even out that step']);
  });

  it('supports explicit steps argument when view was not built by recordedSteerViewV1', () => {
    const base = sample();
    const phrase = 'keep wording near the bottom';
    const manualView = {
      chips: [],
      unmapped: [phrase],
      constraints: [{ kind: 'unmapped' as const, text: phrase }],
    };
    const kept: readonly RecordedKeptModelRuleV1[] = [{
      phrase,
      label: 'Always: Kept at the bottom centre of the product',
      constraints: [{ kind: 'pin', stepId: 'missing-step', binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 } }],
    }];
    const result = withKeptModelRulesV1(manualView, kept, base.steps);
    expect(result.kept).toEqual([]);
    expect(result.constraints).toEqual([{ kind: 'unmapped', text: phrase }]);
  });

  it('F7 sheet repro: keeping a step-bound model steering rule and then deleting that step still allows Save and Save to File', async () => {
    const base = sample();
    const textStep = makeTextStep('text-step-1', 'Add text "Sale"', 9);
    const steps = [...base.steps, textStep];

    render(
      createElement(RecordedAutomationSheet, {
        contexts: new Map(),
        documentId: 'd1',
        initialSteps: steps,
        onClose: () => undefined,
        raster: null,
      }),
    );

    fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), {
      target: { value: 'keep wording near the bottom' },
    });
    fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
    const send = await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.sendLabel });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);

    const keep = within(await screen.findByRole('list', { name: RECORDED_STEER_ASK_COPY.suggested }))
      .getByRole('button', { name: /^Keep/u });
    fireEvent.click(keep);

    // Delete the text step that the kept rule pinned.
    fireEvent.click(screen.getByRole('button', { name: `${RECORDED_SHEET_COPY.deleteStep}: ${textStep.say}` }));

    // Save as Automation must succeed with a valid automation (no dangling pin.stepId).
    fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.save }));
    await waitFor(() => expect(savedAutomations).toHaveLength(1));
    expect(parseStoredRecordedAutomationV1(savedAutomations[0]).ok).toBe(true);
    expect(recordedAutomationFileTextV1(savedAutomations[0]!)).not.toBeNull();
    expect(screen.getByText(/Automation saved/u)).toBeTruthy();
  });
});
