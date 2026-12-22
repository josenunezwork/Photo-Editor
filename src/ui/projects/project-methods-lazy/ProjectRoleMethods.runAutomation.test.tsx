// @vitest-environment jsdom
// Run Automation… picks a saved method only when it was saved from this exact automation (r2-rux HIGH-1), and still
// opens the automation when the project's method store reads as null or fails (r2-rux LOW-1).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';

const store = vi.hoisted(() => ({ list: 0, read: (): Promise<unknown> => Promise.resolve(null) }));
vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => { store.list++; return store.read(); },
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
afterEach(() => { cleanup(); localStorage.clear(); store.list = 0; store.read = () => Promise.resolve(null); });

const step = (brightness: number): RecordedStepV1 => ({
  id: 's1', say: 'Change the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Change', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
});
const automation = (id: string, name: string, brightness: number): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [step(brightness)] });
const brightenA = automation('rA', 'Brighten A', 0.4);
const darkenB = automation('rB', 'Darken B', -0.4);
const project = { id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: [{ id: 'a', title: 'a.png', source: { kind: 'file' } }] } as unknown as LibraryProject;

/** A saved method carrying the program the app compiles for `from` (what saving from that automation stores). */
function savedFrom(from: RecordedAutomationV1, methodId: string) {
  const memory = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([from])]]);
  const [entry] = recordedRoleProgramsNamedV1(from.name, { getItem: key => memory.get(key) ?? null, setItem: () => undefined, removeItem: () => undefined });
  if (!entry) throw new Error('fixture did not compile');
  return { methodId, version: 1, contentDigest: `d-${methodId}`, program: entry.program, proof: { samples: [] } };
}
const storeWith = (...methods: unknown[]) => () => Promise.resolve({ incarnation: 'i', methods, queues: new Map() });

function open(goal: string, saved: readonly RecordedAutomationV1[]) {
  localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(saved));
  render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal={goal} readSource={() => Promise.reject(new Error('unused'))} />);
}
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

describe('Run Automation… matches saved methods by the automation itself', () => {
  const optionCount = (select: HTMLElement) => {
    const proto = Element.prototype as unknown as Record<string, unknown>;
    proto.hasPointerCapture ??= () => false;
    proto.setPointerCapture ??= () => undefined;
    proto.releasePointerCapture ??= () => undefined;
    proto.scrollIntoView ??= () => undefined;
    act(() => { select.focus(); });
    fireEvent.keyDown(select, { key: 'Enter' });
    const count = screen.getAllByRole('option').length;
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    return count;
  };

  it('does not open a method saved from a different automation, and keeps this automation reachable', async () => {
    store.read = storeWith(savedFrom(brightenA, 'mA'));
    open('Darken B', [darkenB]);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(optionCount(select)).toBe(2));
    await settle();
    expect(select.textContent).toBe(COPY.selectMethod);
    expect(screen.getByText(COPY.samples)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Darken B' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('opens the method saved from this automation, named as this screen’s title', async () => {
    const savedB = savedFrom(darkenB, 'mB');
    store.read = storeWith(savedB);
    open('Darken B', [darkenB]);
    expect(await screen.findByRole('button', { name: COPY.run })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Darken B' })).toBeTruthy();
    expect(screen.queryByText(COPY.samples)).toBeNull();
    // A choice of one is no choice: neither the button nor the list is offered.
    expect(screen.queryByRole('button', { name: 'Darken B' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('picks this automation\'s method when another automation\'s method is also saved', async () => {
    const savedB = savedFrom(darkenB, 'mB');
    store.read = storeWith(savedFrom(brightenA, 'mA'), savedB);
    open('Darken B', [darkenB]);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(select.textContent).toBe(COPY.method(savedB.program.name, savedB.version)));
    expect(optionCount(select)).toBe(3);
  });
});

describe('Run Automation… when the saved-methods store is unavailable', () => {
  it('still opens the automation when the store reads as null', async () => {
    store.read = () => Promise.resolve(null);
    open('Darken B', [darkenB]);
    await vi.waitFor(() => expect(store.list).toBe(1));
    expect(await screen.findByText(COPY.samples)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Darken B' })).toBeTruthy();
  });

  it('still opens the automation when the store fails to read', async () => {
    store.read = () => Promise.reject(new Error('blocked'));
    open('Darken B', [darkenB]);
    await vi.waitFor(() => expect(store.list).toBe(1));
    expect(await screen.findByText(COPY.samples)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Darken B' })).toBeTruthy();
  });
});
