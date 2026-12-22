// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST_FOCUS_SETTLE_MS, LOST_FOCUS_WAIT_MS, useLostFocusLanding } from './useLostFocusLanding';
import { passTime, skippableClock } from '@/test/skippableClock';

beforeEach(skippableClock);

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.useRealTimers(); });

/** A project page in miniature: the band, a need-you line with a button, a first row and a grid of tiles. */
function page() {
  const root = document.createElement('div');
  root.tabIndex = -1;
  root.innerHTML = `
    <section data-catalogue-band="checking" tabindex="-1"><button data-keep>Keep 4</button></section>
    <div data-line><button data-put-back>Put Back</button></div>
    <div data-first-row-tiles="true">
      <div data-tile="a"><button data-project-photo-target="a" tabindex="0">a</button></div>
      <div data-tile="b"><button data-project-photo-target="b" tabindex="0">b</button></div>
    </div>
    <div data-project-doc-grid="true">
      <div data-tile="c"><button data-project-photo-target="c" tabindex="0">c</button><button data-not-this-one tabindex="0">Not This One</button></div>
      <div data-tile="d"><button data-project-photo-target="d" tabindex="-1">d</button></div>
    </div>`;
  document.body.append(root);
  const outside = document.createElement('button');
  document.body.append(outside);
  renderHook(() => useLostFocusLanding({ current: root }));
  const get = (selector: string) => root.querySelector<HTMLElement>(selector)!;
  return { root, outside, get, band: get('[data-catalogue-band]') };
}
/** Mutation records are delivered after the current task's microtasks, and the landing looks a moment after them. */
const settle = () => passTime(LOST_FOCUS_SETTLE_MS + 20);
/** Long enough for the change to be seen, too short for the landing to have looked. */
const seen = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });

