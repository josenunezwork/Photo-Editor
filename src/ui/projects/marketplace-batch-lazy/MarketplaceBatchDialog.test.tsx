// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { createDocument } from '@/model/Document';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { COPY, RULE_HELP, RULE_LABELS, SKIP_LABELS } from './marketplaceBatchCopy';
import { prepareMarketplaceInput, runMarketplaceBatchInBrowser, type MarketplaceRunResult } from './marketplaceRun';
import { useEditorStore } from '@/state/editorStore';
import { cutoutMarketplaceInput, retainMarketplaceInput, MarketplaceSubjectNotFound } from './sourceCutout';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { MarketplaceBatchDialog } from './MarketplaceBatchDialog';
vi.mock('@/state/libraryStore', () => ({ useLibraryStore: (selector: (state: { projects: never[] }) => unknown) => selector({ projects: [] }) }));
vi.mock('@/ui/primitives/Dialog', () => ({ Dialog: ({ children, footer, title }: { children: React.ReactNode; footer?: React.ReactNode; title: string }) => <div role="dialog" aria-label={title}><div data-testid="dialog-body">{children}</div><div data-testid="dialog-footer">{footer}</div></div> }));
vi.mock('./marketplaceRun', async importOriginal => ({
  ...await importOriginal<typeof import('./marketplaceRun')>(),
  prepareMarketplaceInput: vi.fn((await importOriginal<typeof import('./marketplaceRun')>()).prepareMarketplaceInput),
  runMarketplaceBatchInBrowser: vi.fn(),
}));
vi.mock('./sourceCutout', async importOriginal => ({ ...await importOriginal<typeof import('./sourceCutout')>(), cutoutMarketplaceInput: vi.fn() }));
beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:marketplace-test'); URL.revokeObjectURL = vi.fn(); });
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.clearAllMocks(); });
describe('marketplace dialog', () => {
  it('explains the worker and why an empty run is disabled', () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    expect(screen.getByText(COPY.worker)).toBeTruthy(); expect(document.querySelector('input[type=password]')).toBeNull();
    expect((screen.getByRole('button', { name: COPY.run(0) }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY.noImages)).toBeTruthy();
  });
  it('states the third-party guide caveat once for the profile list and keeps the shadow reason', () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    const caveat = COPY.sourceStatus(null);
    expect(screen.getAllByText(caveat)).toHaveLength(1);
    expect(screen.getAllByText(/third-party guide/)).toHaveLength(1);
    const profiles = screen.getByRole('group', { name: COPY.profiles });
    expect(profiles.getAttribute('aria-describedby')).toBe(screen.getByText(caveat).id);
    for (const name of [/Amazon/, /Shopify/, /eBay/, /Walmart/]) expect(within(profiles).getByRole('checkbox', { name }).closest('label')?.textContent).not.toContain('third-party');
    // Each card says the size it makes, read from the profile the run uses.
    expect(within(profiles).getByRole('checkbox', { name: /Amazon/ }).closest('label')!.textContent).toContain('Up to 2000 × 2000 px');
    expect(within(profiles).getByRole('checkbox', { name: /Shopify/ }).closest('label')!.textContent).toMatch(/image2048 × 2048 px/);
    expect(within(profiles).getByRole('checkbox', { name: /Walmart/ }).closest('label')!.textContent).toContain(COPY.sizeYouSet);
    expect(screen.getByText(COPY.shadowRefusal)).toBeTruthy();
    expect(COPY.sourceStatus(['eBay listing photo'])).toContain('eBay listing photo');
  });
  it('requires the Walmart minimum after adding an image', async () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    const input = document.querySelector('input[type=file]')!;
    fireEvent.change(input, { target: { files: [pngFile('sample.png')] } });
    await screen.findByText(/sample.png/);
    fireEvent.click(screen.getByRole('checkbox', { name: /Walmart/i }));
    expect(screen.getByLabelText(COPY.minSide)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.run(1) }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(COPY.minSide), { target: { value: '99' } });
    expect(screen.getByText(COPY.walmart)).toBeTruthy();
    expect(screen.queryByText(/--walmart-min/)).toBeNull();
  });
});


