// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  lastProjectTileSpot, nearestShownPhoto, projectFocusUnclaimed, projectSpotLanding, projectTileSpot, rememberProjectTileSpot,
} from './projectTileSpot';

afterEach(() => { document.body.innerHTML = ''; });

const tile = (id: string) => `<div data-project-doc-tile="${id}"><button data-project-photo-target="${id}"></button></div>`;
function page() {
  document.body.innerHTML = `<section id="canvas-workspace" tabindex="-1"><div data-page>
    <div data-need-you-row><div data-need-you-group="blur">${tile('a')}${tile('b')}${tile('c')}</div><div data-need-you-group="edge">${tile('d')}</div></div>
    <div data-project-families-grid><div data-product-family-row="door">${tile('b')}${tile('x')}</div><div data-product-family-loose>${tile('a')}</div></div>
    <button data-toolbar></button></div></section>`;
  const root = document.querySelector<HTMLElement>('[data-page]')!;
  const at = (host: string, id: string) => root.querySelector<HTMLElement>(`[${host}] [data-project-photo-target="${id}"]`)!;
  return { root, at };
}

describe('projectTileSpot', () => {
  it('names the copy of a photo drawn twice, with its own group first', () => {
    const { root, at } = page();
    const inRow = projectTileSpot(at('data-need-you-row', 'b'))!;
    const inGroup = projectTileSpot(at('data-project-families-grid', 'b'))!;
    expect(inRow.neighbours).toEqual(['c', 'a', 'd']);
    expect(inGroup.neighbours).toEqual(['x', 'a']);
    expect(projectSpotLanding(root, inRow)).toBe(at('data-need-you-row', 'b'));
    expect(projectSpotLanding(root, inGroup)).toBe(at('data-project-families-grid', 'b'));
    at('data-need-you-row', 'b').closest('[data-project-doc-tile]')!.remove();
    expect(projectSpotLanding(root, inRow)).toBe(at('data-need-you-row', 'c'));
    at('data-need-you-row', 'c').closest('[data-project-doc-tile]')!.remove();
    expect(projectSpotLanding(root, inRow)).toBe(at('data-need-you-row', 'a'));
  });

  it('remembers the last tile touched, and only by its photo once a control in no tile is used', () => {
    const { root, at } = page();
    rememberProjectTileSpot(root, at('data-need-you-row', 'a'));
    expect(lastProjectTileSpot(root, 'a')?.id).toBe('a');
    expect(lastProjectTileSpot(root, 'b')).toBeNull();
    rememberProjectTileSpot(root, root.querySelector('[data-toolbar]'));
    expect(lastProjectTileSpot(root)).toBeNull();
    expect(lastProjectTileSpot(root, 'a')?.id).toBe('a');
  });

  it('finds the nearest shown photo: later in the group, then earlier, then the rest', () => {
    const groups = [['a', 'b', 'c'], ['d']];
    const shown = (...ids: string[]) => (id: string) => ids.includes(id);
    expect(nearestShownPhoto(groups, 'b', shown('a', 'c', 'd'))).toBe('c');
    expect(nearestShownPhoto(groups, 'c', shown('a', 'b', 'd'))).toBe('b');
    expect(nearestShownPhoto(groups, 'b', shown('d'))).toBe('d');
    expect(nearestShownPhoto(groups, 'b', shown())).toBeNull();
    expect(nearestShownPhoto(groups, 'gone', shown('a'))).toBeNull();
  });

  it('counts focus on <body> and on the workspace behind the page as nobody\'s', () => {
    const { root, at } = page();
    expect(projectFocusUnclaimed(root)).toBe(true);
    document.getElementById('canvas-workspace')!.focus();
    expect(projectFocusUnclaimed(root)).toBe(true);
    at('data-need-you-row', 'a').focus();
    expect(projectFocusUnclaimed(root)).toBe(false);
  });
});
