// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS, contextualActionBarAskMeta } from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { TooltipProvider } from '@/ui/primitives';

import { ContextualActionBar } from './ContextualActionBar';

/**
 * MAGIC2 N2 and N3 at the component: a suggestion that changes the photo is
 * auditioned after the Looks list's 120 ms rest and ended on leave, blur or
 * click (before the run); a suggestion with no preview is never auditioned;
 * and the Ask slot takes the third suggestion seat and opens Ask.
 *
 * Pointer events are fired directly (no Radix hover): the tooltip measures
 * with a ResizeObserver jsdom does not provide.
 */
function command(id: string, title: string): PaletteCommand {
  return { enabled: true, group: 'Image', id, run: vi.fn(), title };
}

const AUTO_CONTRAST: ContextualCommandSuggestion = {
  command: command('editor.image.auto-contrast', 'Auto Contrast'),
  preview: { kind: 'auto-contrast' },
  rationale: 'Improve light and contrast.',
};
const VIVID: ContextualCommandSuggestion = {
  command: command('preset:look:vivid', 'Apply Vivid Look'),
  preview: { kind: 'look', presetId: 'vivid' },
  rationale: 'Try a look.',
};
const TEXT: ContextualCommandSuggestion = {
  command: command('editor.layer.add-text-layer', 'Add Text Layer'),
  rationale: 'Add type.',
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderBar(options: { ask?: boolean; onAsk?: () => void; onPreview?: (s: ContextualCommandSuggestion | null) => void; onRun?: (s: ContextualCommandSuggestion) => void } = {}) {
  return render(
    <TooltipProvider>
      <ContextualActionBar
        ask={options.ask === false ? null : contextualActionBarAskMeta(false)}
        collapsed={false}
        commandCount={12}
        onAsk={options.onAsk ?? vi.fn()}
        onCollapsedChange={vi.fn()}
        onMoreActions={vi.fn()}
        onPreview={options.onPreview ?? vi.fn()}
        onRun={options.onRun ?? vi.fn()}
        suggestions={[AUTO_CONTRAST, VIVID, TEXT]}
      />
    </TooltipProvider>,
  );
}

function chip(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-contextual-action="${id}"]`);
  if (!element) throw new Error('missing chip ' + id);
  return element;
}

describe('ContextualActionBar audition', () => {
  it('auditions a previewable suggestion only after the pointer rests for the delay, and ends it on leave', () => {
    const onPreview = vi.fn();
    renderBar({ onPreview });

    fireEvent.pointerEnter(chip('editor.image.auto-contrast'), { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS - 1); });
    expect(onPreview).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1); });
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onPreview).toHaveBeenLastCalledWith(AUTO_CONTRAST);

    fireEvent.pointerLeave(chip('editor.image.auto-contrast'), { pointerType: 'mouse' });
    expect(onPreview).toHaveBeenCalledTimes(2);
    expect(onPreview).toHaveBeenLastCalledWith(null);
  });

  it('never auditions a pass-over shorter than the delay', () => {
    const onPreview = vi.fn();
    renderBar({ onPreview });

    fireEvent.pointerEnter(chip('preset:look:vivid'), { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS / 2); });
    fireEvent.pointerLeave(chip('preset:look:vivid'), { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS * 2); });

    expect(onPreview).not.toHaveBeenCalled();
  });

  it('ends the audition before the click runs the command', () => {
    const order: string[] = [];
    const onPreview = vi.fn((suggestion: ContextualCommandSuggestion | null) => { order.push(suggestion ? 'show' : 'end'); });
    const onRun = vi.fn(() => { order.push('run'); });
    renderBar({ onPreview, onRun });

    fireEvent.pointerEnter(chip('preset:look:vivid'), { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS); });
    fireEvent.click(chip('preset:look:vivid'));

    expect(order).toEqual(['show', 'end', 'run']);
    expect(onRun).toHaveBeenCalledWith(VIVID);
  });

  it('ends the audition when the strip unmounts', () => {
    const onPreview = vi.fn();
    const { unmount } = renderBar({ onPreview });

    fireEvent.pointerEnter(chip('editor.image.auto-contrast'), { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS); });
    unmount();

    expect(onPreview).toHaveBeenLastCalledWith(null);
  });

  it('does not audition from a touch, nor a suggestion that has no preview', () => {
    const onPreview = vi.fn();
    renderBar({ ask: false, onPreview });

    fireEvent.pointerEnter(chip('editor.image.auto-contrast'), { pointerType: 'touch' });
    fireEvent.pointerEnter(chip('editor.layer.add-text-layer'), { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS * 2); });

    expect(onPreview).not.toHaveBeenCalled();
  });

  it('auditions on keyboard focus and ends on blur', () => {
    const onPreview = vi.fn();
    renderBar({ onPreview });

    fireEvent.focus(chip('preset:look:vivid'));
    act(() => { vi.advanceTimersByTime(CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS); });
    fireEvent.blur(chip('preset:look:vivid'));

    expect(onPreview.mock.calls).toEqual([[VIVID], [null]]);
  });
});

describe('ContextualActionBar Ask slot', () => {
  it('is the last slot, takes the third suggestion seat, and opens Ask', () => {
    const onAsk = vi.fn();
    renderBar({ onAsk });

    const ask = screen.getByRole('button', { name: /^Ask…/ });
    const suggestionChips = document.querySelectorAll('[data-contextual-action]');

    expect(suggestionChips).toHaveLength(2);
    expect(document.querySelector('[data-contextual-action="editor.layer.add-text-layer"]')).toBeNull();
    // Ask follows every suggestion and precedes More.
    expect(suggestionChips[1]!.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ask.nextElementSibling?.textContent).toContain('More');

    fireEvent.click(ask);
    expect(onAsk).toHaveBeenCalledTimes(1);
  });

  it('is absent, and all three suggestions show, where no Ask entry is offered', () => {
    renderBar({ ask: false });

    expect(document.querySelector('[data-contextual-action-ask="true"]')).toBeNull();
    expect(document.querySelectorAll('[data-contextual-action]')).toHaveLength(3);
  });
});
