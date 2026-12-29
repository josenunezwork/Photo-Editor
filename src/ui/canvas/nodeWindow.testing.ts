/**
 * For tests: a window beside Node's own byte arrays. Vitest's jsdom environment has foreign ones, and the app refuses
 * recovery copies that hold them. Import it first: the app's modules listen on the window as they load.
 */
// @ts-expect-error The package brings no types.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html>', { url: 'http://localhost/' }).window as Window & typeof globalThis;
const { localStorage, sessionStorage } = dom;
for (const [name, value] of Object.entries({
  document: dom.document, Event: dom.Event, CustomEvent: dom.CustomEvent, Storage: dom.Storage, localStorage, sessionStorage,
  HTMLElement: dom.HTMLElement, HTMLIFrameElement: dom.HTMLIFrameElement, Element: dom.Element, Node: dom.Node,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom), dispatchEvent: dom.dispatchEvent.bind(dom),
  window: globalThis,
})) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
