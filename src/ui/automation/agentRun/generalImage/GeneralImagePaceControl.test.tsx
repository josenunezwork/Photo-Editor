// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GeneralImagePaceControl } from './GeneralImagePaceControl';
import { generalImagePaceMeaning } from './generalImageSetupCopy';

afterEach(cleanup);

describe('GeneralImagePaceControl layout', () => {
  it('stacks the meaning under the select in one column, whatever the window width', () => {
    const { container, getByText } = render(<GeneralImagePaceControl id="pace" pace="until-accepted" onPaceChange={() => undefined} />);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toBe('grid gap-1');
    expect((wrapper.firstElementChild as HTMLElement).className).toContain('max-w-[13rem]');
    const meaning = getByText(generalImagePaceMeaning('until-accepted'));
    expect(meaning.className).toBe('text-[11px] leading-4 text-secondary');
    expect(wrapper.lastElementChild).toBe(meaning);
  });
});
