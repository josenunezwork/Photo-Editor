// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as library from '@/lib/library/libraryDb';
import { projectExportReceiptStatus, recordProjectExportReceipt, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';
import { clearRunningProjectExport, publishRunningProjectExport } from '@/ui/projects/runningProjectExports';
import { AutomationJobsDialog } from './AutomationJobsDialog';
import { AUTOMATION_JOBS_EMPTY_COPY } from './automationJobsDialogCopy';

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({ useAutomationJobCoordinator: () => ({ markJobReviewed: vi.fn(), requestJobControl: vi.fn(), setJobNotBefore: vi.fn(), setJobPinned: vi.fn() }) }));
vi.mock('./AutomationJobCriticDisclosure', () => ({ default: () => null, useAutomationJobTerminalCriticSummary: () => null }));

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();
const project: LibraryProject = { id: 'library-project-cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents: [] };
const receipt = (overrides: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id: 'receipt-1', projectId: project.id, projectCreatedAt: project.createdAt, at: Date.now() - 5 * 60_000,
  delivery: 'zip', total: 40, requested: 40, failed: 0, unrequested: 0, outcome: 'completed', ...overrides,
});
function queuedJob(): AutomationJobRecord {
  return {
    schemaVersion: 1, id: 'queued-job', dedupeKey: 'queued-job', createdAt: 1, updatedAt: 2, pinned: false, status: 'queued', lease: null, outcome: null,
    plan: { schemaVersion: 1, kind: 'project-look-rollout-v1', recipeId: 'look', recipeVersion: 'v1',
      recipeSnapshot: { id: 'look', name: 'Queued look', description: '', loop: 'product-cleanup', tags: [], steps: [{ type: 'operator-note', note: 'Reviewed look.' }] },
      target: { kind: 'project', projectId: project.id, projectName: project.name }, parameters: {}, attachments: [], steps: [], executionAuthority: 'none',
      projectLookRollout: { kind: 'project-look-rollout-v1', executionAuthority: 'none', assignmentId: 'assignment', assignmentRecordDigest: 'digest', projectId: project.id, projectUpdatedAt: 1, canaryDocumentRefId: 'canary', targetWitnesses: [{ documentRefId: 'photo', ordinal: 0, headTileDocumentId: 'before', versionCount: 0 }], recipeDigest: 'digest', excluded: [] },
    }, attempts: [], steps: [], artifacts: [], control: { kind: 'none' }, nextEventSequence: 1, fencingEpoch: 0,
  } as AutomationJobRecord;
}

beforeEach(() => {
  localStorage.clear();
  useAutomationJobsStore.setState({ ...initialJobs, hydrationState: 'ready', jobs: [], hydrate: vi.fn(async () => undefined), refresh: vi.fn(async () => true) });
  useLibraryStore.setState({ ...initialLibrary, hydrated: true, hydrationStatus: 'ready', projects: [project] });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([project]);
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue(null);
  vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items: [], corruptCount: 0 });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); clearRunningProjectExport('running-1');
  useAutomationJobsStore.setState(initialJobs); useLibraryStore.setState(initialLibrary);
});

it('lists a finished export after Queued with the Recents summary verbatim, its time and one Open Project', () => {
  const finished = receipt();
  recordProjectExportReceipt(finished);
  recordProjectExportReceipt(receipt({ id: 'receipt-old', at: Date.now() - 25 * 60 * 60_000 }));
  useAutomationJobsStore.setState({ jobs: [queuedJob()] });
  const onOpenProject = vi.fn();
  const { container } = render(<AutomationJobsDialog open onOpenChange={() => undefined} onOpenProject={onOpenProject} />);
  const order = [...container.ownerDocument.querySelectorAll('[data-automation-jobs-section]')].map(node => node.getAttribute('data-automation-jobs-section'));
  expect(order.indexOf('exports')).toBe(order.indexOf('queued') + 1);
  const section = container.ownerDocument.querySelector<HTMLElement>('[data-automation-jobs-section="exports"]')!;
  expect(within(section).getByRole('heading', { name: 'Exports' })).toBeTruthy();
  const rows = within(section).getAllByRole('listitem');
  expect(rows).toHaveLength(1);
  const summary = PROJECT_EXPORT_ACTIVITY_COPY.summary(finished, projectExportReceiptStatus(finished));
  expect(within(rows[0]!).getByText(summary)).toBeTruthy();
  expect(within(rows[0]!).getByText('Catalogue')).toBeTruthy();
  expect(within(rows[0]!).getByText('5 min ago')).toBeTruthy();
  const buttons = within(rows[0]!).getAllByRole('button');
  expect(buttons.map(button => button.textContent)).toEqual(['Open Project']);
  expect(buttons[0]!.className).not.toContain('bg-action');
  fireEvent.click(buttons[0]!);
  expect(onOpenProject).toHaveBeenCalledExactlyOnceWith(project.id);
});

