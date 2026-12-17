import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FILES = ['AskSetReviewSurface.tsx', 'AskSetSheet.tsx', 'host/CreativePartnerProviderControls.tsx'];

describe('Ask selects keep a 44 px coarse-pointer target', () => {
  for (const file of FILES) {
    it(`${file}: every <Select> carries the coarse min-h-11 class`, () => {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      const tags = source.match(/<Select\b[\s\S]*?\/>/g) ?? [];
      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) expect(tag).toContain('[@media(pointer:coarse)]:min-h-11');
    });
  }
});
