// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createBrandKitLogoStore, type BrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import { readBrandKits, saveBrandKit, type BrandKitV1 } from '@/lib/library/brandKitStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { BrandKitsDialog } from './BrandKitsDialog';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

const ports = vi.hoisted(() => ({ saveTextFile: vi.fn() }));
vi.mock('@/lib/export/encode', async original => ({ ...await original<typeof import('@/lib/export/encode')>(), saveTextFile: ports.saveTextFile }));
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

it('takes a dropped file, and says why it refuses one', async () => {
  saveBrandKit({ name: 'Shop', swatches: [], lookName: 'White', lookText }, storage);
  show();
  edit();
  const field = document.querySelector('[data-brand-kit-logo-field="dark"] > div')!;
  const drop = (file: File) => fireEvent.drop(field, { dataTransfer: { files: [file], types: ['Files'] } });
  drop(fileOf(new Uint8Array(40), 'notes.txt', 'text/plain'));
  expect((await screen.findByRole('alert')).textContent).toBe(COPY.logoErrors.unsupported);
  drop(logoFile());
  await screen.findByRole('button', { name: `${COPY.logoDarkLabel}: ${COPY.replaceLogo}` });
  expect(screen.queryByRole('alert')).toBeNull();
  save();
  await waitFor(() => expect(kit().logoDark).toMatchObject({ width: 6 }));
  expect(kit().logo).toBeUndefined();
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

it('deletes the logo with its kit, and the question says so', async () => {
  const logo = await kitWithLogo();
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Shop' }));
  const question = await screen.findByRole('alertdialog');
  expect(question.textContent).toContain(COPY.deleteBodyWithLogo('Shop'));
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

it('places the logo only where a photo is open, and says when the logo is gone', async () => {
  const logo = await kitWithLogo();
  show();
  expect(screen.queryByRole('button', { name: COPY.placeLogoFor('Shop') })).toBeNull();
  cleanup();

  const onOpenChange = vi.fn();
  const onPlaceLogo = vi.fn(async (_file: File) => true);
  show({ onOpenChange, onPlaceLogo });
  fireEvent.click(screen.getByRole('button', { name: COPY.placeLogoFor('Shop') }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onPlaceLogo.mock.calls[0]![0]).toMatchObject({ name: 'Shop Logo.png', type: 'image/png', size: logo.bytes });
  cleanup();

  await logos.remove([logo.id]);
  onPlaceLogo.mockClear();
  show({ onPlaceLogo });
  fireEvent.click(screen.getByRole('button', { name: COPY.placeLogoFor('Shop') }));
  expect((await screen.findByRole('alert')).textContent).toBe(COPY.errors.logoGone('Shop'));
  expect(onPlaceLogo).not.toHaveBeenCalled();
});

it('saves heading and body fonts from the Text tool list, and clears them', async () => {
  saveBrandKit({ name: 'Shop', swatches: [], lookName: 'White', lookText }, storage);
  show();
  edit();
  const user = userEvent.setup({ delay: null });
  await user.click(screen.getByRole('button', { name: `${COPY.headingFont}: ${COPY.chooseFont}` }));
  await user.click(await screen.findByRole('option', { name: /^Use Palatino/ }));
  save();
  await screen.findByText(COPY.saved('Shop'));
  expect(kit().fonts).toEqual({ heading: 'Palatino, "Palatino Linotype", "Book Antiqua", serif' });
  expect(screen.getByRole('img', { name: COPY.kitFonts('Palatino') })).toBeTruthy();
  edit();
  fireEvent.click(screen.getByRole('button', { name: COPY.clearFont(COPY.headingFont) }));
  save();
  await waitFor(() => expect('fonts' in kit()).toBe(false));
});
