// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSaveAttempt, ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { PROJECT_SAVE_DETAILS_COPY as COPY } from './projectSaveDetailsCopy';
import { ProjectSaveDetailsDialog } from './ProjectSaveDetailsDialog';

const mocks = vi.hoisted(() => ({ destination: vi.fn(), attempt: vi.fn(), save: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({
  readProjectSaveDestination: mocks.destination, readProjectSaveAttempt: mocks.attempt, saveProject: mocks.save,
}) }));
vi.mock('@/ui/primitives', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div role="dialog">{children}</div> }));
const destination: ProjectSaveDestination = { tabId: 'tab', documentId: 'doc', documentEpoch: 1,
  kind: 'download', fileName: 'Product.gimpshop', openedFileName: null };
function attempt(delivery: 'on-disk' | 'download-requested'): ProjectSaveAttempt {
  return { destination, documentRevision: 42, pending: false, nativeResult: true, rejected: false, refusal: null,
    outcome: { fileName: 'Product.gimpshop', delivery, editorCompletion: 'complete' } };
}
function mount() { return render(<ProjectSaveDetailsDialog visit={destination} onClose={vi.fn()}
  savepointLabel="Saved revision" savedProjectName="Product.gimpshop" />); }
beforeEach(() => { vi.clearAllMocks(); mocks.destination.mockReturnValue(destination); mocks.attempt.mockReturnValue(attempt('on-disk')); });
afterEach(cleanup);

describe('project save details', () => {
  it('leads with filename, completion, destination, and next action; hides diagnostics initially', () => {
    mount();
    const status = screen.getByRole('status');
    expect(status.firstElementChild?.textContent).toBe(destination.fileName);
    expect(status.textContent).toContain(COPY.result(attempt('on-disk')));
    expect(status.textContent).toContain(COPY.delivery(attempt('on-disk').outcome!));
    expect(status.textContent).toContain(COPY.continueEditing);
    const summary = screen.getByText(COPY.diagnostics);
    const disclosure = summary.closest('details')!;
    expect(disclosure.open).toBe(false);
    expect(disclosure.textContent).toContain(COPY.revision(42));
    fireEvent.click(summary);
    expect(disclosure.open).toBe(true);
  });
  it('asks the person to check browser downloads without claiming delivery', () => {
    mocks.attempt.mockReturnValue(attempt('download-requested'));
    mount();
    expect(screen.getByRole('status').textContent).toContain(COPY.browserCaveat);
    expect(screen.queryByText(COPY.continueEditing)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveAgain }));
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('explains how to save when there has been no attempt', () => {
    mocks.attempt.mockReturnValue(null);
    mount();
    expect(screen.getByText(COPY.noAttempt)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.save })).toBeTruthy();
  });
});
