// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as library from '@/lib/library/libraryDb';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';

import { AutomationJobsDialog } from './AutomationJobsDialog';

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  useAutomationJobCoordinator: () => ({ markJobReviewed: vi.fn(), requestJobControl: vi.fn(), setJobNotBefore: vi.fn(), setJobPinned: vi.fn() }),
}));
vi.mock('./AutomationJobCriticDisclosure', () => ({ default: () => null, useAutomationJobTerminalCriticSummary: () => null }));

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();
let cssDescriptor: PropertyDescriptor | undefined;
let scrollDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value() {} });
  cssDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  if (globalThis.CSS === undefined || typeof globalThis.CSS.escape !== 'function') {
    Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) } });
  }
  useAutomationJobsStore.setState({ ...initialJobs, hydrationState: 'ready', jobs: [], error: null, refreshError: null, hydrate: vi.fn(async () => undefined) });
  useLibraryStore.setState({ ...initialLibrary, hydrated: true, hydrationStatus: 'ready', projects: [] });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([]);
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (cssDescriptor) Object.defineProperty(globalThis, 'CSS', cssDescriptor); else delete (globalThis as { CSS?: unknown }).CSS;
  if (scrollDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollDescriptor); else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  useAutomationJobsStore.setState(initialJobs);
  useLibraryStore.setState(initialLibrary);
});

it('keeps Retry Loading Activity focused and inert while it reloads, and a second click reloads once', async () => {
  let rejectOpening!: (reason: unknown) => void;
  let settleRetry!: (value: boolean) => void;
  const refresh = vi.fn<() => Promise<boolean>>()
    .mockReturnValueOnce(new Promise<boolean>((_, reject) => { rejectOpening = reject; }))
    .mockReturnValueOnce(new Promise<boolean>((resolve) => { settleRetry = resolve; }));
  useAutomationJobsStore.setState({ refresh });
  render(<AutomationJobsDialog exactTarget={{ jobId: 'recovered-job', requestToken: 'request-recovered' }} onExactTargetResolved={() => undefined} onOpenChange={() => undefined} open runnerConnected />);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  await act(async () => { useAutomationJobsStore.setState({ error: 'opening refresh failed' }); rejectOpening(new Error('opening refresh failed')); });
  const retry = await screen.findByRole('button', { name: 'Retry Loading Activity' }) as HTMLButtonElement;
  retry.focus();
  fireEvent.click(retry);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  expect(retry.disabled).toBe(false);
  expect(document.activeElement).toBe(retry);
  fireEvent.click(retry);
  expect(refresh).toHaveBeenCalledTimes(2);
  await act(async () => { settleRetry(false); });
});
