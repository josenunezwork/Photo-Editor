// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

const crafted = vi.hoisted(() => ({ rows: null as unknown[] | null, gate: null as Promise<void> | null }));
vi.mock('@/lib/automation/recorded/recordedProjectRun', async orig => {
  const real = await orig<Record<string, unknown> & { runRecordedProjectBatchV1: (...args: unknown[]) => Promise<void> }>();
  return { ...real, runRecordedProjectBatchV1: async (...args: unknown[]) => {
    if (!crafted.rows) return real.runRecordedProjectBatchV1(...args);
    const visit = args[3] as (row: unknown, raster: null) => Promise<void> | void;
    const signal = args[4] as AbortSignal | undefined;
    for (const row of crafted.rows) {
      if (crafted.gate) await crafted.gate;
      signal?.throwIfAborted();
      await visit(row, null);
    }
  } };
});

afterEach(() => { cleanup(); localStorage.clear(); crafted.rows = null; crafted.gate = null; });

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const saved: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'r1', name: 'My automation', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [brighten] };

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: [{ id: 'a', title: 'a.png', source: { kind: 'file' } }, { id: 'b', title: 'b.png', source: { kind: 'file' } }],
} as unknown as LibraryProject;

describe('ProjectRoleMethods with a saved recorded automation (Run Automation…)', () => {
  it('offers the saved automation as an edit to run instead of the dead end', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.samples)).toBeTruthy();
    expect(screen.queryByText(COPY.noMatch)).toBeNull();
  });

  it('tells you up front that photos with people are held, so samples are not wasted on them', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.samplesPeopleHint)).toBeTruthy();
  });

  it('still says nothing matches when no saved automation has that name', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Something else" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.noMatch)).toBeTruthy();
  });
});

describe('Run Automation… opens straight into samples', () => {
  it('needs no second click when one automation matches', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.samples)).toBeTruthy();
    // Save waits for a sample to approve.
    expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
    expect(screen.getByText(COPY.more)).toBeTruthy();
  });
});

describe('held lines never repeat a sentence (rec-fontmissing fix round 1)', () => {
  const caption = { id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
    binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided' } as RecordedStepV1;
  async function runWith(fontA: string | undefined, fontB: string | undefined) {
    const hold = (font: string | undefined) => ({ stepId: 't', reason: 'font-missing', ...(font !== undefined ? { font } : {}) });
    crafted.rows = [{ photoId: 'a', holds: [hold(fontA)], output: null }, { photoId: 'b', holds: [hold(fontB)], output: null }];
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([{ ...saved, id: 'cap', name: 'Sale caption', steps: [caption] }]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Sale caption" recipeAutomationId="cap"
      readSource={() => Promise.reject(new Error('unused'))} onOpenInEditor={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
  }
  it('groups an empty font with a hold that has none', async () => {
    await runWith('', undefined);
    expect(await screen.findByText(RUN_COPY.heldGroup("A font this automation uses isn't installed", 2), {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getAllByText(/A font this automation uses isn't installed/)).toHaveLength(1);
  });
});

describe('beforeunload protection during Recorded Automation runs', () => {
  const dispatchUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('prevents unload while a Recorded Automation run is active and clears on cancel or completion', async () => {
    let release = () => {};
    crafted.gate = new Promise<void>(resolve => { release = resolve; });
    crafted.rows = [
      { photoId: 'a', holds: [], output: { sourceDigest: 'sa', outputDigest: 'oa' } },
      { photoId: 'b', holds: [], output: { sourceDigest: 'sb', outputDigest: 'ob' } },
    ];
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" recipeAutomationId="r1"
      readSource={() => Promise.reject(new Error('unused'))} onOpenInEditor={() => undefined} />);

    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
    await screen.findByRole('button', { name: RUN_COPY.recipeStop });
    expect(dispatchUnload()).toBe(true);

    // Cancelling disarms beforeunload.
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(0, 2));
    expect(dispatchUnload()).toBe(false);

    // Running to completion arms then disarms beforeunload.
    crafted.gate = new Promise<void>(resolve => { release = resolve; });
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeRun }));
    await screen.findByRole('button', { name: RUN_COPY.recipeStop });
    expect(dispatchUnload()).toBe(true);

    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(COPY.summary(2, 0));
    expect(dispatchUnload()).toBe(false);
  });
});

