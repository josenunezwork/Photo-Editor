// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Dropdown, type DropdownItem } from './Dropdown';

/**
 * jsdom 26 does not implement `inert`, so without a shim `focus()` on an inert
 * trigger succeeds and the entire failure mode disappears from the test.
 *
 * The shim reproduces exactly one browser rule, the one this bug turns on: the
 * HTML focusing steps say that focusing a target which is not a focusable area
 * — an inert element is not — falls back to focusing the viewport, which is
 * what drops `document.activeElement` to `<body>`. So a focus call aimed into
 * an `[inert]` subtree blurs whatever was focused rather than doing nothing.
 * Everything else stays jsdom's own behaviour.
 */
const nativeFocus = HTMLElement.prototype.focus;
const nativeBlur = HTMLElement.prototype.blur;

beforeAll(() => {
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function inertAwareFocus(
    this: HTMLElement,
    options?: FocusOptions,
  ): void {
    if (this.closest('[inert]')) {
      const active = document.activeElement;
      if (active instanceof HTMLElement) nativeBlur.call(active);
      return;
    }

    nativeFocus.call(this, options);
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});

afterEach(cleanup);

/**
 * The shape of the real bug, reduced to its parts: a menu inside chrome that a
 * workspace marks `inert` when it opens, and a workspace that focuses its own
 * heading on mount. `managesFocusOnClose` stays a prop so one harness can render
 * both the fixed and the unfixed wiring.
 */
function InertingWorkspaceHarness({ managesFocusOnClose }: { managesFocusOnClose: boolean }) {
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const chromeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const chrome = chromeRef.current;
    if (!chrome) return;
    if (workspaceOpen) chrome.setAttribute('inert', '');
    else chrome.removeAttribute('inert');
  }, [workspaceOpen]);

  const items: DropdownItem[] = [
    { label: 'Project Hub', onSelect: () => undefined },
    {
      label: 'Creative Studio…',
      managesFocusOnClose,
      onSelect: () => setWorkspaceOpen(true),
    },
  ];

  return (
    <>
      <div ref={chromeRef}>
        <Dropdown items={items} trigger={<button type="button">Window</button>} />
      </div>
      {workspaceOpen ? (
        <Suspense fallback={null}>
          <LazyWorkspace />
        </Suspense>
      ) : null}
    </>
  );
}

/**
 * Studio is loaded through `React.lazy`, and that is load-bearing for this bug:
 * the menu content has already unmounted (so its focus trap is gone) by the time
 * the workspace mounts and focuses its title, which is why the *only* thing left
 * that can take the focus away is the deferred close-auto-focus restore.
 */
const LazyWorkspace = lazy(async () => ({ default: Workspace }));

/** Stands in for Creative Studio: focuses its stage title as soon as it mounts. */
function Workspace() {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <section>
      <h1 ref={titleRef} tabIndex={-1}>
        Brief
      </h1>
    </section>
  );
}

/** Radix defers close-auto-focus to a macrotask; drain it before asserting. */
async function settleCloseAutoFocus(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

async function openMenuAndSelect(
  user: ReturnType<typeof userEvent.setup>,
  itemLabel: string,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Window' }));
  await user.click(await screen.findByRole('menuitem', { name: itemLabel }));
  await settleCloseAutoFocus();
}

describe('Dropdown close-auto-focus', () => {
  it('restores focus to the trigger when an action that would transfer focus is refused', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const beforeSelect = vi.fn(() => false);
    render(<Dropdown beforeSelect={beforeSelect} items={[{ label: 'Edit…', managesFocusOnClose: true, onSelect }]}
      trigger={<button type="button">Window</button>} />);

    await openMenuAndSelect(user, 'Edit…');
    expect(beforeSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ label: 'Edit…' }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Window' }));
  });

  it('leaves focus on the surface an item opened instead of collapsing to <body>', async () => {
    const user = userEvent.setup();
    render(<InertingWorkspaceHarness managesFocusOnClose />);

    await openMenuAndSelect(user, 'Creative Studio…');

    const title = screen.getByRole('heading', { name: 'Brief' });
    expect(document.activeElement).toBe(title);
    expect(document.activeElement).not.toBe(document.body);
  });

  /**
   * Keeps the assertion above from going vacuous. Without the opt-in, Radix
   * restores focus to the trigger; that trigger now sits inside the chrome the
   * workspace just made `inert`, the restore falls through to the viewport, and
   * focus is stranded on `<body>` outside every surface. Pinning the unfixed
   * behaviour means a regression in the harness — a trigger that stayed
   * focusable, a shim that stopped working — cannot let the fix's test pass for
   * the wrong reason.
   */
  it('collapses focus to <body> without the opt-in, which is what the opt-in exists to prevent', async () => {
    const user = userEvent.setup();
    render(<InertingWorkspaceHarness managesFocusOnClose={false} />);

    await openMenuAndSelect(user, 'Creative Studio…');

    expect(screen.getByRole('heading', { name: 'Brief' })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('still restores focus to the trigger for ordinary items, which is the whole rest of the menu bar', async () => {
    const user = userEvent.setup();
    render(<InertingWorkspaceHarness managesFocusOnClose />);

    const trigger = screen.getByRole('button', { name: 'Window' });
    await openMenuAndSelect(user, 'Project Hub');

    expect(document.activeElement).toBe(trigger);
  });

  it('does not carry an armed suppression into a later, unrelated close', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    // No inerting here: the point is the flag's lifetime, so the trigger has to
    // stay focusable across all three closes.
    render(
      <Dropdown
        items={[
          { label: 'Creative Studio…', managesFocusOnClose: true, onSelect },
          { label: 'Project Hub', onSelect: () => undefined },
        ]}
        trigger={<button type="button">Window</button>}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Window' });

    await openMenuAndSelect(user, 'Creative Studio…');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(trigger);

    // Reopening must disarm the flag, so this dismissal restores as usual.
    await user.click(trigger);
    await user.keyboard('{Escape}');
    await settleCloseAutoFocus();

    expect(document.activeElement).toBe(trigger);
  });
});

it('does not take focus back when the pointer leaves a row of the menu while it fades out', async () => {
  // Radix keeps closed content mounted for as long as its exit animation runs.
  const style = window.getComputedStyle.bind(window);
  const animated = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const computed = style(element, pseudo);
    if (element.getAttribute('role') !== 'menu') return computed;
    const animationName = element.getAttribute('data-state') === 'closed' ? 'menu-out' : 'menu-in';
    return new Proxy(computed, { get: (target, key) => key === 'animationName' ? animationName : Reflect.get(target, key) as unknown });
  });
  try {
    render(<Dropdown items={[{ label: 'Rename…', managesFocusOnClose: true, onSelect: vi.fn() }]} trigger={<button type="button">More</button>} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More' }));
    const row = screen.getByRole('menuitem', { name: 'Rename…' });
    await user.click(row);
    const menu = row.closest('[role="menu"]')!;
    expect(menu.getAttribute('data-state')).toBe('closed');
    // React hears pointerleave as a pointerout that goes elsewhere.
    const left = createEvent.pointerOut(row, { relatedTarget: document.body });
    Object.defineProperty(left, 'pointerType', { value: 'mouse' });
    fireEvent(row, left);
    expect(document.activeElement).not.toBe(menu);
  } finally { animated.mockRestore(); }
});
