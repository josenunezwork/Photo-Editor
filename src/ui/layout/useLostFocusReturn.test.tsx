// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOST_FOCUS_RETURN_MS } from './lostFocusReturn';
import { useLostFocusReturn } from './useLostFocusReturn';

const byId = (id: string) => document.getElementById(id)!;

/** jsdom lays nothing out: everything in the page without `hidden` counts as shown. */
beforeEach(async () => {
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  });
  document.body.innerHTML = `
    <div id="shell">
      <main>
        <div><div id="canvas-workspace" tabindex="-1"></div></div>
        <aside id="dock"><button id="first">Layers</button>
          <div id="section"><div id="row"><button id="add">Add frame</button></div><button id="after">Next</button></div>
        </aside>
        <div id="strip"><button id="dismiss">Dismiss</button></div>
        <section data-ask-experience="true"><button id="ask">Idea</button></section>
      </main>
    </div>`;
  renderHook(() => useLostFocusReturn({ current: byId('shell') }));
  // The watcher loads on demand; it is up once its module has arrived.
  await act(async () => { await import('./lostFocusReturn'); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

const settle = () => act(() => new Promise<void>(resolve => { setTimeout(resolve, LOST_FOCUS_RETURN_MS + 60); }));
const press = (id: string, change: () => void) => { byId(id).focus(); fireEvent.keyDown(byId(id), { key: 'Enter' }); change(); };

describe('useLostFocusReturn', () => {
  it('lands on what replaced a pressed button that left', async () => {
    press('add', () => { byId('row').innerHTML = '<button id="replacement">Add</button><button>Remove</button>'; });
    await settle();
    expect(document.activeElement?.id).toBe('replacement');
  });

  it('climbs to the nearest part that still holds a control, at the same place in it', async () => {
    press('add', () => { byId('row').remove(); });
    await settle();
    expect(document.activeElement?.id).toBe('after');
  });

  it('hands the canvas focus when the whole strip has gone', async () => {
    press('dismiss', () => { byId('strip').remove(); });
    await settle();
    expect(document.activeElement?.id).toBe('canvas-workspace');
  });

  it('gives a control its focus back once a document change no longer holds the shell inert', async () => {
    const shell = byId('shell');
    press('first', () => { shell.setAttribute('inert', ''); byId('first').blur(); });
    await settle();
    expect(document.activeElement).toBe(document.body);
    shell.removeAttribute('inert');
    await settle();
    expect(document.activeElement?.id).toBe('first');
  });

  it('leaves focus alone after a pointer press, a plain blur, or when the surface placed it', async () => {
    byId('add').focus();
    fireEvent.pointerDown(byId('add'));
    byId('add').remove();
    await settle();
    expect(document.activeElement).toBe(document.body);

    press('after', () => { byId('after').blur(); byId('row').append('changed'); });
    await settle();
    expect(document.activeElement).toBe(document.body);

    press('after', () => { byId('after').remove(); byId('first').focus(); });
    await settle();
    expect(document.activeElement?.id).toBe('first');
  });

  it('stays out of Ask and out from under an open dialog, then acts when the dialog leaves', async () => {
    press('ask', () => { byId('ask').remove(); });
    await settle();
    expect(document.activeElement).toBe(document.body);

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    press('add', () => { byId('add').remove(); });
    await settle();
    expect(document.activeElement).toBe(document.body);
    dialog.remove();
    await settle();
    expect(document.activeElement?.id).toBe('after');
  });
});
