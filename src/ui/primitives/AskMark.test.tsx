// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AskMark } from './AskMark';

afterEach(cleanup);

function mark(): SVGSVGElement {
  const svg = document.querySelector<SVGSVGElement>('svg[data-ask-mark="true"]');
  expect(svg, 'mark').not.toBeNull();
  return svg!;
}

describe('AskMark', () => {
  it('is hidden decoration at 16 px in the Ask hue by default', () => {
    render(<AskMark />);
    const svg = mark();
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('width')).toBe('16');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    const path = svg.querySelector('path')!;
    expect(path.getAttribute('fill')).toBe('var(--ask)');
    expect(path.getAttribute('stroke-width')).toBe('1.5');
  });

  it('draws at 14 px and can follow the text colour', () => {
    render(<AskMark size={14} tone="current" className="text-primary" />);
    const svg = mark();
    expect(svg.getAttribute('width')).toBe('14');
    expect(svg.getAttribute('class')).toContain('text-primary');
    expect(svg.querySelector('path')!.getAttribute('fill')).toBe('currentColor');
  });
});
