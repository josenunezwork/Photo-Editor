// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';

import { ForgetDialog, type ForgetDialogProps } from './ForgetDialog';

afterEach(cleanup);

const props = (over: Partial<ForgetDialogProps> = {}): ForgetDialogProps => ({
  choice: 'keep-size', drafts: 3, kept: 2, exportedNames: ['mug-014.jpg'], progress: null,
  onPutBack: vi.fn(), onForgetOnly: vi.fn(), onCancel: vi.fn(), ...over,
});

function pressEscape() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
}

describe('ForgetDialog', () => {
  it('shows the choice, what it changed and the exported file, with focus on Cancel', async () => {
    render(<ForgetDialog {...props()} />);
    const dialog = screen.getByRole('alertdialog');
    expect(screen.getByText('Forget “small photos keep their own size”?')).toBeTruthy();
    expect(dialog.textContent).toContain('It changed 5 photos.');
    expect(dialog.textContent).toContain('3 are drafts. They go back to “need you”.');
    expect(dialog.textContent).toContain('2 are kept. They go back to how they were, as Undo does.');
    expect(dialog.textContent).toContain('1 of those was exported: mug-014.jpg. That file is not touched.');
    expect(screen.getByRole('button', { name: 'Forget and Put Back 5' }).className).toBe(CONFIRM_DANGER_BUTTON_CLASS);
    expect(screen.getByRole('button', { name: 'Forget Only' }).className).toBe(`${CONFIRM_CANCEL_BUTTON_CLASS} mr-auto`);
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toBe(CONFIRM_CANCEL_BUTTON_CLASS);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })));
  });

  it('marks the header with a danger tile', () => {
    render(<ForgetDialog {...props()} />);
    expect(screen.getByRole('alertdialog').querySelector('[data-dialog-icon-tile="danger"]')).not.toBeNull();
  });

  it('leaves out lines whose count is 0, and the exported line when nothing is kept', () => {
    render(<ForgetDialog {...props({ drafts: 0, kept: 1, exportedNames: [] })} />);
    const text = screen.getByRole('alertdialog').textContent ?? '';
    expect(text).toContain('It changed 1 photo.');
    expect(text).toContain('1 is kept. It goes back to how it was, as Undo does.');
    expect(text).not.toMatch(/draft|exported/);
    cleanup();
    render(<ForgetDialog {...props({ kept: 0, drafts: 1, exportedNames: ['a.jpg'] })} />);
    expect(screen.getByRole('alertdialog').textContent).not.toMatch(/kept|exported/);
  });

  it('orders the footer as the house does: Forget Only far left, Cancel, then the red button right-most', async () => {
    render(<ForgetDialog {...props()} />);
    const footer = screen.getByRole('button', { name: 'Cancel' }).parentElement!;
    expect([...footer.children].map(child => child.textContent)).toEqual(['Forget Only', 'Cancel', 'Forget and Put Back 5']);
    expect(footer.children[0]!.className).toContain('mr-auto');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })));
  });

  it('calls each button once', () => {
    const p = props();
    render(<ForgetDialog {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Forget and Put Back 5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forget Only' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect([p.onPutBack, p.onForgetOnly, p.onCancel].map(fn => (fn as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('Escape is Cancel while idle', () => {
    const p = props();
    render(<ForgetDialog {...p} />);
    pressEscape();
    expect(p.onCancel).toHaveBeenCalledOnce();
    expect(p.onPutBack).not.toHaveBeenCalled();
  });

  it('while working shows progress, and no button nor Escape does anything', () => {
    const p = props({ progress: { done: 3, total: 5 } });
    render(<ForgetDialog {...p} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Putting back 3 of 5…');
    // The progress line is the body's, so the footer holds the same three buttons in the same places as when idle.
    const footer = screen.getByRole('button', { name: 'Cancel' }).parentElement!;
    expect(footer.contains(status)).toBe(false);
    expect([...footer.children].map(child => child.tagName)).toEqual(['BUTTON', 'BUTTON', 'BUTTON']);
    expect(screen.getByRole('alertdialog').contains(status)).toBe(true);
    expect(status.parentElement!.querySelector('[data-busy-mark="known"]')).not.toBeNull();
    const buttons = ['Forget and Put Back 5', 'Forget Only', 'Cancel'].map(name => screen.getByRole('button', { name }));
    for (const button of buttons) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button);
    }
    pressEscape();
    expect([p.onPutBack, p.onForgetOnly, p.onCancel].map(fn => (fn as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([0, 0, 0]);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
});
