// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { readBrandKits, saveBrandKit, type BrandKitV1 } from '@/lib/library/brandKitStore';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import * as lookShare from '@/ui/projects/project-methods-lazy/projectMethodShare';
import type { OtherProjectSavedLook } from '@/ui/projects/project-methods-lazy/projectMethodShare';
import { BrandKitsDialog } from './BrandKitsDialog';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

const ports = vi.hoisted(() => ({ saveTextFile: vi.fn() }));
vi.mock('@/lib/export/encode', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
  saveTextFile: ports.saveTextFile,
}));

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
  vi.clearAllMocks();
});

const renderDialog = (storage: Storage) => render(<TooltipProvider>
  <BrandKitsDialog onOpenChange={vi.fn()} open readLooks={async () => [savedLook]} storage={storage} />
</TooltipProvider>);

const kitsOf = (storage: Storage): readonly BrandKitV1[] => {
  const read = readBrandKits(storage);
  return read.status === 'ok' ? read.kits : [];
};

it('creates a brand kit from a saved look with swatches, and refuses bad colors and a missing look', async () => {
  const storage = memoryStorage();
  renderDialog(storage);
  expect(screen.getByText(COPY.empty)).toBeTruthy();
  // The actions sit in the pinned footer, outside the body that scrolls.
  expect(screen.getByRole('button', { name: COPY.newKit }).closest('[data-dialog-scroll-hint]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));

  fireEvent.change(screen.getByRole('textbox', { name: COPY.nameLabel }), { target: { value: 'Storefront A' } });
  fireEvent.change(screen.getByRole('textbox', { name: new RegExp(COPY.swatchesLabel) }), { target: { value: '#FFFFFF, nothex' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  expect(screen.getByRole('alert').textContent).toBe('“nothex” isn’t a hex color. Write it like #f4f3ef.');
  const colors = screen.getByRole('textbox', { name: new RegExp(COPY.swatchesLabel) });
  expect(colors.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(colors.getAttribute('aria-describedby')?.split(' ')[0] ?? '')).toBe(screen.getByRole('alert'));
  expect(document.activeElement).toBe(colors);
  expect(kitsOf(storage)).toEqual([]);

  fireEvent.change(screen.getByRole('textbox', { name: new RegExp(COPY.swatchesLabel) }), { target: { value: '#FFFFFF, f4f3ef' } });
  // Correcting the field answers its refusal.
  expect(screen.queryByRole('alert')).toBeNull();
  expect(colors.getAttribute('aria-invalid')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  expect(screen.getByRole('alert').textContent).toBe(COPY.errors.look);
  expect(kitsOf(storage)).toEqual([]);

  const select = await screen.findByRole('combobox', { name: COPY.lookFieldLabel });
  expect(document.querySelector('[data-brand-kit-form] select:not([aria-hidden="true"])')).toBeNull();
  await waitFor(() => expect(select.getAttribute('aria-disabled')).toBeNull());
  const user = userEvent.setup({ delay: null });
  select.focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('option', { name: COPY.lookOption('Pure White', 'Catalogue One') }));
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));

  await screen.findByText(COPY.saved('Storefront A'));
  const [kit] = kitsOf(storage);
  expect(kit).toMatchObject({ name: 'Storefront A', swatches: ['#ffffff', '#f4f3ef'], lookName: 'Pure White' });
  expect(kit!.lookText).not.toContain('Catalogue One');
  expect(screen.getByText(COPY.lookLabel('Pure White'))).toBeTruthy();
  expect(screen.getByRole('img', { name: 'Brand colors #ffffff, #f4f3ef' })).toBeTruthy();
});

it('deletes only after confirmation', async () => {
  const storage = memoryStorage();
  const lookText = JSON.stringify(savedLook.version.definition);
  expect(saveBrandKit({ name: 'Keep Me', swatches: [], lookName: 'Pure White', lookText }, storage).status).toBe('saved');
  renderDialog(storage);

  const spoken = screen.getByRole('status');
  expect(spoken.textContent).toBe('');
  screen.getByRole('button', { name: `${COPY.delete} Keep Me` }).focus();
  fireEvent.click(screen.getByRole('button', { name: `${COPY.delete} Keep Me` }));
  const confirm = await screen.findByRole('alertdialog');
  expect(confirm.contains(document.activeElement)).toBe(true);
  expect(kitsOf(storage)).toHaveLength(1);
  fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(kitsOf(storage)).toHaveLength(1);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: `${COPY.delete} Keep Me` })));

  fireEvent.click(screen.getByRole('button', { name: `${COPY.delete} Keep Me` }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: COPY.deleteConfirm }));
  await screen.findByText(COPY.deleted('Keep Me'));
  expect(spoken.textContent).toBe(COPY.deleted('Keep Me'));
  expect(kitsOf(storage)).toEqual([]);
});

