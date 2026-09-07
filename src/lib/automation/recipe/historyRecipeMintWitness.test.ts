import { describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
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
