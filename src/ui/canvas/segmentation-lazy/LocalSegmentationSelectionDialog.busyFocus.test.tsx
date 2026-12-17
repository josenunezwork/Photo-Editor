// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { LocalSegmentationSelectionDialog } from './LocalSegmentationSelectionDialog';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';

const binding = { width: 4, height: 4 } as unknown as LocalSegmentationSourceBinding;

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('moves focus to Stop when Find starts, keeps the busy primary and link aria-disabled, and runs once', async () => {
  const segmentSelection = vi.fn(() => new Promise<never>(() => undefined));
  const runtime = { segmentSelection, dispose: vi.fn() } as unknown as LocalSegmentationRuntime;
  render(<LocalSegmentationSelectionDialog binding={binding} initialKind="subject" onAccept={vi.fn()} onOpenChange={vi.fn()} open rgba={new Uint8Array(64)} runtime={runtime} />);
  const generate = await screen.findByRole('button', { name: 'Find Subject' }) as HTMLButtonElement;
  generate.focus();
  await act(async () => { fireEvent.click(generate); });
  expect(segmentSelection).toHaveBeenCalledTimes(1);
  const stop = screen.getByRole('button', { name: 'Stop' });
  expect(document.activeElement).toBe(stop);
  expect(generate.disabled).toBe(false);
  expect(generate.getAttribute('aria-disabled')).toBe('true');
  // One primary: while searching it is still Find (aria-disabled); Use Selection needs a preview.
  expect(screen.queryByRole('button', { name: 'Use Selection' })).toBeNull();
  const third = screen.getByRole('button', { name: /Remove Background/ }) as HTMLButtonElement;
  expect(third.disabled).toBe(false);
  expect(third.getAttribute('aria-disabled')).toBe('true');
  await act(async () => { fireEvent.click(generate); });
  expect(segmentSelection).toHaveBeenCalledTimes(1);
});
