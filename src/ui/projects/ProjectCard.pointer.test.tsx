// @vitest-environment jsdom
/** Right-click opens the card menu at the pointer; the ⋯ button and the keyboard key keep the button anchor. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ showToast: vi.fn() }),
}));
vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

import type { LibraryProject } from '@/lib/library/types';
import { ProjectCard } from './ProjectCard';

const project: LibraryProject = { id: 'a', name: 'Spring', createdAt: 10, updatedAt: 10, documents: [] };
afterEach(() => cleanup());
// jsdom has no layout: give the collision boundary a real viewport so floating-ui does not clamp the menu.
for (const [key, value] of [['clientWidth', 1280], ['clientHeight', 720]] as const) {
  Object.defineProperty(document.documentElement, key, { configurable: true, value });
}

function renderCard() {
  render(<ProjectCard onDuplicate={() => false} onOpen={vi.fn()} project={project} />);
  const button = screen.getByRole('button', { name: 'Project actions for Spring' });
  // The ⋯ button sits in the top-right corner of a wide card.
  button.getBoundingClientRect = () => ({ left: 600, right: 628, top: 6, bottom: 34, width: 28, height: 28, x: 600, y: 6, toJSON: () => ({}) });
  return button;
}
const card = () => document.querySelector('[data-project-card="a"]') as HTMLElement;
const menu = () => document.querySelector('[data-project-card-menu-anchor]') as HTMLElement;
const items = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('card menu anchor', () => {
  it('right-click places the menu at the pointer', async () => {
    renderCard();
    fireEvent.contextMenu(card(), { button: 2, clientX: 120, clientY: 90 });
    await screen.findByRole('menu');
    expect(menu().getAttribute('data-project-card-menu-anchor')).toBe('pointer');
    // The zero-size anchor sits at the pointer, not at the ⋯ button; the menu aligns to it.
    const anchor = document.querySelector('[data-project-card-menu-pointer-anchor="a"]') as HTMLElement;
    expect(anchor.style.left).toBe('120px');
    expect(anchor.style.top).toBe('90px');
    const wrapper = menu().closest('[data-radix-popper-content-wrapper]') as HTMLElement;
    // jsdom measures the span at 0,0; the ⋯ button is stubbed at left 600, so a menu on the span never sits there.
    expect(wrapper.style.transform).not.toContain('600px');
  });

  it('the ⋯ click and the keyboard key keep the button anchor, with the same items', async () => {
    const button = renderCard();
    const user = userEvent.setup();
    fireEvent.contextMenu(card(), { button: 2, clientX: 120, clientY: 90 });
    await screen.findByRole('menu');
    const viaPointer = items();
    await user.keyboard('{Escape}');
    await user.click(button);
    await screen.findByRole('menu');
    expect(menu().getAttribute('data-project-card-menu-anchor')).toBe('button');
    expect(document.querySelector('[data-project-card-menu-pointer-anchor]')).toBeNull();
    expect(items()).toEqual(viaPointer);
    await user.keyboard('{Escape}');
    fireEvent.contextMenu(card(), { button: 0, clientX: 300, clientY: 40 });
    await screen.findByRole('menu');
    expect(menu().getAttribute('data-project-card-menu-anchor')).toBe('button');
  });
});
