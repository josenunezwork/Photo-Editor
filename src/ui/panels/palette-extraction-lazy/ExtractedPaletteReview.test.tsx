// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { buildExtractedPaletteReview, ExtractedPaletteReview } from './ExtractedPaletteReview';
import { EXTRACTED_PALETTE_REVIEW_COPY as COPY } from './extractedPaletteCopy';

afterEach(cleanup);

const capture = { colors: ['#112233', '#abcdef', '#fedcba'], documentId: 'doc-58595953-8901-4112-b5ef-ed4426e5b7cc', documentName: 'scene', revision: 7 };

it('names the document, never its internal ID or revision, and keeps the explanation behind How it works', () => {
  const review = buildExtractedPaletteReview(capture, 0b011, ['#000000']);
  render(<ExtractedPaletteReview editable onSelection={vi.fn()} review={review} />);
  const text = document.body.textContent ?? '';
  expect(text).not.toContain(capture.documentId);
  expect(text).not.toContain('Document ID');
  expect(text).not.toMatch(/revision/i);
  const source = screen.getByText(COPY.source(capture));
  expect(source.textContent).toContain('“scene”');
  const details = source.closest('details')!;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain(COPY.sessionUndo);
  expect(details.textContent).toContain(COPY.historical);
});

it('shows captured colors as selectable swatch tiles and the resulting palette as a swatch strip', () => {
  const onSelection = vi.fn();
  const review = buildExtractedPaletteReview(capture, 0b011, ['#000000']);
  render(<ExtractedPaletteReview editable onSelection={onSelection} review={review} />);
  expect(screen.getByRole('group', { name: COPY.candidates })).toBeTruthy();
  expect(document.querySelectorAll('[data-extracted-color="kept"]')).toHaveLength(2);
  expect(screen.getByText(COPY.selected(2))).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.select('#fedcba', 2) }));
  expect(onSelection).toHaveBeenCalledWith(0b111);
  const result = screen.getByRole('region', { name: COPY.result });
  expect([...result.querySelectorAll('li')].map(item => item.getAttribute('aria-label')))
    .toEqual([COPY.swatch(0, '#112233', true), COPY.swatch(1, '#abcdef', true), COPY.swatch(2, '#000000', false)]);
  expect(screen.getByText(COPY.noDisplacement)).toBeTruthy();
});

it('says why Add is unavailable when nothing is selected', () => {
  render(<ExtractedPaletteReview editable onSelection={vi.fn()} review={buildExtractedPaletteReview(capture, 0, [])} />);
  expect(screen.getByText(COPY.noneSelected)).toBeTruthy();
});
