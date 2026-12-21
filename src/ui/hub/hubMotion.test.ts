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

  it('brightens the sample tile over the slow token, beside its busy zoom', () => {
    const tile = read('HubSampleProject.tsx');
    expect(tile).toContain('transition-[filter,transform,border-color] duration-[var(--motion-slow)] ease-pro group-hover:brightness-[1.04]');
    expect(tile).toContain('group-data-[busy=true]:scale-[1.06]');
    expect(tile).toContain('motion-reduce:transition-none');
    expect(tile).not.toContain('duration-[1600ms]');
    expect(tile).not.toContain('brightness-110');
  });
});
