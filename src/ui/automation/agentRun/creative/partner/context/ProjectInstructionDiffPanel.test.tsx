// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MAX_PROJECT_BRIEF_LINES } from '@/lib/library/libraryDb';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import { ProjectInstructionDiffPanel } from './ProjectInstructionDiffPanel';
import { CONTEXT_COPY as COPY } from './contextCopy';

afterEach(() => cleanup());
const brief = (avoid: readonly string[]): LibraryProjectBriefV1 =>
  ({ objective: 'Natural light', keep: ['Texture'], avoid: [...avoid], successChecks: [], updatedAt: 1 });
const lines = (label: string) => [...(screen.getByRole('list', { name: label }).querySelectorAll('li'))].map(item => item.textContent);

it('shows the exact current and resulting brief lines without saving anything', () => {
  const save = vi.fn();
  render(<ProjectInstructionDiffPanel text=" No orange skin " list="avoid" brief={brief(['No blown highlights'])}
    pending={false} status={null} onListChange={vi.fn()} onSave={save} onCancel={vi.fn()} />);
  expect(lines(COPY.instructionBefore)).toEqual(['No blown highlights']);
  expect(lines(COPY.instructionAfter)).toEqual(['No blown highlights', `No orange skin · ${COPY.instructionAdded}`]);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.instructionSave }));
  expect(save).toHaveBeenCalledOnce();
});

it('refuses a duplicate line and reports the exact reason a save was refused', () => {
  const { rerender } = render(<ProjectInstructionDiffPanel text="No orange skin" list="avoid" brief={brief(['No orange skin'])}
    pending={false} status={null} onListChange={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />);
  expect(lines(COPY.instructionAfter)).toEqual(['No orange skin']);
  expect((screen.getByRole('button', { name: COPY.instructionSave }) as HTMLButtonElement).disabled).toBe(true);
  rerender(<ProjectInstructionDiffPanel text="No orange skin" list="avoid"
    brief={brief(Array.from({ length: MAX_PROJECT_BRIEF_LINES }, (_value, index) => `Line ${index}`))}
    pending={false} status="full" onListChange={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />);
  expect(screen.getByRole('status').textContent).toBe(COPY.instructionFull);
});

it('switches the proposed list and blocks every control while a save is in flight', () => {
  const listChange = vi.fn();
  render(<ProjectInstructionDiffPanel text="No orange skin" list="avoid" brief={brief([])}
    pending={false} status={null} onListChange={listChange} onSave={vi.fn()} onCancel={vi.fn()} />);
  fireEvent.click(screen.getByRole('radio', { name: COPY.instructionKeep }));
  expect(listChange).toHaveBeenCalledExactlyOnceWith('keep');
  cleanup();
  render(<ProjectInstructionDiffPanel text="No orange skin" list="avoid" brief={brief([])}
    pending status={null} onListChange={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />);
  for (const name of [COPY.instructionSave, COPY.cancel]) {
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  }
  expect((screen.getByRole('radio', { name: COPY.instructionKeep }) as HTMLInputElement).disabled).toBe(true);
});
