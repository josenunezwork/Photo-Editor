// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { askProjectPinnedRow } from './askProjectPinnedRowModel';
import { AskProjectKeptFixRow, AskProjectPinnedRow } from './AskProjectPinnedRow';
import { ASK_PROJECT_COPY, askProjectSaveLine } from './host/askProjectCopy';

afterEach(cleanup);
const project = { id: 'project-1', name: 'Sample products' };

it('names the project, its look in three words and what is left for a photo linked to it', () => {
  const row = askProjectPinnedRow({ photoProjectId: 'project-1', project, look: 'White · Square · Roomy framing · Shadow added', needYou: 3 });
  expect(row?.parts).toEqual(['Sample products', 'White', 'Square', 'Roomy framing', '3 need you']);
  expect(askProjectPinnedRow({ photoProjectId: 'project-1', project, look: 'White · Square', needYou: 3 })?.label).toBe('Sample products · White · Square · 3 need you');
  expect(askProjectPinnedRow({ photoProjectId: 'project-1', project, look: null, needYou: 0 })?.parts).toEqual(['Sample products']);
  expect(askProjectPinnedRow({ photoProjectId: 'project-1', project, look: 'White', needYou: 1 })?.parts).toEqual(['Sample products', 'White', '1 needs you']);
});

it('is null for a photo with no project, or a photo from another project', () => {
  expect(askProjectPinnedRow({ photoProjectId: null, project, look: 'White', needYou: 3 })).toBeNull();
  expect(askProjectPinnedRow({ photoProjectId: 'project-2', project, look: 'White', needYou: 3 })).toBeNull();
  expect(askProjectPinnedRow({ photoProjectId: 'project-1', project: null, look: 'White', needYou: 3 })).toBeNull();
});

it('goes back to the project on click and draws nothing without a row', () => {
  const onReturnToProject = vi.fn();
  const row = askProjectPinnedRow({ photoProjectId: 'project-1', project, look: 'White · Square', needYou: 3 });
  const { container, rerender } = render(createElement(AskProjectPinnedRow, { row, onReturnToProject }));
  const button = screen.getByRole('button', { name: /Sample products/ });
  expect(button.textContent).toContain('White · Square · 3 need you');
  expect(button.getAttribute('title')).toBe(ASK_PROJECT_COPY.backToProject('Sample products'));
  fireEvent.click(button);
  expect(onReturnToProject).toHaveBeenCalledWith('project-1');
  rerender(createElement(AskProjectPinnedRow, { row: null, onReturnToProject }));
  expect(container.innerHTML).toBe('');
});

it('reopens the photo from a kept-fix line, and keeps the words without a button once the photo is gone', () => {
  const onOpenPhoto = vi.fn();
  const { rerender } = render(createElement(AskProjectKeptFixRow, { photoId: 'photo-1', photoName: 'Honey jar', request: 'cleaned the background edge', onOpenPhoto }));
  fireEvent.click(screen.getByRole('button', { name: 'Honey jar: cleaned the background edge' }));
  expect(onOpenPhoto).toHaveBeenCalledWith('photo-1');
  rerender(createElement(AskProjectKeptFixRow, { photoId: 'photo-1', photoName: null, request: 'cleaned the background edge', onOpenPhoto }));
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText(`${ASK_PROJECT_COPY.photoUnavailable}: cleaned the background edge`)).toBeTruthy();
});

it('shows the project save line only when saving failed', () => {
  expect(askProjectSaveLine(false)).toBeNull();
  expect(askProjectSaveLine(true)).toBe(ASK_PROJECT_COPY.storageFailed);
});
