// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
