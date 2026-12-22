// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { CONTINUE_STRIP_ARRIVAL_MS, ContinueStrip } from './ContinueStrip';

const TAB: DocumentTabSummary = { id: 'doc-1', title: 'Photo', kind: 'document', dirty: false, memoryBytes: 0 };
const strip = (tabs: readonly DocumentTabSummary[]) => <TooltipProvider><ContinueStrip onContinue={() => undefined} tabs={tabs} /></TooltipProvider>;
const shown = () => document.querySelector('[data-hub-continue]') !== null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('is there at once when the Hub opens over an open photo', () => {
  render(strip([TAB]));
  expect(shown()).toBe(true);
});

it('holds the page still while a photo opened from the Hub is on its way to the editor', () => {
  const view = render(strip([]));
  view.rerender(strip([TAB]));
  act(() => { vi.advanceTimersByTime(CONTINUE_STRIP_ARRIVAL_MS - 1); });
  expect(shown()).toBe(false);
  act(() => { vi.advanceTimersByTime(1); });
  expect(shown()).toBe(true);
  view.rerender(strip([]));
  expect(shown()).toBe(false);
  view.rerender(strip([TAB]));
  expect(shown()).toBe(false);
});
