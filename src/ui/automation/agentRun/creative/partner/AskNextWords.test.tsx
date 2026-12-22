// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY } from './askCopy';
import { AskNextWords, resetAskKeptInTabNoteForTests, type AskNextWordsProps } from './AskNextWords';
import { ASK_NEXT_WORDS_COPY } from './askNextWordsCopy';
import type { AskKeptOffer } from './askKeptStep';

const warmer = { operations: [{ kind: 'temperature', scope: { kind: 'whole-photo' } } as unknown as CreativeAssignmentOperationV1] };
const props = (over: Partial<AskNextWordsProps> = {}): AskNextWordsProps => ({
  turnId: 'session:1', graph: warmer, moment: 'kept', disabled: false, onSend: vi.fn(), onEdit: vi.fn(), ...over,
});
const animate = vi.fn();
const reducedMotion = (matches: boolean) => vi.stubGlobal('matchMedia', vi.fn(() => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() })));

beforeEach(() => {
  resetAskKeptInTabNoteForTests();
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

  it('draws nothing beside a chip with no drawing: a dot is the mark of a question', () => {
    render(<AskNextWords {...props({ moment: 'discarded', discardedWords: 'warmer' })} />);
    expect(screen.getByRole('button', { name: ASK_COPY.editWords }).childElementCount).toBe(0);
    expect(screen.getByRole('button', { name: ASK_COPY.tryAgain }).querySelector('svg')).not.toBeNull();
  });

  it('carries each chip’s glyph name on its slot', () => {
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

describe('AskNextWords after Keep on a project photo (askKeptStep)', () => {
  const offer = (label: string, extra: Partial<AskKeptOffer> = {}): AskKeptOffer => ({ label, onPress: vi.fn(), ...extra });

  it('draws one filled Save & Next Photo, Save quiet beside it and the sentence, and nothing else competes', () => {
    const next = offer('Save & Next Photo', { title: 'tip' });
    const saveOffer = offer('Save', { ariaLabel: 'Save to “Shop”' });
    const run = { sentence: '3 more photos need you for size.', repeat: offer('Try the Same on 3 Photos'), back: offer('Back to Project') };
    render(<AskNextWords {...props({ moment: 'kept', onExport: vi.fn(), onSameOnOtherPhotos: vi.fn(), exportQuiet: true,
      offers: { save: { sentence: 'Not saved to “Shop” yet.', saveAndNext: next, save: saveOffer }, run } })} />);
    const group = screen.getByRole('group', { name: ASK_NEXT_WORDS_COPY.group });
    expect([...group.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Save & Next Photo', 'Save']);
    const primary = screen.getByRole('button', { name: 'Save & Next Photo' });
    expect(primary.className).toContain('bg-ask-action');
    expect(primary.getAttribute('title')).toBe('tip');
    expect(screen.getByRole('button', { name: 'Save to “Shop”' }).className).not.toContain('bg-ask-action');
    expect(screen.getByText('Not saved to “Shop” yet.').tagName).toBe('P');
    expect(screen.queryByText('3 more photos need you for size.')).toBeNull();
    expect(document.querySelectorAll('.bg-ask-action')).toHaveLength(1);
    fireEvent.click(primary);
    expect(next.onPress).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Save to “Shop”' }));
    expect(saveOffer.onPress).toHaveBeenCalledTimes(1);
    // The way back stays, on its own line below.
    fireEvent.click(screen.getByRole('button', { name: 'Back to Project' }));
    expect(run.back.onPress).toHaveBeenCalledTimes(1);
  });

  it('on a saved project photo leads with the repeat offer and puts Export… quiet beside it', () => {
    const onExport = vi.fn();
    const repeat = offer('Try the Same on 3 Photos with the Image Engine…', { busy: true, data: { 'data-ask-project-repeat': 'needs-consent' } });
    render(<AskNextWords {...props({ moment: 'kept', onExport, onSameOnOtherPhotos: vi.fn(), exportQuiet: true,
      offers: { run: { sentence: '3 more photos need you for size.', repeat, back: offer('Back to Project') } } })} />);
    const group = screen.getByRole('group', { name: ASK_NEXT_WORDS_COPY.group });
    expect([...group.querySelectorAll('button')].map(button => button.textContent))
      .toEqual(['Try the Same on 3 Photos with the Image Engine…', ASK_NEXT_WORDS_COPY.exportPhoto]);
    const primary = screen.getByRole('button', { name: /Image Engine/u });
    expect(primary.className).toContain('bg-ask-action');
    expect(primary.getAttribute('aria-disabled')).toBe('true');
    expect(primary.getAttribute('data-ask-project-repeat')).toBe('needs-consent');
    expect(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto }).className).not.toContain('bg-ask-action');
    expect(screen.getByText('3 more photos need you for size.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });
});

describe('AskNextWords after Keep on a saved run photo with nothing to repeat', () => {
  it('keeps the quiet Export and the edit chip, with the run sentence and the way back', () => {
    const back = { label: 'Back to Project', onPress: vi.fn() };
    render(<AskNextWords {...props({ moment: 'kept', onExport: vi.fn(), exportQuiet: true,
      offers: { run: { sentence: 'All photos in this run are done.', repeat: null, back } } })} />);
    const group = screen.getByRole('group', { name: ASK_NEXT_WORDS_COPY.group });
    expect(group.querySelector('[data-ask-next-word]')).not.toBeNull();
    expect(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto }).className).not.toContain('bg-ask-action');
    expect(screen.getByText('All photos in this run are done.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Project' }));
    expect(back.onPress).toHaveBeenCalledTimes(1);
  });
});

describe('AskNextWords kept in this tab', () => {
  it('after Keep on a photo with no project, says once above the Next row that the file is unchanged until Export', () => {
    const first = render(<AskNextWords {...props({ turnId: 'session:1', onExport: vi.fn() })} />);
    const note = screen.getByText(ASK_COPY.keptInThisTab);
    expect(note.className).toContain('text-[11px]');
    expect(note.className).toContain('text-muted');
    expect(note.nextElementSibling).toBe(screen.getByRole('group', { name: ASK_NEXT_WORDS_COPY.group }));
    first.rerender(<AskNextWords {...props({ turnId: 'session:1', onExport: vi.fn() })} />);
    expect(screen.getByText(ASK_COPY.keptInThisTab)).toBeTruthy();
    cleanup();
    render(<AskNextWords {...props({ turnId: 'session:2', onExport: vi.fn() })} />);
    expect(screen.queryByText(ASK_COPY.keptInThisTab)).toBeNull();
    expect(screen.getByRole('button', { name: ASK_NEXT_WORDS_COPY.exportPhoto })).toBeTruthy();
  });

  it('leads with where the turn ran, on the same one line', () => {
    const route = 'On this device · nothing sent';
    const { container, rerender } = render(<AskNextWords {...props({ turnId: 'session:1', onExport: vi.fn(), routeLine: route })} />);
    const lines = () => [...container.querySelectorAll('p')].map(line => line.textContent);
    expect(lines()).toEqual(['On this device · nothing sent · kept in this tab only']);
    // A project's save sentence joins it the same way.
    const offer = { label: 'Save', onPress: vi.fn() };
    rerender(<AskNextWords {...props({ turnId: 'session:1', onExport: vi.fn(), exportQuiet: true, routeLine: route,
      offers: { save: { sentence: 'Kept on this photo.', save: offer, saveAndNext: null } } })} />);
    expect(lines()).toEqual(['On this device · nothing sent · Kept on this photo.']);
    // Where the turn ran is said even when the row has nothing to offer.
    rerender(<AskNextWords {...props({ turnId: 'session:1', graph: null, onExport: undefined, routeLine: route })} />);
    expect(lines()).toEqual([route]);
  });

  it('never says kept in this tab on a project photo, after Discard, or without Export, and saves the once for the first shown', () => {
    render(<AskNextWords {...props({ turnId: 'session:1', onExport: vi.fn(), exportQuiet: true })} />);
    cleanup();
    render(<AskNextWords {...props({ turnId: 'session:2', moment: 'discarded', discardedWords: 'warmer', onExport: vi.fn() })} />);
    cleanup();
    render(<AskNextWords {...props({ turnId: 'session:3' })} />);
    expect(screen.queryByText(ASK_COPY.keptInThisTab)).toBeNull();
    cleanup();
    render(<AskNextWords {...props({ turnId: 'session:4', onExport: vi.fn() })} />);
    expect(screen.getByText(ASK_COPY.keptInThisTab)).toBeTruthy();
  });
});
