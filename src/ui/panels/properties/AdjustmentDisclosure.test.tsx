// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdjustmentDisclosure, ADJUSTMENT_DISCLOSURE_COPY as COPY } from './AdjustmentDisclosure';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => localStorage.clear());

describe('AdjustmentDisclosure', () => {
  it('starts compact and remembers keyboard changes across remounts', async () => {
    const content = <AdjustmentDisclosure id="secondary"><input aria-label="Setting" /></AdjustmentDisclosure>;
    const first = render(content);
    const button = screen.getByRole('button', { name: COPY.settings });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('textbox', { name: 'Setting' })).toBeNull();
    button.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(screen.getByRole('textbox', { name: 'Setting' })).toBeTruthy();
    first.unmount();
    const second = render(content);
    expect(screen.getByRole('button', { name: COPY.settings }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: COPY.settings }));
    second.unmount();
    render(content);
    expect(screen.queryByRole('textbox', { name: 'Setting' })).toBeNull();
  });

  it('shows its summary only while closed, outside the button name', () => {
    render(<AdjustmentDisclosure id="secondary" summary="Strength 60%"><input aria-label="Setting" /></AdjustmentDisclosure>);
    expect(screen.getByText('Strength 60%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.settings }));
    expect(screen.queryByText('Strength 60%')).toBeNull();
  });

  it('keeps independent settings separate and works when persistence is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable'); });
    render(<><AdjustmentDisclosure id="secondary"><input aria-label="Setting" /></AdjustmentDisclosure>
      <AdjustmentDisclosure id="clipping" title={COPY.clamps}><input aria-label="Clamp" /></AdjustmentDisclosure></>);
    fireEvent.click(screen.getByRole('button', { name: COPY.settings }));
    expect(screen.getByRole('textbox', { name: 'Setting' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Clamp' })).toBeNull();
  });
});
