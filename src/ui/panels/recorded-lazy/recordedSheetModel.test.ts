import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import {
  RECORDED_AUTOMATIONS_STORAGE_KEY,
  readRecordedAutomationInventory,
  saveRecordedAutomation,
} from '@/lib/automation/recorded/recordedAutomationStorage';
import { canonicalRecordedAutomationJsonV1, parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedAutomationV1, RecordedBindingV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { Command } from '@/state/history';

import {
  RECORDED_SHEET_COPY,
  needsDecisionCountV1,
  recordedAutomationFileNameV1,
  recordedAutomationFromDraftV1,
  recordedAutomationIdV1,
  recordedSessionStatusV1,
  recordedSteerViewV1,
  startRecordedSessionV1,
  stepBindingChoicesV1,
  stopRecordedSessionV1,
  withStepBindingV1,
  withoutStepV1,
} from './recordedSheetModel';

const command = (label: string) => ({ label }) as unknown as Command;

function sample(): RecordedAutomationV1 {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.automation;
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

describe('Record/Stop session', () => {
  it('records exactly the commands made after Record', () => {
    const before = [command('a'), command('b')];
    const session = startRecordedSessionV1('doc-1', before);
    const after = [...before, command('c'), command('d'), command('e')];
    expect(recordedSessionStatusV1(session, 'doc-1', after)).toEqual({ ok: true, count: 3 });
    expect(stopRecordedSessionV1(session, 'doc-1', after)).toEqual({ ok: true, range: { startIndex: 2, endIndex: 4 } });
  });

  it('refuses when nothing was recorded, another photo is open, or earlier steps were undone', () => {
    const before = [command('a'), command('b')];
    const session = startRecordedSessionV1('doc-1', before);
    expect(stopRecordedSessionV1(session, 'doc-1', before)).toEqual({ ok: false, reason: 'nothing-recorded' });
    expect(stopRecordedSessionV1(session, 'doc-2', [...before, command('c')])).toEqual({ ok: false, reason: 'document-changed' });
    expect(stopRecordedSessionV1(session, 'doc-1', [before[0]!])).toEqual({ ok: false, reason: 'history-rewound' });
    // Undo of "b" then two new commands: same length as a clean recording, but the anchor is gone.
    expect(stopRecordedSessionV1(session, 'doc-1', [before[0]!, command('x'), command('y')])).toEqual({ ok: false, reason: 'history-rewound' });
  });

  it('starts cleanly on an empty History', () => {
    const session = startRecordedSessionV1('doc-1', []);
    expect(stopRecordedSessionV1(session, 'doc-1', [command('a')])).toEqual({ ok: true, range: { startIndex: 0, endIndex: 0 } });
  });
});

describe('Automation sheet steps', () => {
  it('offers the current binding first, then the other candidates, without duplicates', () => {
    const step = sample().steps[0]!;
    const choices = stepBindingChoicesV1(step);
    expect(choices[0]).toEqual(step.binding);
    expect(choices).toHaveLength(3);
  });

  it('switches only to an offered binding and never accepts a made-up one', () => {
    const steps = sample().steps;
    const offered = stepBindingChoicesV1(steps[0]!)[2]!;
    const switched = withStepBindingV1(steps, steps[0]!.id, offered);
    expect(switched[0]!.binding).toEqual(offered);
    expect(switched[0]!.status).toBe('decided');
    const madeUp: RecordedBindingV1 = { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.5, y1: 0.5 };
    expect(withStepBindingV1(steps, steps[0]!.id, madeUp)).toBe(steps);
  });

  it('deletes a step and counts the steps that still need a decision', () => {
    const steps = sample().steps;
    expect(withoutStepV1(steps, steps[0]!.id).map((step) => step.id)).toEqual(steps.slice(1).map((step) => step.id));
    const undecided = steps.map((step, index) => (index === 0 ? { ...step, status: 'needs-decision' as const } : step));
    expect(needsDecisionCountV1(undecided)).toBe(1);
    expect(needsDecisionCountV1(withStepBindingV1(undecided, steps[0]!.id, steps[0]!.binding))).toBe(0);
  });
});

describe('Guide it', () => {
  it('turns the brief sentence into two chips at once', () => {
    const view = recordedSteerViewV1('skip photos with people, never make photos bigger', sample().steps, new Set());
    expect(view.chips.map((chip) => chip.label)).toEqual(['Skip photos with a person → held for review', 'Never make photos bigger, Keep small photos at their size']);
    expect(view.unmapped).toEqual([]);
  });

  it('shows unmapped phrases as not understood and drops removed chips from what is saved', () => {
    const steps = sample().steps;
    const first = recordedSteerViewV1('skip photos with people. make it pop', steps, new Set());
    expect(first.unmapped).toEqual(['make it pop']);
    const removed = new Set([first.chips[0]!.key]);
    const second = recordedSteerViewV1('skip photos with people. make it pop', steps, removed);
    expect(second.chips).toEqual([]);
    expect(second.constraints).toEqual([{ kind: 'unmapped', text: 'make it pop' }]);
  });
});

describe('Save as Automation', () => {
  it('builds an automation that validates and saves beside an existing stored row, which reads back unchanged', () => {
    const old = sample();
    const oldRaw = '[' + canonicalRecordedAutomationJsonV1(old)! + ']';
    const storage = memoryStorage({ [RECORDED_AUTOMATIONS_STORAGE_KEY]: oldRaw });
    expect(readRecordedAutomationInventory(storage).status).toBe('readable');

    const text = 'skip photos with people, never make photos bigger';
    const automation = recordedAutomationFromDraftV1({
      id: recordedAutomationIdV1(Date.UTC(2026, 11, 12), 0.25),
      name: '  Sale text  ',
      createdAt: '2026-12-12T09:00:00.000Z',
      steerText: text,
      constraints: recordedSteerViewV1(text, old.steps, new Set()).constraints,
      steps: old.steps,
    });
    expect(parseStoredRecordedAutomationV1(automation).ok).toBe(true);
    expect(automation.name).toBe('Sale text');
    expect(saveRecordedAutomation(automation, storage)).toEqual({ status: 'saved' });

    const inventory = readRecordedAutomationInventory(storage);
    if (inventory.status !== 'readable') throw new Error('unreadable');
    expect(inventory.automations).toHaveLength(2);
    expect(canonicalRecordedAutomationJsonV1(inventory.automations[0]!)).toBe(canonicalRecordedAutomationJsonV1(old));
    expect(inventory.automations[1]!.constraints).toHaveLength(2);
  });

  it('stores no steering when the box is empty and names files plainly', () => {
    const automation = recordedAutomationFromDraftV1({
      id: 'recorded-1', name: '', createdAt: '2026-12-12T09:00:00.000Z', steerText: '   ', constraints: [], steps: sample().steps,
    });
    expect(automation.steer).toBeNull();
    expect(automation.name).toBe('My automation');
    expect(recordedAutomationFileNameV1('Sale: Text / 2!')).toBe('sale-text-2.automation.json');
  });

  it('uses → rather than › in saved-where menu guidance', () => {
    expect(RECORDED_SHEET_COPY.savedWhere).toContain('⋯ menu → Run Automation…');
    expect(RECORDED_SHEET_COPY.savedWhere).not.toContain('›');
  });

  it('keeps every model call out of the sheet: no provider import in the lazy module', () => {
    for (const file of ['recordedSheetModel.ts', 'RecordedAutomationSheet.tsx', 'RecordedAutomationHost.tsx']) {
      const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8');
      expect(source).not.toMatch(/automation\/provider|desktopCliProviderTurn|fetch\(/);
    }
  });
});
