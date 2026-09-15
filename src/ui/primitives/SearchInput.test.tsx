// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SearchInput } from './SearchInput';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe('SearchInput', () => {
  it('mounts into a real DOM root and forwards native input events', () => {
    const onChange = vi.fn();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <SearchInput
          label="Search tools"
          onChange={onChange}
          placeholder="Search"
          value=""
        />,
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    expect(input).not.toBeNull();
    if (!input) throw new Error('SearchInput did not render a search field.');

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'layers');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(onChange).toHaveBeenCalledWith('layers');
  });

  it('fills its own frame at both pointers and focuses from the frame itself', () => {
    const inputRef = createRef<HTMLInputElement>();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <SearchInput
          inputRef={inputRef}
          label="Search tools"
          onChange={() => {}}
          placeholder="Search"
          value=""
        />,
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    if (!input) throw new Error('SearchInput did not render a search field.');
    const frame = input.parentElement;
    if (!frame) throw new Error('SearchInput did not render a frame.');

    // The frame drew a 28px box and the field inside it was 20px: the 4px band, the px-2 padding
    // and the magnifier all landed on a <div> and focused nothing.
    expect(input.className).toContain('h-full');
    expect(input.className).not.toContain('h-5');
    expect(frame.className).toContain('[@media(pointer:coarse)]:h-11');

    // A label, not a div, so the whole frame is the target. `control` is the DOM's own answer to
    // "what does clicking here focus"; a <div> frame has no answer at all.
    expect(frame.tagName).toBe('LABEL');
    expect((frame as HTMLLabelElement).control).toBe(input);

    // The escape hatch a dialog needs: the frame is a label, and a label is not focusable.
    expect(inputRef.current).toBe(input);

    act(() => {
      inputRef.current?.focus();
    });
    expect(document.activeElement).toBe(input);
  });
});
