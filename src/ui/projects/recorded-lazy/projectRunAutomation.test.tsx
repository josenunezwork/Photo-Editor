// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import { PROJECT_RUN_AUTOMATION_COPY, projectRunAutomationChoicesV1 } from './projectRunAutomationModel';
import { projectRunAutomationUnreadableRowsCopy } from './projectRunAutomationCopy';
import { projectRunAutomationBlockerV1, projectRunAutomationRouteV1 } from './projectRunAutomationRoute';
import { ProjectRunAutomationPicker } from './ProjectRunAutomationPicker';

afterEach(cleanup);

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const roleOnly: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'r1', name: 'Brighten', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [brighten] };

function storageWith(rows: unknown[]) {
  const map = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows)]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() };
}

describe('project Run Automation… routing', () => {
  it('a role-only automation goes to the role methods, anything with document steps to the recipe batch', () => {
    expect(projectRunAutomationRouteV1(roleOnly)).toEqual({ route: 'role-method', repeatGoal: 'Brighten', automationId: 'r1' });
    const stored = sampleRecordedAutomationJson();
    const choices = projectRunAutomationChoicesV1(storageWith([stored]));
    expect(choices.status).toBe('readable');
    if (choices.status !== 'readable') return;
    expect(projectRunAutomationRouteV1(choices.automations[0]!).route).toBe('recipe-batch');
  });

  it('reads a saved automation in the shape main writes today, and never writes', () => {
    const storage = storageWith([sampleRecordedAutomationJson()]);
    const choices = projectRunAutomationChoicesV1(storage);
    expect(choices).toMatchObject({ status: 'readable', automations: [{ id: 'automation-1', name: 'Bright product with sale text' }] });
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('the picker lists saved automations and hands the chosen route back', async () => {
    const onRoute = vi.fn();
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} storage={storageWith([sampleRecordedAutomationJson(), roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Brighten' }));
    expect(onRoute).toHaveBeenCalledWith({ route: 'role-method', repeatGoal: 'Brighten', automationId: 'r1' });
  });

  it('says so when nothing is saved, or the saved list cannot be read', async () => {
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storageWith([])} />);
    expect(await screen.findByText(PROJECT_RUN_AUTOMATION_COPY.empty)).toBeTruthy();
    cleanup();
    // A stored value that is not a list at all is the only "cannot be read" case now.
    const notAList = { getItem: (key: string) => (key === RECORDED_AUTOMATIONS_STORAGE_KEY ? '{"bad":true}' : null), setItem: vi.fn(), removeItem: vi.fn() };
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={notAList} />);
    expect(await screen.findByText(PROJECT_RUN_AUTOMATION_COPY.unreadable)).toBeTruthy();
    cleanup();
    // One unreadable row is kept in storage but no longer hides the readable ones (u-steerrows).
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storageWith([{ bad: true }, roleOnly])} />);
    expect(await screen.findByRole('button', { name: 'Brighten' })).toBeTruthy();
  });

  it('an automation the runner would hold on every photo is refused with its reason and Open in editor (opus F1)', async () => {
    const onRoute = vi.fn();
    const onOpenInEditor = vi.fn();
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} onOpenInEditor={onOpenInEditor} storage={storageWith([sampleRecordedAutomationJson(), roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Bright product with sale text' }));
    expect(onRoute).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(`Bright product with sale text${PROJECT_RUN_AUTOMATION_COPY.refused['adds-text']}`);
    // No per-row line that names a different screen.
    expect(screen.queryByText('Opens Make These Consistent')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_RUN_AUTOMATION_COPY.openInEditor }));
    expect(onOpenInEditor).toHaveBeenCalledTimes(1);
  });

  it('a canvas resize is refused for its canvas size, not as a layer change, and the line names the automation (fable)', async () => {
    const resize = { ...roleOnly, id: 'c1', name: 'Square canvas', steps: [{ id: 's2', say: 'Resize the canvas', from: { historyIndex: 1, producer: 'operator-resize-canvas' }, kind: 'document', literal: { type: 'resize-canvas', width: 800, height: 800, anchor: 'center' }, binding: { kind: 'literal' }, status: 'decided' }] } as unknown as RecordedAutomationV1;
    expect(projectRunAutomationBlockerV1(resize)).toBe('resizes-canvas');
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={vi.fn()} storage={storageWith([resize, roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Square canvas' }));
    const line = screen.getByRole('status').textContent!;
    expect(line).not.toMatch(/layers/);
    expect(line).toMatch(/Square canvas/);
    expect(line).toMatch(/canvas size/);
  });

  it('names the reason: unrepeatable steps and empty automations', () => {
    expect(projectRunAutomationBlockerV1(roleOnly)).toBeNull();
    expect(projectRunAutomationBlockerV1({ ...roleOnly, steps: [] })).toBe('nothing-to-do');
  });

  it('the role-method route still opens the methods with the repeat goal', async () => {
    const onRoute = vi.fn();
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} storage={storageWith([roleOnly])} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Brighten' }));
    expect(onRoute).toHaveBeenCalledWith({ route: 'role-method', repeatGoal: 'Brighten', automationId: 'r1' });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/can't be opened in this version/)).toBeNull();
  });

  it('counts skipped rows in plain words', () => {
    expect(projectRunAutomationUnreadableRowsCopy(1)).toBe("1 saved automation can't be opened in this version.");
    expect(projectRunAutomationUnreadableRowsCopy(2)).toBe("2 saved automations can't be opened in this version.");
  });

  it('shows one quiet line when rows were skipped, next to the readable ones', async () => {
    const storage = storageWith([{ bad: true }, roleOnly, { id: 'future', schema: 'recorded-automation-v9' }]);
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storage} />);
    expect(await screen.findByRole('button', { name: 'Brighten' })).toBeTruthy();
    expect(screen.getByText(projectRunAutomationUnreadableRowsCopy(2))).toBeTruthy();
    expect(screen.queryByText(PROJECT_RUN_AUTOMATION_COPY.empty)).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('only unreadable rows: says they can\'t be opened, not that nothing is saved', async () => {
    const storage = storageWith([{ bad: true }]);
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={() => undefined} storage={storage} />);
    expect(await screen.findByText(projectRunAutomationUnreadableRowsCopy(1))).toBeTruthy();
    expect(screen.queryByText(PROJECT_RUN_AUTOMATION_COPY.empty)).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });
});
