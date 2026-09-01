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
  reportAutosaveOutcome,
  resetAutosaveProtection,
  type AutosaveProtectionCode,
} from '@/lib/autosaveStatus';
import type { TiledRecoverySaveStatus } from '@/lib/sessionRecovery';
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
      ariaLabel: 'Crash recovery is unavailable in this browser',
      code: 'unavailable',
      label: 'Not protected',
      status: 'unavailable',
      tooltip: 'This browser exposes no local database, so no crash-recovery checkpoint can be written — save the project to keep your work',
    },
    {
      ariaLabel: 'Crash recovery is out of storage in 1 tab',
      code: 'quota',
      label: 'Storage full',
      status: 'quota',
      tooltip: 'This browser is out of storage, so the crash-recovery checkpoint could not be written — check the storage meter, export projects you need to keep, then free space and edit again to retry',
    },
    {
      ariaLabel: 'Crash recovery skipped 1 tab — too large',
      code: 'limit',
      label: 'Too large',
      status: 'limit',
      tooltip: 'This document is larger than the crash-recovery budget, so no checkpoint was written — save the project to keep your work',
    },
    {
      ariaLabel: 'Crash recovery failed in 1 tab',
      code: 'failed',
      label: 'Autosave failed',
      status: 'failed',
      tooltip: 'The crash-recovery checkpoint could not be written, so unsaved work may not survive a crash — save the project to keep your work',
    },
  ] satisfies ReadonlyArray<{
    ariaLabel: string;
    code: AutosaveProtectionCode;
    label: string;
    status: TiledRecoverySaveStatus;
    tooltip: string;
  }>)('renders the $code consequence and recovery guidance', ({ ariaLabel, code, label, status, tooltip }) => {
    reportAutosaveOutcome('tab-1', status);

    render(<AutosaveProtectionIndicator />);

    const indicator = screen.getByRole('status', { name: ariaLabel });
    expect(indicator.getAttribute('aria-live')).toBe('polite');
    expect(indicator.getAttribute('data-autosave-protection')).toBe(code);
    expect(indicator.textContent).toContain(label);
    expect(indicator.parentElement?.getAttribute('data-tooltip')).toBe(tooltip);
  });

  it('pluralizes affected tabs and disappears when protection returns', () => {
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-2', 'quota');
    render(<AutosaveProtectionIndicator />);

    expect(screen.getByRole('status', { name: 'Crash recovery is out of storage in 2 tabs' })).not.toBeNull();

    act(() => {
      reportAutosaveOutcome('tab-1', 'saved');
      reportAutosaveOutcome('tab-2', 'saved');
    });

    expect(screen.queryByRole('status')).toBeNull();
  });
});
