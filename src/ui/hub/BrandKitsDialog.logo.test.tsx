// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createBrandKitLogoStore, type BrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import { BRAND_KITS_STORAGE_KEY, deleteBrandKit, readBrandKits, saveBrandKit, saveBrandKitChange, type BrandKitV1 } from '@/lib/library/brandKitStore';
import { projectStartKey } from '@/lib/library/projectsHomePrefs';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { BrandKitsDialog } from './BrandKitsDialog';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

const ports = vi.hoisted(() => ({ saveTextFile: vi.fn() }));
vi.mock('@/lib/export/exportFormats', async original => ({ ...await original<typeof import('@/lib/export/exportFormats')>(), saveTextFile: ports.saveTextFile }));
vi.mock('@/lib/export/resize', async original => ({ ...await original<typeof import('@/lib/export/resize')>(), preloadExportResizeWasm: async () => false }));

const lookText = JSON.stringify({ schema: 'general-image-method-v6' });
const png = (fill: number) => encodeRgba8Png({ width: 6, height: 2, data: new Uint8Array(48).fill(fill) });
/** jsdom's File cannot read itself back. */
const fileOf = (bytes: Uint8Array<ArrayBuffer>, name: string, type: string) =>
  Object.defineProperty(new File([bytes], name, { type }), 'arrayBuffer', { value: async () => bytes.slice().buffer });
const logoFile = (fill = 200) => fileOf(png(fill), 'logo.png', 'image/png');

let storage: Storage;
let logos: BrandKitLogoStore;
let factory: IDBFactory;
beforeEach(() => {
  localStorage.clear();
  storage = localStorage;
  factory = new IDBFactory();
  logos = createBrandKitLogoStore(factory);
  URL.createObjectURL = vi.fn(() => 'blob:logo');
  URL.revokeObjectURL = vi.fn();
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const show = (props: Partial<Parameters<typeof BrandKitsDialog>[0]> = {}) => render(<TooltipProvider>
  <BrandKitsDialog logos={logos} onOpenChange={vi.fn()} open readLooks={async () => []} storage={storage} {...props} />
</TooltipProvider>);
const kit = (): BrandKitV1 => {
  const read = readBrandKits(storage);
  if (read.status !== 'ok' || !read.kits[0]) throw new Error('no kit');
  return read.kits[0];
};
async function kitWithLogo(fill = 200) {
  const written = await logos.save(png(fill));
  if (written.status !== 'saved') throw new Error(written.status);
  saveBrandKit({ name: 'Shop', swatches: ['#112233'], lookName: 'White', lookText, logo: written.ref }, storage);
  return written.ref;
}
const choose = (ground: 'light' | 'dark', file: File) =>
  fireEvent.change(document.querySelector(`[data-brand-kit-logo-input="${ground}"]`)!, { target: { files: [file] } });
const edit = () => fireEvent.click(screen.getByRole('button', { name: 'Edit Shop' }));
const save = () => fireEvent.click(screen.getByRole('button', { name: COPY.save }));

it('stores a chosen logo with the kit, and replacing it deletes the one before', async () => {
  saveBrandKit({ name: 'Shop', swatches: [], lookName: 'White', lookText }, storage);
  show();
  edit();
  choose('light', logoFile());
  await screen.findByRole('button', { name: `${COPY.logoLabel}: ${COPY.replaceLogo}` });
  // Nothing is stored until the kit is saved.
  expect(kit().logo).toBeUndefined();
  save();
  await screen.findByText(COPY.saved('Shop'));
  const first = kit().logo!;
  expect(first).toMatchObject({ width: 6, height: 2 });
  expect(await logos.read(first)).toEqual(png(200));

  edit();
  choose('light', logoFile(90));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.save }).getAttribute('aria-disabled')).toBeNull());
  save();
  await waitFor(() => expect(kit().logo!.id).not.toBe(first.id));
  await waitFor(async () => expect(await logos.read(first)).toBeNull());
  expect(await logos.read(kit().logo!)).toEqual(png(90));
});

it('keeps the form and the old kit when there is no room for the logo', async () => {
  const before = await kitWithLogo();
  show({ logos: { ...logos, save: async () => ({ status: 'full' }) } });
  edit();
  choose('light', logoFile(90));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.save }).getAttribute('aria-disabled')).toBeNull());
  await waitFor(() => { save(); expect(screen.getByRole('alert').textContent).toBe(COPY.errors.logoFull); });
  expect(kit().logo).toEqual(before);
  expect(await logos.read(before)).not.toBeNull();
});

