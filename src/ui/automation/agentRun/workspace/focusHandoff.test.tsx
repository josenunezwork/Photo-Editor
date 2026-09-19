// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';

import {
  applyFocusHandoff,
  focusHandoffTypingActive,
  readFocusHandoffTarget,
  resolveFocusHandoff,
  useFocusHandoffs,
  type FocusHandoffScheduler,
  type FocusHandoffTarget,
} from './focusHandoff';

afterEach(cleanup);

type Name = 'primary' | 'fallback' | 'absent';

function stubTarget(): FocusHandoffTarget & {
  focusCalls: (FocusOptions | undefined)[];
  scrollCalls: (ScrollIntoViewOptions | undefined)[];
} {
  const focusCalls: (FocusOptions | undefined)[] = [];
  const scrollCalls: (ScrollIntoViewOptions | undefined)[] = [];
  return {
    focus: (options?: FocusOptions) => focusCalls.push(options),
    focusCalls,
    scrollCalls,
    scrollIntoView: (options?: ScrollIntoViewOptions) =>
      scrollCalls.push(options),
  };
}

describe('focus handoff resolution', () => {
  it('focuses a named target with a plain focus() when scrolling is not suppressed', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    expect(applyFocusHandoff<Name>('primary', read)).toBe(true);
    expect(primary.focusCalls).toEqual([undefined]);
    expect(primary.scrollCalls).toEqual([]);
  });

  it('passes preventScroll through only when the handoff asks for it', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    applyFocusHandoff<Name>({ preventScroll: true, target: 'primary' }, read);
    expect(primary.focusCalls).toEqual([{ preventScroll: true }]);
    // Suppressing the browser's own scroll implies the gentlest replacement,
    // so focus is never left on a target below the fold.
    expect(primary.scrollCalls).toEqual([{ block: 'nearest' }]);
  });

  it('lets a handoff opt out of the implied scroll entirely', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    applyFocusHandoff<Name>(
      { preventScroll: true, scrollIntoView: false, target: 'primary' },
      read,
    );
    expect(primary.focusCalls).toEqual([{ preventScroll: true }]);
    expect(primary.scrollCalls).toEqual([]);
  });

  it('scrolls the focused target into view after focusing it', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    applyFocusHandoff<Name>(
      {
        preventScroll: true,
        scrollIntoView: { block: 'nearest' },
        target: 'primary',
      },
      read,
    );
    expect(primary.focusCalls).toEqual([{ preventScroll: true }]);
    expect(primary.scrollCalls).toEqual([{ block: 'nearest' }]);
  });

  it('aligns review inside its panel without scrolling outer editor chrome', () => {
    const { container } = render(<main><div data-review-scroll><h3 tabIndex={-1}>Review</h3></div></main>);
    const outer = container.querySelector('main')!;
    const panel = container.querySelector<HTMLElement>('[data-review-scroll]')!;
    const heading = screen.getByRole('heading');
    outer.scrollTop = 7;
    panel.scrollTop = 120;
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect);
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({ top: 450, bottom: 470 } as DOMRect);
    const globalScroll = vi.fn();
    heading.scrollIntoView = globalScroll;
    expect(resolveFocusHandoff({
      target: 'primary', preventScroll: true, scrollIntoView: { block: 'start' },
      scrollWithin: '[data-review-scroll]',
    }, () => heading)).toBe('moved');
    expect(document.activeElement).toBe(heading);
    expect(panel.scrollTop).toBe(470);
    expect(outer.scrollTop).toBe(7);
    expect(globalScroll).not.toHaveBeenCalled();
  });

  it('falls through an ordered candidate list to the first mounted target', () => {
    const fallback = stubTarget();
    const read = (name: Name) => (name === 'fallback' ? fallback : null);
    expect(
      applyFocusHandoff<Name>({ target: ['primary', 'fallback'] }, read),
    ).toBe(true);
    expect(fallback.focusCalls).toEqual([undefined]);
  });

  it('prefers the earlier candidate when both are mounted', () => {
    const primary = stubTarget();
    const fallback = stubTarget();
    const read = (name: Name) =>
      name === 'primary' ? primary : name === 'fallback' ? fallback : null;
    applyFocusHandoff<Name>({ target: ['primary', 'fallback'] }, read);
    expect(primary.focusCalls).toHaveLength(1);
    expect(fallback.focusCalls).toHaveLength(0);
  });

  it('reports no handoff for a null request or an unmounted target', () => {
    const read = () => null;
    expect(applyFocusHandoff<Name>(null, read)).toBe(false);
    expect(applyFocusHandoff<Name>('absent', read)).toBe(false);
    expect(readFocusHandoffTarget<Name>('absent', read)).toBeNull();
  });

  it('reads a candidate without moving focus', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    expect(readFocusHandoffTarget<Name>('primary', read)).toBe(primary);
    expect(primary.focusCalls).toEqual([]);
  });

  it('names why a handoff did nothing', () => {
    const read = () => null;
    expect(resolveFocusHandoff<Name>(null, read)).toBe('no-request');
    expect(resolveFocusHandoff<Name>('absent', read)).toBe('no-target');
  });
});

