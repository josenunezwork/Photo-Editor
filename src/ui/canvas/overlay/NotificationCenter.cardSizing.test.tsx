// @vitest-environment jsdom
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import { NotificationCenter } from './NotificationCenter';

/**
 * A toast is as wide as its sentence, not as wide as the column.
 *
 * The stack is a fixed `w-[min(560px,calc(100%-24px))]` flex column. A flex
 * column stretches its children across its own width unless the cross axis
 * says otherwise, so a 29-character confirmation shipped as a 556x45 slab laid
 * across the optical centre of the first picture a user opens.
 *
 * jsdom runs no layout, so the rendered width cannot be measured here — the
 * mechanism that produces it can. Every flex ancestor between a card and the
 * stack has to carry `items-center`; the live region alone is not enough,
 * because it is itself a stretched child of the stack.
 */
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function toast(id: number, message: string, tone: EditorNotification['tone'] = 'info'): EditorNotification {
  return { ...operationNotificationPolicy(null, 'info'), createdAt: id, id, message, tone };
}

const SHORT = 'Opened layered sample project.';
const LONG = 'Export for Web finished writing every selected size into the folder you chose a moment ago.';

function stackOf(active: readonly EditorNotification[]) {
  render(
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1}>
        <NotificationCenter active={active} history={active} onClearHistory={vi.fn()} onDismiss={vi.fn()} />
      </div>
    </TooltipProvider>,
  );

  const stack = document.querySelector('[data-canvas-toast-stack="true"]');
  expect(stack).not.toBeNull();

  return stack as HTMLElement;
}

describe('canvas toast card sizing', () => {
  it('centres every card on the cross axis instead of stretching it to the column', () => {
    const stack = stackOf([toast(1, SHORT), toast(2, LONG)]);

    expect(stack.className).toContain('items-center');

    for (const message of [SHORT, LONG]) {
      const card = screen.getByText(message).closest('div.pointer-events-auto');
      expect(card).not.toBeNull();
      expect(card!.className).not.toContain('w-full');

      // Walk the flex parents up to the stack: the live region and the stack.
      let ancestor = card!.parentElement;
      let checked = 0;
      while (ancestor && ancestor !== stack.parentElement) {
        expect(ancestor.className).toContain('items-center');
        checked += 1;
        ancestor = ancestor.parentElement;
      }
      expect(checked).toBe(2);
    }
  });

  it('centres the assertive region as well, so an error toast never widens alone', () => {
    stackOf([toast(1, SHORT, 'error')]);

    expect(screen.getByRole('alert').className).toContain('items-center');
  });
});
