// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { GeneralImageMethods } from './GeneralImageMethods';
import { GENERAL_IMAGE_METHODS_COPY as COPY } from './generalImageMethodsCopy';

const store = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn(), appendProjectMethodLearning: vi.fn(), removeProjectMethodLearning: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => store);
const fence = { incarnation: 'first', epoch: 'epoch' };
const version = { methodId: 'method-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
  definition: { schema: 'general-image-method-v1', name: 'Soft backdrop', purpose: 'Blur a background', appliesWhen: 'Subject mask is available', excludes: 'None', guidance: 'Preserve the subject.', parameters: [], referenceSlots: [], artifact: { kind: 'python', target: 'whole-image', source: 'pass' } },
  provenance: { model: 'test', route: 'repair' } } as unknown as GeneralImageMethodVersion;
const props = { projectId: 'project-1', projects: [{ id: 'project-1', name: 'Campaign' }], onProjectChange: vi.fn(), starting: false, selectionMode: 'manual' as const, onSelectionModeChange: vi.fn(), admitted: [], assignmentProjectId: null, assignmentFence: null, started: false, controller: null, methods: [], selected: [], onSelectedChange: vi.fn() };
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

it('keeps Load focused and inert while it reads, and a second click reads once', async () => {
  const read = deferred<unknown>();
  store.listProjectMethods.mockReturnValue(read.promise);
  render(<GeneralImageMethods {...props} />);
  const load = screen.getByRole('button', { name: COPY.load }) as HTMLButtonElement;
  load.focus();
  fireEvent.click(load);
  const busy = screen.getByRole('button', { name: COPY.loading }) as HTMLButtonElement;
  expect(busy).toBe(load);
  expect(document.activeElement).toBe(load);
  expect(busy.disabled).toBe(false);
  expect(busy.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(busy);
  await waitFor(() => expect(store.listProjectMethods).toHaveBeenCalled());
  expect(store.listProjectMethods).toHaveBeenCalledTimes(1);
  read.resolve({ status: 'ready', methods: [version], evidence: [], fence });
  await screen.findByRole('button', { name: COPY.remove(version.definition.name) });
});

it('keeps Remove focused and inert while it deletes, and a second click deletes once', async () => {
  store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version], evidence: [], fence });
  const gone = deferred<unknown>();
  store.deleteProjectMethod.mockReturnValue(gone.promise);
  render(<GeneralImageMethods {...props} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.load }));
  const remove = await screen.findByRole('button', { name: COPY.remove(version.definition.name) }) as HTMLButtonElement;
  remove.focus();
  fireEvent.click(remove);
  await waitFor(() => expect(remove.getAttribute('aria-disabled')).toBe('true'));
  expect(document.activeElement).toBe(remove);
  expect(remove.disabled).toBe(false);
  fireEvent.click(remove);
  expect(store.deleteProjectMethod).toHaveBeenCalledTimes(1);
  gone.resolve({ status: 'deleted' });
});
