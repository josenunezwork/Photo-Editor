// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

// The shipped Tooltip is a Radix portal that mounts only on hover, and
// MenuBar.test.tsx's stand-in drops `content` entirely. This one renders the
// content inline so the toggle's own lines can be read.
vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Tooltip: ({ children, content }: { children: React.ReactNode; content: React.ReactNode }) => (
    <>
      {children}
      <div data-tooltip-content="true">{content}</div>
    </>
  ),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));

import { MenuBar } from './MenuBar';
import { documentTopbarStatusMeta } from '@/lib/document/documentStats';
import { experienceModeOption, experienceModeToggleMeta } from '@/lib/shell/experienceMode';
import { useEditorStore } from '@/state/editorStore';

const initialHubOpen = useEditorStore.getState().hubOpen;

afterEach(() => {
  cleanup();
  useEditorStore.setState({ hubOpen: initialHubOpen });
});

describe('MenuBar workspace toggle', () => {
  it('says what the other workspace adds without changing its accessible name', () => {
    // D9-4 — a fresh install lands in Essentials and this toggle is the only
    // in-editor route to Pro, but its tooltip stated the action and never the
    // offer; the sentence that answers "what is Pro?" was shown only in
    // Preferences and in the toast AFTER the switch.
    render(<MenuBar />);

    const meta = experienceModeToggleMeta('essentials');
    const toggle = screen.getByRole('button', { name: meta.ariaLabel });
    const tooltip = toggle.nextElementSibling;

    expect(tooltip?.getAttribute('data-tooltip-content')).toBe('true');

    const lines = Array.from(tooltip?.firstElementChild?.children ?? []).map(
      (line) => line.textContent,
    );

    expect(lines).toEqual([
      meta.label,
      meta.tooltip,
      experienceModeOption('pro').description,
    ]);
  });
});

describe('MenuBar document status chip', () => {
  it('narrates through its sr-only text rather than a dead aria-label', () => {
    // E9-1 — an aria-label on a roleless div names nothing: a generic element
    // exposes no accessible name, so the attribute was pure weight beside the
    // sr-only sibling that actually narrates the chip.
    // The chip is editor framing, hidden while the Hub owns the window.
    useEditorStore.setState({ hubOpen: false });
    render(<MenuBar />);

    const status = documentTopbarStatusMeta(null, false, null, 1);
    const narration = screen.getByText(status.ariaLabel);

    expect(narration.className).toContain('sr-only');

    const chip = narration.parentElement;
    expect(chip?.textContent).toContain(status.label);
    expect(chip?.hasAttribute('aria-label')).toBe(false);
  });
});
