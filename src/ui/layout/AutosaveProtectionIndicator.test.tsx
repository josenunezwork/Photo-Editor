// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span data-tooltip={String(content)}>{children}</span>
  ),
}));

import {
  autosaveProtectionMeta,
  reportAutosaveOutcome,
  resetAutosaveProtection,
  type AutosaveProtectionCode,
} from '@/lib/platform/autosaveStatus';
import type { TiledRecoverySaveStatus } from '@/lib/platform/sessionRecovery';
import { AutosaveProtectionIndicator } from './AutosaveProtectionIndicator';

beforeEach(() => {
  resetAutosaveProtection();
});

afterEach(() => {
  cleanup();
  resetAutosaveProtection();
});

describe('AutosaveProtectionIndicator', () => {
  it('stays absent while every tracked tab has a current recovery checkpoint', () => {
    reportAutosaveOutcome('tab-1', 'saved');

    const { container } = render(<AutosaveProtectionIndicator />);

    expect(container.childElementCount).toBe(0);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([
    {
      code: 'unavailable',
      status: 'unavailable',
    },
    {
      code: 'quota',
      status: 'quota',
    },
    {
      code: 'limit',
      status: 'limit',
    },
    {
      code: 'failed',
      status: 'failed',
    },
  ] satisfies ReadonlyArray<{
    code: AutosaveProtectionCode;
    status: TiledRecoverySaveStatus;
  }>)('renders the $code consequence and recovery guidance', ({ code, status }) => {
    reportAutosaveOutcome('tab-1', status);
    const meta = autosaveProtectionMeta({ code, tabCount: 1 });
    if (!meta) throw new Error('Expected unprotected autosave metadata.');

    render(<AutosaveProtectionIndicator />);

    const indicator = screen.getByRole('status', { name: meta.ariaLabel });
    expect(indicator.getAttribute('aria-live')).toBe('polite');
    expect(indicator.getAttribute('data-autosave-protection')).toBe(code);
    expect(indicator.textContent).toContain(meta.label);
    expect(indicator.parentElement?.getAttribute('data-tooltip')).toBe(meta.tooltip);
  });

  it('pluralizes affected tabs and disappears when protection returns', () => {
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-2', 'quota');
    render(<AutosaveProtectionIndicator />);

    expect(screen.getByRole('status', { name: 'Crash recovery is out of storage in 2 tabs — free space or save the project to keep your work' })).not.toBeNull();

    act(() => {
      reportAutosaveOutcome('tab-1', 'saved');
      reportAutosaveOutcome('tab-2', 'saved');
    });

    expect(screen.queryByRole('status')).toBeNull();
  });
});
