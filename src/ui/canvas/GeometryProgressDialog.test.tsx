// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GeometryProgressDialog } from './GeometryProgressDialog';
import { geometryEditProgressTitle } from './geometryEditCopy';
import { geometryEditProgressMessage, geometryEditRestoringMessage } from './geometryEditResultCopy';
import { busyWorkAnnouncement } from './busyOverlayCopy';

const label = geometryEditProgressMessage({ kind: 'flip-horizontal' }, 65);
const cancelName = 'Cancel Flip horizontal';
const initialDocument = useEditorStore.getState().document;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.replaceChildren();
  useEditorStore.setState({ document: initialDocument });
});

describe('geometry progress outside isolated editor chrome', () => {
  it('portals Cancel out of the inert editor and gives mouse and keyboard the same abort action', () => {
    const cancel = vi.fn();
    const chrome = document.createElement('div'); chrome.setAttribute('inert', ''); document.body.append(chrome);
    const { unmount } = render(<GeometryProgressDialog work={{ label, cancel }} />, { container: chrome });
    const dialog = screen.getByRole('dialog', { name: geometryEditProgressTitle });
    expect(dialog.closest('[inert]')).toBeNull();
    const button = screen.getByRole('button', { name: cancelName });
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
    const button = screen.getByRole('button', { name: cancelName });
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

  it('keeps the focused Cancel name still, and the bar never shrinks, as the work moves on', () => {
    const at = (percent: number) => ({ label: geometryEditProgressMessage({ kind: 'flip-horizontal' }, percent), cancel: vi.fn() });
    const fill = () => document.querySelector<HTMLElement>('[data-geometry-progress-fill]')?.style.transform;
    const { rerender, unmount } = render(<GeometryProgressDialog work={at(0)} />);
    const widths = [0, 1, 5, 60].map((percent) => {
      rerender(<GeometryProgressDialog work={at(percent)} />);
      expect(screen.getByRole('button').getAttribute('aria-label')).toBe(cancelName);
      return fill();
    });
    // What is left of the track: 4%, 4%, 5% and 60% filled.
    expect(widths).toEqual(['translateX(-96%)', 'translateX(-96%)', 'translateX(-95%)', 'translateX(-40%)']);
    unmount();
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

  it('renders a DialogIconTile header, document subtitle, light scrim, determinate progress row, and quiet Cancel footer', () => {
    useEditorStore.setState({ document: createDocument({ name: 'studio-vase-blue', width: 960, height: 720 }) });
    const cancel = vi.fn();
    const { unmount } = render(<GeometryProgressDialog work={{ label, cancel }} />);

    const overlay = document.querySelector('[data-geometry-progress="true"]');
    expect(overlay).not.toBeNull();
    expect(overlay?.className).toContain('bg-black/15');
    expect(overlay?.className).not.toMatch(/bg-black\/(2[05]|3\d|4\d|5\d|6\d|7\d|8\d|9\d)/);

    const dialog = screen.getByRole('dialog', { name: geometryEditProgressTitle });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: geometryEditProgressTitle })).toBeTruthy();
    expect(dialog.textContent).toContain('studio-vase-blue · 960 × 720');
    expect(dialog.textContent).toContain('Flip horizontal…');
    expect(dialog.textContent).toContain('65%');
    expect(dialog.textContent).toContain('Esc cancels');

    const status = screen.getByRole('status');
    expect(status.textContent).toBe(busyWorkAnnouncement(label));

    const progress = screen.getByRole('progressbar', { name: 'Flip horizontal' });
    expect(progress.getAttribute('aria-valuemin')).toBe('0');
    expect(progress.getAttribute('aria-valuemax')).toBe('100');
    expect(progress.getAttribute('aria-valuenow')).toBe('65');

    const button = screen.getByRole('button', { name: cancelName });
    expect(document.activeElement).toBe(button);
    expect(button.className).toContain('text-[13px]');
    expect(button.className).not.toContain('text-[11px]');
    unmount();
  });

  it('renders an indeterminate progress row without double ellipses or Cancel footer when restoring', () => {
    useEditorStore.setState({ document: null });
    const { rerender, unmount } = render(
      <GeometryProgressDialog work={{ label: geometryEditRestoringMessage, cancel: null }} />,
    );

    const progress = screen.getByRole('progressbar', { name: geometryEditRestoringMessage });
    expect(progress.getAttribute('aria-valuenow')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(busyWorkAnnouncement(geometryEditRestoringMessage));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('dialog', { name: geometryEditProgressTitle }).textContent).not.toContain('Esc cancels');

    rerender(<GeometryProgressDialog work={{ label: 'Restoring…', cancel: null }} />);
    const dialog = screen.getByRole('dialog', { name: geometryEditProgressTitle });
    expect(dialog.textContent).toContain('Restoring…');
    expect(dialog.textContent).not.toContain('Restoring……');
    unmount();
  });

  it('throttles rapid 1%-99% updates to start and 25%/50%/75% milestones while updating visible percentage and announcing Restoring immediately', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const emitted: string[] = [];
    const record = () => {
      const text = screen.getByRole('status').textContent ?? '';
      if (emitted.at(-1) !== text) emitted.push(text);
    };

    const workAt = (pct: number) => ({ label: geometryEditProgressMessage({ kind: 'flip-horizontal' }, pct), cancel: vi.fn() });
    const { rerender, unmount } = render(<GeometryProgressDialog work={workAt(1)} />);
    record();

    for (let pct = 2; pct <= 99; pct += 1) {
      vi.setSystemTime((pct - 1) * 20);
      rerender(<GeometryProgressDialog work={workAt(pct)} />);
      expect(screen.getByRole('dialog', { name: geometryEditProgressTitle }).textContent).toContain(`${pct}%`);
      record();
    }

    vi.setSystemTime(2_100);
    rerender(<GeometryProgressDialog work={{ label: geometryEditRestoringMessage, cancel: null }} />);
    record();

    expect(emitted).toEqual([
      busyWorkAnnouncement(geometryEditProgressMessage({ kind: 'flip-horizontal' }, 1)),
      busyWorkAnnouncement(geometryEditProgressMessage({ kind: 'flip-horizontal' }, 25)),
      busyWorkAnnouncement(geometryEditProgressMessage({ kind: 'flip-horizontal' }, 50)),
      busyWorkAnnouncement(geometryEditProgressMessage({ kind: 'flip-horizontal' }, 75)),
      busyWorkAnnouncement(geometryEditRestoringMessage),
    ]);
    unmount();
  });
});
