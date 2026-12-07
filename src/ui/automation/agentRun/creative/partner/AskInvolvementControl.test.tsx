// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskInvolvementControl, type AskInvolvementControlProps } from './AskInvolvementControl';
import { ASK_COPY, ASK_MODE_COPY, ASK_REFUSAL_COPY } from './askCopy';

afterEach(cleanup);

/** jsdom lacks the pointer and scroll APIs Radix Select reads while it opens. */
function polyfillRadixSelect(): void {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
}

/** The `Select` primitive opens from the keyboard: focus the trigger, press Enter, then choose an option by name. */
function choose(trigger: HTMLElement, name: string): void {
  polyfillRadixSelect();
  act(() => { trigger.focus(); });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(screen.getByRole('option', { name }));
}

function props(overrides: Partial<AskInvolvementControlProps> = {}): AskInvolvementControlProps {
  return { involvement: { selected: 'collaborate', effective: 'collaborate', pending: null, revision: 0, qualified: ['collaborate'] },
    availability: { enabled: true }, onChange: vi.fn(), ...overrides };
}

/**
 * The control's accessible description, resolved the way a screen reader resolves
 * it: every id `aria-describedby` names, in order, joined by a space. Asserting the
 * attribute alone is what let F6-4 ship — an id can name an element that carries no
 * sentence, or the attribute can name one element while a second, unnamed paragraph
 * holds the only reason.
 */
function describedBy(element: HTMLElement): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent?.trim() ?? '')
    .join(' ');
}

describe('Ask involvement availability and meaning', () => {
  it('exposes no aspirational modes when the local pilot qualifies one behavior', () => {
    const input = props();
    render(<AskInvolvementControl {...input} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText(ASK_MODE_COPY.collaborate.label)).not.toBeNull();
    expect(screen.queryByText(ASK_MODE_COPY.guide.label)).toBeNull();
    expect(screen.queryByText(ASK_MODE_COPY['finish-draft'].label)).toBeNull();
    expect(input.onChange).not.toHaveBeenCalled();
  });

  it('shows selected versus pending mode and dispatches only a qualified explicit choice', () => {
    const input = props({ involvement: { selected: 'finish-draft', effective: 'collaborate', pending: 'finish-draft', revision: 2,
      qualified: ['guide', 'collaborate', 'finish-draft'] } });
    render(<AskInvolvementControl {...input} />);
    const select = screen.getByRole('combobox', { name: ASK_COPY.involvement });
    expect(select.textContent).toContain(ASK_MODE_COPY['finish-draft'].label);
    expect(screen.getByText(`${ASK_COPY.pendingMode} ${ASK_COPY.finishMeaning}`)).not.toBeNull();
    choose(select, ASK_MODE_COPY.guide.label);
    expect(input.onChange).toHaveBeenCalledExactlyOnceWith('guide');
  });

  it('explains unavailable mode changes and refuses synthetic selection while disabled', () => {
    const input = props({ involvement: { selected: 'collaborate', effective: 'collaborate', pending: null, revision: 0,
      qualified: ['guide', 'collaborate'] }, availability: { enabled: false, reason: 'busy' } });
    render(<AskInvolvementControl {...input} />);
    const select = screen.getByRole('combobox');
    expect((select as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(ASK_REFUSAL_COPY.busy)).not.toBeNull();
    fireEvent.keyDown(select, { key: 'Enter' });
    expect(screen.queryByRole('option')).toBeNull();
    expect(input.onChange).not.toHaveBeenCalled();

    // F6-4 — the refusal must be reachable through the control, not only visible
    // beside it: the header's short-viewport rule takes every <p> in this subtree
    // `sr-only`, so a line the select does not name reaches nobody at 812 px.
    expect(describedBy(select)).toContain(ASK_REFUSAL_COPY.busy);
  });

  it('names only the meaning line while the choice is open', () => {
    const input = props({ involvement: { selected: 'collaborate', effective: 'collaborate', pending: null, revision: 0,
      qualified: ['guide', 'collaborate'] } });
    render(<AskInvolvementControl {...input} />);
    const select = screen.getByRole('combobox');
    expect(select.getAttribute('aria-describedby')?.split(/\s+/)).toHaveLength(1);
    expect(describedBy(select)).toBe(ASK_MODE_COPY.collaborate.description);
  });
});
