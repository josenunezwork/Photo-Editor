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
    expect(EDITOR_NOTICE_MESSAGE_CLASS).toContain('max-h-[var(--editor-notice-message-max,2rem)]');
    expect(EDITOR_NOTICE_MESSAGE_CLASS).not.toContain('max-h-8');
    const notice = rule(".app-chrome[data-hub-open='false'] .editor-notice");
    expect(notice).toContain('height: auto;');
    expect(notice).toContain('min-height: 2.25rem;');
    expect(notice).toContain('--editor-notice-message-max: 4rem;');
  });
});