it('saves a kit to a portable file and opens it back as a new kit, refusing other files', async () => {
  const storage = memoryStorage();
  const lookText = JSON.stringify(savedLook.version.definition);
  expect(saveBrandKit({ name: 'Portable', swatches: ['#111111'], lookName: 'Pure White', lookText }, storage).status).toBe('saved');
  renderDialog(storage);

  fireEvent.click(screen.getByRole('button', { name: `${COPY.saveToFile} Portable` }));
  expect(ports.saveTextFile).toHaveBeenCalledTimes(1);
  const [fileName, text] = ports.saveTextFile.mock.calls[0] as [string, string];
  expect(fileName).toBe('portable.brand-kit.json');

  const input = document.querySelector('[data-brand-kit-file-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['{"schema":"other"}'], 'x.json')] } });
  await screen.findByText(COPY.errors.fileInvalid);
  fireEvent.change(input, { target: { files: [new File([text], fileName)] } });
  await screen.findByText(COPY.errors.duplicate('Portable'));
  expect(kitsOf(storage).map(kit => kit.name)).toEqual(['Portable']);

  const renamed = text.replace('"name": "Portable"', '"name": "Portable Two"');
  fireEvent.change(input, { target: { files: [new File([renamed], fileName)] } });
  await screen.findByText(COPY.imported('Portable Two'));
  expect(kitsOf(storage).map(kit => kit.name).sort()).toEqual(['Portable', 'Portable Two']);
});

it('refuses opening the same kit file twice, even with spacing differences in the name', async () => {
  const storage = memoryStorage();
  renderDialog(storage);
  const lookText = JSON.stringify(savedLook.version.definition);
  const file = (name: string) => new File([JSON.stringify({ schema: 'gimpshop-brand-kit-v1', name, swatches: ['#111111'], lookName: 'Pure White', lookText })], 'kit.brand-kit.json');
  const input = document.querySelector('[data-brand-kit-file-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file('Shop  Kit')] } });
  await screen.findByText(COPY.imported('Shop Kit'));
  fireEvent.change(input, { target: { files: [file('Shop   Kit')] } });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('“Shop Kit” is already in your brand kits.'));
  expect(screen.queryByText(COPY.imported('Shop Kit'))).toBeNull();
  expect(kitsOf(storage)).toHaveLength(1);
});

const rerenderable = (storage: Storage, open: boolean) => <TooltipProvider>
  <BrandKitsDialog onOpenChange={vi.fn()} open={open} readLooks={async () => [savedLook]} storage={storage} />
</TooltipProvider>;

it('opens with focus on New Brand Kit… when there are no kits', async () => {
  renderDialog(memoryStorage());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.newKit })));
});

it('opens with focus on the first kit’s Edit button when kits exist', async () => {
  const storage = memoryStorage();
  twoKits(storage);
  renderDialog(storage);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: `${COPY.edit} A` })));
});

it('reopens with focus on the name field when the form was left open', async () => {
  const storage = memoryStorage();
  twoKits(storage);
  const view = render(rerenderable(storage, true));
  fireEvent.click(screen.getByRole('button', { name: `${COPY.edit} B` }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: COPY.nameLabel })));
  view.rerender(rerenderable(storage, false));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  (document.activeElement as HTMLElement | null)?.blur();
  view.rerender(rerenderable(storage, true));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: COPY.nameLabel })));
});

