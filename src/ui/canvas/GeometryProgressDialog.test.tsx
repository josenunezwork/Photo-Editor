// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeometryProgressDialog } from './GeometryProgressDialog';
import { geometryEditProgressMessage, geometryEditProgressTitle } from './geometryEditCopy';
import { cancelBusyWorkLabel } from './busyOverlayCopy';

const label = geometryEditProgressMessage({ kind: 'flip-horizontal' }, 65);

afterEach(() => { cleanup(); document.body.replaceChildren(); });

describe('geometry progress outside isolated editor chrome', () => {
  it('portals Cancel out of the inert editor and gives mouse and keyboard the same abort action', () => {
    const cancel = vi.fn();
    const chrome = document.createElement('div'); chrome.setAttribute('inert', ''); document.body.append(chrome);
    const { unmount } = render(<GeometryProgressDialog work={{ label, cancel }} />, { container: chrome });
    const dialog = screen.getByRole('dialog', { name: geometryEditProgressTitle });
    expect(dialog.closest('[inert]')).toBeNull();
    const button = screen.getByRole('button', { name: cancelBusyWorkLabel(label) });
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(cancel).toHaveBeenCalledTimes(2);
    unmount(); chrome.remove();
  });

  const frame = () => act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  const workspace = () => {
    const section = document.createElement('section'); section.id = 'canvas-workspace'; section.tabIndex = -1;
    document.body.append(section); return section;
  };

  it('keeps focus in the dialog when Cancel goes away, then returns it to the canvas', async () => {
    const canvas = workspace();
    const cancel = vi.fn();
    const { rerender, unmount } = render(<GeometryProgressDialog work={{ label, cancel }} />);
    const button = screen.getByRole('button', { name: cancelBusyWorkLabel(label) });
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(cancel).toHaveBeenCalledTimes(1);
    rerender(<GeometryProgressDialog work={{ label: 'Restoring…', cancel: null }} />);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: geometryEditProgressTitle }));
    unmount();
    await frame();
    expect(document.activeElement).toBe(canvas);
    canvas.remove();
  });

  it('first render without Cancel focuses the dialog', () => {
    const { unmount } = render(<GeometryProgressDialog work={{ label, cancel: null }} />);
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: geometryEditProgressTitle }));
    unmount();
  });

  it('does not take focus that already moved somewhere real, nor into an inert canvas', async () => {
    const canvas = workspace();
    const elsewhere = document.createElement('button'); document.body.append(elsewhere);
    const first = render(<GeometryProgressDialog work={{ label, cancel: vi.fn() }} />);
    elsewhere.focus();
    first.unmount();
    await frame();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.blur();
    const shell = document.createElement('div'); shell.setAttribute('inert', ''); shell.append(canvas); document.body.append(shell);
    const second = render(<GeometryProgressDialog work={{ label, cancel: vi.fn() }} />);
    second.unmount();
    await frame();
    expect(document.activeElement).toBe(document.body);
    shell.remove(); elsewhere.remove();
  });
});
