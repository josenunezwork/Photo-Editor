import { afterEach, describe, expect, it, vi } from 'vitest';
import { bumpRevision, createBlankDocument, type Document } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import type { Command } from '@/state/history';
import {
  bindHistoryRecipeMintWitnessPlanV1, consumeHistoryRecipeMintWitnessV1,
  createExactHistoryRecipeMintWitnessV1, readHistoryRecipeMintTransitionV1,
} from './historyRecipeMintWitness';

function settledTransition() {
  const before = createBlankDocument(2, 2);
  const successor = { ...before, width: 3, revision: before.revision + 1 };
  const command: Command = { label: 'Resize', do() {}, undo() {} };
  const witness = createExactHistoryRecipeMintWitnessV1(
    { type: 'resize-canvas', width: 3, height: 2, anchor: 'center' },
    { producer: 'agent-resize-canvas', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null }, before,
  );
  return { before, successor, command, witness,
    settle() {
      bindHistoryRecipeMintWitnessPlanV1(witness, before, successor);
      command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, successor, command) ?? undefined;
    } };
}

describe('private settled history transition inspection', () => {
  it('exposes exact local endpoints only after the command consumes its planned witness', () => {
    const value = settledTransition();
    expect(readHistoryRecipeMintTransitionV1(value.witness, value.command)).toBeNull();
    value.settle();
    const transition = readHistoryRecipeMintTransitionV1(value.witness, value.command);
    expect(transition?.before).toBe(value.before);
    expect(transition?.successor).toBe(value.successor);
    expect(Object.isFrozen(transition)).toBe(true);
    expect(Object.isFrozen(transition?.lineage)).toBe(true);
    expect(Object.isFrozen(transition?.step)).toBe(true);
    expect(transition?.step).toEqual({ type: 'resize-canvas', width: 3, height: 2, anchor: 'center' });
  });

  it('refuses forged, cloned, detached and wrong-command witnesses', () => {
    const value = settledTransition(); value.settle();
    for (const witness of [null, {}, { ...value.witness }, JSON.parse(JSON.stringify(value.witness))]) {
      expect(readHistoryRecipeMintTransitionV1(witness, value.command)).toBeNull();
    }
    expect(readHistoryRecipeMintTransitionV1(value.witness, { ...value.command })).toBeNull();
    value.command.recipeMintWitness = undefined;
    expect(readHistoryRecipeMintTransitionV1(value.witness, value.command)).toBeNull();
  });

  it.each(['before', 'successor'] as const)('refuses mutation of the recorded %s revision', endpoint => {
    const value = settledTransition(); value.settle();
    value[endpoint].revision += 1;
    expect(readHistoryRecipeMintTransitionV1(value.witness, value.command)).toBeNull();
  });
});

/** A document whose selection is a width x height Float32Array, as after Cmd+A. */
function selectedDocument(width: number, height: number): Document {
  const document = createBlankDocument(width, height);
  return { ...document, selection: createFullSelection(width, height) };
}

/** An operator opacity plan: one layer property changes, everything else is shared. */
function opacityPlan(before: Document): Document {
  return { ...before, revision: before.revision + 1, layers: before.layers.map(layer => ({ ...layer, opacity: 0.5 })) };
}

function opacityWitness(before: Document) {
  return createExactHistoryRecipeMintWitnessV1(
    { type: 'minted-layer-property', opacityBps: 5_000 },
    { producer: 'operator-layer-properties', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null }, before,
  );
}

function consumeAgainst(before: Document, plan: Document, committed: Document) {
  const witness = opacityWitness(before);
  bindHistoryRecipeMintWitnessPlanV1(witness, before, plan);
  const command: Command = { label: 'Opacity', do() {}, undo() {} };
  return consumeHistoryRecipeMintWitnessV1(witness, before, committed, command);
}

describe('committed successor check on a document with a selection', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(['operator', 'completed command'] as const)('consumes the %s successor without serializing the document', path => {
    const before = selectedDocument(64, 48);
    const changed = opacityPlan(before);
    const plan = path === 'operator' ? changed : { ...changed, revision: before.revision };
    const committed = path === 'operator' ? plan : bumpRevision(plan);
    const serialize = vi.spyOn(JSON, 'stringify');
    expect(consumeAgainst(before, plan, committed)).not.toBeNull();
    const serializedDocuments = serialize.mock.calls.filter(([value]) => value instanceof Float32Array
      || (typeof value === 'object' && value !== null && 'layers' in value));
    expect(serializedDocuments.length, 'JSON.stringify calls that received a document or pixel buffer').toBe(0);
  });

  it('accepts a structurally equal successor whose selection pixels were copied', () => {
    const before = selectedDocument(32, 24);
    const plan = opacityPlan(before);
    const copied: Document = {
      ...plan,
      layers: plan.layers.map(layer => ({ ...layer })),
      selection: { ...plan.selection!, data: plan.selection!.data.slice(), bounds: { ...plan.selection!.bounds! } },
      // JSON never wrote undefined-valued keys; the check keeps that equivalence.
      ...({ transient: undefined } as object),
    };
    expect(consumeAgainst(before, plan, copied)).not.toBeNull();
  });

  it('rejects a successor whose selection pixels differ from the plan', () => {
    const before = selectedDocument(32, 24);
    const plan = opacityPlan(before);
    const data = plan.selection!.data.slice();
    data[data.length - 1] = 0.25;
    expect(consumeAgainst(before, plan, { ...plan, selection: { ...plan.selection!, data } })).toBeNull();
    expect(consumeAgainst(before, plan, { ...plan, selection: null })).toBeNull();
  });

  it('rejects a compound successor that also changed another layer field or a source asset', () => {
    const before = selectedDocument(32, 24);
    const plan = opacityPlan(before);
    expect(consumeAgainst(before, plan, { ...plan, layers: plan.layers.map(layer => ({ ...layer, visible: !layer.visible })) })).toBeNull();
    expect(consumeAgainst(before, plan, { ...plan, name: 'Renamed' })).toBeNull();
    const source = { 'embedded-original': new Blob(['a']) };
    const withSource = { ...plan, originalEmbeddedSources: source };
    expect(consumeAgainst(before, withSource, { ...withSource, originalEmbeddedSources: { ...source } })).not.toBeNull();
    // JSON wrote every Blob as {} and so could not see a replaced source; identity can.
    expect(consumeAgainst(before, withSource, { ...withSource, originalEmbeddedSources: { 'embedded-original': new Blob(['b']) } })).toBeNull();
  });
});
