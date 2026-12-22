import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EDITOR_NOTICE_MESSAGE_CLASS } from './EditorNoticeSeat';

const CSS = readFileSync('src/index.css', 'utf8');
const rule = (selector: string) => {
  const start = CSS.indexOf(selector + ' {');
  expect(start, selector).toBeGreaterThan(-1);
  return CSS.slice(start, CSS.indexOf('}', start));
};

describe('editor notice seat', () => {
  // A failure notice says what happened, what is safe and what to do next. That is three sentences, and
  // the last one is the action: a fixed two-line box cut it off behind a scrollbar macOS does not draw.
  it('lets an editor notice grow to show a whole message instead of clipping it at two lines', () => {
    expect(EDITOR_NOTICE_MESSAGE_CLASS).toContain('max-h-[var(--editor-notice-message-max,3rem)]');
    expect(EDITOR_NOTICE_MESSAGE_CLASS).not.toContain('max-h-8');
    const notice = rule(".app-chrome[data-hub-open='false'] .editor-notice");
    expect(notice).toContain('height: auto;');
    expect(notice).toContain('min-height: 2.25rem;');
    expect(notice).toContain('--editor-notice-message-max: 4rem;');
  });

  // The hub card is 2.5rem tall; a three-line (3rem) message box must grow it, not spill past its border.
  it('lets a hub notice card grow to hold the three-line message box', () => {
    const hub = rule(".app-chrome[data-hub-open='true'] .editor-notice");
    expect(hub).toContain('height: auto;');
    expect(hub).toContain('min-height: calc(var(--editor-notice-h, 3rem) - 0.5rem);');
  });

  // The hub is a later sibling subtree: at an equal step it painted over every hub notice, errors included.
  it('draws a hub notice above the hub and beside the Ask column', () => {
    const seat = rule(".app-chrome[data-hub-open='true'] > .editor-notice-seat");
    const tokens = readFileSync('src/theme/tokens.css', 'utf8');
    const step = (name: string) => Number(new RegExp(`--z-${name}: (\\d+);`).exec(tokens)?.[1]);
    expect(seat).toContain('z-index: var(--z-notice);');
    expect(readFileSync('src/ui/hub/ProjectHub.tsx', 'utf8')).toContain('className="cq-inline absolute inset-0 z-page ');
    expect(step('notice')).toBeGreaterThan(step('page'));
    expect(seat).toContain('inset-inline: var(--hub-notice-start, 168px) var(--editor-right-gutter, 0px);');
  });
});
