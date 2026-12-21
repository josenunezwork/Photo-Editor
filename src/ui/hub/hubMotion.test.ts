import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (name: string): string => readFileSync(resolve(__dirname, name), 'utf8');

describe('hub motion', () => {
  it('switches Projects, Recents and Start with a plain fade, not a 6 px rise', () => {
    const hub = read('ProjectHub.tsx');
    for (const section of ['{hubSection}', '"recents"', '"start"']) {
      expect(hub, section).toContain(`flex-col animate-fade-in" data-hub-section=${section.startsWith('{') ? section : section}`);
    }
    expect(hub).not.toContain('animate-slide-up-fade" data-hub-section');
  });
});
