// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { readBrandKits, type BrandKitV1 } from '@/lib/library/brandKitStore';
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

it('never drops a name or color typed while the look is being prepared', async () => {
  const storage = memoryStorage();
  const { pending, select } = await startPendingSave(storage);
  expect(nameField().readOnly).toBe(true);
  expect(swatchField().readOnly).toBe(true);
  expect(select.getAttribute('aria-disabled')).toBe('true');
  // A change event that reaches the field anyway is refused rather than silently thrown away later.
  fireEvent.change(nameField(), { target: { value: 'Storefront B' } });
  fireEvent.change(swatchField(), { target: { value: '#000000' } });
  expect(nameField().value).toBe('Storefront A');
  expect(swatchField().value).toBe('#ffffff');

  const lookText = JSON.stringify(savedLook.version.definition);
  await act(async () => { pending.resolve(lookText); await pending.promise; });
  await screen.findByText(COPY.saved('Storefront A'));
  expect(kitsOf(storage)).toMatchObject([{ name: 'Storefront A', swatches: ['#ffffff'] }]);
});

it('offers Try Again when saved looks fail to load, and re-reads them', async () => {
  const storage = memoryStorage();
  let calls = 0;
  const readLooks = vi.fn(async () => {
    calls += 1;
    if (calls === 1) throw new Error('offline');
    return [savedLook];
  });
  renderDialog(storage, { readLooks });
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  await screen.findByText(COPY.looksFailed);
  const select = screen.getByRole('combobox', { name: COPY.lookFieldLabel });
  expect(select.getAttribute('aria-disabled')).toBe('true');

  fireEvent.click(screen.getByRole('button', { name: COPY.looksRetry }));
  await waitFor(() => expect(select.getAttribute('aria-disabled')).toBeNull());
  expect(readLooks).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(select);
  expect(screen.queryByText(COPY.looksFailed)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.looksRetry })).toBeNull();
});

it('keeps focus on Save, with the reason, when the look cannot be prepared', async () => {
  const storage = memoryStorage();
  const { pending, saving } = await startPendingSave(storage);
  // Save stays focusable while busy, so a click never drops focus to the page.
  expect((saving as HTMLButtonElement).disabled).toBe(false);
  expect(saving.getAttribute('aria-disabled')).toBe('true');
  // Even if focus was lost meanwhile (as a browser does for a disabled control), the failure puts it back.
  (document.activeElement as HTMLElement | null)?.blur();
  expect(document.activeElement).toBe(document.body);

  await act(async () => { pending.reject(new Error('unreadable')); await pending.promise.catch(() => undefined); });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(COPY.errors.lookUnreadable));
  const save = screen.getByRole('button', { name: COPY.save });
  expect(document.activeElement).toBe(save);
  expect(kitsOf(storage)).toEqual([]);
});

it('stays open on Escape while a save is in flight', async () => {
  const storage = memoryStorage();
  const onOpenChange = vi.fn();
  const { pending, saving } = await startPendingSave(storage, { onOpenChange });
  fireEvent.keyDown(saving, { key: 'Escape', code: 'Escape' });
  expect(onOpenChange).not.toHaveBeenCalledWith(false);

  const lookText = JSON.stringify(savedLook.version.definition);
  await act(async () => { pending.resolve(lookText); await pending.promise; });
  await screen.findByText(COPY.saved('Storefront A'));
  fireEvent.keyDown(screen.getByRole('button', { name: COPY.newKit }), { key: 'Escape', code: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
