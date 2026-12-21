// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY } from './askCopy';
import { AskNextWords, type AskNextWordsProps } from './AskNextWords';
import { ASK_NEXT_WORDS_COPY } from './askNextWordsCopy';

const warmer = { operations: [{ kind: 'temperature', scope: { kind: 'whole-photo' } } as unknown as CreativeAssignmentOperationV1] };
const props = (over: Partial<AskNextWordsProps> = {}): AskNextWordsProps => ({
  turnId: 'session:1', graph: warmer, moment: 'kept', disabled: false, onSend: vi.fn(), onEdit: vi.fn(), ...over,
});
const animate = vi.fn();
const reducedMotion = (matches: boolean) => vi.stubGlobal('matchMedia', vi.fn(() => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() })));

beforeEach(() => {
  animate.mockReset();
  (HTMLElement.prototype as { animate?: unknown }).animate = animate;
  reducedMotion(false);
});
afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
});

describe('AskNextWords', () => {
  it('renders nothing while an unkept draft is on the photo', () => {
    const { container } = render(<AskNextWords {...props({ moment: 'draft', onSameOnOtherPhotos: vi.fn(), onExport: vi.fn() })} />);
    expect(container.childElementCount).toBe(0);
  });

  it('after Keep, shows Export… filled and Apply to Other Photos…, with no Next: and no edit chip beside Apply', () => {
    const onSend = vi.fn();
    const onSameOnOtherPhotos = vi.fn();
    const onExport = vi.fn();
    render(<AskNextWords {...props({ moment: 'kept', onSend, onSameOnOtherPhotos, onExport })} />);
    const group = screen.getByRole('group', { name: ASK_NEXT_WORDS_COPY.group });
    expect(group.textContent).not.toContain('Next:');
    expect(group.querySelectorAll('[data-ask-next-word]')).toHaveLength(0);
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map(button => button.textContent)).toEqual([
      ASK_NEXT_WORDS_COPY.exportPhoto,
      ASK_NEXT_WORDS_COPY.sameOnOtherPhotos,
    ]);
    const exportButton = screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto });
    expect(exportButton.className).toContain('bg-ask-action');
    expect(exportButton.className).toContain('h-6');
    expect(exportButton.className).toContain('rounded-full');
    expect(exportButton.className).toContain('text-[12px]');
    expect(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.sameOnOtherPhotos }).className).not.toContain('bg-ask-action');
    fireEvent.click(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.sameOnOtherPhotos }));
    expect(onSameOnOtherPhotos).toHaveBeenCalledTimes(1);
    fireEvent.click(exportButton);
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('after Keep without Apply, offers the one edit chip after Export…', () => {
    const onSend = vi.fn();
    render(<AskNextWords {...props({ moment: 'kept', onSend, onExport: vi.fn() })} />);
    const group = screen.getByRole('group', { name: ASK_NEXT_WORDS_COPY.group });
    expect([...group.querySelectorAll('button')].map(button => button.textContent)).toEqual([
      ASK_NEXT_WORDS_COPY.exportPhoto,
      ASK_NEXT_WORDS_COPY.contrast,
    ]);
    fireEvent.click(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.contrast }));
    expect(onSend).toHaveBeenCalledWith('Increase contrast');
  });

  it('keeps Export the quiet chip on a project photo (exportQuiet)', () => {
    render(<AskNextWords {...props({ moment: 'kept', onExport: vi.fn(), exportQuiet: true })} />);
    const exportButton = screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto });
    expect(exportButton.className).not.toContain('bg-ask-action');
    expect(exportButton.className).toContain('bg-button-fill');
  });

  it('hides Same on other photos… and Export… when their handlers are omitted, and filters edit chips by the stack', () => {
    render(<AskNextWords {...props({
      moment: 'kept',
      stack: { keptKinds: ['temperature'], discarded: ['Increase contrast'] },
      onExport: vi.fn(),
      exportsPng: true,
    })} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map(button => button.textContent)).toEqual([
      ASK_NEXT_WORDS_COPY.exportPng,
      ASK_NEXT_WORDS_COPY.vibrant,
    ]);
    expect(screen.queryByRole('button', { name: ASK_NEXT_WORDS_COPY.sameOnOtherPhotos })).toBeNull();
    expect(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPng }).getAttribute('data-ask-export-png')).toBe('true');
  });

  it('keeps Export focusable with aria-disabled when exportDisabled is set', () => {
    const onExport = vi.fn();
    render(<AskNextWords {...props({ moment: 'kept', graph: null, onExport, exportDisabled: true })} />);
    const exportButton = screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto }) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(false);
    expect(exportButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(exportButton);
    expect(onExport).not.toHaveBeenCalled();
  });

  it('dims edit chips with the box’s gate and points at its reason', () => {
    const onSend = vi.fn();
    render(<AskNextWords {...props({ onSend, disabled: true, describedBy: 'ask-stage' })} />);
    for (const button of screen.getAllByRole('button')) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
      expect(button.getAttribute('aria-describedby')).toBe('ask-stage');
    }
    fireEvent.click(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.contrast }));
    expect(onSend).not.toHaveBeenCalled();
  });

  it('offers Try Again and Edit Words after a Discard, with no Next: and no Export', () => {
    const onSend = vi.fn(), onEdit = vi.fn();
    render(<AskNextWords {...props({ moment: 'discarded', discardedWords: 'warmer', disabled: true, onSend, onEdit, onExport: vi.fn() })} />);
    expect(screen.queryByText('Next:')).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto })).toBeNull();
    expect((screen.getByRole('button', { name: ASK_COPY.tryAgain }) as HTMLButtonElement).disabled).toBe(true);
    // Writing the words into the box sends nothing, so the gate does not dim it.
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.editWords }));
    expect(onEdit).toHaveBeenCalledWith('warmer');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('carries each chip’s glyph name on its dot slot', () => {
    render(<AskNextWords {...props()} />);
    const slots = [...document.querySelectorAll('[data-ask-next-glyph]')].map(slot => slot.getAttribute('data-ask-next-glyph'));
    expect(slots).toEqual(['tone']);
  });

  it('staggers the entrance once per turn and replays only for a new turn id', () => {
    const { rerender } = render(<AskNextWords {...props({ onSameOnOtherPhotos: vi.fn(), onExport: vi.fn() })} />);
    // The kept row is two chips now: Export… and Apply to Other Photos… (no edit chip beside Apply).
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate.mock.calls.map(call => (call[1] as KeyframeAnimationOptions).delay)).toEqual([0, 40]);
    expect(animate.mock.calls[0][0]).toEqual([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }]);
    rerender(<AskNextWords {...props({ disabled: true, onSameOnOtherPhotos: vi.fn(), onExport: vi.fn() })} />);
    expect(animate).toHaveBeenCalledTimes(2);
    rerender(<AskNextWords {...props({ turnId: 'session:2', onSameOnOtherPhotos: vi.fn(), onExport: vi.fn() })} />);
    expect(animate).toHaveBeenCalledTimes(4);
  });

  it('shows the chips at rest under reduced motion', () => {
    reducedMotion(true);
    render(<AskNextWords {...props()} />);
    expect(animate).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    for (const button of screen.getAllByRole('button')) expect(button.style.opacity).toBe('');
  });

  it('renders nothing when no step fits and no action handlers are provided', () => {
    const { container } = render(<AskNextWords {...props({ graph: null })} />);
    expect(container.childElementCount).toBe(0);
  });
});
