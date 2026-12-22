// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ExportEncodingComparisonOwner, type ExportComparisonOwner } from './exportEncodingComparisonOwner';
import { EXPORT_ENCODING_COMPARISON_OWNER_COPY as COPY } from './exportEncodingComparisonOwnerCopy';

afterEach(cleanup);

describe('ExportEncodingComparisonOwner launcher', () => {
  it('is a quiet filled secondary button, not a bordered one, and stays keyboard reachable', () => {
    render(<ExportEncodingComparisonOwner binding="b" publication={null} publicationNotice={null} isCurrent={() => false}
      restoreSettings={() => false} exporting={false} backdropStyle={{}} ownerRef={createRef<ExportComparisonOwner>() as never} viewControls={null}
      visit={{ active: true } as never}><span>kids</span></ExportEncodingComparisonOwner>);
    const button = screen.getByRole('button', { name: COPY.launch });
    expect(button.className).toContain('bg-button-fill');
    expect(button.className).toContain('focus-ring');
    expect(button.className).not.toMatch(/\bborder\b/);
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(screen.getByText('kids')).toBeTruthy();
  });
});
