// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProcedureSkillVersionV1, type ProcedureSkillVersionV1 } from '@/lib/automation/project/memory/types';
import { parseAgentProcedureV3 } from '@/lib/automation/procedure/agentProcedureV3';
import { suggestProcedureSkillParameterSlotsV1 } from '@/lib/automation/project/memory/procedureSkillInstantiation';
import * as instantiation from '@/lib/automation/project/memory/procedureSkillInstantiation';
import { useProcedureSkillDraft } from './useProcedureSkillDraft';
import { procedureSkillDraftRows, procedureSkillIdentity } from './procedureSkillDraftModel';
import { PROCEDURE_SKILL_DRAFT_COPY as COPY } from './procedureSkillLibraryCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function skill(version = 1, opacityBps = 6000): Promise<ProcedureSkillVersionV1> {
  const procedure = parseAgentProcedureV3({ version: 'agent-procedure-v3', title: 'Portrait polish',
    policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
    roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }], targetSets: [],
    body: [{ kind: 'call', id: 'polish', title: 'Polish subject', tool: 'gimpshop.set_layer_properties',
      target: { kind: 'role', role: 'subject' }, args: { visible: true, opacityBps } }],
  });
  if (!procedure) throw new Error('Procedure fixture refused.');
  const result = await createProcedureSkillVersionV1({ skillId: 'portrait-polish', version, procedure,
    parameters: suggestProcedureSkillParameterSlotsV1(procedure) }, 100);
  if (!result) throw new Error('Skill fixture refused.');
  return result;
}

function harness(initial: readonly ProcedureSkillVersionV1[]) {
  let current = initial;
  const options = { getSkills: () => current, invalidatePendingSave: vi.fn(), onLoadForReview: vi.fn(), setMessage: vi.fn() };
  const hook = renderHook(({ skills }) => useProcedureSkillDraft({ ...options, skills }), { initialProps: { skills: initial } });
  return { ...hook, options, replace: (skills: readonly ProcedureSkillVersionV1[]) => { current = skills; hook.rerender({ skills }); } };
}

function opacityKey(saved: ProcedureSkillVersionV1): string {
  const slot = saved.parameters.find((entry) => entry.field === 'opacityBps');
  if (!slot) throw new Error('Expected opacity slot.');
  return slot.key;
}

describe('exact saved procedure draft identity', () => {
  it('keeps unfinished percentages until a reviewed switch, then restores the selected version defaults', async () => {
    const first = await skill(), second = await skill(2, 8000), h = harness([first, second]), key = opacityKey(first);
    act(() => { h.result.current.requestSwitch(procedureSkillIdentity(first)); h.result.current.update(key, '.', true); });
    expect(h.result.current.draft?.percentages[key]).toBe('.');
    expect(procedureSkillDraftRows(first, h.result.current.draft!).find((row) => row.slot.field === 'opacityBps')?.invalid).toBe(true);
    act(() => { h.result.current.requestSwitch(procedureSkillIdentity(second)); });
    expect(h.result.current.selected).toBe(first);
    expect(h.result.current.switchTarget).toBe(second);
    act(() => { h.result.current.keepEditing(); });
    expect(h.result.current.draft?.percentages[key]).toBe('.');
    act(() => { h.result.current.requestSwitch(procedureSkillIdentity(second)); h.result.current.confirmSwitch(); });
    expect(h.result.current.selected).toBe(second);
    expect(h.result.current.draft?.identity).toBe(procedureSkillIdentity(second));
    expect(h.result.current.draft?.percentages).toEqual({});
    expect(procedureSkillDraftRows(second, h.result.current.draft!).find((row) => row.slot.field === 'opacityBps')?.value).toBe(8000);
    act(() => { h.result.current.update(key, '72', true); h.result.current.reset(key); });
    expect(h.result.current.draft?.percentages).toEqual({});
    expect(h.options.onLoadForReview).not.toHaveBeenCalled();
  });

  it('retires an unfinished draft when the same saved ID and version has a different exact artifact digest', async () => {
    const first = await skill(), replacement = await skill(1, 8000), h = harness([first]), key = opacityKey(first);
    expect(replacement.skillId).toBe(first.skillId);
    expect(replacement.version).toBe(first.version);
    expect(replacement.artifactDigest).not.toBe(first.artifactDigest);
    act(() => { h.result.current.requestSwitch(procedureSkillIdentity(first)); h.result.current.update(key, '.', true); });
    act(() => { h.replace([replacement]); });
    expect(h.result.current.draft).toBeNull();
    expect(h.options.setMessage).toHaveBeenLastCalledWith(COPY.retired);
    act(() => { h.result.current.requestSwitch(procedureSkillIdentity(replacement)); });
    expect(h.result.current.draft?.percentages).toEqual({});
    expect(procedureSkillDraftRows(replacement, h.result.current.draft!).find((row) => row.slot.field === 'opacityBps')?.value).toBe(8000);
    expect(h.options.onLoadForReview).not.toHaveBeenCalled();
  });

  it('keeps the issued preparation latch after an edit, rejects stale publication, and then admits the fresh draft', async () => {
    const saved = await skill(), h = harness([saved]), key = opacityKey(saved);
    const native = instantiation.instantiateProcedureSkillV1;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const prepare = vi.spyOn(instantiation, 'instantiateProcedureSkillV1').mockImplementation(async (...args) => {
      await gate;
      return native(...args);
    });
    act(() => { h.result.current.requestSwitch(procedureSkillIdentity(saved)); });
    const trigger = document.createElement('button');
    let pending!: Promise<void>;
    act(() => { pending = h.result.current.load(trigger); });
    expect(h.result.current.preparing).toBe(true);
    act(() => { h.result.current.update(key, '72', true); });
    await act(async () => { await h.result.current.load(trigger); });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(h.result.current.preparing).toBe(true);
    await act(async () => { release(); await pending; });
    expect(h.options.onLoadForReview).not.toHaveBeenCalled();
    expect(h.result.current.preparing).toBe(false);
    await act(async () => { await h.result.current.load(trigger); });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(h.options.onLoadForReview).toHaveBeenCalledTimes(1);
    expect(h.options.onLoadForReview.mock.calls[0]![0]).toContain('"opacityBps":7200');
    const parsed = parseAgentProcedureV3(JSON.parse(h.options.onLoadForReview.mock.calls[0]![0]));
    expect(parsed).not.toBeNull();
  });
});
