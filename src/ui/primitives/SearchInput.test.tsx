// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SearchInput } from './SearchInput';
import { TooltipProvider } from './Tooltip';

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

  it('keeps focus on the field when its clear button empties it', () => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const inputRef = createRef<HTMLInputElement>();
    const callbackRef = vi.fn();
    let value = 'a';
    const renderInput = (ref: typeof inputRef | typeof callbackRef) => root?.render(
      <SearchInput
        inputRef={ref}
        label="Search history"
        onChange={() => undefined}
        onClear={() => { value = ''; renderInput(ref); }}
        placeholder="Search"
        value={value}
      />,
    );

    act(() => { renderInput(inputRef); });
    const clear = container.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]');
    if (!clear) throw new Error('SearchInput did not render its clear button.');
    act(() => { clear.focus(); });
    expect(document.activeElement).toBe(clear);

    act(() => { clear.click(); });

    // The button unmounts with the text; focus lands on the field, never on <body>.
    expect(container.querySelector('button[aria-label="Clear search"]')).toBeNull();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    expect(document.activeElement).toBe(input);
    // The caller's object ref still points at the field.
    expect(inputRef.current).toBe(input);

    // A callback ref is still handed the field.
    act(() => root?.unmount());
    root = createRoot(container);
    value = 'a';
    act(() => { renderInput(callbackRef); });
    expect(callbackRef).toHaveBeenLastCalledWith(container.querySelector('input[type="search"]'));
  });

  it('uses the kit control-fill surface, hides the native webkit cancel button, and prints counts at >= 11px', () => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <TooltipProvider>
          <SearchInput
            countLabel="3 of 12"
            label="Search shortcuts"
            onChange={() => undefined}
            onClear={() => undefined}
            placeholder="Search shortcuts"
            value="layer"
          />
        </TooltipProvider>,
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    if (!input) throw new Error('SearchInput did not render a search field.');
    const frame = input.parentElement;
    if (!frame) throw new Error('SearchInput did not render a frame.');

    // Matches kit inputs: borderless control-fill, no legacy recessed bg-input / border-control.
    const frameTokens = frame.className.split(/\s+/u);
    expect(frameTokens).toContain('bg-control-fill');
    expect(frameTokens).toContain('hover:bg-control-fill-hover');
    expect(frameTokens).not.toContain('bg-input');
    expect(frameTokens).not.toContain('border-control');
    expect(frameTokens).not.toContain('border');

    // Hides the browser's own webkit search-cancel × while keeping SearchInput's own clear button.
    expect(input.className).toContain('[&::-webkit-search-cancel-button]:hidden');
    expect(input.className).toContain('[&::-webkit-search-cancel-button]:appearance-none');
    expect(container.querySelector('button[aria-label="Clear search"]')).not.toBeNull();

    // Plain countLabel branch renders at 11px (never 10px).
    const plainCount = container.querySelector<HTMLSpanElement>('span.numeric');
    expect(plainCount?.textContent).toBe('3 of 12');
    expect(plainCount?.className).toContain('text-[11px]');
    expect(plainCount?.className).not.toContain('text-[10px]');

    // Tooltip countLabel branch also renders at 11px (never 10px).
    act(() => {
      root?.render(
        <TooltipProvider>
          <SearchInput
            countLabel="2/5"
            countTooltip="2 of 5 matching"
            label="Search recent files"
            onChange={() => undefined}
            onClear={() => undefined}
            placeholder="Search recent files"
            value="mug"
          />
        </TooltipProvider>,
      );
    });

    const tooltipCount = container.querySelector<HTMLSpanElement>('span.numeric');
    expect(tooltipCount?.textContent).toBe('2/5');
    expect(tooltipCount?.className).toContain('text-[11px]');
    expect(tooltipCount?.className).not.toContain('text-[10px]');
  });

  it('keeps the disabled readout on bg-control-fill without a hover highlight', () => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <TooltipProvider>
          <SearchInput
            disabled
            disabledTooltip="Open a document to search layers."
            label="Search layers"
            onChange={() => undefined}
            placeholder="Search layers"
            value=""
          />
        </TooltipProvider>,
      );
    });

    const box = container.querySelector<HTMLDivElement>('[role="searchbox"][aria-disabled="true"]');
    expect(box).not.toBeNull();
    const tokens = (box?.className ?? '').split(/\s+/u);
    expect(tokens).toContain('bg-control-fill');
    expect(tokens).not.toContain('bg-input');
    expect(tokens).not.toContain('border-control');
    expect(tokens).not.toContain('hover:bg-control-fill-hover');
  });

  it('clears on the first Escape, blurs on the second, and leaves a claimed Escape alone', () => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    let value = 'sky';
    const onClear = vi.fn(() => { value = ''; render(); });
    const outer = vi.fn();
    const claimed = vi.fn((event: { key: string; preventDefault: () => void }) => { if (event.key === 'Escape') event.preventDefault(); });
    let claim = false;
    function render() {
      root?.render(<div onKeyDown={outer}>
        <SearchInput label="Search layers" onChange={() => undefined} onClear={onClear}
          onKeyDown={claim ? claimed : undefined} placeholder="Search" value={value} />
      </div>);
    }
    act(() => { render(); });
    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    if (!input) throw new Error('missing input');
    act(() => { input.focus(); });
    const press = () => act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

    press();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);

    press();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(input);

    value = 'sky';
    claim = true;
    act(() => { render(); input.focus(); });
    press();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input);
  });

  it('wraps the clear button in a Tooltip without changing its accessible name', () => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <TooltipProvider delayDuration={0}>
          <SearchInput
            clearLabel="Clear shortcut search"
            label="Search shortcuts"
            onChange={() => undefined}
            onClear={() => undefined}
            placeholder="Search shortcuts"
            value="layer"
          />
        </TooltipProvider>,
      );
    });

    const clear = container.querySelector<HTMLButtonElement>('button[aria-label="Clear shortcut search"]');
    if (!clear) throw new Error('SearchInput did not render its clear button.');
    expect(clear.getAttribute('aria-label')).toBe('Clear shortcut search');
    expect(clear.getAttribute('data-state')).toBe('closed');

    act(() => { clear.focus(); });

    const tooltip = document.querySelector('[data-gimpshop-tooltip="true"] [role="tooltip"]');
    expect(tooltip?.textContent).toBe('Clear shortcut search');
    expect(clear.getAttribute('aria-label')).toBe('Clear shortcut search');
  });
});
