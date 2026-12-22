import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A project-screen notice (Keep, rename, add, failures) used to open a grid row above the hub, so the whole
// page, sidebar and header included, dropped 48 px under the pointer and jumped back when the notice left.
// The hub seat now floats like the editor seat: it takes no space, so nothing moves.

const CSS = readFileSync('src/index.css', 'utf8');

const HUB_SEAT = ".app-chrome[data-hub-open='true'] > .editor-notice-seat {";
const HUB_MAIN = ".app-chrome[data-hub-open='true'] > main {";
const EDITOR_SEAT = ".app-chrome[data-hub-open='false'] > .editor-notice-seat {";

const count = (needle: string) => CSS.split(needle).length - 1;
const body = (selector: string) => {
  const start = CSS.indexOf(selector);
  expect(start, selector).toBeGreaterThan(-1);
  return CSS.slice(start + selector.length, CSS.indexOf('}', start));
};

const EDITOR_SEAT_BODY = `
    align-content: flex-start;
    flex-direction: column;
    flex-wrap: nowrap;
    inset-inline: var(--toolbar-w) var(--editor-right-gutter, 0px);
    justify-content: flex-start;
    margin-inline: auto;
    max-height: 8rem;
    overflow-x: hidden;
    padding: 0.25rem 0;
    pointer-events: none;
    position: absolute;
    scrollbar-gutter: auto;
    top: calc(var(--topbar-h) + var(--optionsbar-h) + 2rem + 0.75rem);
    width: min(40rem, calc(100% - var(--toolbar-w) - var(--editor-right-gutter, 0px) - 1.5rem));
    z-index: var(--z-notice);
  `;

describe('hub notice seat', () => {
  it('floats over the hub instead of taking a grid row', () => {
    expect(count(HUB_SEAT)).toBe(1);
    const seat = body(HUB_SEAT);
    expect(seat).toMatch(/position: (absolute|fixed);/);
    expect(seat).toContain('pointer-events: none;');
    expect(seat).toMatch(/max-height: [^;]+;/);
    // The hub draws later in the page: at the hub's own level every notice sat behind it.
    expect(seat).toContain('z-index: var(--z-notice);');
    // The foot of the page column, clear of the selection bar, so it covers no search box, page button or Ask title.
    expect(seat).toContain('bottom: calc(0.5rem + var(--hub-notice-lift, 0px));');
    expect(seat).toContain('inset-inline: var(--hub-notice-start, 168px) var(--editor-right-gutter, 0px);');
    expect(seat).not.toMatch(/(?:^|\s)top:/);
    expect(body(".app-chrome[data-hub-open='true'] > .editor-notice-seat > * {")).toContain('pointer-events: auto;');
  });

  it('keeps the page in its own row and never opens the notice row', () => {
    expect(count(HUB_MAIN)).toBe(1);
    expect(body(HUB_MAIN)).toContain('grid-row: 3;');
    const rowValues = [...CSS.matchAll(/--hub-notice-row:\s*([^;]+);/g)].map((match) => match[1]);
    expect(rowValues).toEqual(['0px']);
  });

  it('is no scroller while it holds only its spoken line, so Chrome makes it no Tab stop', () => {
    expect(body('.app-chrome > .editor-notice-seat.editor-notice-seat:not(:has(> :not(.sr-only))) {')).toContain('overflow: visible;');
  });

  it('leaves the editor seat rule unchanged', () => {
    expect(count(EDITOR_SEAT)).toBe(1);
    expect(body(EDITOR_SEAT)).toBe(EDITOR_SEAT_BODY);
  });
});
