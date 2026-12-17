// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createTextContent } from '@/model/Layer';
import { summarizeTextFormat } from '@/lib/text/textRunFormatting';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { SelectedTextFormatEditor } from './SelectedTextFormatEditor';
import { TEXT_FORMAT_COPY as COPY } from './textFormatCopy';

afterEach(cleanup);

it('keeps a selected color and size in the form until one explicit apply', () => {
  const onApply = vi.fn();
  const text = { ...createTextContent(400, 200), content: 'Two words' };
  render(<SelectedTextFormatEditor summary={summarizeTextFormat(text, { start: 4, end: 9 })} disabled={false} onApply={onApply} />);
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.color) }), COPY.set);
  fireEvent.change(screen.getByRole('textbox', { name: COPY.color }), { target: { value: '#ff304f' } });
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.size) }), COPY.set);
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
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.color) }), COPY.set);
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
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.color) }), COPY.set);
  fireEvent.change(screen.getByRole('textbox', { name: COPY.color }), { target: { value: '#ff304f' } });
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.size) }), COPY.set);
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

it('keeps every action select closed while layer defaults are on', () => {
  renderEditor();
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.defaults }));
  for (const name of [COPY.font, COPY.color, COPY.size, COPY.italic]) {
    const trigger = screen.getByRole('combobox', { name: name === COPY.italic ? COPY.italic : COPY.action(name) });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.queryAllByRole('option'), name).toHaveLength(0);
    expect(trigger.getAttribute('aria-disabled') ?? trigger.getAttribute('disabled'), name).not.toBeNull();
  }
});

it('leaves no label pointing at an element that is not there', () => {
  renderEditor();
  for (const label of document.querySelectorAll('label[for]')) {
    expect(document.getElementById(label.getAttribute('for')!), label.textContent ?? '').not.toBeNull();
  }
});

function setSize(value: string) {
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.size) }), COPY.set);
  fireEvent.change(screen.getByRole('spinbutton', { name: COPY.size }), { target: { value } });
}

it('keeps Size, Weight and Tracking as named sliders with their bounds, backed by a glyph of the effect', () => {
  renderEditor();
  for (const [label, min, max] of [[COPY.size, 6, 400], [COPY.weight, 1, 1000], [COPY.tracking, -20, 80]] as const) {
    const slider = screen.getByRole('slider', { name: `${label} slider` });
    expect(slider.getAttribute('aria-valuemin')).toBe(String(min));
    expect(slider.getAttribute('aria-valuemax')).toBe(String(max));
    expect(slider.closest('[data-text-scrub]')?.querySelector('[aria-hidden="true"][data-glyph]')).not.toBeNull();
  }
});

it('steps the size slider from the keyboard and lets the number field type an exact value', () => {
  const onApply = renderEditor();
  setSize('60');
  const slider = screen.getByRole('slider', { name: `${COPY.size} slider` });
  expect(slider.getAttribute('aria-valuenow')).toBe('60');
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  fireEvent.keyDown(slider, { key: 'PageUp' });
  expect(slider.getAttribute('aria-valuenow')).toBe('71');
  fireEvent.keyDown(slider, { key: 'End' });
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: COPY.size }).value).toBe('400');
  fireEvent.change(screen.getByRole('spinbutton', { name: COPY.size }), { target: { value: '33' } });
  expect(slider.getAttribute('aria-valuenow')).toBe('33');
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(onApply).toHaveBeenCalledExactlyOnceWith({ kind: 'patch', style: { fontSize: 33 } });
});

it('scales the Aa glyph with the size and spreads the tracking letters with the value', () => {
  renderEditor();
  setSize('20');
  const glyphSize = () => parseFloat((document.querySelector('[data-glyph="fontSize"] span') as HTMLElement).style.fontSize);
  const before = glyphSize();
  fireEvent.keyDown(screen.getByRole('slider', { name: `${COPY.size} slider` }), { key: 'End' });
  expect(glyphSize()).toBeGreaterThan(before);
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.tracking) }), COPY.set);
  const x = (index: number) => parseFloat(/translate\(([-\d.]+)px/.exec((document.querySelectorAll('[data-glyph="letterSpacing"] path')[index] as SVGElement).style.transform)![1]!);
  const gap = () => x(2) - x(0);
  const narrow = gap();
  fireEvent.keyDown(screen.getByRole('slider', { name: `${COPY.tracking} slider` }), { key: 'End' });
  expect(gap()).toBeGreaterThan(narrow);
});

it('does not move a slider that is switched off', () => {
  renderEditor();
  const slider = screen.getByRole('slider', { name: `${COPY.size} slider` });
  expect(slider.getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(slider, { key: 'End' });
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: COPY.size }).value).toBe('');
});

it('maps the size bar on a log scale: the middle of the bar is about 49 px, not 203 px', () => {
  renderEditor();
  setSize('24');
  const slider = screen.getByRole('slider', { name: `${COPY.size} slider` });
  slider.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 32, right: 200, bottom: 32, x: 0, y: 0, toJSON: () => ({}) });
  fireEvent(slider, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 100 }));
  expect(Number(slider.getAttribute('aria-valuenow'))).toBeGreaterThan(45);
  expect(Number(slider.getAttribute('aria-valuenow'))).toBeLessThan(54);
});

it('keeps tracking letters apart at 0 and squeezes them for negatives', () => {
  renderEditor();
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.action(COPY.tracking) }), COPY.set);
  const paths = () => [...document.querySelectorAll('[data-glyph="letterSpacing"] path')] as SVGElement[];
  const x = (i: number) => parseFloat(/translate\(([-\d.]+)px/.exec(paths()[i]!.style.transform)![1]!);
  expect(x(1) - x(0)).toBeGreaterThanOrEqual(6);
  fireEvent.keyDown(screen.getByRole('slider', { name: `${COPY.tracking} slider` }), { key: 'Home' });
  expect(x(1) - x(0)).toBeLessThan(6);
});
