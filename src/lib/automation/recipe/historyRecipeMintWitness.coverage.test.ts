import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import type { Command } from '@/state/history';

import {
  attachHistoryRecordedWitnessV1,
  bindHistoryRecipeMintWitnessPlanV1,
  consumeHistoryRecipeMintWitnessV1,
  createExactHistoryRecipeMintWitnessV1,
  historyRecordedWitnessV1,
  readHistoryRecipeMintTransitionV1,
  readHistoryRecipeMintWitnessV1,
  readHistoryRecordedPayloadV1,
  RECORDED_PAINT_TRACE_MAX_POINTS,
  recordedPaintTracePayloadV1,
  recordedSelectionPayloadV1,
  type HistoryRecipeMintProducerV1,
  type RecordedWitnessPayloadV1,
} from './historyRecipeMintWitness';

const command = (label = 'Command'): Command => ({ label, do() {}, undo() {} });

function attached(payload: RecordedWitnessPayloadV1) {
  const before = createBlankDocument(4, 4);
  const after = { ...before, revision: before.revision + 1 };
  const owner = command();
  const witness = attachHistoryRecordedWitnessV1(owner, payload, before, after);
  return { before, after, owner, witness };
}

describe('recorded-only history witnesses', () => {
  it('reads back a frozen clone only for the command it was attached to', () => {
    const payload: RecordedWitnessPayloadV1 = { kind: 'resize-canvas', width: 8, height: 6, anchor: 'center' };
    const { owner, witness } = attached(payload);
    expect(witness).not.toBeNull();
    expect(historyRecordedWitnessV1(owner)).toBe(witness);
    const read = readHistoryRecordedPayloadV1(witness, owner);
    expect(read).toEqual({ producer: 'operator-resize-canvas', payload });
    expect(Object.isFrozen(read) && Object.isFrozen(read?.payload)).toBe(true);
    expect(read?.payload).not.toBe(payload);
    expect(readHistoryRecordedPayloadV1(witness, command())).toBeNull();
    expect(readHistoryRecordedPayloadV1(witness, { ...owner })).toBeNull();
  });

  it('refuses forged, cloned and closed-step witnesses', () => {
    const { owner, witness } = attached({ kind: 'engine-layer-program', programDigest: 'sha256:abc' });
    for (const forged of [null, undefined, {}, { ...witness }, JSON.parse(JSON.stringify(witness)) as unknown, Object.freeze({})]) {
      expect(readHistoryRecordedPayloadV1(forged, owner)).toBeNull();
    }
    // A closed recipe witness is not a recorded witness, and vice versa.
    const before = createBlankDocument(2, 2);
    const after = { ...before, width: 3, revision: before.revision + 1 };
    const closedOwner = command('Resize');
    const closed = createExactHistoryRecipeMintWitnessV1({ type: 'resize-canvas', width: 3, height: 2, anchor: 'center' },
      { producer: 'agent-resize-canvas', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null }, before);
    bindHistoryRecipeMintWitnessPlanV1(closed, before, after);
    closedOwner.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(closed, before, after, closedOwner) ?? undefined;
    expect(readHistoryRecipeMintTransitionV1(closed, closedOwner)?.step.type).toBe('resize-canvas');
    expect(readHistoryRecordedPayloadV1(closed, closedOwner)).toBeNull();
    expect(readHistoryRecipeMintWitnessV1(witness, owner)).toBeNull();
    expect(readHistoryRecipeMintTransitionV1(witness, owner)).toBeNull();
  });

  it('attaches at most once per command and never for a no-op', () => {
    const before = createBlankDocument(4, 4);
    const after = { ...before, revision: before.revision + 1 };
    const owner = command();
    expect(attachHistoryRecordedWitnessV1(owner, { kind: 'engine-layer-program', programDigest: 'a' }, before, before)).toBeNull();
    expect(attachHistoryRecordedWitnessV1(owner, null, before, after)).toBeNull();
    const first = attachHistoryRecordedWitnessV1(owner, { kind: 'engine-layer-program', programDigest: 'a' }, before, after);
    expect(attachHistoryRecordedWitnessV1(owner, { kind: 'engine-layer-program', programDigest: 'b' }, before, after)).toBeNull();
    expect(readHistoryRecordedPayloadV1(first, owner)?.payload).toEqual({ kind: 'engine-layer-program', programDigest: 'a' });
  });

  it('recorded-only producers can never mint a closed recipe step', () => {
    const recordedOnly: HistoryRecipeMintProducerV1[] = ['operator-selection', 'operator-resize-canvas', 'operator-add-text',
      'operator-paint-trace', 'operator-move-layer', 'engine-layer-program'];
    for (const producer of recordedOnly) {
      expect(() => createExactHistoryRecipeMintWitnessV1({ type: 'resize-canvas', width: 3, height: 2, anchor: 'center' },
        { producer, parentRecipeDigest: null, parentRecipeId: null, stepIndex: null }, createBlankDocument(2, 2))).toThrow();
    }
  });

  it('an old-shape closed witness (as main writes it) reads unchanged', () => {
    const before = createBlankDocument(2, 2);
    const after = { ...before, revision: before.revision + 1 };
    const owner = command('Add effect');
    const step = { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { radius: 2 }, opacityBps: 10_000 } as const;
    const witness = createExactHistoryRecipeMintWitnessV1(step as never,
      { producer: 'operator-add-effect', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null, supersedesKey: 'node-1' }, before);
    bindHistoryRecipeMintWitnessPlanV1(witness, before, after);
    owner.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, after, owner) ?? undefined;
    const read = readHistoryRecipeMintWitnessV1(owner.recipeMintWitness, owner);
    expect(read?.step).toEqual(step);
    expect(JSON.parse(JSON.stringify(read?.lineage))).toEqual({ parentRecipeDigest: null, parentRecipeId: null, producer: 'operator-add-effect', stepIndex: null });
    expect(read?.lineage.supersedesKey).toBe('node-1');
    expect(historyRecordedWitnessV1(owner)).toBeNull();
  });
});