function stubResult(stopped = false): MarketplaceRunResult {
  const image = (name: string, overall: 'pass' | 'fail') => ({ stem: name, source: { path: name + '.png' }, error: null,
    outputs: [{ profileId: 'amazon-main', path: 'images/amazon-main/' + name + '.png', verdict: { overall, driftOverride: false,
      rules: overall === 'fail' ? [{ rule: 'enlargement', verdict: 'fail', value: 70, limit: 'layout scale <= 4' }] : [] } }] });
  return { report: { images: [image('good', 'pass'), image('bad', 'fail')], summary: { checked: 2, passed: 1, warned: 0, failed: 1 }, set: {} },
    files: new Map(), skipped: [{ item: { id: 'skip', name: 'opaque.png', path: 'opaque.png' }, reason: 'opaque' }], stopped, completion: { state: stopped ? 'stopped' : 'complete', planned: 3, completed: 2, skipped: 1, unfinished: 0 } } as unknown as MarketplaceRunResult;
}
const validTransparentPng = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) });
function pngFile(name = 'sample.png') {
  const bytes = validTransparentPng.slice();
  const file = new File([bytes], name, { type: 'image/png' });
  if (typeof file.arrayBuffer !== 'function') Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
  return file;
}
async function addFile(name = 'sample.png') {
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [pngFile(name)] } });
  await screen.findByText(text => text === name || text.startsWith(`${name} (`));
  await waitFor(() => expect(screen.queryByText(COPY.classifying)).toBeNull());
}
it('shows failures before passes with exact reasons and skipped inputs', async () => {
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(stubResult());
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByText(COPY.notChecked);
  const cards = [...document.querySelectorAll('article[role=listitem]')];
  expect(cards.map(card => card.textContent)).toEqual([expect.stringContaining('bad.png'), expect.stringContaining('good.png')]);
  expect(within(cards[0] as HTMLElement).getByText(COPY.fail)).toBeTruthy();
  expect(within(cards[0] as HTMLElement).getByText(RULE_HELP.enlargement).closest('details')).toBeNull();
  const exact = within(cards[0] as HTMLElement).getByText(RULE_LABELS.enlargement + ': 70 — layout scale <= 4');
  expect(exact.closest('details')?.querySelector('summary')?.textContent).toBe(COPY.measurements);
  expect(cards[0]?.textContent).toContain('Amazon main image');
  expect(screen.getByText('opaque.png: ' + COPY.skipped + ' — ' + SKIP_LABELS.opaque)).toBeTruthy();
});
it('can add another input after Stop and identifies partial results', async () => {
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementation((_items, _options, _ports, control) => new Promise(resolve => {
    control.signal.addEventListener('abort', () => resolve(stubResult(true)), { once: true });
  }));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  const stop = await screen.findByRole('button', { name: COPY.stop });
  // Check and Download arrive at the footer's end, so Stop is at its start.
  expect(stop.parentElement!.firstElementChild).toBe(stop);
  fireEvent.click(stop);
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain(COPY.stopped));
  await addFile('next.png');
  expect((screen.getByRole('button', { name: COPY.run(2) }) as HTMLButtonElement).disabled).toBe(false);
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(stubResult());
  fireEvent.click(screen.getByRole('button', { name: COPY.run(2) }));
  await waitFor(() => expect(document.querySelector('[data-marketplace-run-state]')?.getAttribute('data-marketplace-run-state')).toBe('done'));
  expect(runMarketplaceBatchInBrowser).toHaveBeenCalledTimes(2);
});

it.each([false, true])('announces completion once and restores focused Stop to Results (stopped=%s)', async stopped => {
  let complete!: (result: MarketplaceRunResult) => void;
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  const status = screen.getByRole('status');
  await addFile();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  const stop = await screen.findByRole('button', { name: COPY.stop });
  stop.focus();
  if (stopped) fireEvent.click(stop);
  await act(async () => complete(stubResult(stopped)));
  expect(screen.getAllByRole('status')).toEqual([status]);
  expect(status.getAttribute('aria-atomic')).toBe('true');
  expect(status.textContent).toBe(`${stopped ? COPY.stopped + ' ' : ''}${COPY.results}: ${COPY.summary(2, 1, 0, 1)}`);
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: COPY.results }));
  expect(screen.queryByRole('button', { name: COPY.stop })).toBeNull();
});
it.each([false, true])('preserves deliberate focus away from Stop (stopped=%s)', async stopped => {
  let complete!: (result: MarketplaceRunResult) => void;
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  const stop = await screen.findByRole('button', { name: COPY.stop });
  stop.focus();
  if (stopped) fireEvent.click(stop);
  const heading = screen.getByRole('heading', { name: COPY.images });
  heading.tabIndex = -1; heading.focus();
  await act(async () => complete(stubResult(stopped)));
  expect(document.activeElement).toBe(heading);
});
it('announces the result limit and unfinished count in the single status', async () => {
  const result = stubResult();
  result.completion = { state: 'result-limit', planned: 10, completed: 2, skipped: 1, unfinished: 7 };
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(result);
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('heading', { name: COPY.results });
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toContain(COPY.resultLimit);
  expect(screen.getByRole('status').textContent).toContain(COPY.unfinished(7));
});
it('goes on with the photos a full run did not reach, and starts over once other rules are chosen', async () => {
  const full = stubResult(); full.completion = { state: 'result-limit', planned: 3, completed: 1, skipped: 0, unfinished: 2 };
  const last = stubResult(); last.completion = { state: 'complete', planned: 2, completed: 2, skipped: 0, unfinished: 0 };
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValueOnce(full).mockResolvedValueOnce(last);
  const names = () => vi.mocked(runMarketplaceBatchInBrowser).mock.lastCall![0].map(item => item.name);
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [pngFile('one.png'), pngFile('two.png'), pngFile('three.png')] } });
  fireEvent.click(await screen.findByRole('button', { name: COPY.run(3) }));
  const rest = await screen.findByRole('button', { name: COPY.runRest(2) });
  fireEvent.click(screen.getByRole('checkbox', { name: /Shopify/ }));
  expect(screen.getByRole('button', { name: COPY.run(3) })).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: /Shopify/ }));
  fireEvent.click(rest);
  await screen.findByRole('button', { name: COPY.run(3) });
  expect(names()).toEqual(['two.png', 'three.png']);
});

