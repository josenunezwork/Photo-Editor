// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { DeleteLookDialog } from './DeleteLookDialog';
import { DELETE_LOOK_COPY as COPY } from './lookVersionCopy';
import type { LookVersionUse } from './lookVersionUse';

const ports = vi.hoisted(() => ({ use: vi.fn(), remove: vi.fn() }));
vi.mock('./lookVersionUse', () => ({ readLookVersionUse: ports.use }));
vi.mock('./deleteSavedLook', () => ({ deleteSavedLook: ports.remove }));

const version = (n: number) => ({ version: { methodId: 'look', version: n, contentDigest: `digest-${n}` }, stale: false });
const look = { methodId: 'look', name: 'Studio Grey', versions: [version(1), version(2)] } as unknown as SavedProjectMethod;
const used = (running = false): ReadonlyMap<string, LookVersionUse> => new Map([['digest-1', { kept: 1, drafts: 0, running }], ['digest-2', { kept: 1, drafts: 2, running: false }]]);

beforeEach(() => { ports.remove.mockResolvedValue(true); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function open(answer: Promise<ReadonlyMap<string, LookVersionUse> | null>) {
  ports.use.mockReturnValue(answer);
  const onClose = vi.fn();
  const onDeleted = vi.fn();
  render(<TooltipProvider><DeleteLookDialog look={look} onClose={onClose} onDeleted={onDeleted} projectId="shop" returnFocus={() => null} /></TooltipProvider>);
  return { user: userEvent.setup(), onClose, onDeleted, dialog: screen.getByRole('alertdialog', { name: COPY.title }),
    confirm: screen.getByRole<HTMLButtonElement>('button', { name: COPY.action }) };
}

it('holds Delete until the runs are read, starts on Cancel, then deletes the versions it asked about', async () => {
  let answer: (value: ReadonlyMap<string, LookVersionUse>) => void = () => {};
  const { user, onClose, onDeleted, dialog, confirm } = open(new Promise(resolve => { answer = resolve; }));
  expect(dialog.textContent).toContain(COPY.checking);
  expect(confirm.getAttribute('aria-disabled') === 'true').toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel })));
  answer(used());
  await waitFor(() => expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false));
  expect(dialog.textContent).toContain('Delete “Studio Grey” and all 2 of its versions? 2 kept photos and 2 drafts were made with it.');
  await user.click(confirm);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(ports.remove).toHaveBeenCalledWith('shop', look.versions.map(entry => entry.version));
  expect(onDeleted).toHaveBeenCalledTimes(1);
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

it('stays open and says so when the library refuses', async () => {
  ports.remove.mockResolvedValue(false);
  const { user, onClose, onDeleted, confirm } = open(Promise.resolve(used()));
  await waitFor(() => expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false));
  await user.click(confirm);
  expect((await screen.findByRole('alert')).textContent).toBe(COPY.failed);
  expect(onClose).not.toHaveBeenCalled();
  // Some versions may have gone, so the list is still read again.
  expect(onDeleted).toHaveBeenCalledTimes(1);
  expect(confirm.getAttribute('aria-disabled') === 'true').toBe(false);
});