it('reopening clears the last saved or error line', async () => {
  const storage = memoryStorage();
  const lookText = JSON.stringify(savedLook.version.definition);
  expect(saveBrandKit({ name: 'Portable', swatches: [], lookName: 'Pure White', lookText }, storage).status).toBe('saved');
  const view = render(rerenderable(storage, true));
  fireEvent.click(screen.getByRole('button', { name: `${COPY.saveToFile} Portable` }));
  expect(screen.getByText(COPY.fileSaved('portable.brand-kit.json'))).toBeTruthy();
  const input = document.querySelector('[data-brand-kit-file-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['{"schema":"other"}'], 'x.json')] } });
  await screen.findByText(COPY.errors.fileInvalid);
  view.rerender(rerenderable(storage, false));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  view.rerender(rerenderable(storage, true));
  await screen.findByRole('dialog');
  expect(screen.queryByText(COPY.errors.fileInvalid)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('');
});

it('shows an unreadable store and refuses changes on buttons that say why', () => {
  const storage = memoryStorage();
  storage.setItem('gimpshop.brandKits.v1', '{broken');
  renderDialog(storage);
  expect(screen.getByText(COPY.unreadable)).toBeTruthy();
  const newKit = screen.getByRole('button', { name: COPY.newKit });
  const openFile = screen.getByRole('button', { name: COPY.openFile });
  for (const button of [newKit, openFile]) {
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.unreadable);
  }
  expect(screen.getAllByText(COPY.unreadable)).toHaveLength(1);
  fireEvent.click(newKit);
  expect(document.querySelector('[data-brand-kit-form]')).toBeNull();
  expect(storage.getItem('gimpshop.brandKits.v1')).toBe('{broken');
});

const twoKits = (storage: Storage) => {
  const lookText = JSON.stringify(savedLook.version.definition);
  expect(saveBrandKit({ name: 'A', swatches: [], lookName: 'Pure White', lookText }, storage, 1).status).toBe('saved');
  expect(saveBrandKit({ name: 'B', swatches: [], lookName: 'Pure White', lookText }, storage, 1).status).toBe('saved');
};

it('moves focus into the form and back to the button that opened it', async () => {
  const storage = memoryStorage();
  twoKits(storage);
  renderDialog(storage);

  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: COPY.nameLabel })));
  fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.newKit })));

  fireEvent.click(screen.getByRole('button', { name: `${COPY.edit} B` }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: COPY.nameLabel })));
  fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: `${COPY.edit} B` })));

  fireEvent.click(screen.getByRole('button', { name: `${COPY.edit} A` }));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.nameLabel }), { target: { value: 'A2' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await screen.findByText(COPY.saved('A2'));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: `${COPY.edit} A2` })));
});

it('after a delete, focuses the next kit, or New Brand Kit… when none is left', async () => {
  const storage = memoryStorage();
  twoKits(storage);
  renderDialog(storage);

  fireEvent.click(screen.getByRole('button', { name: `${COPY.delete} A` }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: COPY.deleteConfirm }));
  await screen.findByText(COPY.deleted('A'));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: `${COPY.edit} B` }));

  fireEvent.click(screen.getByRole('button', { name: `${COPY.delete} B` }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: COPY.deleteConfirm }));
  await screen.findByText(COPY.deleted('B'));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.newKit }));
});

it('refuses a kit file whose Look has the v6 schema but does not parse as a method', async () => {
  const storage = memoryStorage();
  renderDialog(storage);
  const broken = JSON.stringify({ schema: 'gimpshop-brand-kit-v1', name: 'Broken', swatches: [], lookName: 'Pure White', lookText: '{"schema":"general-image-method-v6"}' });
  const input = document.querySelector('[data-brand-kit-file-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([broken], 'broken.brand-kit.json')] } });
  await screen.findByText(COPY.errors.fileInvalid);
  expect(kitsOf(storage)).toEqual([]);
});

it('uses US spelling and points to Looks, not a retired screen name', () => {
  const text = JSON.stringify([COPY.description, COPY.swatchesLabel, COPY.swatchesHint, COPY.errors.swatches('x')]);
  expect(text).not.toMatch(/colour/i);
  expect(COPY.description).toBe('Your logo, colors and fonts, plus a look to start from in Looks… in any project. Kits stay on this device.');
  expect(COPY.swatchesLabel).toBe('Brand Colors');
});

it('caches loaded looks across Cancel and reopen within one dialog visit, and resets when the dialog closes', async () => {
  const storage = memoryStorage();
  twoKits(storage);
  const readLooks = vi.fn(async () => [savedLook]);
  const ui = (open: boolean) => <TooltipProvider>
    <BrandKitsDialog onOpenChange={vi.fn()} open={open} readLooks={readLooks} storage={storage} />
  </TooltipProvider>;
  const view = render(ui(true));

  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const select = await screen.findByRole('combobox', { name: COPY.lookFieldLabel });
  await waitFor(() => expect(select.getAttribute('aria-disabled')).toBeNull());
  expect(readLooks).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
  fireEvent.click(screen.getByRole('button', { name: `${COPY.edit} A` }));
  expect(screen.queryByText(COPY.looksLoading)).toBeNull();
  expect(readLooks).toHaveBeenCalledTimes(1);

  // Closing the dialog clears the session cache so the next visit picks up newly saved looks.
  view.rerender(ui(false));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  view.rerender(ui(true));
  await screen.findByRole('dialog');
  await waitFor(() => expect(readLooks).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(COPY.looksLoading)).toBeNull());
});

