// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { createDocument } from '@/model/Document';
import { COPY, RULE_LABELS, SKIP_LABELS } from './marketplaceBatchCopy';
import { runMarketplaceBatchInBrowser, type MarketplaceRunResult } from './marketplaceRun';
import { MarketplaceBatchDialog } from './MarketplaceBatchDialog';
vi.mock('@/state/libraryStore', () => ({ useLibraryStore: (selector: (state: { projects: never[] }) => unknown) => selector({ projects: [] }) }));
vi.mock('@/ui/primitives/Dialog', () => ({ Dialog: ({ children, footer, title }: { children: React.ReactNode; footer?: React.ReactNode; title: string }) => <div role="dialog" aria-label={title}><div data-testid="dialog-body">{children}</div><div data-testid="dialog-footer">{footer}</div></div> }));
vi.mock('./marketplaceRun', async importOriginal => ({
  ...await importOriginal<typeof import('./marketplaceRun')>(),
  runMarketplaceBatchInBrowser: vi.fn(),
}));
beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:marketplace-test'); URL.revokeObjectURL = vi.fn(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });
describe('marketplace dialog', () => {
  it('explains the worker and why an empty run is disabled', () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    expect(screen.getByText(COPY.worker)).toBeTruthy(); expect(document.querySelector('input[type=password]')).toBeNull();
    expect((screen.getByRole('button', { name: COPY.run(0) }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY.noImages)).toBeTruthy();
  });
  it('pins the run action and its status in the footer, outside the scrolling body', () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    const footer = screen.getByTestId('dialog-footer');
    expect(within(footer).getByRole('button', { name: COPY.run(0) })).toBeTruthy();
    expect(within(footer).getByRole('status')).toBeTruthy();
    expect(within(screen.getByTestId('dialog-body')).queryByRole('button', { name: COPY.run(0) })).toBeNull();
  });
  it('states the third-party guide caveat once for the profile list and keeps the shadow reason', () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    const caveat = COPY.sourceStatus(null);
    expect(screen.getAllByText(caveat)).toHaveLength(1);
    expect(screen.getAllByText(/third-party guide/)).toHaveLength(1);
    const profiles = screen.getByRole('group', { name: COPY.profiles });
    expect(profiles.getAttribute('aria-describedby')).toBe(screen.getByText(caveat).id);
    for (const name of [/Amazon/, /Shopify/, /eBay/, /Walmart/]) expect(within(profiles).getByRole('checkbox', { name }).closest('label')?.textContent).not.toContain('third-party');
    expect(screen.getByText(COPY.shadowRefusal)).toBeTruthy();
    expect(COPY.sourceStatus(['eBay listing photo'])).toContain('eBay listing photo');
  });
  it('requires the Walmart minimum after adding an image', async () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    const input = document.querySelector('input[type=file]')!;
    fireEvent.change(input, { target: { files: [new File(['invalid'], 'sample.png', { type: 'image/png' })] } });
    await screen.findByText(/sample.png/);
    fireEvent.click(screen.getByRole('checkbox', { name: /Walmart/i }));
    expect(screen.getByLabelText(COPY.minSide)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.run(1) }) as HTMLButtonElement).disabled).toBe(true);
  });
});


function stubResult(stopped = false): MarketplaceRunResult {
  const image = (name: string, overall: 'pass' | 'fail') => ({ stem: name, source: { path: name + '.png' }, error: null,
    outputs: [{ profileId: 'amazon-main', path: 'images/amazon-main/' + name + '.png', verdict: { overall, driftOverride: false,
      rules: overall === 'fail' ? [{ rule: 'enlargement', verdict: 'fail', value: 70, limit: 'layout scale <= 4' }] : [] } }] });
  return { report: { images: [image('good', 'pass'), image('bad', 'fail')], summary: { checked: 2, passed: 1, warned: 0, failed: 1 }, set: {} },
    files: new Map(), skipped: [{ item: { id: 'skip', name: 'opaque.png', path: 'opaque.png' }, reason: 'opaque' }], stopped, completion: { state: stopped ? 'stopped' : 'complete', planned: 3, completed: 2, skipped: 1, unfinished: 0 } } as unknown as MarketplaceRunResult;
}
async function addFile(name = 'sample.png') {
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['invalid'], name, { type: 'image/png' })] } });
  await screen.findByText(name);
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
  expect(cards[0]?.textContent).toContain(RULE_LABELS.enlargement + ': 70 — layout scale <= 4');
  expect(screen.getByText('opaque.png: ' + SKIP_LABELS.opaque)).toBeTruthy();
});
it('can add another input after Stop and identifies partial results', async () => {
  vi.mocked(runMarketplaceBatchInBrowser).mockImplementation((_items, _options, _ports, control) => new Promise(resolve => {
    control.signal.addEventListener('abort', () => resolve(stubResult(true)), { once: true });
  }));
  render(<MarketplaceBatchDialog onClose={() => {}} />);
  await addFile();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.stop }));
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

it('seeds the open photo without reading pixels, allows files and removal', async () => {
  const source = createDocument({ name: 'Current.png', width: 1200, height: 800 });
  const capture = vi.fn();
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ snapshotComposite: capture, canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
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
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ snapshotComposite: vi.fn(), canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.removeImage(source.name) }));
  expect(screen.getByRole('button', { name: COPY.run(0) }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText(COPY.noImages)).toBeTruthy();
});
it('does not seed a document without a canvas capture path', () => {
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={createDocument({ name: 'Current', width: 10, height: 10 })} />);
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
  render(<MarketplaceBatchDialog onClose={onClose} sourceDocument={source} canvasActions={{ snapshotComposite: vi.fn(), canAddDocumentTab: true, openFileByMode: open }} />);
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
it('keeps the tab-limit reason readable beside a disabled Open Result', async () => {
  const source = createDocument({ name: 'Current', width: 10, height: 10 });
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(openPhotoResult(source));
  const open = vi.fn();
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ snapshotComposite: vi.fn(), canAddDocumentTab: false, openFileByMode: open }} />);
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
  render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ snapshotComposite: vi.fn(), canAddDocumentTab: true, openFileByMode: vi.fn() }} />);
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
  expect(COPY.run(0)).not.toBe(COPY.run(1));
  expect(COPY.run(2)).not.toBe(COPY.run(1));
});
