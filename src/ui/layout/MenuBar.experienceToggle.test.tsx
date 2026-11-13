// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
import { EXPERIENCE_MODE_PARITY_NOTE, experienceModeOption, experienceModeToggleMeta } from '@/lib/shell/experienceMode';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

// jsdom's `import.meta.url` is not a file URL, so the source is resolved from
// the repo root the way MenuBar.menuTreePin.test.tsx resolves its pin.
const MENU_BAR_SOURCE = readFileSync(resolve(process.cwd(), 'src/ui/layout/MenuBar.tsx'), 'utf8');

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
      EXPERIENCE_MODE_PARITY_NOTE,
    ]);
  });

  it('answers "will I lose anything?" at the switch, from the shared constant', () => {
    // The sentence that answers it shipped only inside Preferences, as an
    // inline literal, so the toggle - the only in-editor route between the two
    // workspaces - could not reuse it. The assertion reads the exported
    // constant, so inlining the sentence back into the span is a failure.
    render(<MenuBar />);

    const meta = experienceModeToggleMeta('essentials');
    const toggle = screen.getByRole('button', { name: meta.ariaLabel });
    const lines = Array.from(toggle.nextElementSibling?.firstElementChild?.children ?? []);
    const parity = lines[3];

    expect(lines).toHaveLength(4);
    expect(parity?.textContent).toBe(EXPERIENCE_MODE_PARITY_NOTE);
    expect(parity?.textContent).not.toBe(experienceModeOption('pro').description);
    // The rendered tree cannot tell a constant from a copy of its text, so the
    // source is read too: a second copy of the sentence is exactly the drift
    // that kept it out of the toggle in the first place.
    expect(MENU_BAR_SOURCE).toContain('EXPERIENCE_MODE_PARITY_NOTE');
    expect(MENU_BAR_SOURCE).not.toContain(EXPERIENCE_MODE_PARITY_NOTE);
  });
});

// UX11 B2: the top bar used to end in a "name @ zoom" chip. The document tab
// holds the name, the view bar the zoom, the window title both name and dirty
// marker, and the status bar the save state, so the chip said nothing of its
// own and is gone -- visibly and as its sr-only sentence.
describe('MenuBar top bar', () => {
  it('does not repeat the document name, zoom or save state', () => {
    useEditorStore.setState({ hubOpen: false });
    const { container } = render(<MenuBar />);
    const header = container.querySelector('header');

    expect(header).not.toBeNull();
    expect(header?.textContent).not.toContain('No document');
    expect(header?.textContent).not.toMatch(/ @ \d+%/u);
    expect(screen.queryByText(/^No document open\. Create, open, paste/u)).toBeNull();
    expect(screen.queryByText(/^Document .*, zoom \d+%$/u)).toBeNull();
  });

  it('does not repeat an open document\'s name or zoom either', () => {
    useEditorStore.setState({
      dirty: true,
      document: createBlankDocument(20, 10, 'Poster', 72),
      hubOpen: false,
      viewport: { panX: 0, panY: 0, zoom: 0.62 },
    });
    const { container } = render(<MenuBar />);
    const header = container.querySelector('header');

    expect(header?.textContent).not.toContain('Poster');
    expect(header?.textContent).not.toContain('62%');
    useEditorStore.setState({ dirty: false, document: null });
  });
});