it('seeds the open photo without reading pixels, allows files and removal', async () => {
  const source = createDocument({ name: 'Current.png', width: 1200, height: 800 });
  const capture = vi.fn();
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ readExportPreviewPixels: capture, canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
  expect(screen.getByText(COPY.thisPhoto(source.name, '1200 × 800 px'))).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.run(1) }).hasAttribute('disabled')).toBe(false);
  expect(screen.queryByText(COPY.noImages)).toBeNull();
  expect(capture).not.toHaveBeenCalled();
  await addFile();
  expect(screen.getByRole('button', { name: COPY.run(2) }).hasAttribute('disabled')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: COPY.removeImage(source.name) }));
  expect(screen.queryByText(COPY.thisPhoto(source.name, '1200 × 800 px'))).toBeNull();
  expect(screen.getByRole('button', { name: COPY.run(1) }).hasAttribute('disabled')).toBe(false);
});
it('removing the only photo restores the empty batch and does not reload it', () => {
  const source = createDocument({ name: 'Current.png', width: 100, height: 80 });
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ readExportPreviewPixels: vi.fn(), canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.removeImage(source.name) }));
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText(COPY.noImages)).toBeTruthy();
});
it('does not seed a document without a canvas capture path', () => {
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={createDocument({ name: 'Current', width: 10, height: 10 })} canvasActions={{ canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
});

function openPhotoResult(source: ReturnType<typeof createDocument>) {
  const result = stubResult();
  const path = result.report.images[0]!.outputs[0]!.path;
  return { ...result, report: { ...result.report, images: result.report.images.map((image, index) => index === 0 ? { ...image, source: { ...image.source, path: `open-document/${source.id}/${source.name}` } } : image) }, files: new Map([[path, new Blob(['png'], { type: 'image/png' })]]) };
}
it('opens only an explicit result click and closes only after a successful open', async () => {
  const source = createDocument({ name: 'Current', width: 10, height: 10 });
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(openPhotoResult(source));
  const onClose = vi.fn(), open = vi.fn().mockResolvedValue({ opened: false });
  render(<MarketplaceBatchDialog onClose={onClose} sourceDocument={source} canvasActions={{ readExportPreviewPixels: vi.fn(), canAddDocumentTab: true, openFileByMode: open }} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  const button = await screen.findByRole('button', { name: COPY.openResult });
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(button);
  await screen.findByText(COPY.openFailed);
  expect(onClose).not.toHaveBeenCalled();
  open.mockResolvedValue({ opened: true });
  fireEvent.click(button);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(open).toHaveBeenLastCalledWith(expect.any(File), 'open');
});
it('shows the plain open failure, not the raw error text, when opening a result throws', async () => {
  const source = createDocument({ name: 'Current', width: 10, height: 10 });
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(openPhotoResult(source));
  const onClose = vi.fn(), open = vi.fn().mockRejectedValue(new Error('DataError: IDAT stream ended early'));
  render(<MarketplaceBatchDialog onClose={onClose} sourceDocument={source} canvasActions={{ readExportPreviewPixels: vi.fn(), canAddDocumentTab: true, openFileByMode: open }} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.openResult }));
  await screen.findByText(COPY.openFailed);
  expect(open).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/IDAT/)).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});
