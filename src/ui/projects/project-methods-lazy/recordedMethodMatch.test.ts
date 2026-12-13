import { describe, expect, it } from 'vitest';

import { projectRoleProgram } from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';

import { methodsSavedFromProgramV1, recordedAutoPickV1, recordedProgramKeyV1 } from './recordedMethodMatch';

const automation = (id: string, name: string, brightness: number): RecordedAutomationV1 => ({
  schema: 'recorded-automation-v1', id, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [],
  steps: [{
    id: 's1', say: 'Change the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 's1', kind: 'adjust', intent: 'Change', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness } } },
    binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
  }],
});

function compiled(from: RecordedAutomationV1): RoleProgram {
  const memory = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([from])]]);
  const [entry] = recordedRoleProgramsNamedV1(from.name, { getItem: key => memory.get(key) ?? null, setItem: () => undefined, removeItem: () => undefined });
  if (!entry) throw new Error('fixture did not compile');
  return entry.program;
}

/** What the store hands back: the program as JSON round-tripped and re-parsed by the save-time normaliser. */
const stored = (program: RoleProgram, methodId: string) => ({ methodId, program: projectRoleProgram(JSON.parse(JSON.stringify(program)))! });

const brightenA = compiled(automation('rA', 'Brighten A', 0.4));
const darkenB = compiled(automation('rB', 'Darken B', -0.4));
const darkenBEdited = compiled(automation('rB', 'Darken B', -0.2));

describe('recordedMethodMatch', () => {
  it('two recorded automations share a description, so the description cannot tell them apart', () => {
    expect(brightenA.description).toBe(darkenB.description);
  });

  it('matches a saved method only to the automation it was saved from', () => {
    const methods = [stored(brightenA, 'mA'), stored(darkenB, 'mB')];
    expect(methodsSavedFromProgramV1(methods, darkenB, projectRoleProgram).map(m => m.methodId)).toEqual(['mB']);
    expect(methodsSavedFromProgramV1(methods, brightenA, projectRoleProgram).map(m => m.methodId)).toEqual(['mA']);
  });

  it('does not match a method saved from an earlier version of the same automation', () => {
    expect(methodsSavedFromProgramV1([stored(darkenB, 'mB')], darkenBEdited, projectRoleProgram)).toEqual([]);
  });

  it('ignores key order', () => {
    const reordered = Object.fromEntries(Object.entries(darkenB).reverse()) as unknown as RoleProgram;
    expect(recordedProgramKeyV1(reordered, projectRoleProgram)).toBe(recordedProgramKeyV1(darkenB, projectRoleProgram));
  });

  it('auto-picks the one exact method, otherwise opens the automation itself', () => {
    expect(recordedAutoPickV1(darkenB, [stored(brightenA, 'mA'), stored(darkenB, 'mB')], projectRoleProgram))
      .toMatchObject({ kind: 'method', method: { methodId: 'mB' } });
    expect(recordedAutoPickV1(darkenB, [stored(brightenA, 'mA')], projectRoleProgram)).toEqual({ kind: 'program', program: darkenB });
    expect(recordedAutoPickV1(darkenB, [], projectRoleProgram)).toEqual({ kind: 'program', program: darkenB });
    expect(recordedAutoPickV1(darkenB, [stored(darkenB, 'm1'), stored(darkenB, 'm2')], projectRoleProgram)).toEqual({ kind: 'none' });
  });

  it('treats a program the save path refuses (or a throwing normaliser) as matching nothing', () => {
    expect(methodsSavedFromProgramV1([stored(darkenB, 'mB')], darkenB, () => null)).toEqual([]);
    expect(recordedProgramKeyV1(darkenB, () => { throw new Error('bad'); })).toBeNull();
  });
});
