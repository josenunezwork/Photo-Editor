// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ExportOptionsDisclosure } from './ExportOptionsDisclosure';

describe('ExportOptionsDisclosure', () => {
  it('strips the card chrome of the panels it holds so a card never sits inside a card', () => {
    render(<ExportOptionsDisclosure title="More"><section data-testid="inner">Inner panel</section></ExportOptionsDisclosure>);
    const content = screen.getByTestId('inner').parentElement!;
    expect(content.className).toContain('[&>section]:border-0');
    expect(content.className).toContain('[&>section]:bg-transparent');
    expect(content.className).toContain('[&>section]:rounded-none');
    expect(content.className).toContain('pt-2');
  });
});