it('keeps the tab-limit reason readable beside a disabled Open Result', async () => {
  const source = createDocument({ name: 'Current', width: 10, height: 10 });
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(openPhotoResult(source));
  const open = vi.fn();
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ readExportPreviewPixels: vi.fn(), canAddDocumentTab: false, openFileByMode: open }} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  const button = await screen.findByRole('button', { name: COPY.openResult });
  expect(button.hasAttribute('disabled')).toBe(true);
  expect(button.getAttribute('aria-describedby')).toBe(screen.getByText(COPY.tabLimit).id);
  fireEvent.click(button);
  expect(open).not.toHaveBeenCalled();
});
it('does not offer Open Result for added-file results or missing output bytes', async () => {
  const source = createDocument({ name: 'Current', width: 10, height: 10 });
  const result = openPhotoResult(source);
  result.files = new Map();
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(result);
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ readExportPreviewPixels: vi.fn(), canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('heading', { name: COPY.results });
  expect(screen.queryByRole('button', { name: COPY.openResult })).toBeNull();
});
it('does not offer Open Result for a file added from the Start screen', async () => {
  const result = stubResult();
  result.files = new Map([[result.report.images[0]!.outputs[0]!.path, new Blob(['png'])]]);
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(result);
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('heading', { name: COPY.results });
  expect(screen.queryByRole('button', { name: COPY.openResult })).toBeNull();
});
it('keeps unavailable shadows disabled and connects each to its visible reason', () => {
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  const radios = screen.getAllByRole('radio') as HTMLInputElement[];
  expect(radios[0]!.disabled).toBe(false);
  for (const radio of radios.slice(1)) {
    expect(radio.disabled).toBe(true);
    expect(radio.getAttribute('aria-describedby')).toBe(screen.getByText(COPY.shadowRefusal).id);
  }
});
it('uses the single-photo action only for one source', () => {
  expect(COPY.run(0)).toBe(COPY.run(1));
  expect(COPY.run(0)).not.toMatch(/0/u);
  expect(COPY.run(2)).not.toBe(COPY.run(1));
});


it('offers one private cutout step for every opaque added file and waits for the click', async () => {
  const sources = ['one.jpg', 'two.png'].map((name, index) => ({ id: name, name, path: name, origin: 'file' as const, load: vi.fn(async () => ({ kind: 'bytes' as const, bytes: new Uint8Array([index + 1]) })) }));
  for (const source of sources) vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: { ...source, identity: 'test' }, route: { route: 'skip', reason: source.name.endsWith('jpg') ? 'jpeg' : 'opaque' }, size: undefined });
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: sources.map(source => new File(['source'], source.name)) } });
  await screen.findByText(COPY.cutoutNeeded(2));
  expect(cutoutMarketplaceInput).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
  let finish!: (value: Awaited<ReturnType<typeof cutoutMarketplaceInput>>) => void;
  vi.mocked(cutoutMarketplaceInput).mockImplementationOnce((_item, _signal, progress) => { progress(COPY.cutoutLoading); return new Promise(resolve => { finish = resolve; }); });
  const prepared = sources.map(source => ({ item: retainMarketplaceInput(source, { kind: 'bytes', bytes: new Uint8Array([9]) }), preview: new Blob(['preview']) }));
  vi.mocked(cutoutMarketplaceInput).mockResolvedValueOnce(prepared[1]!);
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  expect(screen.getByRole('status').textContent).toBe(COPY.cutoutLoading);
  expect((document.querySelector('input[type=file]') as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByRole('button', { name: COPY.cutout }).hasAttribute('disabled')).toBe(true);
  await act(async () => finish(prepared[0]!));
  await screen.findByAltText(COPY.cutoutPreview(sources[1]!.name));
  expect(screen.getAllByText(COPY.cutoutReady)).toHaveLength(2);
  expect(screen.queryByRole('button', { name: COPY.cutout })).toBeNull();
  expect(screen.getByRole('button', { name: COPY.run(2) }).hasAttribute('disabled')).toBe(false);
  expect(cutoutMarketplaceInput).toHaveBeenCalledTimes(2);
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(stubResult());
  fireEvent.click(screen.getByRole('button', { name: COPY.run(2) }));
  await screen.findByRole('heading', { name: COPY.results });
  const runSources = vi.mocked(runMarketplaceBatchInBrowser).mock.calls[0]![0];
  expect(await runSources[0]!.load(new AbortController().signal)).toEqual({ kind: 'bytes', bytes: new Uint8Array([9]) });
  expect(sources[0]!.load).not.toHaveBeenCalled();
});