it('leaves no logo behind when the kit itself cannot be saved', async () => {
  saveBrandKit({ name: 'Shop', swatches: [], lookName: 'White', lookText }, storage);
  const written: string[] = [];
  const refusing: Storage = { ...storage, length: 0, getItem: key => storage.getItem(key), key: () => null, clear: () => undefined, removeItem: () => undefined,
    setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
  show({ storage: refusing, logos: { ...logos, save: async bytes => { const result = await logos.save(bytes); if (result.status === 'saved') written.push(result.ref.id); return result; } } });
  edit();
  choose('light', logoFile());
  await screen.findByRole('button', { name: `${COPY.logoLabel}: ${COPY.replaceLogo}` });
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.save }).getAttribute('aria-disabled')).toBeNull());
  save();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(COPY.errors.full));
  expect(written).toHaveLength(1);
  await waitFor(async () => expect(await logos.read({ id: written[0]!, width: 6, height: 2, bytes: png(200).byteLength })).toBeNull());
});

it('sweeps a leftover logo on opening, but none when the kit list is not there to read', async () => {
  const old = await logos.save(png(200), 0);
  if (old.status !== 'saved') throw new Error(old.status);
  const sweep = vi.fn(logos.sweep);
  show({ storage: null, logos: { ...logos, sweep } });
  cleanup();
  expect(sweep).not.toHaveBeenCalled();
  expect(await logos.read(old.ref)).not.toBeNull();
  saveBrandKit({ name: 'Shop', swatches: [], lookName: 'White', lookText }, storage);
  show();
  await waitFor(async () => expect(await logos.read(old.ref)).toBeNull());
});

it('deletes the logo with its kit, and the question says so', async () => {
  const logo = await kitWithLogo();
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Shop' }));
  const question = await screen.findByRole('alertdialog');
  expect(question.textContent).toContain(COPY.deleteBodyWithLogo('Shop', true));
  expect(await logos.read(logo)).not.toBeNull();
  fireEvent.click(within(question).getByRole('button', { name: COPY.deleteConfirm }));
  await waitFor(async () => expect(await logos.read(logo)).toBeNull());
});

it('saves a kit file without the logo and says so', async () => {
  const logo = await kitWithLogo();
  show();
  fireEvent.click(screen.getByRole('button', { name: `${COPY.saveToFile} Shop` }));
  expect(ports.saveTextFile.mock.calls[0]![1]).not.toContain(logo.id);
  expect(screen.getByText(COPY.fileSavedWithoutLogo('shop.brand-kit.json'))).toBeTruthy();
});

/** What another window stores; `unheard` leaves out the event that tells this one. */
const otherWindow = (change: Partial<BrandKitV1>, unheard = false) => {
  if (!unheard) { act(() => { saveBrandKitChange(kit(), { ...kit(), ...change }, storage); }); return; }
  const all = JSON.parse(storage.getItem(BRAND_KITS_STORAGE_KEY)!) as { kits: BrandKitV1[] };
  storage.setItem(BRAND_KITS_STORAGE_KEY, JSON.stringify({ ...all, kits: [{ ...all.kits[0]!, ...change }] }));
};
const rename = (name: string) => fireEvent.change(screen.getByRole('textbox', { name: COPY.nameLabel }), { target: { value: name } });

it('saves a new name on top of what another window changed, with or without having heard of it', async () => {
  await kitWithLogo();
  const other = await logos.save(png(120));
  if (other.status !== 'saved') throw new Error(other.status);
  show();
  edit();
  rename('Shop winter');
  otherWindow({ swatches: ['#aa0000'] });
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: COPY.swatchesLabel }).value).toBe('#aa0000');
  otherWindow({ logo: other.ref, fonts: { body: 'Inter' } }, true);
  save();
  await screen.findByText(COPY.savedWithOthers('Shop winter', ['logo', 'body']));
  expect(kit()).toMatchObject({ name: 'Shop winter', swatches: ['#aa0000'], logo: other.ref, fonts: { body: 'Inter' }, lookText });
  expect(await logos.read(other.ref)).not.toBeNull();
});

it('names the other logo when two windows chose one, keeps it for as long as it is offered, and takes it on request', async () => {
  await kitWithLogo();
  const other = await logos.save(png(120));
  if (other.status !== 'saved') throw new Error(other.status);
  show();
  edit();
  choose('light', logoFile(90));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.save }).getAttribute('aria-disabled')).toBeNull());
  otherWindow({ logo: other.ref });
  save();
  const take = await screen.findByRole('button', { name: COPY.takeOtherFor(COPY.fieldNames.logo) });
  const mine = kit().logo!;
  expect(mine.id).not.toBe(other.ref.id);
  expect(await logos.read(other.ref)).toEqual(png(120));
  fireEvent.click(take);
  await waitFor(() => expect(kit().logo).toEqual(other.ref));
  expect(screen.queryByRole('region', { name: COPY.overtakenTitle })).toBeNull();
  await waitFor(async () => expect(await logos.read(mine)).toBeNull());
});

