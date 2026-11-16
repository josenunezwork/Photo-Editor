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