it.each(['local', 'unavailable'] as const)('does not offer a cutout for %s input', async route => {
  const source = { id: 'source', name: 'source.png', path: 'source.png', origin: 'file' as const, load: vi.fn() };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: { ...source, identity: 'test' }, route: route === 'local' ? { route } : { route: 'skip', reason: route }, size: undefined });
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('source.png');
  expect(screen.queryByRole('button', { name: COPY.cutout })).toBeNull();
  expect(cutoutMarketplaceInput).not.toHaveBeenCalled();
});

it('shows a retry after failure and discards a cutout stopped during inference', async () => {
  const source = { id: 'source', name: 'source.png', path: 'source.png', origin: 'file' as const, load: vi.fn() };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: { ...source, identity: 'test' }, route: { route: 'skip', reason: 'opaque' }, size: undefined });
  vi.mocked(cutoutMarketplaceInput).mockRejectedValueOnce(new Error(COPY.cutoutFailed));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('source.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  await screen.findByRole('alert');
  let finish!: (value: Awaited<ReturnType<typeof cutoutMarketplaceInput>>) => void;
  let signal!: AbortSignal;
  vi.mocked(cutoutMarketplaceInput).mockImplementationOnce((_item, abort) => { signal = abort; return new Promise(resolve => { finish = resolve; }); });
  fireEvent.click(screen.getByRole('button', { name: COPY.cutoutRetry }));
  fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ item: source, preview: new Blob(['preview']) }));
  expect(screen.queryByAltText(COPY.cutoutPreview(source.name))).toBeNull();
  expect(screen.getByRole('button', { name: COPY.cutout })).toBeTruthy();
});

it('cuts out the exact open-photo capture without another document read or History change', async () => {
  const source = createDocument({ name: 'Original', width: 2, height: 1 });
  useEditorStore.setState({ document: source });
  const before = useEditorStore.getState();
  const rgba = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]);
  const readPixels = vi.fn().mockResolvedValue({ width: 2, height: 1, data: rgba });
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementationOnce(async items => {
    const loaded = await items[0]!.load(new AbortController().signal);
    expect(loaded.kind).toBe('pixels');
    if (loaded.kind === 'pixels') loaded.rgba = new Uint8Array();
    return { ...stubResult(), report: { ...stubResult().report, images: [] }, skipped: [{ item: items[0]!, reason: 'opaque' }] };
  });
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ readExportPreviewPixels: readPixels, canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('button', { name: COPY.cutout });
  expect(readPixels).toHaveBeenCalledTimes(1);
  vi.mocked(cutoutMarketplaceInput).mockImplementationOnce(async captured => {
    expect(await captured.load(new AbortController().signal)).toEqual({ kind: 'pixels', width: 2, height: 1, rgba });
    return { item: retainMarketplaceInput(captured, { kind: 'bytes', bytes: new Uint8Array([9]) }), preview: new Blob(['cutout']) };
  });
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  await screen.findByAltText(COPY.cutoutPreview(source.name));
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementationOnce(async items => {
    expect(await items[0]!.load(new AbortController().signal)).toEqual({ kind: 'bytes', bytes: new Uint8Array([9]) });
    return openPhotoResult(source);
  });
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('button', { name: COPY.openResult });
  expect(readPixels).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState()).toBe(before);
});

it('can still process ready cutouts in a mixed batch and counts only ready photos on Run', async () => {
  const source = { id: 'source', name: 'source.png', path: 'source.png', origin: 'file' as const, load: vi.fn(), identity: 'test' };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: source, route: { route: 'skip', reason: 'opaque' }, size: undefined });
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: { ...source, id: 'broken', name: 'broken.jpg', path: 'broken.jpg' }, route: { route: 'skip', reason: 'undecodable' }, size: undefined });
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: { ...source, id: 'ready', name: 'ready.png', path: 'ready.png' }, route: { route: 'local' }, size: undefined });
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('source.png');
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
  await addFile('broken.jpg');
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
  await addFile('ready.png');
  expect(screen.getByRole('button', { name: COPY.run(1) }).hasAttribute('disabled')).toBe(false);
  expect(screen.queryByRole('button', { name: COPY.run(3) })).toBeNull();
});
it('keeps Run disabled when all added photos are skipped without needing cutout, and stops retrying undecodable cutouts', async () => {
  const undecodable = { id: 'bad', name: 'bad.jpg', path: 'bad.jpg', origin: 'file' as const, load: vi.fn(), identity: 'test' };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: undecodable, route: { route: 'skip', reason: 'undecodable' }, size: undefined });
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('bad.jpg');
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText(COPY.noReadyPhotos)).toBeTruthy();
  const truncated = { id: 'trunc', name: 'trunc.jpg', path: 'trunc.jpg', origin: 'file' as const, load: vi.fn(), identity: 'test' };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: truncated, route: { route: 'skip', reason: 'jpeg' }, size: { width: 200, height: 200 } });
  vi.mocked(cutoutMarketplaceInput).mockRejectedValueOnce(new Error(SKIP_LABELS.undecodable));
  await addFile('trunc.jpg');
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  await waitFor(() => expect(screen.queryByRole('button', { name: COPY.cutoutRetry })).toBeNull());
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText(COPY.noReadyPhotos)).toBeTruthy();
  const ready = { id: 'ready', name: 'ready.png', path: 'ready.png', origin: 'file' as const, load: vi.fn(), identity: 'test' };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: ready, route: { route: 'local' }, size: undefined });
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValueOnce({
    ...stubResult(),
    skipped: [{ item: truncated, reason: 'jpeg' }],
  });
  await addFile('ready.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByText(`trunc.jpg: ${COPY.skipped} — ${SKIP_LABELS.undecodable}`);
});

