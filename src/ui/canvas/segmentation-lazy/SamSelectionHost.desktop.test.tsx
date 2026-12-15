// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { TooltipProvider } from '@/ui/primitives';
import { SamSelectionHost, type SamSelectionHostProps } from './SamSelectionHost';
import { samSelectionCopy as copy } from './samSelectionCopy';

// The HTTP client is a counter: on the web it must be built with the typed address, exactly as on main.
const httpStatus = vi.fn();
const createSamSelectionClient = vi.fn((_pairing: string) => ({ status: httpStatus, segment: vi.fn(), segmentSubject: vi.fn() }));
vi.mock('./samSelectionClient', () => ({ createSamSelectionClient: (pairing: string) => createSamSelectionClient(pairing) }));

// Counters around the real desktop client: the web test proves the desktop branch never runs.
const desktopCalls = vi.hoisted(() => ({ probed: 0, created: 0 }));
vi.mock('./desktopSamSelectionClient', async importOriginal => {
  const actual = await importOriginal<typeof import('./desktopSamSelectionClient')>();
  return {
    ...actual,
    desktopSamAvailable: (...args: Parameters<typeof actual.desktopSamAvailable>) => { desktopCalls.probed += 1; return actual.desktopSamAvailable(...args); },
    createDesktopSamSelectionClient: (...args: Parameters<typeof actual.createDesktopSamSelectionClient>) => { desktopCalls.created += 1; return actual.createDesktopSamSelectionClient(...args); },
  };
});

type Models = NonNullable<PlatformHost['models']>;
const W = 2, H = 2;
function shell(segment: Models['segment'], available: readonly ('isnet' | 'sam31')[] = ['sam31']): PlatformHost {
  return { ...webPlatformHost, models: { status: vi.fn(async () => ({ ok: true as const, value: { available: [...available] } })), segment } };
}
function renderHost(overrides: Partial<SamSelectionHostProps> = {}) {
  const captureSource = vi.fn(() => ({ document: {}, documentId: 'd', revision: 1, generation: 1, width: W, height: H, rgba: new Uint8Array(W * H * 4).fill(255) }));
  const publishAcceptedSelection = vi.fn<SamSelectionHostProps['publishAcceptedSelection']>(() => true);
  render(<TooltipProvider><SamSelectionHost captureSource={captureSource} onClose={vi.fn()} onPreparationFailure={vi.fn()} publishAcceptedSelection={publishAcceptedSelection} sourceVersion="1" {...overrides} /></TooltipProvider>);
  return { captureSource, publishAcceptedSelection };
}
async function checkAndMark() {
  const user = userEvent.setup();
  const check = await screen.findByRole('button', { name: copy.check });
  await waitFor(() => expect(check).not.toHaveProperty('disabled', true));
  await user.click(check);
  await screen.findByRole('img', { name: copy.source });
  await user.click(screen.getByText(copy.coordinates));
  await user.click(screen.getByRole('button', { name: copy.addPoint }));
  return user;
}

beforeEach(() => {
  createSamSelectionClient.mockClear(); httpStatus.mockReset(); desktopCalls.probed = 0; desktopCalls.created = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); installPlatformHost(webPlatformHost); });

describe('SAM selection on the desktop shell', () => {
  it('skips the address field and segments through models.segment with integer pixels', async () => {
    const segment = vi.fn<Models['segment']>(async () => ({ ok: true, value: { width: W, height: H, alpha: new Uint8Array(W * H), masks: [0.9, 0.6, 0.3, 0.2].map(score => ({ alpha: new Uint8Array(W * H).fill(255), score })) } }));
    installPlatformHost(shell(segment));
    const { publishAcceptedSelection } = renderHost();
    const user = await checkAndMark();
    expect(screen.queryByLabelText(copy.pairing)).toBeNull();
    await user.click(screen.getByRole('button', { name: copy.generate }));
    await screen.findByRole('radio', { name: new RegExp(`^${copy.candidate(3)}`) });
    expect(desktopCalls.created).toBe(1);
    expect(createSamSelectionClient).not.toHaveBeenCalled();
    expect(segment).toHaveBeenCalledWith(expect.objectContaining({ model: 'sam31', width: W, height: H, points: [{ x: 1, y: 1, positive: true }] }));
    expect(screen.getByRole('radio', { name: new RegExp(`^${copy.candidate(2)}`) }).textContent).toContain(copy.score['predicted-iou'](0.3));
    await user.click(screen.getByRole('button', { name: copy.use }));
    expect(publishAcceptedSelection).toHaveBeenCalledOnce();
  });

  it.each([
    ['refuses', async () => ({ ok: false as const, error: { code: 'unavailable' as const, message: 'no' } })],
    ['throws', async () => { throw new Error('crashed'); }],
  ])('shows the failed copy when the shell %s', async (_name, answer) => {
    installPlatformHost(shell(vi.fn(answer) as unknown as Models['segment']));
    renderHost();
    const user = await checkAndMark();
    await user.click(screen.getByRole('button', { name: copy.generate }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(copy.failed));
  });

  it('shows the existing too-large copy before any bridge call', async () => {
    const segment = vi.fn<Models['segment']>();
    installPlatformHost(shell(segment));
    renderHost({ captureSource: () => ({ document: {}, documentId: 'd', revision: 1, generation: 1, width: 8193, height: 1, rgba: new Uint8Array(8193 * 4) }) });
    const user = userEvent.setup();
    const check = await screen.findByRole('button', { name: copy.check });
    await waitFor(() => expect(check).not.toHaveProperty('disabled', true));
    await user.click(check);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(copy.tooLarge));
    expect(segment).not.toHaveBeenCalled();
  });

  it('falls back to the address field when the shell does not list sam31', async () => {
    installPlatformHost(shell(vi.fn(), ['isnet']));
    renderHost();
    await screen.findByLabelText(copy.pairing);
    expect(screen.getByText(copy.needsPairing)).toBeTruthy();
    expect(desktopCalls.created).toBe(0);
  });
});

describe('SAM selection on the web (rule 12 counter)', () => {
  it('renders the address field and builds the HTTP client exactly as main; the desktop branch never runs', async () => {
    httpStatus.mockResolvedValue({ state: 'unavailable' });
    renderHost();
    expect(screen.getByLabelText(copy.pairing)).toBeTruthy();
    expect(screen.getByText(copy.needsPairing)).toBeTruthy();
    expect(screen.getByRole('button', { name: copy.check })).toHaveProperty('disabled', true);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(copy.pairing), 'pair');
    await user.click(screen.getByRole('button', { name: copy.check }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(copy.unavailable));
    expect(createSamSelectionClient.mock.calls).toEqual([['pair']]);
    expect(desktopCalls.probed).toBe(0);
    expect(desktopCalls.created).toBe(0);
  });
});
