// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { Suspense } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { TooltipProvider } from './Tooltip';
import { DialogWait, WAIT_LONG_MS, WAIT_QUIET_MS } from './Waiting';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); document.body.replaceChildren(); delete document.documentElement.dataset.waitHandoff; });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const wait = () => document.querySelector('[data-dialog-wait]');
const never = () => new Promise<never>(() => undefined);
interface SeatProps { open?: boolean; onOpenChange?: (open: boolean) => void }

describe('waiting family', () => {
  it('keeps the CSS delay and the script delay on one number', () => {
    const css = readFileSync('src/theme/energy.css', 'utf8');
    expect(css).toContain('animation: wait-arrive var(--mo-swap) linear var(--mo-wait) backwards;');
    expect(readFileSync('src/theme/motion.css', 'utf8')).toContain(`--mo-wait:${String(WAIT_QUIET_MS)}ms;`);
  });

  it('stays blank for a latched dialog that is closed, or whose request is null', async () => {
    const Seat = retryableSurface<SeatProps & { request?: unknown }>(never, 'Export');
    render(<TooltipProvider><Suspense fallback={null}><Seat open={false} onOpenChange={vi.fn()} /></Suspense>
      <Suspense fallback={null}><Seat request={null} /></Suspense></TooltipProvider>);
    await pass(WAIT_LONG_MS);
    expect(wait()).toBeNull();
  });

  it('cancels on Escape without moving focus off the opener', async () => {
    const onClose = vi.fn();
    render(<TooltipProvider><button type="button">Open</button><DialogWait name="Export" onClose={onClose} /></TooltipProvider>);
    const opener = screen.getByText('Open');
    opener.focus();
    await pass(WAIT_QUIET_MS);
    expect(document.activeElement).toBe(opener);
    fireEvent.keyDown(opener, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(wait()).toBeNull();
  });

  it('hands a visible wait straight to the next one and holds the arriving dialog still', async () => {
    const view = (key: string) => <TooltipProvider><DialogWait key={key} name={key} /></TooltipProvider>;
    const { rerender } = render(view('First'));
    await pass(WAIT_QUIET_MS);
    rerender(view('Second'));
    expect(wait()?.getAttribute('data-dialog-wait')).toBe('Second');
    expect(document.documentElement.dataset.waitHandoff).toBe('true');
    await pass(500);
    expect(document.documentElement.dataset.waitHandoff).toBeUndefined();
  });
});