it('attempts later files after a failed cutout and retries only the failures', async () => {
  const sources = ['first.png', 'second.png'].map(name => ({ id: name, name, path: name, origin: 'file' as const, identity: 'test', load: vi.fn() }));
  for (const source of sources) vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: source, route: { route: 'skip', reason: 'opaque' }, size: undefined });
  vi.mocked(cutoutMarketplaceInput).mockRejectedValueOnce(new Error(COPY.cutoutFailed));
  vi.mocked(cutoutMarketplaceInput).mockResolvedValueOnce({ item: sources[1]!, preview: new Blob(['preview']) });
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: sources.map(source => new File(['source'], source.name)) } });
  await screen.findByText(COPY.cutoutNeeded(2));
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  await screen.findByRole('button', { name: COPY.cutoutRetry });
  expect(screen.getByAltText(COPY.cutoutPreview(sources[1]!.name))).toBeTruthy();
  expect(screen.queryByAltText(COPY.cutoutPreview(sources[0]!.name))).toBeNull();
  expect(cutoutMarketplaceInput).toHaveBeenCalledTimes(2);
  vi.mocked(cutoutMarketplaceInput).mockResolvedValueOnce({ item: sources[0]!, preview: new Blob(['preview']) });
  fireEvent.click(screen.getByRole('button', { name: COPY.cutoutRetry }));
  await screen.findByAltText(COPY.cutoutPreview(sources[0]!.name));
  expect(cutoutMarketplaceInput).toHaveBeenCalledTimes(3);
  expect(vi.mocked(cutoutMarketplaceInput).mock.calls[2]![0].id).toBe(sources[0]!.id);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows recovery guidance instead of an unexpected cutout exception', async () => {
  const source = { id: 'source', name: 'source.png', path: 'source.png', origin: 'file' as const, identity: 'test', load: vi.fn() };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: source, route: { route: 'skip', reason: 'opaque' }, size: undefined });
  vi.mocked(cutoutMarketplaceInput).mockRejectedValueOnce(new Error('worker 409 private details'));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('source.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  expect((await screen.findByRole('alert')).textContent).toContain(COPY.cutoutFailed);
  expect(screen.getByRole('alert').textContent).not.toContain('worker 409 private details');
});

it('counts every failed cutout while leaving the original inputs available', async () => {
  const sources = ['one.png', 'two.png'].map(name => ({ id: name, name, path: name, origin: 'file' as const, identity: 'test', load: vi.fn() }));
  for (const source of sources) {
    vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: source, route: { route: 'skip', reason: 'opaque' }, size: undefined });
    vi.mocked(cutoutMarketplaceInput).mockRejectedValueOnce(new Error(COPY.cutoutFailed));
  }
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: sources.map(source => new File(['source'], source.name)) } });
  await screen.findByText(COPY.cutoutNeeded(2));
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  await screen.findByText(COPY.cutoutFailures(2));
  expect(screen.queryAllByRole('img')).toHaveLength(0);
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
});

it('does not turn a stopped failure into a retry error', async () => {
  const source = { id: 'source', name: 'source.png', path: 'source.png', origin: 'file' as const, identity: 'test', load: vi.fn() };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: source, route: { route: 'skip', reason: 'opaque' }, size: undefined });
  let reject!: (error: Error) => void;
  vi.mocked(cutoutMarketplaceInput).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('source.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
  await act(async () => reject(new Error('cancelled')));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: COPY.cutout })).toBeTruthy();
});

