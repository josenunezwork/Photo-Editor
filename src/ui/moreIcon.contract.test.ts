import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const UI_ROOT = resolve(import.meta.dirname);

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx$/u.test(entry.name) && !/\.test\.tsx$/u.test(entry.name) ? [path] : [];
  });
}

/** The two "More" buttons that carry a visible word beside the dots, so they keep the 14 px mark. */
const LABELLED_MORE = new Set(['canvas/overlay/ContextualActionBar.tsx', 'projects/project-methods-lazy/ProjectMethodUndoAll.tsx']);

describe('one "more" icon', () => {
  const files = sources(UI_ROOT).map(path => [relative(UI_ROOT, path), readFileSync(path, 'utf8')] as const);

  it('imports MoreHorizontal, never Ellipsis, for a "more" button', () => {
    const offenders = files.filter(([, text]) => /import\s*\{[^}]*\bEllipsis\b[^}]*\}\s*from\s*'lucide-react'/u.test(text)).map(([name]) => name);
    expect(offenders).toEqual([]);
  });

  it('draws every icon-only "more" button at 16 px (h-4 w-4)', () => {
    const offenders = files
      .filter(([name, text]) => !LABELLED_MORE.has(name) && /<MoreHorizontal\b[^>]*className="h-3\.5 w-3\.5"/u.test(text))
      .map(([name]) => name);
    expect(offenders).toEqual([]);
  });
});
