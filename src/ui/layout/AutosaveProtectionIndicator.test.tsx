// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openProjectsForStorageMock = vi.hoisted(() => vi.fn());
const canvasActionsMock = vi.hoisted(() => ({ value: null as { saveProject: ReturnType<typeof vi.fn>; activeDocumentTabId?: string } | null }));

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span data-tooltip={String(content)}>{children}</span>
  ),
}));
vi.mock('@/lib/shell/projectHub', () => ({
  openProjectsForStorage: openProjectsForStorageMock,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useOptionalCanvasActions: () => canvasActionsMock.value,
}));

import {
  forgetAutosaveTab,
  reportAutosaveOutcome,
  resetAutosaveProtection,
  type AutosaveProtectionCode,
} from '@/lib/platform/autosaveStatus';
import { autosaveProtectionMeta } from '@/lib/platform/autosaveProtection';
import type { TiledRecoverySaveStatus } from '@/lib/platform/sessionRecovery';
import { AutosaveProtectionIndicator } from './AutosaveProtectionIndicator';

beforeEach(() => {
  resetAutosaveProtection();
  openProjectsForStorageMock.mockReset();
  canvasActionsMock.value = { saveProject: vi.fn().mockResolvedValue(true) };
});

afterEach(() => {
  cleanup();
  resetAutosaveProtection();
  canvasActionsMock.value = null;
});

describe('AutosaveProtectionIndicator', () => {
  it('stays absent while every tracked tab has a current recovery checkpoint', () => {
    reportAutosaveOutcome('tab-1', 'saved');

    const { container } = render(<AutosaveProtectionIndicator />);

    expect(container.childElementCount).toBe(0);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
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
  }>)('renders the $code consequence and recovery guidance as an interactive pill with polite status announcement', ({ code, status }) => {
    reportAutosaveOutcome('tab-1', status);
    const meta = autosaveProtectionMeta({ code, tabCount: 1 });
    if (!meta) throw new Error('Expected unprotected autosave metadata.');

    render(<AutosaveProtectionIndicator />);

    const liveStatus = screen.getByRole('status', { name: meta.ariaLabel });
    expect(liveStatus.getAttribute('aria-live')).toBe('polite');

    const button = screen.getByRole('button', { name: meta.ariaLabel });
    expect(button.getAttribute('data-autosave-protection')).toBe(code);
    expect(button.textContent).toContain(meta.label);
    expect(button.parentElement?.getAttribute('data-tooltip')).toBe(meta.tooltip);
  });

  it('opens Projects for storage management when clicked in quota state', () => {
    reportAutosaveOutcome('tab-1', 'quota');
    const meta = autosaveProtectionMeta({ code: 'quota', tabCount: 1 })!;

    render(<AutosaveProtectionIndicator />);
    fireEvent.click(screen.getByRole('button', { name: meta.ariaLabel }));

    expect(openProjectsForStorageMock).toHaveBeenCalledTimes(1);
    expect(canvasActionsMock.value?.saveProject).not.toHaveBeenCalled();
  });

  it.each(['unavailable', 'limit', 'failed'] as const)(
    'saves a project file directly when clicked in %s state',
    (status) => {
      reportAutosaveOutcome('tab-1', status);
      const meta = autosaveProtectionMeta({ code: status, tabCount: 1 })!;

      render(<AutosaveProtectionIndicator />);
      fireEvent.click(screen.getByRole('button', { name: meta.ariaLabel }));

      expect(canvasActionsMock.value?.saveProject).toHaveBeenCalledTimes(1);
      expect(openProjectsForStorageMock).not.toHaveBeenCalled();
    },
  );

  it('leaves a full storage in the photo on screen to the notice, and announces one in another tab', () => {
    canvasActionsMock.value = { saveProject: vi.fn(), activeDocumentTabId: 'tab-1' };
    render(<AutosaveProtectionIndicator />);

    act(() => { reportAutosaveOutcome('tab-1', 'quota'); });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: /out of storage in 1 tab/ })).not.toBeNull();

    act(() => { reportAutosaveOutcome('tab-1', 'saved'); });
    act(() => { reportAutosaveOutcome('tab-2', 'quota'); });
    expect(screen.getByRole('status', { name: /out of storage in 1 tab/ })).not.toBeNull();
  });

  it('pluralizes affected tabs and disappears when protection returns', () => {
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-2', 'quota');
    render(<AutosaveProtectionIndicator />);

    expect(screen.getByRole('status', { name: 'Crash recovery is out of storage in 2 tabs — free space or save the project to keep your work' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Crash recovery is out of storage in 2 tabs — free space or save the project to keep your work' })).not.toBeNull();

    act(() => {
      reportAutosaveOutcome('tab-1', 'saved');
      reportAutosaveOutcome('tab-2', 'saved');
    });

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('routes the CanvasView autosave rescue toast action straight to projectSaveFeedback.save() instead of IndexedDB Library save', () => {
    const canvasView = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const start = canvasView.indexOf('autosaveSaveProjectActionRef.current = (tabId?: string) => {');
    const end = canvasView.indexOf('const deferredRecoveryCleanupRef = useRef', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const body = canvasView.slice(start, end);
    expect(body).toContain('await projectSaveFeedback.save();');
    expect(body).toContain('void projectSaveFeedback.save();');
    expect(body).not.toContain('saveCurrentDocumentRef');
  });

  it('switches rescue action dynamically as worst severity escalates to quota and de-escalates back to failed', () => {
    reportAutosaveOutcome('tab-1', 'failed');
    render(<AutosaveProtectionIndicator />);

    fireEvent.click(screen.getByRole('button'));
    expect(canvasActionsMock.value?.saveProject).toHaveBeenCalledTimes(1);
    expect(openProjectsForStorageMock).not.toHaveBeenCalled();

    // A second tab hitting quota escalates the status-bar pill to storage management.
    act(() => {
      reportAutosaveOutcome('tab-2', 'quota');
    });
    const quotaButton = screen.getByRole('button');
    expect(quotaButton.getAttribute('data-autosave-protection')).toBe('quota');
    fireEvent.click(quotaButton);
    expect(openProjectsForStorageMock).toHaveBeenCalledTimes(1);
    expect(canvasActionsMock.value?.saveProject).toHaveBeenCalledTimes(1);

    // Once the quota tab recovers, the pill falls back to tab-1's failed state and file save rescue.
    act(() => {
      reportAutosaveOutcome('tab-2', 'saved');
    });
    const failedButton = screen.getByRole('button');
    expect(failedButton.getAttribute('data-autosave-protection')).toBe('failed');
    fireEvent.click(failedButton);
    expect(canvasActionsMock.value?.saveProject).toHaveBeenCalledTimes(2);

    // Forgetting tab-1 (e.g. closing or saving it clean) hides the pill completely.
    act(() => {
      forgetAutosaveTab('tab-1');
    });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('does not throw if clicked before CanvasActions are mounted', () => {
    canvasActionsMock.value = null;
    reportAutosaveOutcome('tab-1', 'unavailable');
    render(<AutosaveProtectionIndicator />);

    expect(() => {
      fireEvent.click(screen.getByRole('button'));
    }).not.toThrow();
    expect(openProjectsForStorageMock).not.toHaveBeenCalled();
  });
});