it('shows exports instead of the empty state when no runs exist', () => {
  recordProjectExportReceipt(receipt());
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  expect(screen.queryByText(AUTOMATION_JOBS_EMPTY_COPY)).toBeNull();
  expect(screen.getByRole('heading', { name: 'Exports' })).toBeTruthy();
});

it('shows a running export as "Exporting 14 of 40" with only Stop Export, which calls the export’s own stop', () => {
  const stop = vi.fn();
  publishRunningProjectExport({ id: 'running-1', projectId: project.id, projectCreatedAt: project.createdAt, processed: 14, total: 40, stopping: false, stop });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} onOpenProject={vi.fn()} />);
  const row = screen.getByText('Exporting 14 of 40').closest('li')!;
  expect(within(row).getAllByRole('button').map(button => button.textContent)).toEqual(['Stop Export']);
  fireEvent.click(within(row).getByRole('button', { name: 'Stop Export' }));
  expect(stop).toHaveBeenCalledTimes(1);
  act(() => publishRunningProjectExport({ id: 'running-1', projectId: project.id, projectCreatedAt: project.createdAt, processed: 15, total: 40, stopping: true, stop }));
  const stopping = within(screen.getByText('Exporting 15 of 40').closest('li')!).getByRole('button', { name: 'Stopping…' });
  fireEvent.click(stopping);
  expect(stop).toHaveBeenCalledTimes(1);
  act(() => clearRunningProjectExport('running-1'));
  expect(screen.queryByText(/Exporting \d+ of 40/)).toBeNull();
});

it('puts a running export under Running with its progress, and counts it there', () => {
  publishRunningProjectExport({ id: 'running-1', projectId: project.id, projectCreatedAt: project.createdAt, processed: 10, total: 40, stopping: false, stop: vi.fn() });
  recordProjectExportReceipt(receipt());
  render(<AutomationJobsDialog open onOpenChange={() => undefined} onOpenProject={vi.fn()} />);
  const running = document.querySelector<HTMLElement>('[data-automation-jobs-section="running"]')!;
  const bar = within(running).getByRole('progressbar', { name: 'Exporting 10 of 40' });
  expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['10', '40']);
  const ended = document.querySelector<HTMLElement>('[data-automation-jobs-section="exports"]')!;
  expect(within(ended).getAllByRole('listitem')).toHaveLength(1);
  expect(within(ended).queryByRole('progressbar')).toBeNull();
});

it('marks an export that did not come out as asked, and says what is missing', () => {
  recordProjectExportReceipt(receipt({ requested: 37, failed: 1, unrequested: 2 }));
  recordProjectExportReceipt(receipt({ id: 'receipt-2', requested: 5, unrequested: 35, outcome: 'stopped' }));
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  const rows = [...document.querySelectorAll<HTMLElement>('[data-activity-export="finished"]')];
  const partial = rows.find(row => row.textContent?.includes('37 of 40'))!;
  expect(within(partial).getByText('1 photo to check · 2 photos not exported')).toBeTruthy();
  expect(partial.querySelector('[data-activity-export-attention]')).not.toBeNull();
  // Someone stopped the other one, so it waits on nobody.
  const stopped = rows.find(row => row.textContent?.includes('5 of 40'))!;
  expect(within(stopped).getByText('35 photos not exported')).toBeTruthy();
  expect(stopped.querySelector('[data-activity-export-attention]')).toBeNull();
});
