// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Slider } from './Slider';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});

afterEach(cleanup);

describe('Slider', () => {
  it('names the enabled slider thumb and exposes a caller-supplied value description', () => {
    const onCommit = vi.fn();
    render(
      <Slider
        ariaLabel="Opacity for 2 selected layers"
        label="Opacity"
        onCommit={onCommit}
        value={72}
        valueText="Mixed"
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Opacity for 2 selected layers' });
    expect(slider.getAttribute('aria-valuenow')).toBe('72');
    expect(slider.getAttribute('aria-valuetext')).toBe('Mixed');

    fireEvent.keyUp(slider, { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenCalledWith(72);
  });
});