async function failProduct() {
  const source = { identity: 'test', id: 'product', name: 'product.png', path: 'product.png', origin: 'file' as const, load: vi.fn(async () => ({ kind: 'pixels' as const, width: 2, height: 1, rgba: new Uint8Array([30, 40, 50, 255, 90, 80, 70, 255]) })) };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: source, route: { route: 'skip', reason: 'opaque' }, size: undefined });
  vi.mocked(cutoutMarketplaceInput).mockRejectedValueOnce(new MarketplaceSubjectNotFound(source, new Blob(['original'])));
  await addFile('product.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  await screen.findByRole('button', { name: COPY.keepBackground });
  return source;
}
it('previews a failed source and requires an explicit keep-background choice before rendering it', async () => {
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  const source = await failProduct();
  expect(screen.getByAltText(COPY.cutoutPreview(source.name))).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.run(1) }).hasAttribute('disabled')).toBe(true);
  expect(runMarketplaceBatchInBrowser).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: COPY.engineSelection })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.keepBackground }));
  await screen.findByText(COPY.keptBackground);
  expect(screen.getByRole('button', { name: COPY.run(1) }).hasAttribute('disabled')).toBe(false);
  const result = stubResult();
  result.report = { ...result.report, images: result.report.images.map((image, index) => index ? image : { ...image, source: { ...image.source, path: source.path } }) };
  result.files = new Map([[result.report.images[0]!.outputs[0]!.path, new Blob(['output'])]]);
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(result);
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('heading', { name: COPY.results });
  expect(screen.getByRole('button', { name: COPY.downloadKept('good-amazon-main.png') })).toBeTruthy();
  const keptCard = [...document.querySelectorAll<HTMLElement>('article[role=listitem]')].find(card => card.textContent!.includes(source.name))!;
  expect(within(keptCard).getByText(COPY.keptBackground)).toBeTruthy();
  expect(vi.mocked(runMarketplaceBatchInBrowser).mock.calls[0]![0][0]!.keepBackground).toBe(true);
});
it.each([false, true])('offers the engine only for a saved tab setup and never auto-starts it (%s)', async connected => {
  if (connected) generalImageSessionSetup.set({ pairingAddress: 'http://127.0.0.1:8765/#' + 'a'.repeat(64), sharePreviews: false, maxModelCostMicros: 0, pace: 'each-candidate', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  const source = createDocument({ name: 'Open', width: 2, height: 1 }), open = vi.fn(), close = vi.fn(), sam = vi.fn();
  render(<MarketplaceBatchDialog onClose={close} canvasActions={{ readExportPreviewPixels: vi.fn(), openFileByMode: open, canAddDocumentTab: true, openSamSelection: sam }} sourceDocument={source} />);
  await failProduct();
  expect(sam).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  if (connected) {
    open.mockResolvedValue({ opened: true });
    fireEvent.click(screen.getByRole('button', { name: COPY.engineSelection }));
    await waitFor(() => expect(sam).toHaveBeenCalledOnce());
    expect(close).toHaveBeenCalledOnce();
  } else expect(screen.queryByRole('button', { name: COPY.engineSelection })).toBeNull();
});
it('opens the failed source and arms Magic Wand only on its own click', async () => {
  const close = vi.fn(), open = vi.fn().mockResolvedValue({ opened: true });
  render(<MarketplaceBatchDialog onClose={close} canvasActions={{ readExportPreviewPixels: vi.fn(), openFileByMode: open, canAddDocumentTab: true }} />);
  await failProduct();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.manual }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(open).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().activeTool).toBe('wand');
});


it('shows the needs-check reason and withholds a recovered matte from the local batch route', async () => {
  const source = { id: 'source', name: 'source.png', path: 'source.png', origin: 'file' as const, load: vi.fn() };
  vi.mocked(prepareMarketplaceInput).mockResolvedValueOnce({ item: { ...source, identity: 'test' }, route: { route: 'skip', reason: 'opaque' }, size: undefined });
  vi.mocked(cutoutMarketplaceInput).mockRejectedValueOnce(new MarketplaceSubjectNotFound(source, new Blob(['preview']), COPY.cutoutNeedsCheck));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('source.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.cutout }));
  await screen.findByRole('alert');
  expect(screen.getAllByText(COPY.cutoutNeedsCheck).length).toBeGreaterThanOrEqual(2);
  expect(screen.getByRole('button', { name: COPY.run(1) }).hasAttribute('disabled')).toBe(true);
});
it('adds dropped PNG and JPEG photos through the same intake as the picker and ignores other files', async () => {
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  const zone = document.querySelector('[data-marketplace-drop-zone]')!;
  const files = [pngFile('dropped.png'), new File(['x'], 'notes.txt', { type: 'text/plain' })];
  fireEvent.drop(zone, { dataTransfer: { files, types: ['Files'] } });
  await screen.findByText(/dropped\.png/);
  await waitFor(() => expect(screen.queryByText(COPY.classifying)).toBeNull());
  expect(screen.queryByText('notes.txt')).toBeNull();
  expect(screen.getByText(COPY.wrongType(1))).toBeTruthy();
  expect(prepareMarketplaceInput).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: COPY.run(1) })).toBeTruthy();
});
it('keeps the moved explanations in the dialog and the caveat visible', () => {
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  expect(screen.getByText(COPY.worker).closest('details')).toBeTruthy();
  expect(screen.getByText(COPY.sourceStatus(null)).closest('details')).toBeNull();
  expect(screen.getByText(COPY.shadowRefusal).closest('details')).toBeNull();
  expect(COPY.cutoutDetails).not.toMatch(/works best on people/i);
  expect(COPY.cutoutDetails).not.toMatch(/with no download/i);
  expect(COPY.cutoutDetails).toContain('plain-background product cutout');
  expect(COPY.cutoutDetails).toContain('downloads about 26 MB');
});

