// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOT_FOLDER_COPY } from '@/ui/projects/hotFolderCopy';
import { UNATTENDED_COPY } from './unattendedCopy';
import { UnattendedTick } from './UnattendedTick';

afterEach(cleanup);

const describedText = (element: HTMLElement): string =>
  (element.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ');

describe('UnattendedTick', () => {
  it('is unticked by default, with the exact label and promise', () => {
    render(<UnattendedTick busy={false} folderName="Incoming" on={false} onChange={() => undefined} variant="band" />);
    const box = screen.getByRole('checkbox', { name: 'Run the look by itself when photos arrive in “Incoming”. It makes drafts only.' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(describedText(box)).toBe('Nothing is kept, sent or paid for without you.');
  });

  it('stays unticked while the record is read and ignores a click', () => {
    const onChange = vi.fn();
    render(<UnattendedTick busy={false} folderName="Incoming" on={null} onChange={onChange} variant="popover" />);
    const box = screen.getByRole('checkbox') as HTMLInputElement;
    fireEvent.click(box);
    expect(onChange).not.toHaveBeenCalled();
    expect(box.checked).toBe(false);
  });

  it('toggles from the keyboard', async () => {
    const onChange = vi.fn();
    render(<UnattendedTick busy={false} folderName="Incoming" on={false} onChange={onChange} variant="band" />);
    screen.getByRole('checkbox').focus();
    await userEvent.keyboard(' ');
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('uses the schedule words and says when a change was not saved', () => {
    render(<UnattendedTick busy={false} failed folderName="" on onChange={() => undefined} variant="schedule" />);
    expect((screen.getByRole('checkbox', { name: UNATTENDED_COPY.scheduleTick }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe('That couldn’t be saved. Try again.');
  });

  it('says a failed save in plain ink: the glyph carries the danger colour, the alert sentence never does', () => {
    render(<UnattendedTick busy={false} failed folderName="Incoming" on={false} onChange={() => undefined} variant="band" />);
    const alert = screen.getByRole('alert');
    const classes = alert.className.split(/\s+/u);
    expect(classes).toContain('text-primary');
    expect(classes).not.toContain('text-danger');
    expect(alert.querySelector('[data-project-line-glyph="alert"]')?.getAttribute('class')).toContain('text-danger');
  });

  it('shows a ring after the label while a change is saved, without changing the name or the box', () => {
    const tick = (busy: boolean) => <UnattendedTick busy={busy} folderName="Incoming" on={false} onChange={() => undefined} variant="band" />;
    const { container, rerender } = render(tick(false));
    expect(container.querySelector('[data-busy-mark]')).toBeNull();
    rerender(tick(true));
    const box = screen.getByRole('checkbox', { name: UNATTENDED_COPY.folderTick('Incoming') });
    expect(box.getAttribute('aria-busy')).toBe('true');
    // The ring's seat is out of the flow (absolute, on a zero-size anchor), so the row keeps its size.
    const mark = container.querySelector('label [data-busy-mark]')!;
    expect(mark.parentElement!.className.split(/\s+/u)).toContain('absolute');
    expect(mark.closest('[data-unattended-saving]')!.className.split(/\s+/u)).toEqual(expect.arrayContaining(['h-0', 'w-0']));
  });

  it('keeps never-shown words out of its copy and the watch folder copy', () => {
    const banned = /\b(?:kind|rule|taught|learned|proof|proven|held|brief|delivery|step|tool|computed|generated|free|confidence|per ?cent|shelf|stale)\b|%/iu;
    const texts = (copy: Record<string, unknown>): string[] => Object.values(copy).map(value => {
      if (typeof value !== 'function') return String(value);
      const fn = value as (...args: unknown[]) => unknown;
      return fn.length === 0 ? String(fn()) : String(fn('Incoming', 'White square', 'Done'));
    });
    const all = [...texts(UNATTENDED_COPY), ...texts(HOT_FOLDER_COPY), UNATTENDED_COPY.waiting(3), UNATTENDED_COPY.waiting(1)];
    for (const reason of [undefined, 'gone', 'too-many', 'no-output-folder', 'ledger-damaged', 'failed'] as const) all.push(HOT_FOLDER_COPY.paused(reason, 'In', 'Done'));
    for (const text of all) {
      expect(text).not.toMatch(banned);
      expect(text.replace(/Spot check/gu, '')).not.toMatch(/\bcheck/iu);
    }
  });
});
