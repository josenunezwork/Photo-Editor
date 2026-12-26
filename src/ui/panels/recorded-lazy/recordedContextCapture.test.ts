import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { attachHistoryRecordedWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { RECORDED_AUTOMATION_SCHEMA, type RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { canonicalRecordedAutomationJsonV1, parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { Command } from '@/state/history';

import { observeRecordedChangeV1, observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from './recordedContextCapture';
import { recordedHandsV1 } from './recordedHandWork';
import { RECORDED_ASK_SEND_COPY, askModelResultCopyV1 } from './recordedSheetModel';

function doc(id: string, width = 16): Document {
  return { ...createBlankDocument(width, width), id };
}

describe('recorded context capture', () => {
  it('records the before-document at the pushed index', () => {
    const capture = startRecordedContextCaptureV1('d1');
    const before = doc('d1', 16);
    observeRecordedTransitionV1(capture, { document: before, length: 3 }, { document: doc('d1', 16), length: 4 });
    const contexts = recordedContextsOfV1(capture);
    expect([...contexts.keys()]).toEqual([3]);
    expect(contexts.get(3)).toBeTruthy();
  });

  it('drops contexts past the new length on undo, and ignores other documents', () => {
    const capture = startRecordedContextCaptureV1('d1');
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 0 }, { document: doc('d1'), length: 1 });
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 1 }, { document: doc('d1'), length: 2 });
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 2 }, { document: doc('d1'), length: 1 });
    expect([...recordedContextsOfV1(capture).keys()]).toEqual([0]);
    observeRecordedTransitionV1(capture, { document: doc('d2'), length: 1 }, { document: doc('d2'), length: 2 });
    expect([...recordedContextsOfV1(capture).keys()]).toEqual([0]);
  });

  it('returns a copy, so later transitions do not change a stopped recording', () => {
    const capture = startRecordedContextCaptureV1('d1');
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 0 }, { document: doc('d1'), length: 1 });
    const stopped = recordedContextsOfV1(capture);
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 1 }, { document: doc('d1'), length: 0 });
    expect(stopped.size).toBe(1);
  });
});

describe('what a person puts on the photo', () => {
  it('repeats a logo as one step where it was left, keeps it when saved, and names it once no step can say it', () => {
    const start = { ...createBlankDocument(300, 200), id: 'd1' }, capture = startRecordedContextCaptureV1('d1'), entries: Command[] = [];
    let shown: Document = start;
    const command = (label: string, logo: Partial<Layer>) => {
      const document = { ...start, layers: [...start.layers, { ...createRasterLayer({ id: 'logo', name: 'logo', width: 60, height: 20 }), ...logo }] };
      const entry: Command = { label, do: () => undefined, undo: () => undefined }, before = [...entries];
      entries.push(entry);
      observeRecordedChangeV1(capture, { entries: before, settled: shown }, { entries: [...entries], document });
      shown = document;
      return entry;
    };
    const read = () => {
      const range = { startIndex: 0, endIndex: entries.length - 1 };
      const handWork = recordedHandsV1(entries, range, capture.changes, shown, () => ({ box: { x: 0, y: 0, w: 60, h: 20 }, png: () => 'iVBORw0KGgoAAAAA' }));
      return recordedFromHistoryV1(entries, range, new Map(), { document: shown, handWork });
    };
    const offset = { x: 230, y: 170 };
    attachHistoryRecordedWitnessV1(command('Place image', {}), { kind: 'place-image', layerIds: ['logo'] }, null, shown);
    command('Move layer', { offset });
    const { steps, unrecorded } = read();
    expect(unrecorded).toEqual([]);
    expect(steps).toMatchObject([{ say: 'Place image "logo"', binding: { anchor: 'bottom-right' }, placed: { box: { x: 230, y: 170, width: 60, height: 20 } } }]);
    const automation = { schema: RECORDED_AUTOMATION_SCHEMA, id: 'a', name: 'Logo', createdAt: '2026-12-25T00:00:00.000Z', steer: null, steps, constraints: [] } as unknown as RecordedAutomationV1;
    expect(parseStoredRecordedAutomationV1(JSON.parse(canonicalRecordedAutomationJsonV1(automation)!))).toMatchObject({ ok: true, automation: { steps } });
    command('Add Desaturate', { offset, effects: [createAdjustmentNode('desaturate')] });
    expect(read()).toMatchObject({ steps: [], unrecorded: [{ label: 'Place image' }, { label: 'Move layer' }, { label: 'Add Desaturate' }] });
  });
});

describe('ask-model send copy', () => {
  it('says no photo is sent, and every non-answer leaves the steps as recorded', () => {
    expect(RECORDED_ASK_SEND_COPY.whatIsSent).toContain('No photo is sent');
    expect(askModelResultCopyV1({ status: 'answered', turns: 1 }, 2)).toContain('decided 2 steps');
    expect(askModelResultCopyV1({ status: 'refused', turns: 0, reason: 'consent-required' }, 0)).toContain('Nothing was sent');
    expect(askModelResultCopyV1({ status: 'gave-up', turns: 2, reason: 'invalid-response' }, 0)).toContain('stay as recorded');
  });
});
