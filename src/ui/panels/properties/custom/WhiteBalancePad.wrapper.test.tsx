// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { WhiteBalancePad } from './WhiteBalancePad';

const RANGE = { min: -100, max: 100, step: 1, defaultValue: 0 };
afterEach(() => cleanup());

describe('WhiteBalancePad compact cap', () => {
  it('caps the positioning wrapper the puck overlay lives in, so field and overlay share one box', () => {
    render(<WhiteBalancePad onChange={() => {}} temperature={-100} temperatureRange={RANGE} tint={-100} tintRange={RANGE} />);
    const field = screen.getByTestId('white-balance-field');
    const puckLayer = screen.getByTestId('white-balance-puck-layer');
    expect(field.contains(puckLayer)).toBe(false);
    const wrapper = field.parentElement!;
    expect(wrapper.contains(puckLayer)).toBe(true);
    expect(wrapper.style.maxWidth).toBe('220px');
    expect(wrapper.className).toContain('max-h-[132px]');
    expect(wrapper.className).not.toContain('min-h-44');
    expect(field.style.maxWidth).toBe('');
    expect(field.className).not.toContain('max-h-');
  });
});
