// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_OUTCOME_MEMORY_PROFILE, OutcomeMemoryDisclosure } from './OutcomeMemoryDisclosure';

afterEach(cleanup);

describe('OutcomeMemoryDisclosure', () => {
  it('is mounted consent-off by default and exposes the exact anonymized disclosure', () => {
    render(<OutcomeMemoryDisclosure consented={false} onConsentChange={vi.fn()} onProfileChange={vi.fn()} profile={DEFAULT_OUTCOME_MEMORY_PROFILE} />);
    expect(screen.getByRole('checkbox', { name: /send these anonymized/i }).getAttribute('checked')).toBeNull();
    expect(screen.getByText(/no goal text, pixels, previews, names, IDs, coordinates, source digests, provider output, reasoning, or authority/i)).toBeTruthy();
  });

  it('is mounted consent-on only through the explicit per-request checkbox', () => {
    const onConsentChange = vi.fn();
    render(<OutcomeMemoryDisclosure consented={false} onConsentChange={onConsentChange} onProfileChange={vi.fn()} profile={DEFAULT_OUTCOME_MEMORY_PROFILE} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /send these anonymized/i }));
    expect(onConsentChange).toHaveBeenCalledWith(true);
  });

  it('describes each profile select with the scope sentence, and the checkbox with the consent copy', () => {
    render(<OutcomeMemoryDisclosure consented={false} onConsentChange={vi.fn()} onProfileChange={vi.fn()} profile={DEFAULT_OUTCOME_MEMORY_PROFILE} />);

    for (const name of [/task pack/i, /asset class/i, /complexity/i]) {
      const select = screen.getByRole('combobox', { name });
      expect(select.getAttribute('aria-describedby')).toBe('outcome-memory-profile-scope');
      expect(select.className).toContain('min-h-11');
    }
    expect(document.getElementById('outcome-memory-profile-scope')?.textContent).toContain(
      'it does not use or store your goal text',
    );

    // The consent copy stays attached to the consent control and nothing else.
    expect(
      screen.getByRole('checkbox', { name: /send these anonymized/i }).getAttribute('aria-describedby'),
    ).toBe('outcome-memory-disclosure');
  });
});
