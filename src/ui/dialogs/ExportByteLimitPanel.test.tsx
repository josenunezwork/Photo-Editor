// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { ExportByteLimitPanel } from './ExportByteLimitPanel';
import { EXPORT_BYTE_LIMIT_COPY as COPY } from './exportByteLimitCopy';
import { INITIAL_EXPORT_BYTE_LIMIT_DRAFT } from './exportByteLimitModel';

afterEach(cleanup);

it('names the size limit once on screen: the title is for assistive technology and the checkbox carries the visible words', () => {
  const { container } = render(<ExportByteLimitPanel disabled={false} draft={INITIAL_EXPORT_BYTE_LIMIT_DRAFT} error={null} maxBytes={undefined}
    onDraftChange={vi.fn()} previewBytes={null} />);
  const title = container.querySelector('#export-byte-limit-title')!;
  expect(title.className).toBe('sr-only');
  expect(title.textContent).toBe(COPY.title);
  expect(container.querySelector('section')!.getAttribute('aria-labelledby')).toBe('export-byte-limit-title');
  expect(screen.getByRole('checkbox', { name: COPY.enable })).toBeTruthy();
});

it('insets the Export body 16 px, the same as its footer', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/ui/dialogs/ExportDialog.tsx'), 'utf8');
  expect(source).toContain('gap-6 overflow-y-auto px-4 pb-4 pt-3\'');
  expect(source).toContain('<div className={DIALOG_HEADER_RICH_CLASS}>');
  expect(source).not.toContain('overflow-y-auto px-5 pb-5 pt-3');
});
