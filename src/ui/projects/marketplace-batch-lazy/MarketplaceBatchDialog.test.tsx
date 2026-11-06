// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { COPY, RULE_LABELS, SKIP_LABELS } from './marketplaceBatchCopy';
import { runMarketplaceBatchInBrowser, type MarketplaceRunResult } from './marketplaceRun';
import { MarketplaceBatchDialog } from './MarketplaceBatchDialog';
vi.mock('@/state/libraryStore', () => ({ useLibraryStore: (selector: (state: { projects: never[] }) => unknown) => selector({ projects: [] }) }));
vi.mock('@/ui/primitives/Dialog', () => ({ Dialog: ({ children, title }: { children: React.ReactNode; title: string }) => <div role="dialog" aria-label={title}>{children}</div> }));
vi.mock('./marketplaceRun', async importOriginal => ({
  ...await importOriginal<typeof import('./marketplaceRun')>(),
  runMarketplaceBatchInBrowser: vi.fn(),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
describe('marketplace dialog', () => {
  it('explains the worker and why an empty run is disabled', () => {
    render(<MarketplaceBatchDialog onClose={() => {}} />);
    expect(screen.getByText(COPY.worker)).toBeTruthy(); expect(document.querySelector('input[type=password]')).toBeNull();
    expect((screen.getByRole('button', { name: COPY.run(0) }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY.noImages)).toBeTruthy();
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
    files: new Map(), skipped: [{ item: { id: 'skip', name: 'opaque.png', path: 'opaque.png' }, reason: 'opaque' }], stopped } as unknown as MarketplaceRunResult;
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
  await screen.findByText(COPY.stopped);
  await addFile('next.png');
  expect((screen.getByRole('button', { name: COPY.run(2) }) as HTMLButtonElement).disabled).toBe(false);
  vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(stubResult());
  fireEvent.click(screen.getByRole('button', { name: COPY.run(2) }));
  await waitFor(() => expect(document.querySelector('[data-marketplace-run-state]')?.getAttribute('data-marketplace-run-state')).toBe('done'));
  expect(runMarketplaceBatchInBrowser).toHaveBeenCalledTimes(2);
});
