// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { TooltipProvider } from '@/ui/primitives';
import { SamSelectionHost } from './SamSelectionHost';
import { samSelectionCopy as copy } from './samSelectionCopy';

// The HTTP client is a counter for the web cell: it must be the one that runs there, as on main.
const httpStatus = vi.fn();
const createSamSelectionClient = vi.fn((_pairing: string) => ({ status: httpStatus, segment: vi.fn(), segmentSubject: vi.fn() }));
vi.mock('./samSelectionClient', () => ({ createSamSelectionClient: (pairing: string) => createSamSelectionClient(pairing) }));

type Models = NonNullable<PlatformHost['models']>;
const W = 2, H = 2;
function shell(segment: Models['segment'], available: readonly ('isnet' | 'sam31')[] = ['sam31'], ready = true): PlatformHost {
  // The first status call is the route probe; later calls are Check Connection, which `ready` can fail.
  let calls = 0;
  const status = vi.fn(async () => ({ ok: true as const, value: { available: calls++ === 0 || ready ? [...available] : [] } }));
  return { ...webPlatformHost, models: { status, segment } };
}
function renderHost() {
  const captureSource = () => ({ document: {}, documentId: 'd', revision: 1, generation: 1, width: W, height: H, rgba: new Uint8Array(W * H * 4).fill(255) });
  render(<TooltipProvider><SamSelectionHost captureSource={captureSource} onClose={vi.fn()} onPreparationFailure={vi.fn()} publishAcceptedSelection={vi.fn(() => true)} sourceVersion="1" /></TooltipProvider>);
}
async function clickCheck() {
  const user = userEvent.setup();
  const check = await screen.findByRole('button', { name: copy.check });
  await waitFor(() => expect(check).not.toHaveProperty('disabled', true));
  await user.click(check);
  return user;
}
async function generate(segment: Models['segment']) {
  installPlatformHost(shell(segment));
  renderHost();
  const user = await clickCheck();
  await screen.findByRole('img', { name: copy.source });
  await user.click(screen.getByText(copy.coordinates));
  await user.click(screen.getByRole('button', { name: copy.addPoint }));
  await user.click(screen.getByRole('button', { name: copy.generate }));
  return screen.findByRole('radio', { name: new RegExp(`^${copy.candidate(0)}`) });
}
const description = () => document.querySelector('[role="dialog"]')?.textContent ?? '';

beforeEach(() => {
  createSamSelectionClient.mockClear(); httpStatus.mockReset();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); installPlatformHost(webPlatformHost); });

describe('SAM dialog copy on the desktop route', () => {
  it('describes the in-app model and names the app, not the image engine, when it is unavailable', async () => {
    installPlatformHost(shell(vi.fn(), ['sam31'], false));
    renderHost();
    await clickCheck();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(copy.desktop.unavailable));
    expect(description()).toContain(copy.desktop.description);
    expect(description()).not.toContain(copy.description);
    expect(createSamSelectionClient).not.toHaveBeenCalled();
  });

  it('gives a one-alpha reply (unscored) no score hint, while a four-mask reply keeps its score hints', async () => {
    const one = await generate(vi.fn<Models['segment']>(async () => ({ ok: true, value: { width: W, height: H, alpha: new Uint8Array(W * H).fill(255) } })));
    expect(one.hasAttribute('title')).toBe(false);
    expect(one.textContent).toBe(copy.candidate(0));
    expect(one.querySelector('[data-sam-mask-thumb] svg path')?.getAttribute('d')).toBe('M0 0h2v1h-2ZM0 1h2v1h-2Z');
    cleanup();
    await generate(vi.fn<Models['segment']>(async () => ({ ok: true, value: { width: W, height: H, alpha: new Uint8Array(W * H), masks: [0.9, 0.6, 0.3, 0.2].map(score => ({ alpha: new Uint8Array(W * H).fill(255), score })) } })));
    const last = await screen.findByRole('radio', { name: new RegExp(`^${copy.candidate(3)}`) });
    expect(screen.getByRole('radio', { name: new RegExp(`^${copy.candidate(0)}`) }).textContent).toContain('90% predicted quality');
    expect(last.textContent).toContain('20% predicted quality');
  });
});

describe('SAM dialog copy on the web route (rule 12 counter)', () => {
  it.each([
    ['no models bridge', null],
    ['a shell without sam31', ['isnet'] as const],
  ])('keeps the image engine lines with %s', async (_name, available) => {
    if (available) installPlatformHost(shell(vi.fn(), available));
    httpStatus.mockResolvedValue({ state: 'unavailable' });
    renderHost();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(copy.pairing), 'pair');
    await user.click(screen.getByRole('button', { name: copy.check }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(copy.unavailable));
    expect(description()).toContain(copy.description);
    expect(description()).not.toContain(copy.desktop.description);
    expect(createSamSelectionClient.mock.calls).toEqual([['pair']]);
  });
});