describe('useLostFocusLanding', () => {
  it('lands on the band when the pressed control takes its own line away', async () => {
    const { get, band } = page();
    get('[data-put-back]').focus();
    get('[data-line]').remove();
    expect(document.activeElement).toBe(document.body);
    await settle();
    expect(document.activeElement).toBe(band);
  });

  it('hands a leaving tile\'s focus to the tab stop of the same line or grid', async () => {
    const { get } = page();
    get('[data-project-photo-target="a"]').focus();
    get('[data-tile="a"]').remove();
    await settle();
    expect(document.activeElement).toBe(get('[data-project-photo-target="b"]'));

    get('[data-not-this-one]').focus();
    get('[data-tile="c"]').remove();
    await settle();
    // The grid has no tab stop left (its roving stop went with the tile), so the band takes it.
    expect(document.activeElement).toBe(get('[data-catalogue-band]'));
  });

  it('goes to the grid when the drafts bar over it is discarded and there is no band', async () => {
    const { root, get, band } = page();
    band.remove();
    root.insertAdjacentHTML('afterbegin', '<section data-ask-set-grid-bar="true" tabindex="-1"><button data-discard>Discard</button></section>');
    get('[data-discard]').focus();
    get('[data-ask-set-grid-bar]').remove();
    await settle();
    expect(document.activeElement).toBe(get('[data-project-photo-target="c"]'));
  });

  it('waits for a band the page is redrawing, and gives up after the wait', async () => {
    const { root, get, band } = page();
    get('[data-keep]').focus();
    band.remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
    const redrawn = document.createElement('section');
    redrawn.setAttribute('data-catalogue-band', 'settled');
    redrawn.tabIndex = -1;
    root.prepend(redrawn);
    await settle();
    expect(document.activeElement).toBe(redrawn);

    // Lost again, and this time nothing returns in time.
    redrawn.remove();
    await settle();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(Date.now() + LOST_FOCUS_WAIT_MS + 1);
    const late = redrawn.cloneNode() as HTMLElement;
    root.prepend(late);
    await settle();
    expect(document.activeElement).toBe(document.body);
    now.mockRestore();
  });

  it('leaves the first turn to a control that places focus itself when it goes', async () => {
    const { get, band } = page();
    get('[data-put-back]').focus();
    get('[data-line]').remove();
    await seen();
    // Not yet: an Undo that goes hands focus to a photo in this moment, and must not find it already moved.
    expect(document.activeElement).toBe(document.body);
    get('[data-project-photo-target="d"]').focus();
    await settle();
    expect(document.activeElement).toBe(get('[data-project-photo-target="d"]'));
    expect(document.activeElement).not.toBe(band);
  });

  it('counts the first turn from the loss, not from an earlier change that armed the look', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { root, get, band } = page();
    get('[data-put-back]').focus();
    // A late seat redraws part of the page, which arms the landing's look.
    root.append(document.createElement('p'));
    await vi.advanceTimersByTimeAsync(LOST_FOCUS_SETTLE_MS - 10);
    // Just before that look is due the control leaves, and the page's own hand-off comes a frame later.
    get('[data-line]').remove();
    const neighbour = get('[data-project-photo-target="d"]');
    setTimeout(() => { if (document.activeElement === document.body) neighbour.focus(); }, 16);
    await vi.advanceTimersByTimeAsync(LOST_FOCUS_SETTLE_MS + 50);
    expect(document.activeElement).toBe(neighbour);
    expect(document.activeElement).not.toBe(band);
  });

  it('lands after a dialog closes only when the control that opened it has gone', async () => {
    const { get, band } = page();
    const dialog = () => { const node = document.createElement('div'); node.innerHTML = '<button>Keep</button>'; document.body.append(node); return node; };
    // Opened from a tile that is still there: the dialog's own return of focus stands, and nothing is moved.
    get('[data-project-photo-target="a"]').focus();
    const first = dialog();
    first.querySelector('button')!.focus();
    first.remove();
    await settle();
    expect(document.activeElement).toBe(document.body);

    // Opened from a tile that was kept while the dialog was open: its neighbour takes focus.
    get('[data-project-photo-target="a"]').focus();
    const second = dialog();
    second.querySelector('button')!.focus();
    get('[data-tile="a"]').remove();
    second.remove();
    await settle();
    expect(document.activeElement).toBe(get('[data-project-photo-target="b"]'));
    expect(document.activeElement).not.toBe(band);
  });

  it('leaves a closing dialog to return focus itself, and lands on the next tile once it has gone without one', async () => {
    const { get, band } = page();
    // A photo removed from a dialog opened from its own tile: the tile is gone and the dialog is closing (Radix keeps
    // it mounted, marked closed, through its exit).
    get('[data-not-this-one]').focus();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('data-state', 'open');
    dialog.innerHTML = '<button>Remove</button>';
    document.body.append(dialog);
    dialog.querySelector('button')!.focus();
    dialog.setAttribute('data-state', 'closed');
    get('[data-tile="c"]').remove();
    // The grid's roving tab stop moves to the removed photo's neighbour.
    get('[data-project-photo-target="d"]').tabIndex = 0;
    dialog.querySelector('button')!.remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
    expect(document.activeElement).not.toBe(band);
    // It leaves and returns focus nowhere: the landing looks again and takes the neighbour, not the band.
    dialog.remove();
    await settle();
    expect(document.activeElement).toBe(get('[data-project-photo-target="d"]'));
    expect(document.activeElement).not.toBe(band);
  });

  it('an open popover on the page does not hold a lost focus on nothing', async () => {
    const { get, band } = page();
    const popover = document.createElement('div');
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('data-state', 'open');
    document.body.append(popover);
    get('[data-put-back]').focus();
    get('[data-line]').remove();
    await settle();
    expect(document.activeElement).toBe(band);
  });

  it('takes focus back from the workspace behind the page, where a dialog leaves it when its opener is gone', async () => {
    const { root, get } = page();
    const workspace = document.createElement('section');
    workspace.id = 'canvas-workspace';
    workspace.tabIndex = -1;
    root.replaceWith(workspace);
    workspace.append(root);
    const layer = document.createElement('div');
    layer.setAttribute('role', 'dialog');
    layer.innerHTML = '<button>Cancel</button>';
    get('[data-keep]').focus();
    document.body.append(layer);
    layer.querySelector('button')!.focus();
    layer.remove();
    workspace.focus();
    await settle();
    expect(document.activeElement).toBe(get('[data-keep]'));
  });

  it('leaves focus alone when a control outside the page and outside any layer goes', async () => {
    const { outside, get } = page();
    get('[data-keep]').focus();
    outside.focus();
    outside.remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it('falls back to Back to Projects once the band has not returned in time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { root, get, band } = page();
    const back = document.createElement('button');
    back.setAttribute('data-project-detail-back', 'true');
    root.append(back);
    get('[data-keep]').focus();
    band.remove();
    await vi.advanceTimersByTimeAsync(LOST_FOCUS_SETTLE_MS + 20);
    expect(document.activeElement).toBe(document.body);
    await vi.advanceTimersByTimeAsync(LOST_FOCUS_WAIT_MS + 20);
    expect(document.activeElement).toBe(back);
  });

  it('moves nothing while focus is somewhere else, or when the page merely redraws', async () => {
    const { root, outside, get } = page();
    get('[data-put-back]').focus();
    outside.focus();
    get('[data-line]').remove();
    await settle();
    expect(document.activeElement).toBe(outside);

    // Focus left for the page background by a click, and the last holder is still on the page.
    get('[data-keep]').focus();
    get('[data-keep]').blur();
    root.append(document.createElement('p'));
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});