describe('typing detection', () => {
  it('counts every surface a person composes in', () => {
    expect(focusHandoffTypingActive({ tagName: 'TEXTAREA' })).toBe(true);
    expect(focusHandoffTypingActive({ tagName: 'input', type: 'text' })).toBe(
      true,
    );
    expect(focusHandoffTypingActive({ tagName: 'INPUT', type: 'search' })).toBe(
      true,
    );
    expect(focusHandoffTypingActive({ tagName: 'INPUT', type: 'number' })).toBe(
      true,
    );
    // An <input> with no type attribute is a text field.
    expect(focusHandoffTypingActive({ tagName: 'INPUT' })).toBe(true);
    expect(focusHandoffTypingActive({ isContentEditable: true })).toBe(true);
  });

  it('counts nothing a person merely has focus on', () => {
    expect(focusHandoffTypingActive(null)).toBe(false);
    expect(focusHandoffTypingActive(undefined)).toBe(false);
    expect(focusHandoffTypingActive({ tagName: 'BUTTON' })).toBe(false);
    expect(focusHandoffTypingActive({ tagName: 'SELECT' })).toBe(false);
    expect(
      focusHandoffTypingActive({ tagName: 'INPUT', type: 'checkbox' }),
    ).toBe(false);
    expect(focusHandoffTypingActive({ tagName: 'INPUT', type: 'button' })).toBe(
      false,
    );
    // Nothing is lost by taking focus from a field that cannot be edited.
    expect(
      focusHandoffTypingActive({ readOnly: true, tagName: 'TEXTAREA' }),
    ).toBe(false);
  });
});

describe('typing protection', () => {
  const typing = { readActiveElement: () => ({ tagName: 'TEXTAREA' }) };

  it('declines to take focus out of a field the operator is typing in', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    expect(resolveFocusHandoff<Name>('primary', read, typing)).toBe(
      'kept-typing',
    );
    expect(primary.focusCalls).toEqual([]);
    expect(applyFocusHandoff<Name>('primary', read, typing)).toBe(false);
  });

  it('hands focus over anyway when the handoff explicitly asks to', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    expect(
      resolveFocusHandoff<Name>(
        { target: 'primary', whileTyping: 'steal' },
        read,
        typing,
      ),
    ).toBe('moved');
    expect(primary.focusCalls).toEqual([undefined]);
  });

  it('hands focus over when the operator is merely on a control', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    expect(
      resolveFocusHandoff<Name>('primary', read, {
        readActiveElement: () => ({ tagName: 'BUTTON' }),
      }),
    ).toBe('moved');
    expect(primary.focusCalls).toEqual([undefined]);
  });

  it('keeps an open nested focus layer in control of its buttons', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    const active = {
      closest: (selector: string) =>
        selector.includes('data-gimpshop-focus-layer') ? {} : null,
      tagName: 'BUTTON',
    };
    expect(
      resolveFocusHandoff<Name>('primary', read, {
        readActiveElement: () => active,
      }),
    ).toBe('kept-focus-layer');
    expect(primary.focusCalls).toEqual([]);
  });

  it('does not let an explicit typing override escape an open nested focus layer', () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === 'primary' ? primary : null);
    expect(
      resolveFocusHandoff<Name>(
        { target: 'primary', whileTyping: 'steal' },
        read,
        {
          readActiveElement: () => ({
            closest: () => ({}),
            tagName: 'BUTTON',
          }),
        },
      ),
    ).toBe('kept-focus-layer');
    expect(primary.focusCalls).toEqual([]);
  });

  it('re-focuses the very field being typed in, which steals nothing', () => {
    const field = { ...stubTarget(), tagName: 'TEXTAREA' };
    const read = (name: Name) => (name === 'primary' ? field : null);
    expect(
      resolveFocusHandoff<Name>('primary', read, {
        readActiveElement: () => field,
      }),
    ).toBe('moved');
    expect(field.focusCalls).toEqual([undefined]);
  });

  it('reports no target ahead of the typing guard', () => {
    // "There is nowhere to hand focus to" and "the operator is busy" call for
    // different follow-ups, so the outcome must not conflate them.
    expect(resolveFocusHandoff<Name>('absent', () => null, typing)).toBe(
      'no-target',
    );
  });
});

