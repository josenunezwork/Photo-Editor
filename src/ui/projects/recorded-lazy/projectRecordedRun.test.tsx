// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RECORDED_HOLD_REASON_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectRoleMethods } from '@/ui/projects/project-methods-lazy/ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from '@/ui/projects/project-methods-lazy/projectRoleMethodCopy';

import { PROJECT_RUN_AUTOMATION_COPY as COPY } from './projectRunAutomationCopy';

const runner = vi.hoisted(() => ({
  run: vi.fn(),
  reproduce: vi.fn(),
  download: vi.fn(),
}));
vi.mock('@/lib/automation/recorded/recordedProjectRun', () => ({
  RECORDED_PROJECT_RUN_MAX_PHOTOS: 300,
  runRecordedProjectBatchV1: runner.run,
  reproduceRecordedProjectOutputV1: runner.reproduce,
}));
vi.mock('@/lib/export/encode', async (original) => ({ ...await original<typeof import('@/lib/export/encode')>(), downloadBlob: runner.download }));

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;
const name = 'Bright product with sale text';
const readSource = () => Promise.resolve({ width: 1, height: 1, rgba: new Uint8Array(4) }) as never;
const heldRow: RecordedProjectRunRowV1 = { photoId: 'a', holds: [{ stepId: 's1', reason: 'has-person' }, { stepId: 's2', reason: 'part-missing' }], output: null };
const readyRow: RecordedProjectRunRowV1 = { photoId: 'b', holds: [], output: { sourceDigest: 'x', outputDigest: 'y' } };

beforeEach(() => {
  localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([sampleRecordedAutomationJson()]));
  runner.run.mockReset(); runner.reproduce.mockReset(); runner.download.mockReset();
});
afterEach(() => { cleanup(); localStorage.clear(); });

describe('Run Automation… with a recipe-batch automation on a whole project', () => {
  it('runs it, lists held photos with their reasons, and exports only ready photos', async () => {
    runner.run.mockImplementation(async (automation: { name: string }, ids: readonly string[], _read: unknown,
      visit: (row: RecordedProjectRunRowV1, raster: unknown) => void) => {
      expect(automation.name).toBe(name);
      expect(ids).toEqual(['a', 'b', 'c']);
      visit(heldRow, null);
      visit(readyRow, { width: 1, height: 1, data: new Uint8Array(4) });
      visit({ photoId: 'c', holds: [{ stepId: '*', reason: 'unreadable' }], output: null }, null);
    });
    runner.reproduce.mockResolvedValue({ width: 1, height: 1, data: new Uint8Array(4) });
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal={name} readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    expect(await screen.findByText(ROLE_COPY.summary(1, 2))).toBeTruthy();
    expect(screen.getByText(`${RECORDED_HOLD_REASON_COPY['has-person']}; ${RECORDED_HOLD_REASON_COPY['part-missing']}`)).toBeTruthy();
    expect(screen.getByText(RECORDED_HOLD_REASON_COPY.unreadable)).toBeTruthy();
    const exports = screen.getAllByRole('button', { name: ROLE_COPY.exportCopy });
    expect(exports).toHaveLength(1);
    fireEvent.click(exports[0]!);
    await waitFor(() => expect(runner.download).toHaveBeenCalledTimes(1));
    expect(runner.reproduce).toHaveBeenCalledTimes(1);
    expect(runner.reproduce.mock.calls[0]![1]).toBe(readyRow);
    expect(runner.download.mock.calls[0]![1]).toBe('b-result.png');
    expect(screen.queryByText(/can't run on a whole project/)).toBeNull();
  });

  it('shows progress and Cancel; Cancel aborts the run and stops further rows', async () => {
    let seen = null as AbortSignal | null;
    let release = () => undefined as void;
    runner.run.mockImplementation(async (_a: unknown, _ids: unknown, _read: unknown,
      visit: (row: RecordedProjectRunRowV1, raster: unknown) => void, signal: AbortSignal) => {
      seen = signal;
      visit(heldRow, null);
      await new Promise<void>(resolve => { release = resolve; });
      signal.throwIfAborted();
      visit(readyRow, null);
    });
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal={name} readSource={readSource} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.recipeRun }));
    expect(await screen.findByText(ROLE_COPY.checking(1, 3))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.recipeCancel }));
    expect(seen!.aborted).toBe(true);
    await act(async () => { release(); await Promise.resolve(); });
    expect(await screen.findByText(COPY.recipeStopped(1, 3))).toBeTruthy();
    expect(screen.queryByText('b.png')).toBeNull();
    expect(screen.getByText('a.png')).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.recipeCancel })).toBeNull();
  });
});
