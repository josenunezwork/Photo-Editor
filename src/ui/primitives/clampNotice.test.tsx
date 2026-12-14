// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ClampNotice, clampNoticeText } from './clampNotice';
import * as sizeDialog from '@/ui/dialogs/SizeOnlyDialog';

afterEach(cleanup);

describe('clampNoticeText', () => {
  it('names the maximum, with and without a unit', () => {
    expect(clampNoticeText('Width', 20000, 16384, 'px')).toBe('Width set to the 16,384 px maximum.');
    expect(clampNoticeText('Shape', 9, 3)).toBe('Shape set to the 3 maximum.');
  });

  it('names the minimum, with and without a unit', () => {
    expect(clampNoticeText('Spacing', 0, 1, '%')).toBe('Spacing set to the 1 % minimum.');
    expect(clampNoticeText('DPI', -5, 1)).toBe('DPI set to the 1 minimum.');
  });

  it('is the very function the size dialogs still export', () => {
    expect(sizeDialog.clampNoticeText).toBe(clampNoticeText);
    expect(sizeDialog.ClampNotice).toBe(ClampNotice);
  });
});

describe('ClampNotice', () => {
  it('renders nothing for null', () => {
    const { container } = render(<ClampNotice text={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders the reason as a polite status line', () => {
    render(<ClampNotice text="Width set to the 1 px minimum." />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Width set to the 1 px minimum.');
    expect(status.getAttribute('aria-atomic')).toBe('true');
  });
});
