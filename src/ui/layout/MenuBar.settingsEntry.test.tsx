// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';


// Radix popper surfaces (the real Dialog primitive's close-button tooltip)
// measure themselves with ResizeObserver, which jsdom lacks — same stub as
// AppShell.test.tsx.
vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

type TestDropdownItem = {
  children?: TestDropdownItem[];
  disabled?: boolean;
  label: string;
  onSelect?: () => unknown;
};

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | {
    previewSelectionOverlay: (selection: unknown) => void;
    saveProject: (fileName?: string) => Promise<boolean>;
  },
}));

function TestDropdown({ items, trigger }: { items: TestDropdownItem[]; trigger: React.ReactNode }) {
  const renderItems = (entries: TestDropdownItem[]): React.ReactNode => entries.map((item, index) => (
    item.label === '-' ? null : (
      <div key={`${item.label}-${index}`}>
        <button
          disabled={item.disabled}
          onClick={() => item.onSelect?.()}
          type="button"
        >
          {item.label}
        </button>
        {item.children ? renderItems(item.children) : null}
      </div>
    )
  ));

  return <div>{trigger}{renderItems(items)}</div>;
}

vi.mock('@/ui/primitives/Dropdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dropdown')>()),
  Dropdown: TestDropdown,
}));
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
const platformHostMock = vi.hoisted(() => ({ desktop: true }));

vi.mock('@/lib/platform/host/platformHost', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/host/platformHost')>();
  return {
    ...actual,
    getPlatformHost: () => ({ ...actual.getPlatformHost(), keys: platformHostMock.desktop ? {} : null, accounts: null }),
  };
});
vi.mock('@/ui/dialogs/accounts/DesktopAccountsDialog', () => ({
  default: ({ onOpenChange, onOpenPreferences }: { onOpenChange: (open: boolean) => void; onOpenPreferences?: () => void }) => (
    <div data-testid="accounts-dialog">
      {onOpenPreferences ? <button onClick={onOpenPreferences} type="button">Preferences…</button> : null}
      <button onClick={() => onOpenChange(false)} type="button">close accounts</button>
    </div>
  ),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => canvasActionsMock.current }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));
// Outside the group: ExportDialog keeps its own IMP13 boundary.
vi.mock('@/ui/dialogs/ExportDialog', () => ({ ExportDialog: () => null }));
// Group sentinel (see the header comment).
vi.mock('@/ui/dialogs/TextLayerDialog', () => ({
  TextLayerDialog: () => <div data-testid="menu-dialog-group-sentinel" />,
}));

import { MenuBar } from './MenuBar';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { OPEN_SETTINGS_EVENT } from '@/ui/dialogs/accounts/settingsEntry';
import { TooltipProvider } from '@/ui/primitives';

// Fresh launch on desktop: the lazy dialog group is not mounted until something asks for it, and Settings… (or Cmd+,)
// must be one of those asks. A Settings… request must also never linger to hijack a later Edit › Preferences….

afterEach(() => {
  cleanup();
  canvasActionsMock.current = null;
  platformHostMock.desktop = true;
  vi.clearAllMocks();
  useEditorStore.setState({ document: null, hubOpen: true });
});

function freshMenuBar() {
  useEditorStore.setState({ document: createBlankDocument(16, 8, 'Settings entry'), hubOpen: false });
  render(<TooltipProvider><MenuBar /></TooltipProvider>);
  return userEvent.setup();
}

const settings = () => act(() => { window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT)); });
const cmdComma = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true })); });
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 30)));

async function closeAccounts(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText('close accounts'));
  await waitFor(() => expect(screen.queryByTestId('accounts-dialog')).toBeNull());
}

async function preferencesShowsAlone(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Preferences…' }));
  expect(await screen.findByRole('dialog', { name: 'Preferences' })).toBeTruthy();
  await settle();
  expect(screen.queryByTestId('accounts-dialog')).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Preferences' })).toBeTruthy();
}

describe('MenuBar Settings… on a fresh launch', () => {
  it('Settings… shows Accounts, and a later Edit › Preferences… shows Preferences', async () => {
    const user = freshMenuBar();
    expect(screen.queryByRole('dialog')).toBeNull();
    await settings();
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Preferences' })).toBeNull();
    await closeAccounts(user);
    await preferencesShowsAlone(user);
  });

  it('Cmd+, shows Accounts, and a later Edit › Preferences… shows Preferences', async () => {
    const user = freshMenuBar();
    await cmdComma();
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    await closeAccounts(user);
    await preferencesShowsAlone(user);
  });

  it('Settings… twice opens Accounts each time, and Preferences… stays Preferences', async () => {
    const user = freshMenuBar();
    await settings();
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    await closeAccounts(user);
    await settings();
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    await closeAccounts(user);
    await preferencesShowsAlone(user);
  });

  it('Settings… over About shows Accounts', async () => {
    const user = freshMenuBar();
    await user.click(screen.getByRole('button', { name: /^About GIMPshop/ }));
    expect(await screen.findByRole('dialog', { name: 'About GIMPshop' })).toBeTruthy();
    await settings();
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
  });

  it('clicking Preferences… inside Desktop Accounts switches cleanly to Preferences', async () => {
    const user = freshMenuBar();
    await cmdComma();
    const accounts = await screen.findByTestId('accounts-dialog');
    const jump = accounts.querySelector('button');
    expect(jump?.textContent).toBe('Preferences…');
    await user.click(jump!);
    expect(await screen.findByRole('dialog', { name: 'Preferences' })).toBeTruthy();
    expect(screen.queryByTestId('accounts-dialog')).toBeNull();
  });

  it('Cmd+, opens Preferences directly on web hosts in both the editor and the Hub', async () => {
    platformHostMock.desktop = false;
    freshMenuBar();
    await cmdComma();
    expect(await screen.findByRole('dialog', { name: 'Preferences' })).toBeTruthy();
    expect(screen.queryByTestId('accounts-dialog')).toBeNull();

    cleanup();
    useEditorStore.setState({ document: null, hubOpen: true });
    render(<TooltipProvider><MenuBar /></TooltipProvider>);
    await cmdComma();
    expect(await screen.findByRole('dialog', { name: 'Preferences' })).toBeTruthy();
  });
});