describe('useFocusHandoffs', () => {
  function Harness({
    schedule,
    onReady,
    showFallbackOnly = false,
  }: {
    readonly schedule: FocusHandoffScheduler;
    readonly onReady: (focus: ReturnType<typeof useFocusHandoffs<Name>>) => void;
    readonly showFallbackOnly?: boolean;
  }) {
    const focus = useFocusHandoffs<Name>(schedule);
    useEffect(() => onReady(focus), [focus, onReady]);
    return (
      <div>
        {showFallbackOnly ? null : (
          <button ref={focus.bind('primary')} type="button">
            Primary
          </button>
        )}
        <button ref={focus.bind('fallback')} type="button">
          Fallback
        </button>
      </div>
    );
  }

  it('hands focus to a bound element on the scheduled frame, not before', () => {
    const frames: (() => void)[] = [];
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => frames.push(callback)}
      />,
    );
    handles.current?.afterFrame({ preventScroll: true, target: 'primary' });
    expect(document.activeElement).toBe(document.body);
    frames.forEach((frame) => frame());
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Primary' }),
    );
  });

  it('resolves a thunk handoff inside the frame so late bookkeeping wins', () => {
    const frames: (() => void)[] = [];
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => frames.push(callback)}
      />,
    );
    let pending: Name | null = 'primary';
    handles.current?.afterFrame(() => {
      const next = pending;
      pending = null;
      return next;
    });
    pending = 'fallback';
    frames.forEach((frame) => frame());
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Fallback' }),
    );
    expect(pending).toBeNull();
  });

  it('falls back to the next candidate when the preferred one is unmounted', () => {
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
        showFallbackOnly
      />,
    );
    expect(handles.current?.now({ target: ['primary', 'fallback'] })).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Fallback' }),
    );
  });

  it('keeps one stable ref callback per name so binding never re-runs', () => {
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
      />,
    );
    expect(handles.current?.bind('primary')).toBe(handles.current?.bind('primary'));
    expect(handles.current?.bind('primary')).not.toBe(handles.current?.bind('fallback'));
  });

  it('forgets an unmounted target instead of focusing a detached node', () => {
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    const view = render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
      />,
    );
    expect(handles.current?.peek('primary')).not.toBeNull();
    view.rerender(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
        showFallbackOnly
      />,
    );
    expect(handles.current?.peek('primary')).toBeNull();
    expect(handles.current?.now('primary')).toBe(false);
  });

  it('defaults to a real animation frame when no scheduler is injected', () => {
    const raf = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation(() => 0);
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={undefined as unknown as FocusHandoffScheduler}
      />,
    );
    handles.current?.afterFrame('primary');
    expect(raf).toHaveBeenCalledTimes(1);
    raf.mockRestore();
  });

  it('keeps scheduled handoffs live after StrictMode replays effects', () => {
    const frames: (() => void)[] = [];
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } = { current: null };
    render(<StrictMode><Harness onReady={focus => { handles.current = focus; }} schedule={callback => frames.push(callback)} /></StrictMode>);
    handles.current?.afterFrame('primary');
    frames.forEach(frame => frame());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Primary' }));
  });

  it('does not run a scheduled handoff after its workspace unmounts', () => {
    const frames: (() => void)[] = [];
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    const view = render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => frames.push(callback)}
      />,
    );
    handles.current?.afterFrame('primary');
    view.unmount();
    frames.forEach((frame) => frame());
    expect(document.activeElement).toBe(document.body);
  });
});
