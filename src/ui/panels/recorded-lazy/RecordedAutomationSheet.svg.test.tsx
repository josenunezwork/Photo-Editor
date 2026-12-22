// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { RECORDED_STEP_STATUS_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';

const base = {
  from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  status: 'decided',
};
const step = (id: string, say: string, binding: unknown, status = 'decided') => ({ ...base, id, say, binding, status }) as unknown as RecordedStepV1;
const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };

const steps = [
  step('a', 'Same spot', { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1, y1: 1 }),
  step('b', 'On part', { kind: 'role', where: { role: 'subject' } }),
  step('c', 'Pinned', { kind: 'anchor', of: 'canvas', anchor: 'top-left', offsetX: 0, offsetY: 0, size: 0.5 }),
  step('d', 'Framed', { kind: 'frame', frame }),
  step('e', 'Fixed', { kind: 'literal' }, 'needs-decision'),
  step('f', 'Stuck', { kind: 'literal' }, 'cannot-repeat'),
];

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

// The step title (inside the row's header span), not the kit Select trigger's value span that may share its words.
const row = (say: string) => screen.getByText(say, { selector: 'li > span > span' }).closest('li') as HTMLElement;

it('delete is a trash icon button with its name unchanged, and the empty list draws a small picture', () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[steps[0]!]} onClose={() => undefined} raster={null} />);
  const del = screen.getByRole('button', { name: 'Delete step: Same spot' });
  expect(del.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(del.textContent).toBe('');
  expect(del.getAttribute('title')).toBe('Delete step: Same spot');
  fireEvent.click(del);
  const empty = screen.getByText('No steps left. Close this and record again.');
  expect(empty.parentElement?.querySelector('svg[data-empty-steps]')?.getAttribute('aria-hidden')).toBe('true');
});

it('needs-decision cue is readable and described without a mouse', () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} raster={null} />);
  const needs = row('Fixed').querySelector('[data-step-status="needs-decision"]') as HTMLElement;
  const visible = Array.from(needs.querySelectorAll('span')).filter((n) => !n.className.includes('sr-only') && n.getAttribute('aria-hidden') === 'true');
  expect(visible.map((n) => n.textContent)).toEqual(['Choose']);
  const select = screen.getByRole('combobox', { name: 'Where: Fixed' });
  const described = document.getElementById(select.getAttribute('aria-describedby') ?? '');
  expect(described?.textContent).toBe(RECORDED_STEP_STATUS_COPY['needs-decision']);
});