it('keeps the form of a kit deleted in another window, and puts the kit back at the second press', async () => {
  const ref = await kitWithLogo();
  show();
  edit();
  rename('Still wanted');
  act(() => { deleteBrandKit(kit().id, storage); });
  await logos.remove([ref.id]);
  save();
  await screen.findByText(COPY.errors.deletedWhileEditing('Shop', true));
  save();
  await screen.findByText(COPY.saved('Still wanted'));
  expect(kit()).toMatchObject({ name: 'Still wanted', swatches: ['#112233'], lookText });
  expect(kit().logo).toBeUndefined();
});

it('asks again before deleting a kit that changed while the question was open', async () => {
  await kitWithLogo();
  show();
  fireEvent.click(screen.getByRole('button', { name: `${COPY.delete} Shop` }));
  otherWindow({ name: 'Shop 2027' });
  const question = await screen.findByRole('alertdialog');
  fireEvent.click(within(question).getByRole('button', { name: COPY.deleteConfirm }));
  await screen.findByText(COPY.errors.changedBeforeDelete('Shop 2027'));
  expect(kit().name).toBe('Shop 2027');
  fireEvent.click(within(question).getByRole('button', { name: COPY.deleteConfirm }));
  await waitFor(() => expect(readBrandKits(storage)).toMatchObject({ kits: [] }));
});

it('remembers the kit whose logo was placed in a project and puts it first with a label for that project only', async () => {
  const written = await logos.save(png(180));
  if (written.status !== 'saved') throw new Error(written.status);
  const alder = saveBrandKit({ name: 'Alder', swatches: ['#111111'], logo: written.ref }, storage, 1_000);
  const birch = saveBrandKit({ name: 'Birch', swatches: ['#222222'], logo: written.ref }, storage, 2_000);
  const elm = saveBrandKit({ name: 'Elm', swatches: ['#333333'], logo: written.ref }, storage, 3_000);
  if (alder.status !== 'saved' || birch.status !== 'saved' || elm.status !== 'saved') throw new Error('save failed');

  const rowIds = () => [...document.querySelectorAll<HTMLElement>('[data-brand-kit-id]')].map(node => node.dataset.brandKitId);

  // A project started from a template with Birch shows Birch first before any logo is placed.
  storage.setItem(projectStartKey({ id: 'p-elm', createdAt: 50 }), JSON.stringify({
    v: 1, from: 'Template', looks: [], brandKit: { id: birch.kit.id, name: birch.kit.name },
  }));
  const onPlaceLogo = vi.fn(async () => true);
  show({ projectId: 'p-elm', projectCreatedAt: 50, onPlaceLogo });
  expect(rowIds()).toEqual([birch.kit.id, elm.kit.id, alder.kit.id]);
  expect(document.querySelector('[data-brand-kit-used-in-project]')?.textContent).toBe(COPY.usedInProject);

  // Placing Alder's logo makes Alder stand first for p-elm on the next open.
  fireEvent.click(screen.getByRole('button', { name: COPY.placeLogoFor('Alder') }));
  await waitFor(() => expect(onPlaceLogo).toHaveBeenCalledTimes(1));
  cleanup();

  show({ projectId: 'p-elm', projectCreatedAt: 50, onPlaceLogo });
  expect(rowIds()).toEqual([alder.kit.id, elm.kit.id, birch.kit.id]);
  const firstRow = document.querySelector<HTMLElement>('[data-brand-kit-id]')!;
  expect(firstRow.dataset.brandKitId).toBe(alder.kit.id);
  expect(within(firstRow).getByText(COPY.usedInProject)).toBeTruthy();
  cleanup();

  // Another project (e.g. a second window on another customer) keeps newest-first order and no label.
  show({ projectId: 'p-other', projectCreatedAt: 99, onPlaceLogo });
  expect(rowIds()).toEqual([elm.kit.id, birch.kit.id, alder.kit.id]);
  expect(document.querySelector('[data-brand-kit-used-in-project]')).toBeNull();
  cleanup();

  // A failed placement does not overwrite the project's remembered kit.
  show({ projectId: 'p-elm', projectCreatedAt: 50, onPlaceLogo: async () => false });
  fireEvent.click(screen.getByRole('button', { name: COPY.placeLogoFor('Elm') }));
  await screen.findByRole('alert');
  cleanup();
  show({ projectId: 'p-elm', projectCreatedAt: 50, onPlaceLogo });
  expect(rowIds()[0]).toBe(alder.kit.id);
});