describe('recorded payload builders', () => {
  it('maps producing labels to selection kinds, falling back to other', () => {
    const kind = (label: string, shape: 'rectangle' | 'ellipse' = 'rectangle') =>
      recordedSelectionPayloadV1(label, 'replace', null, 10, 10, shape);
    expect(kind('Select Subject')).toMatchObject({ selectionKind: 'select-subject', subjectKind: 'subject' });
    expect(kind('Marquee select', 'ellipse')).toMatchObject({ selectionKind: 'marquee-ellipse', subjectKind: null });
    expect(kind('Polygon lasso select')).toMatchObject({ selectionKind: 'polygon-lasso' });
    expect(kind('Color range select')).toMatchObject({ selectionKind: 'color-range' });
    expect(kind('toString')).toMatchObject({ selectionKind: 'other' });
    expect(kind('Feather selection')).toMatchObject({ selectionKind: 'other', bbox: null });
  });

  it('decimates a paint path to at most 64 points and keeps the endpoints', () => {
    const path = Array.from({ length: 1000 }, (_, index) => ({ x: index % 200, y: Math.floor(index / 10) }));
    const trace = recordedPaintTracePayloadV1(path, null, 200, 100);
    expect(trace?.kind === 'paint-trace' && trace.source === 'path' && trace.points.length).toBeLessThanOrEqual(RECORDED_PAINT_TRACE_MAX_POINTS);
    if (trace?.kind !== 'paint-trace' || trace.source !== 'path') throw new Error('expected a path trace');
    expect(trace.points[0]).toEqual({ x: 0, y: 0 });
    expect(trace.points.at(-1)).toEqual({ x: 199 / 200, y: 0.99 });
    expect(recordedPaintTracePayloadV1(null, { x: 10, y: 20, w: 50, h: 30 }, 100, 100))
      .toEqual({ kind: 'paint-trace', source: 'dirty-bounds', bounds: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 } });
    expect(recordedPaintTracePayloadV1([], null, 100, 100)).toBeNull();
  });
});
