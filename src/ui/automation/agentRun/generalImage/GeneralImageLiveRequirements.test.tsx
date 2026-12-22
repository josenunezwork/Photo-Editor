// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageRequirement, GeneralImageRequirementStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageLiveRequirements } from './GeneralImageLiveRequirements';
import { GENERAL_IMAGE_LIVE_REQUIREMENTS_COPY as COPY } from './generalImageLiveRequirementsCopy';

const part = (id: string, text: string, status: GeneralImageRequirementStatus = 'open'): GeneralImageRequirement =>
  ({ id, text, status, step: null, basis: 'model' });
const three = (statuses: readonly GeneralImageRequirementStatus[] = ['open', 'open', 'open']) => [
  part('r1', 'Remove the sticker', statuses[0]), part('r2', 'Warm it up', statuses[1]), part('r3', 'Straighten the horizon', statuses[2]),
];
const marks = (container: HTMLElement) => [...container.querySelectorAll('[data-general-image-requirement-mark]')].map(node => node.getAttribute('data-general-image-requirement-mark'));

let animate: ReturnType<typeof vi.fn>;
beforeEach(() => {
  animate = vi.fn(() => ({ cancel: vi.fn() }));
  Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true, writable: true });
});
afterEach(() => { cleanup(); delete (Element.prototype as { animate?: unknown }).animate; });

describe('the live list of what was asked', () => {
  it('is hidden for a single part, and before the planner has stated any part', () => {
    const single = render(<GeneralImageLiveRequirements requirements={[part('r1', 'Remove the sticker')]} activeRequirementIds={[]} />);
    expect(single.container.innerHTML).toBe('');
    single.unmount();
    const unplanned = render(<GeneralImageLiveRequirements requirements={three().map(requirement => ({ ...requirement, basis: 'human' as const }))} activeRequirementIds={[]} />);
    expect(unplanned.container.innerHTML).toBe('');
  });

  it('draws one mark per status and names each state for a screen reader', () => {
    const { container } = render(<GeneralImageLiveRequirements requirements={[...three(['met', 'open', 'declined']), part('r4', 'Keep the logo', 'kept')]} activeRequirementIds={[]} />);
    expect(marks(container)).toEqual(['done', 'open', 'declined', 'done']);
    expect(screen.getByRole('list').getAttribute('role')).toBe('list');
    expect(screen.getAllByRole('listitem').map(item => item.getAttribute('aria-label'))).toEqual([
      COPY.row('Remove the sticker', 'done'), COPY.row('Warm it up', 'open'), COPY.row('Straighten the horizon', 'declined'), COPY.row('Keep the logo', 'done'),
    ]);
    expect(container.querySelector('[data-general-image-requirement-mark="done"] path')?.getAttribute('d')).toBe('M5.2 8.3l2 2 3.6-4');
    expect(container.querySelector('[data-general-image-requirement-mark="declined"] path')?.getAttribute('d')).toBe('M5 8H11');
    expect(screen.getByRole('heading', { name: COPY.heading }).className).toBe('text-[11px] leading-4 text-secondary');
  });

  it('marks the part in hand from activeRequirementIds and moves with it', () => {
    const view = render(<GeneralImageLiveRequirements requirements={three()} activeRequirementIds={['r2']} />);
    expect(marks(view.container)).toEqual(['open', 'active', 'open']);
    expect(view.container.querySelector('[data-general-image-requirement-mark="active"]')?.getAttribute('class')).toContain('text-ask');
    expect(view.container.querySelector('[data-general-image-requirement-mark="active"] circle')?.getAttribute('stroke-dasharray')).toBe('3 3.02');
    // A still ring: the rail's live glyph is the column's one loop.
    expect(view.container.querySelector('animateTransform, animate')).toBeNull();
    view.rerender(<GeneralImageLiveRequirements requirements={three(['open', 'met', 'open'])} activeRequirementIds={['r3']} />);
    expect(marks(view.container)).toEqual(['open', 'done', 'active']);
  });

  it('counts the met parts beside the heading, over every part, and says nothing before the first is met', () => {
    const count = () => view.container.querySelector('[data-general-image-requirement-count]')?.textContent ?? null;
    const view = render(<GeneralImageLiveRequirements requirements={three()} activeRequirementIds={['r1']} />);
    expect(count()).toBeNull();
    // A skipped part stays in the total and is not counted as done; so do parts folded past the fourth row.
    view.rerender(<GeneralImageLiveRequirements requirements={[...three(['met', 'open', 'declined']), part('r4', 'Keep the logo', 'kept'), part('r5', 'Crop to square')]} activeRequirementIds={[]} />);
    expect(count()).toBe('2 of 5 done');
  });

  it('counts the parts past the fourth row without an expander', () => {
    const many = [...three(), part('r4', 'Brighten the shadows'), part('r5', 'Crop to square')];
    const { container } = render(<GeneralImageLiveRequirements requirements={many} activeRequirementIds={[]} />);
    expect(container.querySelectorAll('[data-general-image-requirement-row]')).toHaveLength(3);
    expect(container.querySelector('[data-general-image-requirement-more]')?.textContent).toBe('+ 2 more');
    expect(container.querySelector('button, details')).toBeNull();
  });

  it('keeps the part in hand on screen when it sits past the cap', () => {
    const many = [...three(), part('r4', 'Brighten the shadows'), part('r5', 'Crop to square')];
    const { container } = render(<GeneralImageLiveRequirements requirements={many} activeRequirementIds={['r5']} />);
    expect(marks(container)).toEqual(['open', 'open', 'active']);
    expect(container.querySelector('[data-general-image-requirement-more]')?.textContent).toBe('+ 2 more');
  });

  it('plays the tick and the wash only when a part turns met on screen, never on mount', () => {
    const view = render(<GeneralImageLiveRequirements requirements={three(['met', 'open', 'open'])} activeRequirementIds={['r2']} />);
    expect(animate).not.toHaveBeenCalled();
    view.rerender(<GeneralImageLiveRequirements requirements={three(['met', 'met', 'open'])} activeRequirementIds={['r3']} />);
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate.mock.contexts.map(target => (target as Element).getAttribute('data-general-image-requirement-wash') ?? (target as Element).tagName)).toEqual(['path', 'true']);
  });

  it('under reduced motion mounts still: no orbit node, no tick draw, no wash, the dashes alone carry the state', () => {
    const view = render(<GeneralImageLiveRequirements requirements={three()} activeRequirementIds={['r1']} still />);
    expect(view.container.querySelector('animateTransform')).toBeNull();
    expect(view.container.querySelector('[data-general-image-requirement-mark="active"] circle')?.getAttribute('stroke-dasharray')).toBe('3 3.02');
    view.rerender(<GeneralImageLiveRequirements requirements={three(['met', 'open', 'open'])} activeRequirementIds={['r2']} still />);
    expect(animate).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-general-image-requirement-mark="done"] path')?.getAttribute('stroke-dashoffset')).toBe('0');
  });
});
