// @vitest-environment jsdom
import { TooltipProvider } from '@/ui/primitives';
import { useState, type ReactElement } from 'react';
import { act, cleanup, fireEvent, render as renderUnwrapped, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskComposer, type AskComposerProps } from './AskComposer';
import { ASK_COPY } from './askCopy';
import { ASK_QUICK_VERBS_COPY } from './askQuickVerbsCopy';

function render(element: ReactElement) { return renderUnwrapped(element, { wrapper: TooltipProvider }); }

afterEach(cleanup);

function Harness({ onSubmit, onChange }: { readonly onSubmit: () => void; readonly onChange?: (text: string) => void }) {
  const [text, setText] = useState('');
  const props: AskComposerProps = { text, continuation: false, requestHistory: [], requestSessionId: 'session', submitLabel: ASK_COPY.submit,
    canSubmit: true, disabledReason: null, onChange: next => { onChange?.(next); setText(next); }, onSubmit, onClear: vi.fn(),
    composing: false, onCompositionChange: vi.fn() };
  return <AskComposer {...props} />;
}

function typeInto(field: HTMLTextAreaElement, text: string) {
  fireEvent.change(field, { target: { value: text } });
}

describe('AskQuickVerbMenu in the composer', () => {
  it('opens on a leading slash, narrows as you type, and Down then Enter writes the words without sending', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus();
    typeInto(field, '/');
    const list = screen.getByRole('listbox', { name: ASK_QUICK_VERBS_COPY.list });
    // A textbox has no expanded state: the list is tied to the field by aria-controls and the active option.
    expect(field.getAttribute('aria-expanded')).toBeNull();
    expect(field.getAttribute('aria-controls')).toBe(list.id);
    typeInto(field, '/wa');
    const options = screen.getAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual(['Warmer· Make it warmer']);
    expect(field.getAttribute('aria-activedescendant')).toBe(options[0]!.id);
    expect(options[0]!.querySelector('[data-ask-verb-group="fixes"]')).not.toBeNull();

    typeInto(field, '/');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    const second = screen.getAllByRole('option')[1]!;
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(field.getAttribute('aria-activedescendant')).toBe(second.id);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.value).toBe('Make it brighter');
    expect(field.selectionStart).toBe('Make it brighter'.length);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field.getAttribute('aria-expanded')).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('wraps Up from the first row to the last, and leaves Tab to move focus', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus();
    typeInto(field, '/key');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
    const tab = fireEvent.keyDown(field, { key: 'Tab' });
    expect(tab).toBe(true);
    expect(field.value).toBe('/key');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.value).toBe('low key');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('chooses a row by pointer without taking focus from the field', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus();
    typeInto(field, '/gr');
    const row = screen.getByRole('option', { name: /Grain/u });
    expect(fireEvent.mouseDown(row)).toBe(false);
    fireEvent.click(row);
    expect(field.value).toBe('grain');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Escape closes the list, keeps the typed words and the focus, and does not reach the panel', () => {
    const onSubmit = vi.fn();
    const panelEscape = vi.fn();
    render(<div onKeyDown={event => { if (event.key === 'Escape') panelEscape(); }}><Harness onSubmit={onSubmit} /></div>);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus();
    typeInto(field, '/wa');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field.value).toBe('/wa');
    expect(document.activeElement).toBe(field);
    expect(panelEscape).not.toHaveBeenCalled();
    // With the list closed, Enter sends what was typed, as before.
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('a slash that matches nothing is ordinary text: no list, and Enter sends', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus();
    typeInto(field, '/zzz');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field.getAttribute('aria-activedescendant')).toBeNull();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('stays closed while the field does not have focus', () => {
    render(<Harness onSubmit={vi.fn()} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    typeInto(field, '/wa');
    expect(screen.queryByRole('listbox')).toBeNull();
    act(() => field.focus());
    expect(screen.getByRole('listbox')).toBeTruthy();
    act(() => field.blur());
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