it('passes hydrated library projects to readOtherProjectMethods instead of re-reading IndexedDB', async () => {
  const storage = memoryStorage();
  const hydratedProjects: LibraryProject[] = [
    { id: 'p1', name: 'Catalogue One', createdAt: 1, updatedAt: 10, documents: [] },
  ];
  const prev = useLibraryStore.getState();
  useLibraryStore.setState({ hydrated: true, projects: hydratedProjects });
  const readSpy = vi.spyOn(lookShare, 'readOtherProjectMethods').mockResolvedValue([savedLook]);
  try {
    render(<TooltipProvider>
      <BrandKitsDialog onOpenChange={vi.fn()} open storage={storage} />
    </TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
    const select = await screen.findByRole('combobox', { name: COPY.lookFieldLabel });
    await waitFor(() => expect(select.getAttribute('aria-disabled')).toBeNull());
    expect(readSpy).toHaveBeenCalledTimes(1);
    expect(readSpy.mock.calls[0]?.[0]).toBe('');
    expect(readSpy.mock.calls[0]?.[1]).toBe(hydratedProjects);
  } finally {
    readSpy.mockRestore();
    useLibraryStore.setState({ hydrated: prev.hydrated, projects: prev.projects });
  }
});

it('with no saved looks the Look list gives way to the instruction, Save Brand Kit shows as unavailable, and the form words are plain', async () => {
  render(<TooltipProvider><BrandKitsDialog onOpenChange={vi.fn()} open readLooks={async () => []} storage={memoryStorage()} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const sentence = await screen.findByText(COPY.noLooks);
  expect(sentence.className).toContain('text-[13px]');
  expect(sentence.className).toContain('text-primary');
  expect(screen.queryByRole('combobox', { name: COPY.lookFieldLabel })).toBeNull();
  const save = screen.getByRole('button', { name: COPY.save });
  expect(save.getAttribute('aria-disabled')).toBe('true');
  expect(document.getElementById(save.getAttribute('aria-describedby') ?? '')).toBe(sentence);
  fireEvent.click(save);
  expect(screen.queryByRole('alert')).toBeNull();
  // One heading: the dialog itself takes the form's title.
  expect(screen.getAllByRole('heading').map(heading => heading.textContent)).toEqual(['New Brand Kit']);
  expect(screen.getByRole('dialog', { name: 'New Brand Kit' })).toBeTruthy();
  expect(screen.getByText('Kits stay on this device.')).toBeTruthy();
  expect(COPY.swatchesHint).toBe('Up to 8; drag to reorder. They show in every color picker and don’t change the look.');
});

it('with a saved look the Look list is drawn on the control fill and Save Brand Kit is not marked unavailable', async () => {
  renderDialog(memoryStorage());
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const list = await screen.findByRole('combobox', { name: COPY.lookFieldLabel });
  expect(list.className).toContain('bg-control-fill');
  expect(list.className).not.toContain('bg-input');
  expect(screen.queryByText(COPY.noLooks)).toBeNull();
  const save = screen.getByRole('button', { name: COPY.save });
  expect(save.getAttribute('aria-disabled')).toBeNull();
});

it('reads colors as people write them, keeps the good ones on show, and names the one it cannot read', async () => {
  const storage = memoryStorage();
  twoKits(storage);
  renderDialog(storage);
  fireEvent.click(screen.getByRole('button', { name: `${COPY.edit} A` }));
  const field = screen.getByRole('textbox', { name: new RegExp(COPY.swatchesLabel) });
  fireEvent.change(field, { target: { value: '#FFF 112233; #ffffff, #44' } });
  expect(screen.getByRole('button', { name: COPY.changeColor('#ffffff') })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.changeColor('#112233') })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  expect(screen.getByRole('alert').textContent).toBe(COPY.errors.swatches('#44'));

  fireEvent.change(field, { target: { value: '#111111,#222222,#333333,#444444,#555555,#666666,#777777,#888888,#999999' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  expect(screen.getByRole('alert').textContent).toBe(COPY.errors.tooManySwatches);

  fireEvent.change(field, { target: { value: '#FFF 112233' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await screen.findByText(COPY.saved('A'));
  expect(kitsOf(storage).find(kit => kit.name === 'A')?.swatches).toEqual(['#ffffff', '#112233']);
});

it('opens a new kit with nothing refused yet, on a fresh button that the opening click cannot submit', async () => {
  renderDialog(memoryStorage());
  const opener = screen.getByRole('button', { name: COPY.newKit });
  fireEvent.click(opener);
  expect(opener.isConnected).toBe(false);
  expect(screen.getByRole('button', { name: COPY.save })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('takes a color out and moves one with the keys, writing the same field and keeping a word that is not a color yet', () => {
  renderDialog(memoryStorage());
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const field = screen.getByRole('textbox', { name: COPY.swatchesLabel }) as HTMLInputElement;
  fireEvent.change(field, { target: { value: '#111111 #222222 #333333 #44' } });
  const tile = (hex: string) => screen.getByRole('button', { name: COPY.changeColor(hex) });
  fireEvent.keyDown(tile('#333333'), { key: 'ArrowLeft', shiftKey: true });
  expect(field.value).toBe('#111111, #333333, #222222, #44');
  expect(screen.getByText(COPY.colorMoved('#333333', 2, 3))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.removeColor('#111111') }));
  expect(field.value).toBe('#333333, #222222, #44');
  expect(document.activeElement).toBe(tile('#333333'));
  fireEvent.keyDown(tile('#333333'), { key: 'Delete' });
  fireEvent.keyDown(tile('#222222'), { key: 'Delete' });
  expect(field.value).toBe('#44');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.addColor }));
});

it('adds the picked color to the field once, when the picker closes', async () => {
  renderDialog(memoryStorage());
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const field = screen.getByRole('textbox', { name: new RegExp(COPY.swatchesLabel) }) as HTMLInputElement;
  fireEvent.change(field, { target: { value: '#112233, ' } });
  const swatch = screen.getByRole('button', { name: COPY.addColor });
  fireEvent.click(swatch);
  const picker = await screen.findByRole('dialog', { name: `${COPY.addColor} picker` });
  const hex = within(picker).getAllByRole('textbox')[0]!;
  fireEvent.change(hex, { target: { value: '#f4f3ef' } });
  fireEvent.keyDown(hex, { key: 'Enter', code: 'Enter' });
  expect(field.value).toBe('#112233, ');
  fireEvent.keyDown(hex, { key: 'Enter', code: 'Enter' });
  await waitFor(() => expect(field.value).toBe('#112233, #f4f3ef'));
  expect(screen.getByRole('dialog', { name: COPY.formNewTitle })).toBeTruthy();
});

it('shows what the chosen look does before it is saved into the kit', async () => {
  const look = { ...savedLook, settingsSummary: 'White background, 10% margin', samplePreviewDataUrl: 'data:image/png;base64,AAAA' };
  render(<TooltipProvider><BrandKitsDialog onOpenChange={vi.fn()} open readLooks={async () => [look]} storage={memoryStorage()} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const select = await screen.findByRole('combobox', { name: COPY.lookFieldLabel });
  await waitFor(() => expect(select.getAttribute('aria-disabled')).toBeNull());
  expect(document.querySelector('[data-brand-kit-look-preview]')).toBeNull();
  const user = userEvent.setup({ delay: null });
  select.focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('option', { name: COPY.lookOption('Pure White', 'Catalogue One') }));
  expect(screen.getByText('White background, 10% margin')).toBeTruthy();
  expect(document.querySelector('[data-brand-kit-look-preview] img')?.getAttribute('src')).toBe(look.samplePreviewDataUrl);
});

it('says the device is full of kits before a form is filled in, and still lets a kit be edited', () => {
  const storage = memoryStorage();
  const lookText = JSON.stringify(savedLook.version.definition);
  for (let index = 0; index < 24; index += 1) {
    expect(saveBrandKit({ name: `Kit ${index}`, swatches: [], lookName: 'Pure White', lookText }, storage, 1).status).toBe('saved');
  }
  renderDialog(storage);
  const reason = screen.getByText('This device keeps up to 24 brand kits. Delete one to add another.');
  for (const name of [COPY.newKit, COPY.openFile]) {
    const button = screen.getByRole('button', { name });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')).toBe(reason);
  }
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  expect(document.querySelector('[data-brand-kit-form]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: `${COPY.edit} Kit 3` }));
  expect(document.querySelector('[data-brand-kit-form]')).not.toBeNull();
});
