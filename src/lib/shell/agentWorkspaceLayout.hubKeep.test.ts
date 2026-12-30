// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beginHubKeep, hubKeepLetsThrough, hubKeepRunning, useAgentWorkspaceStore } from './agentWorkspaceLayout';

beforeEach(() => {
  useAgentWorkspaceStore.setState({ hubKeepCount: 0 });
  document.body.innerHTML = '<div data-project-detail><button id="page"></button></div><button id="card" data-project-card="p"></button><button id="other"></button>';
});
afterEach(() => { document.body.innerHTML = ''; });

const sent = (id: string, event: Event): Event => {
  document.getElementById(id)!.dispatchEvent(event);
  return event;
};

describe('a Keep running behind the project page', () => {
  it('holds until the last of its holders lets go, and each lets go once', () => {
    const batch = beginHubKeep(), photo = beginHubKeep();
    photo(); photo();
    expect(hubKeepRunning()).toBe(true);
    batch();
    expect(hubKeepRunning()).toBe(false);
  });

  it('lets presses and plain keys reach the page, and nothing else', () => {
    const press = () => sent('page', new MouseEvent('click', { bubbles: true }));
    expect(hubKeepLetsThrough(press())).toBe(false);
    const end = beginHubKeep();
    expect(hubKeepLetsThrough(press())).toBe(true);
    expect(hubKeepLetsThrough(sent('page', new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))).toBe(true);
    for (const chord of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      expect(hubKeepLetsThrough(sent('page', new KeyboardEvent('keydown', { key: 'z', bubbles: true, ...chord })))).toBe(false);
    }
    for (const type of ['drop', 'paste', 'dragover']) expect(hubKeepLetsThrough(sent('page', new Event(type, { bubbles: true })))).toBe(false);
    expect(hubKeepLetsThrough(sent('other', new MouseEvent('click', { bubbles: true })))).toBe(false);
    // A project's card leads to a page that refuses its own writes too; its keys and menu, which delete and rename, wait.
    expect(hubKeepLetsThrough(sent('card', new MouseEvent('click', { bubbles: true })))).toBe(true);
    expect(hubKeepLetsThrough(sent('card', new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true })))).toBe(false);
    expect(hubKeepLetsThrough(sent('card', new MouseEvent('contextmenu', { bubbles: true })))).toBe(false);
    end();
    expect(hubKeepLetsThrough(press())).toBe(false);
  });
});
