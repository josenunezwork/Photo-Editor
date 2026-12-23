// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { readBrandKits, saveBrandKit, type BrandKitV1 } from '@/lib/library/brandKitStore';
import { CONFIRMATION_FAILED } from '@/ui/primitives/confirmDialogCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { OtherProjectSavedLook } from '@/ui/projects/project-methods-lazy/projectMethodShare';
import { BrandKitsDialog } from './BrandKitsDialog';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

// The Look serialisation is held open by each test so it can act while the save is in flight.
const ports = vi.hoisted(() => ({ serialize: null as null | (() => Promise<string>) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodShare', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodShare')>();
  return {
    ...actual,
    serializeProjectLookFile: (...args: Parameters<typeof actual.serializeProjectLookFile>) =>
      ports.serialize ? ports.serialize() : actual.serializeProjectLookFile(...args),
  };
});

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: key => { data.delete(key); },
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

let savedLook: OtherProjectSavedLook;
beforeAll(async () => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  const version = await handBuiltMethodVersion({ name: 'Pure White', request: 'Pure White', margin: 0.1, background: '#ffffff', shadow: 'remove', size: { width: 32, height: 32 } });
  const { proof } = await sampleTestProof(version);
  savedLook = {
    projectId: 'p1', projectName: 'Catalogue One', methodId: 'm1', name: 'Pure White', version, proof, stale: false,
    settings: { name: 'Pure White', request: 'Pure White', margin: 0.1, background: '#ffffff', shadow: 'remove' } as OtherProjectSavedLook['settings'],
    settingsSummary: '', samplePreviewDataUrl: null,
  };
});

afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

afterEach(() => {
  cleanup();
  ports.serialize = null;
  vi.clearAllMocks();
});

const kitsOf = (storage: Storage): readonly BrandKitV1[] => {
  const read = readBrandKits(storage);
  return read.status === 'ok' ? read.kits : [];
};

const renderDialog = (storage: Storage, options: { onOpenChange?: (open: boolean) => void; readLooks?: () => Promise<readonly OtherProjectSavedLook[]> } = {}) =>
  render(<TooltipProvider>
    <BrandKitsDialog onOpenChange={options.onOpenChange ?? vi.fn()} open readLooks={options.readLooks ?? (async () => [savedLook])} storage={storage} />
  </TooltipProvider>);

const nameField = () => screen.getByRole('textbox', { name: COPY.nameLabel }) as HTMLInputElement;
const swatchField = () => screen.getByRole('textbox', { name: new RegExp(COPY.swatchesLabel) }) as HTMLInputElement;

/** Opens the new-kit form, fills it, picks the look and clicks Save with the serialisation held open. */
async function startPendingSave(storage: Storage, options: Parameters<typeof renderDialog>[1] = {}) {
  const pending = deferred<string>();
  ports.serialize = () => pending.promise;
  renderDialog(storage, options);
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  fireEvent.change(nameField(), { target: { value: 'Storefront A' } });
  fireEvent.change(swatchField(), { target: { value: '#ffffff' } });
  const select = await screen.findByRole('combobox', { name: COPY.lookFieldLabel });
  await waitFor(() => expect(select.getAttribute('aria-disabled')).toBeNull());
  const user = userEvent.setup({ delay: null });
  select.focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('option', { name: COPY.lookOption('Pure White', 'Catalogue One') }));
  const save = screen.getByRole('button', { name: COPY.save });
  save.focus();
  fireEvent.click(save);
  const saving = await screen.findByRole('button', { name: COPY.saving });
  return { pending, saving, select };
}

it('refuses Cancel while a save is in flight, and saves once through Save', async () => {
  const storage = memoryStorage();
  const { pending } = await startPendingSave(storage);
  const cancel = screen.getByRole('button', { name: COPY.cancel }) as HTMLButtonElement;
  // Refused, not disabled: it stays focusable and says why it does nothing.
  expect(cancel.disabled).toBe(false);
  expect(cancel.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(cancel);
  // The form is still there and nothing claims a save yet.
  expect(screen.getByRole('form', { name: COPY.formNewTitle })).toBeTruthy();
  expect(nameField().value).toBe('Storefront A');
  expect(screen.queryByText(COPY.saved('Storefront A'))).toBeNull();
  expect(kitsOf(storage)).toEqual([]);

  const lookText = JSON.stringify(savedLook.version.definition);
  await act(async () => { pending.resolve(lookText); await pending.promise; });
  await screen.findByText(COPY.saved('Storefront A'));
  expect(screen.queryByRole('form', { name: COPY.formNewTitle })).toBeNull();
  expect(kitsOf(storage)).toMatchObject([{ name: 'Storefront A' }]);
});

it('a save never closes a form opened after it, and Cancel works again once it lands', async () => {
  const storage = memoryStorage();
  const { pending } = await startPendingSave(storage);
  fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
  const lookText = JSON.stringify(savedLook.version.definition);
  await act(async () => { pending.resolve(lookText); await pending.promise; });
  await screen.findByText(COPY.saved('Storefront A'));

  // A new form opened after the save landed keeps what is typed.
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  fireEvent.change(nameField(), { target: { value: 'Storefront B' } });
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByRole('form', { name: COPY.formNewTitle })).toBeTruthy();
  expect(nameField().value).toBe('Storefront B');
  expect(kitsOf(storage)).toHaveLength(1);

  // Not busy: Cancel asks about what was typed, then closes it.
  const cancel = screen.getByRole('button', { name: COPY.cancel });
  expect(cancel.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(cancel);
  fireEvent.click(await screen.findByRole('button', { name: COPY.discardConfirm }));
  await waitFor(() => expect(screen.queryByRole('form', { name: COPY.formNewTitle })).toBeNull());
  expect(kitsOf(storage)).toHaveLength(1);
});

it('says why a delete failed instead of the generic sentence', async () => {
  const storage = memoryStorage();
  const lookText = JSON.stringify(savedLook.version.definition);
  expect(saveBrandKit({ name: 'Keep Me', swatches: [], lookName: 'Pure White', lookText }, storage).status).toBe('saved');
  const refusing: Storage = Object.assign(Object.create(null) as Storage, {
    get length() { return storage.length; },
    clear: () => storage.clear(),
    getItem: (key: string) => storage.getItem(key),
    key: (index: number) => storage.key(index),
    removeItem: (key: string) => storage.removeItem(key),
    setItem: () => { throw new Error('QuotaExceededError'); },
  });
  renderDialog(refusing);
  fireEvent.click(screen.getByRole('button', { name: `${COPY.delete} Keep Me` }));
  const confirm = await screen.findByRole('alertdialog');
  fireEvent.click(within(confirm).getByRole('button', { name: COPY.deleteConfirm }));
  await waitFor(() => expect(within(confirm).getByText(COPY.errors.writeFailed)).toBeTruthy());
  expect(within(confirm).queryByText(CONFIRMATION_FAILED)).toBeNull();
  expect(kitsOf(storage)).toHaveLength(1);
});
