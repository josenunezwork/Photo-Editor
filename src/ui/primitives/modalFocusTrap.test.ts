// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { tabbableElementsIn, trapModalTabKey } from './modalFocusTrap';

afterEach(() => {
  document.body.innerHTML = '';
});

function createTabEvent(shiftKey = false): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
}

describe('tabbableElementsIn', () => {
  it('returns enabled buttons, links, form controls, summary, and non-negative tabindex elements in DOM order', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <button id="btn">Action</button>
      <button id="btn-disabled" disabled>Disabled</button>
      <a id="link" href="https://example.test">Docs</a>
      <a id="link-no-href">Plain anchor</a>
      <input id="text" type="text" />
      <input id="hidden-input" type="hidden" />
      <input id="disabled-input" disabled />
      <select id="select"><option>A</option></select>
      <textarea id="textarea"></textarea>
      <details open><summary id="summary">More</summary></details>
      <div id="custom" tabindex="0">Focusable</div>
      <div id="programmatic" tabindex="-1">Not tabbable</div>
      <button id="neg-btn" tabindex="-1">Negative button</button>
      <fieldset disabled><button id="fieldset-btn">In disabled fieldset</button></fieldset>
    `;
    document.body.append(root);

    expect(tabbableElementsIn(root).map((el) => el.id)).toEqual([
      'btn',
      'link',
      'text',
      'select',
      'textarea',
      'summary',
      'custom',
    ]);
  });

  it('skips hidden, inert, aria-hidden, display:none, and visibility:hidden elements and subtrees', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <button id="visible-first">First</button>
      <div hidden><button id="inside-hidden">Hidden</button></div>
      <div inert><input id="inside-inert" type="text" /></div>
      <div aria-hidden="true"><a id="inside-aria-hidden" href="#x">Aria hidden</a></div>
      <div style="display: none"><button id="inside-display-none">Display none</button></div>
      <div style="visibility: hidden">
        <button id="inside-vis-hidden">Vis hidden</button>
        <button id="vis-override" style="visibility: visible">Vis override</button>
      </div>
      <details>
        <summary id="closed-summary">Details</summary>
        <a id="inside-closed-details" href="#details">Hidden detail link</a>
      </details>
      <button id="visible-last">Last</button>
    `;
    document.body.append(root);

    expect(tabbableElementsIn(root).map((el) => el.id)).toEqual([
      'visible-first',
      'vis-override',
      'closed-summary',
      'visible-last',
    ]);
  });

  it('returns an empty list for null', () => {
    expect(tabbableElementsIn(null)).toEqual([]);
  });
});

describe('trapModalTabKey', () => {
  it('wraps Tab from last to first and Shift+Tab from first to last', () => {
    const root = document.createElement('div');
    root.tabIndex = -1;
    root.innerHTML = `
      <button id="first">First</button>
      <input id="middle" type="text" />
      <a id="last" href="#end">Last</a>
    `;
    document.body.append(root);

    const first = root.querySelector<HTMLElement>('#first')!;
    const middle = root.querySelector<HTMLElement>('#middle')!;
    const last = root.querySelector<HTMLElement>('#last')!;

    last.focus();
    const forwardWrap = createTabEvent(false);
    expect(trapModalTabKey(forwardWrap, root)).toBe(true);
    expect(forwardWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    const backwardWrap = createTabEvent(true);
    expect(trapModalTabKey(backwardWrap, root)).toBe(true);
    expect(backwardWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    middle.focus();
    const middleForward = createTabEvent(false);
    expect(trapModalTabKey(middleForward, root)).toBe(false);
    expect(middleForward.defaultPrevented).toBe(false);
  });

  it('moves focus into the modal when activeElement is on the root container or outside', () => {
    const outside = document.createElement('button');
    outside.id = 'outside';
    const root = document.createElement('div');
    root.tabIndex = -1;
    root.innerHTML = `<button id="first">First</button><button id="last">Last</button>`;
    document.body.append(outside, root);

    const first = root.querySelector<HTMLElement>('#first')!;
    const last = root.querySelector<HTMLElement>('#last')!;

    root.focus();
    const fromRootForward = createTabEvent(false);
    expect(trapModalTabKey(fromRootForward, root)).toBe(true);
    expect(document.activeElement).toBe(first);

    root.focus();
    const fromRootBackward = createTabEvent(true);
    expect(trapModalTabKey(fromRootBackward, root)).toBe(true);
    expect(document.activeElement).toBe(last);

    outside.focus();
    const fromOutside = createTabEvent(false);
    expect(trapModalTabKey(fromOutside, root)).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it('keeps focus on the root when no tabbable descendants exist and ignores non-Tab keys', () => {
    const root = document.createElement('div');
    root.tabIndex = -1;
    root.innerHTML = `<p>Loading…</p>`;
    document.body.append(root);

    const tab = createTabEvent(false);
    expect(trapModalTabKey(tab, root)).toBe(true);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(root);

    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    expect(trapModalTabKey(escape, root)).toBe(false);
    expect(escape.defaultPrevented).toBe(false);
  });
});
