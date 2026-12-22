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

  it('says a failed save in plain ink: the glyph carries the danger colour, the alert sentence never does', () => {
    render(<UnattendedTick busy={false} failed folderName="Incoming" on={false} onChange={() => undefined} variant="band" />);
    const alert = screen.getByRole('alert');
    const classes = alert.className.split(/\s+/u);
    expect(classes).toContain('text-primary');
    expect(classes).not.toContain('text-danger');
    expect(alert.querySelector('[data-project-line-glyph="alert"]')?.getAttribute('class')).toContain('text-danger');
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
