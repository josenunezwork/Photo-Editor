// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { DeleteLookDialog } from './DeleteLookDialog';
import { DELETE_LOOK_COPY as COPY } from './lookVersionCopy';
import type { LookVersionUse } from './lookVersionUse';

const ports = vi.hoisted(() => ({ use: vi.fn(), remove: vi.fn() }));
vi.mock('./wholeLookUse', () => ({ readWholeLookUse: ports.use }));
vi.mock('./lookTrash', () => ({ deleteSavedLook: ports.remove, MAX_DELETED_LOOKS: 20 }));

const version = (n: number) => ({ version: { methodId: 'look', version: n, contentDigest: `digest-${n}` }, stale: false });
const look = { methodId: 'look', name: 'Studio Grey', versions: [version(1), version(2)] } as unknown as SavedProjectMethod;
const used = (running = false): LookVersionUse => ({ kept: 2, drafts: 2, running });
const project = { id: 'shop' } as unknown as LibraryProject;

beforeEach(() => { ports.remove.mockResolvedValue({ status: 'deleted', deletionId: 'deletion' }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function open(answer: Promise<LookVersionUse | null>) {
  ports.use.mockReturnValue(answer);
  const onClose = vi.fn();
  const onDeleted = vi.fn();
  render(<TooltipProvider><DeleteLookDialog look={look} onClose={onClose} onDeleted={onDeleted} project={project} returnFocus={() => null} /></TooltipProvider>);
  return { user: userEvent.setup(), onClose, onDeleted, dialog: screen.getByRole('alertdialog', { name: COPY.title }),
    confirm: screen.getByRole<HTMLButtonElement>('button', { name: COPY.action }) };
}

it('holds Delete until the runs are read, starts on Cancel, then deletes the versions it asked about', async () => {
  let answer: (value: LookVersionUse) => void = () => {};
  const { user, onClose, onDeleted, dialog, confirm } = open(new Promise(resolve => { answer = resolve; }));
  expect(dialog.textContent).toContain(COPY.checking);
  expect(confirm.getAttribute('aria-disabled') === 'true').toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel })));
  answer(used());
  await waitFor(() => expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false));
  expect(dialog.textContent).toContain('Move “Studio Grey” and all 2 of its versions to Recently deleted? 2 kept photos and 2 drafts were made with it.');
  await user.click(confirm);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(ports.remove).toHaveBeenCalledWith('shop', look.versions.map(entry => entry.version));
  expect(onDeleted).toHaveBeenCalledExactlyOnceWith('deletion');
});

it('deletes nothing on Cancel', async () => {
  const { user, onClose, confirm } = open(Promise.resolve(used()));
  await waitFor(() => expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false));
  await user.click(screen.getByRole('button', { name: COPY.cancel }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(ports.remove).not.toHaveBeenCalled();
});

it('refuses when a run started while the question was open', async () => {
  const { user, dialog, confirm } = open(Promise.resolve(used()));
  await waitFor(() => expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false));
  ports.use.mockResolvedValue(used(true));
  await user.click(confirm);
  await waitFor(() => expect(dialog.textContent).toContain('A run is using “Studio Grey” now.'));
  expect(confirm.getAttribute('aria-disabled') === 'true').toBe(true);
  expect(ports.remove).not.toHaveBeenCalled();
});

it.each([
  ['failed', COPY.failed], ['changed', COPY.changed], ['full', COPY.full(20)],
])('stays open and says so when nothing was deleted: %s', async (status, text) => {
  ports.remove.mockResolvedValue({ status });
  const { user, onClose, onDeleted, confirm } = open(Promise.resolve(used()));
  await waitFor(() => expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false));
  await user.click(confirm);
  expect((await screen.findByRole('alert')).textContent).toBe(text);
  expect(onClose).not.toHaveBeenCalled();
  expect(onDeleted).not.toHaveBeenCalled();
  expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false);
});

it('finishes without an Undo of its own when another tab deleted the look first', async () => {
  ports.remove.mockResolvedValue({ status: 'gone' });
  const { user, onClose, onDeleted, confirm } = open(Promise.resolve(used()));
  await waitFor(() => expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false));
  await user.click(confirm);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onDeleted).toHaveBeenCalledExactlyOnceWith(null);
});
