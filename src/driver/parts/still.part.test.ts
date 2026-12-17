// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import stillPart, { STILL_ATTRIBUTE, stillCss } from './still.part';

function installed() {
  return stillPart.install({ window, document, build: { mode: 'dev', agentic: false, sha: null } });
}

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('still', () => {
  it('adds one style element and the undo removes it, with no other DOM change', () => {
    document.body.innerHTML = '<main><input value="x"><p class="animate-slide-up-fade">hi</p></main>';
    const before = document.documentElement.outerHTML;
    const undo = installed().still!();

    const styles = document.querySelectorAll(`style[${STILL_ATTRIBUTE}]`);
    expect(styles).toHaveLength(1);
    expect(styles[0]!.parentElement).toBe(document.head);
    expect(styles[0]!.textContent).toContain('transition: none !important');
    expect(styles[0]!.textContent).toContain('animation: none !important');
    expect(styles[0]!.textContent).toContain('caret-color: transparent');
    expect(styles[0]!.textContent).not.toContain('scrollbar');
    styles[0]!.remove();
    expect(document.documentElement.outerHTML).toBe(before);
    document.head.appendChild(styles[0]!);

    undo();
    expect(document.querySelector(`style[${STILL_ATTRIBUTE}]`)).toBeNull();
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('keeps one element across calls and honours caret and scrollbars', () => {
    const driver = installed();
    driver.still!();
    const undo = driver.still!({ caret: false, scrollbars: true });
    const styles = document.querySelectorAll(`style[${STILL_ATTRIBUTE}]`);
    expect(styles).toHaveLength(1);
    expect(styles[0]!.textContent).not.toContain('caret-color');
    expect(styles[0]!.textContent).toContain('scrollbar-width: none');
    undo();
    expect(document.querySelectorAll(`style[${STILL_ATTRIBUTE}]`)).toHaveLength(0);
    expect(stillCss()).not.toContain('scrollbar');
  });
});

describe('clearToasts', () => {
  it("clicks each visible toast's own Dismiss control and nothing else", () => {
    document.body.innerHTML = `
      <div data-canvas-toast-stack="true">
        <div role="status"><div><span>Saved</span><button id="a-action">Undo</button><button id="a-dismiss">x</button></div></div>
        <div role="alert"><div><span>Failed</span><button id="b-dismiss">x</button></div></div>
      </div>
      <button id="elsewhere">Other</button>`;
    const clicked: string[] = [];
    for (const button of document.querySelectorAll('button')) button.addEventListener('click', () => clicked.push(button.id));
    installed().clearToasts!();
    expect(clicked).toEqual(['a-dismiss', 'b-dismiss']);
  });

  it('does nothing with no toasts', () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'click');
    installed().clearToasts!();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
