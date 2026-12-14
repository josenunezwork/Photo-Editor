// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createTextContent } from '@/model/Layer';
import { summarizeTextFormat } from '@/lib/text/textRunFormatting';
import { SelectedTextFormatEditor } from './SelectedTextFormatEditor';
import { TEXT_FORMAT_COPY as COPY } from './textFormatCopy';

afterEach(cleanup);

it('keeps a selected color and size in the form until one explicit apply', () => {
  const onApply = vi.fn();
  const text = { ...createTextContent(400, 200), content: 'Two words' };
  render(<SelectedTextFormatEditor summary={summarizeTextFormat(text, { start: 4, end: 9 })} disabled={false} onApply={onApply} />);
  fireEvent.change(screen.getByRole('combobox', { name: COPY.action(COPY.color) }), { target: { value: 'set' } });
  fireEvent.change(screen.getByRole('textbox', { name: COPY.color }), { target: { value: '#ff304f' } });
  fireEvent.change(screen.getByRole('combobox', { name: COPY.action(COPY.size) }), { target: { value: 'set' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: COPY.size }), { target: { value: '60' } });
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'patch', style: { color: '#ff304f', fontSize: 60 } });
});

function renderEditor() {
  const onApply = vi.fn();
  const text = { ...createTextContent(400, 200), content: 'Two words' };
  render(<SelectedTextFormatEditor summary={summarizeTextFormat(text, { start: 4, end: 9 })} disabled={false} onApply={onApply} />);
  return onApply;
}

it('names a malformed color, marks that input invalid, and refuses Apply until it is fixed', () => {
  const onApply = renderEditor();
  fireEvent.change(screen.getByRole('combobox', { name: COPY.action(COPY.color) }), { target: { value: 'set' } });
  const color = screen.getByRole('textbox', { name: COPY.color });
  fireEvent.change(color, { target: { value: '#ff30' } });
  const status = screen.getByRole('status');
  expect(status.textContent).toBe(COPY.invalidField(COPY.color, COPY.colorInvalid));
  expect(status.textContent).toContain('Color');
  expect(color.getAttribute('aria-invalid')).toBe('true');
  expect(color.getAttribute('aria-describedby')?.split(' ')).toContain(status.id);
  expect(screen.getByRole('button', { name: COPY.apply }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.change(color, { target: { value: '#ff304f' } });
  expect(status.textContent).toBe('');
  expect(color.getAttribute('aria-invalid')).toBeNull();
  expect(color.getAttribute('aria-describedby')?.split(' ')).not.toContain(status.id);
});

it('names an out-of-range size and its range while other fields are valid, and clears when fixed', () => {
  const onApply = renderEditor();
  fireEvent.change(screen.getByRole('combobox', { name: COPY.action(COPY.color) }), { target: { value: 'set' } });
  fireEvent.change(screen.getByRole('textbox', { name: COPY.color }), { target: { value: '#ff304f' } });
  fireEvent.change(screen.getByRole('combobox', { name: COPY.action(COPY.size) }), { target: { value: 'set' } });
  const size = screen.getByRole('spinbutton', { name: COPY.size });
  fireEvent.change(size, { target: { value: '900' } });
  const status = screen.getByRole('status');
  expect(status.textContent).toBe('Size (px) must be 6–400.');
  expect(size.getAttribute('aria-invalid')).toBe('true');
  expect(size.getAttribute('aria-describedby')?.split(' ')).toContain(status.id);
  expect(screen.getByRole('textbox', { name: COPY.color }).getAttribute('aria-invalid')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.change(size, { target: { value: '60' } });
  expect(status.textContent).toBe('');
  expect(size.getAttribute('aria-invalid')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'patch', style: { color: '#ff304f', fontSize: 60 } });
});
