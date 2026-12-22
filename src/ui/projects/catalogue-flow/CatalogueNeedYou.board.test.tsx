// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { publishGroupEngineBoard } from '@/ui/projects/group-engine/groupEngineBoard';
import { GROUP_ENGINE_BOARD_COPY, groupEngineSendDate } from '@/ui/projects/group-engine/groupEngineBoardCopy';

// The line about a group sent to the image engine sits under the project grid's "need you" row.

const items = vi.hoisted(() => ({ list: [] as unknown[] }));
const lastSend = vi.hoisted(() => ({ value: null as null | { count: number; at: number; spentMicros: number | null }, calls: [] as unknown[][] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.list, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
vi.mock('@/ui/projects/group-engine/useLastGroupSend', () => ({
  useLastGroupSend: (...args: unknown[]) => { lastSend.calls.push(args); return lastSend.value; },
}));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueNeedYou } = await import('./CatalogueCheckStrip');

const JOB = 'job-1';
const head = (key: string) => ({ headTileDocumentId: `t-${key}`, revisionAtAdd: null, versionCount: 0 });
const photo = (id: string) => ({ id, title: `Photo ${id}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` } }) as LibraryDocumentRef;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [photo('p0'), photo('p1')] } as LibraryProject;

beforeEach(async () => {
  lastSend.value = null;
  lastSend.calls = [];
  items.list = project.documents.map((ref, ordinal) => ({ jobId: JOB, ordinal, attachmentId: `m:${String(ordinal)}`,
    documentRefId: ref.id, startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
    methodFailureSourceHead: head(ref.id), methodFailureJson: JSON.stringify({ failures: ['overlay-text'] }) }));
  const versionJson = JSON.stringify(await sampleTestVersion());
  useAutomationJobsStore.setState({ jobs: [{ id: JOB, status: 'succeeded', lease: null, updatedAt: 1,
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: project.id },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: project.documents.map(ref => ({ documentRefId: ref.id, ...head(ref.id) })) } } }] as unknown as AutomationJobRecord[] });
});
afterEach(() => {
  act(() => publishGroupEngineBoard(null));
  cleanup();
  useAutomationJobsStore.setState({ jobs: [] });
});

const mount = () => render(<CatalogueNeedYou project={project} jobId={JOB} held={project.documents} runOrdinal={id => Number(id.slice(1))}
  renderTile={ref => <span>{ref.title}</span>} />);
const board = () => document.querySelector<HTMLElement>('[data-catalogue-need-you] [data-group-engine-board]');

it('draws the live group\'s line under the row, for this project and run only', async () => {
  mount();
  await waitFor(() => expect(document.querySelector('[data-need-you-group="overlay-text"]')).not.toBeNull());
  expect(board()).toBeNull();
  act(() => publishGroupEngineBoard({ projectId: 'p', jobId: 'other-job', phase: 'offered', count: 2, sent: 0, cameBack: 0 }));
  expect(board()).toBeNull();
  act(() => publishGroupEngineBoard({ projectId: 'p', jobId: JOB, phase: 'offered', count: 2, sent: 0, cameBack: 0 }));
  expect(board()?.textContent).toContain(GROUP_ENGINE_BOARD_COPY.waiting(2));
  // Under the row, not inside it.
  expect(document.querySelector('[data-need-you-row]')!.contains(board())).toBe(false);
  expect(board()!.previousElementSibling?.hasAttribute('data-need-you-row')).toBe(true);
});

it('with no live group, says what the record holds about the run\'s last send, read for this project and run', async () => {
  lastSend.value = { count: 3, at: Date.UTC(2026, 11, 17, 12), spentMicros: 240_000 };
  mount();
  await waitFor(() => expect(board()).not.toBeNull());
  expect(board()!.dataset.groupEngineBoard).toBe('last-send');
  expect(board()!.querySelector('[role="status"]')?.textContent).toBe(GROUP_ENGINE_BOARD_COPY.lastSend(3, groupEngineSendDate(lastSend.value.at), 240_000));
  expect(lastSend.calls[0]).toEqual([project, JOB]);
});
