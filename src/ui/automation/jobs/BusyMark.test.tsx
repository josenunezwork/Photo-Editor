// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { BusyMark } from './AutomationJobControlOutcome';
import { useEnergyLive } from '@/ui/primitives/energyEdge';

function Probe() { return <span data-live={String(useEnergyLive())} />; }

describe('BusyMark', () => {
  it('draws the house energy mark, not the border spinner, and never lights Ask', () => {
    const view = render(<><Probe /><BusyMark /></>);
    expect(view.container.querySelector('[data-energy-mark]')).not.toBeNull();
    expect(view.container.querySelector('.animate-spin')).toBeNull();
    expect(view.container.querySelector('[data-busy-mark="unknown"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(view.container.querySelector('[data-live]')?.getAttribute('data-live')).toBe('false');
    expect((view.container.querySelector('[data-busy-mark]') as HTMLElement).style.getPropertyValue('--ask')).toBe('var(--accent)');
  });

  it('fills a ring when the fraction is known and scales to the spinner it replaces', () => {
    const view = render(<BusyMark size={20} progress={0.5} />);
    expect(view.container.querySelector('[data-busy-mark="known"]')).not.toBeNull();
    expect(view.container.querySelector('[data-energy-mark-fill]')?.getAttribute('stroke-dasharray')).toBe('50 100');
    expect((view.container.querySelector('[data-busy-mark]') as HTMLElement).style.width).toBe('20px');
  });

  it('is white on a filled action button', () => {
    const view = render(<BusyMark onFill />);
    expect((view.container.querySelector('[data-busy-mark]') as HTMLElement).style.getPropertyValue('--ask')).toBe('#fff');
  });
});
