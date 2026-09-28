// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { isNarrowPanelOwnedFocus } from './narrowPanelFocus';

afterEach(() => document.body.replaceChildren());

function focusLayer(attributes: Record<string, string>): { layer: HTMLDivElement; option: HTMLButtonElement } {
  const layer = document.createElement('div');
  for (const [name, value] of Object.entries(attributes)) layer.setAttribute(name, value);
  const option = document.createElement('button');
  layer.append(option);
  document.body.append(layer);
  return { layer, option };
}

describe('narrow Inspector focus ownership', () => {
  it('keeps its content, open nested layers, and a connected Select while it closes', () => {
    const drawer = document.createElement('div');
    const inside = document.createElement('button');
    drawer.append(inside);
    document.body.append(drawer);
    const openSelect = focusLayer({ 'data-gimpshop-focus-layer': 'true', 'data-state': 'open', role: 'listbox' });
    const closingSelect = focusLayer({ 'data-gimpshop-focus-layer': 'true', 'data-state': 'closed', role: 'listbox' });
    const openDialog = focusLayer({ 'data-state': 'open', role: 'dialog' });
    const openAlert = focusLayer({ 'data-state': 'open', role: 'alertdialog' });

    expect(isNarrowPanelOwnedFocus(drawer, inside)).toBe(true);
    expect(isNarrowPanelOwnedFocus(drawer, openSelect.option)).toBe(true);
    expect(isNarrowPanelOwnedFocus(drawer, closingSelect.option)).toBe(true);
    expect(isNarrowPanelOwnedFocus(drawer, openDialog.option)).toBe(true);
    expect(isNarrowPanelOwnedFocus(drawer, openAlert.option)).toBe(true);
    closingSelect.layer.remove();
    expect(isNarrowPanelOwnedFocus(drawer, closingSelect.option)).toBe(false);
  });

  it('reclaims ordinary outside focus and does not admit unrelated closed portals', () => {
    const drawer = document.createElement('div');
    document.body.append(drawer);
    const outside = document.createElement('button');
    document.body.append(outside);
    const unmarkedList = focusLayer({ 'data-state': 'closed', role: 'listbox' });
    const markedMenu = focusLayer({ 'data-gimpshop-focus-layer': 'true', 'data-state': 'closed', role: 'menu' });
    const closedDialog = focusLayer({ 'data-state': 'closed', role: 'dialog' });

    expect(isNarrowPanelOwnedFocus(drawer, outside)).toBe(false);
    expect(isNarrowPanelOwnedFocus(drawer, unmarkedList.option)).toBe(false);
    expect(isNarrowPanelOwnedFocus(drawer, markedMenu.option)).toBe(false);
    expect(isNarrowPanelOwnedFocus(drawer, closedDialog.option)).toBe(false);
  });
});
