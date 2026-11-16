// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { layerPanelOwnsControl } from './layerPanelControl';

it('accepts the body control and its own header Find while refusing another panel or header action', () => {
  const host = document.createElement('div');
  host.innerHTML = '<section><header><div data-layer-header-actions><button data-layer-find-tools="reveal"></button><button></button></div></header><div data-layer-search-query><button></button></div></section><section><header><div data-layer-header-actions><button data-layer-find-tools="reveal"></button></div></header></section>';
  const panel = host.querySelector<HTMLElement>('[data-layer-search-query]')!;
  const buttons = host.querySelectorAll('button');
  expect(layerPanelOwnsControl(panel, buttons[0]!)).toBe(true);
  expect(layerPanelOwnsControl(panel, buttons[1]!)).toBe(false);
  expect(layerPanelOwnsControl(panel, buttons[2]!)).toBe(true);
  expect(layerPanelOwnsControl(panel, buttons[3]!)).toBe(false);
  const moved = document.createElement('section');
  moved.append(panel);
  expect(layerPanelOwnsControl(panel, buttons[0]!)).toBe(false);
});