it('shows actionable empty-matte guidance on error cards without exposing unexpected raw errors', async () => {
  const result = {
    report: {
      images: [
        { stem: 'blank', source: { path: 'blank.png' }, error: 'empty-matte: the cutout found no product pixels (alpha >= 0.5)', outputs: [] },
        { stem: 'broken', source: { path: 'broken.png' }, error: 'InternalError: secret wasm trap 0x42', outputs: [] },
      ],
      summary: { checked: 0, passed: 0, warned: 0, failed: 0 },
      set: {},
    },
    files: new Map(),
    skipped: [],
    stopped: false,
    completion: { state: 'complete', planned: 2, completed: 2, skipped: 0, unfinished: 0 },
  } as unknown as MarketplaceRunResult;
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(result);
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('blank.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('heading', { name: COPY.results });
  const cards = [...document.querySelectorAll('article[role=listitem]')];
  expect(cards).toHaveLength(2);
  expect(cards[0]?.textContent).toContain(COPY.imageEmptyMatte);
  expect(cards[0]?.textContent).not.toContain(COPY.imageFailed);
  expect(cards[0]?.textContent).not.toContain('alpha >= 0.5');
  expect(cards[1]?.textContent).toContain(COPY.imageFailed);
  expect(cards[1]?.textContent).not.toContain('secret wasm trap');
});

it('makes Download the one filled action once images pass, and says why there is none otherwise', async () => {
  const result = stubResult();
  result.files = new Map([['images/amazon-main/good.png', new Blob(['png'])]]);
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementationOnce(async (_items, _options, _ports, control) => { control.progress?.(1, 1, null); return result; });
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  const footer = screen.getByTestId('dialog-footer');
  const filled = () => within(footer).getAllByRole('button').filter(button => button.classList.contains('bg-action')).map(button => button.textContent);
  expect(within(footer).getByText(COPY.noImages)).toBeTruthy();
  await addFile();
  expect(filled()).toEqual([COPY.run(1)]);
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByRole('heading', { name: COPY.results });
  expect(filled()).toEqual([COPY.download(1)]);
  expect(screen.queryByLabelText(COPY.includeWarnings)).toBeNull();
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValueOnce(stubResult());
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  await screen.findByText(COPY.nonePassed);
  expect(filled()).toEqual([COPY.run(1)]);
});
it('shows a run as a bar that starts at nothing done', async () => {
  let report!: (done: number, total: number, current: string | null) => void;
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementationOnce((_items, _options, _ports, control) => { report = control.progress!; return new Promise(() => {}); });
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('one.png'); await addFile('two.png');
  fireEvent.click(screen.getByRole('button', { name: COPY.run(2) }));
  const bar = await screen.findByRole('progressbar', { name: COPY.running });
  expect(screen.getByRole('status').textContent).toBe(COPY.progress(0, 2, null));
  expect(bar.getAttribute('aria-valuenow')).toBe('0');
  act(() => report(1, 2, 'two.png'));
  expect(bar.getAttribute('aria-valuenow')).toBe('1');
});
it('counts the photos and keeps focus in the list as they are removed', async () => {
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile('one.png');
  expect(screen.queryByText(COPY.imageCount(1))).toBeNull();
  await addFile('two.png');
  expect(screen.getByText(COPY.imageCount(2))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.removeImage('one.png') }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.removeImage('two.png') }));
  fireEvent.click(screen.getByRole('button', { name: COPY.removeImage('two.png') }));
  expect(document.activeElement).toBe(document.querySelector('input[type=file]'));
});
