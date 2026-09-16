// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { TooltipProvider } from '@/ui/primitives';

import { ContextualActionBar, CONTEXTUAL_ACTION_BAR_PORTAL_ID } from './ContextualActionBar';
import { ContextualActionBarMount } from './ContextualActionBarMount';

/**
 * The strip's mount used to be four pieces of `MenuBar.tsx`: two `useState`, a
 * mount-time `getElementById`, and a `createPortal` guarded by the portal and
 * the visibility decision together. Moving it here is only safe if all four
 * keep their exact behaviour, so this pins them: the portal host is read once
 * at mount and never re-read, both halves of the guard still produce nothing,
 * collapsing still writes through to the same storage key, and what lands in
 * the host is what rendering `ContextualActionBar` directly produces.
 */
const COLLAPSED_STORAGE_KEY = 'gimpshop:contextualActionBarCollapsed';

/** Collapsing moves focus, which opens the Radix tooltip, which measures. */
class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID)?.remove();
});

function command(): PaletteCommand {
  return { enabled: true, group: 'Edit', id: 'editor.edit.undo', run: vi.fn(), title: 'Undo' };
}

const SUGGESTION: ContextualCommandSuggestion = {
  command: command(),
  label: 'Undo the last step',
  rationale: 'You just painted a stroke.',
};

function portalHost(): HTMLElement {
  const host = document.createElement('div');
  host.id = CONTEXTUAL_ACTION_BAR_PORTAL_ID;
  document.body.append(host);

  return host;
}

function mountTree(visible: boolean, commandCount = 12) {
  return (
    <TooltipProvider>
      <ContextualActionBarMount
        commandCount={commandCount}
        onMoreActions={vi.fn()}
        onRun={vi.fn()}
        suggestions={[SUGGESTION]}
        visible={visible}
      />
    </TooltipProvider>
  );
}

function renderMount(visible: boolean) {
  return render(mountTree(visible));
}

function hostLookups(calls: readonly (readonly unknown[])[]): number {
  return calls.filter(([id]) => id === CONTEXTUAL_ACTION_BAR_PORTAL_ID).length;
}

describe('contextual action bar mount', () => {
  it('portals the strip into the host when it is present and the strip is visible', () => {
    const host = portalHost();
    const { container } = renderMount(true);

    expect(host.querySelector('[data-contextual-action-bar="true"]')).not.toBeNull();
    // Nothing is rendered in place: the strip belongs to the canvas, not to the caller's subtree.
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing when the host is present but the strip is not visible', () => {
    const host = portalHost();
    renderMount(false);

    expect(host.innerHTML).toBe('');
  });

  it('renders nothing when the strip is visible but the host is missing', () => {
    renderMount(true);

    expect(document.querySelector('[data-contextual-action-bar="true"]')).toBeNull();
  });

  it('renders nothing when the host is missing and the strip is not visible', () => {
    renderMount(false);

    expect(document.querySelector('[data-contextual-action-bar="true"]')).toBeNull();
    expect(document.querySelector('[data-contextual-action-bar-collapsed="true"]')).toBeNull();
  });

  it('reads the host once at mount, so a host added later is not adopted', () => {
    renderMount(true);
    const host = portalHost();

    expect(host.innerHTML).toBe('');
  });

  it('looks the host up exactly once, however often the caller re-renders', () => {
    portalHost();
    const lookup = vi.spyOn(document, 'getElementById');

    try {
      const { rerender } = render(mountTree(true));

      expect(hostLookups(lookup.mock.calls)).toBe(1);

      // The command count changes on every catalog rebuild. An effect without
      // its empty dependency array would re-read the host on each one.
      rerender(mountTree(true, 13));
      rerender(mountTree(false, 13));

      expect(hostLookups(lookup.mock.calls)).toBe(1);
    } finally {
      lookup.mockRestore();
    }
  });

  it('puts exactly what ContextualActionBar renders into the host', () => {
    const host = portalHost();
    renderMount(true);
    const mounted = host.innerHTML;

    cleanup();
    host.remove();

    const { container } = render(
      <TooltipProvider>
        <ContextualActionBar
          collapsed={false}
          commandCount={12}
          onCollapsedChange={vi.fn()}
          onMoreActions={vi.fn()}
          onRun={vi.fn()}
          suggestions={[SUGGESTION]}
        />
      </TooltipProvider>,
    );

    expect(mounted).toBe(container.innerHTML);
  });

  it('opens expanded on a fresh profile and writes the collapse through to storage', () => {
    portalHost();
    renderMount(true);

    expect(document.querySelector('[data-contextual-action-bar="true"]')).not.toBeNull();

    // A bare click, not a pointer gesture: hovering opens the Radix tooltip,
    // which measures with a ResizeObserver jsdom does not provide.
    fireEvent.click(screen.getByRole('button', { name: 'Hide contextual actions' }));

    expect(localStorage.getItem(COLLAPSED_STORAGE_KEY)).toBe('true');
    expect(document.querySelector('[data-contextual-action-bar-collapsed="true"]')).not.toBeNull();
  });

  it('opens collapsed once the person has hidden it', () => {
    localStorage.setItem(COLLAPSED_STORAGE_KEY, 'true');
    const host = portalHost();
    renderMount(true);

    expect(host.querySelector('[data-contextual-action-bar-collapsed="true"]')).not.toBeNull();
    expect(host.querySelector('[data-contextual-action-bar="true"]')).toBeNull();
  });
});
