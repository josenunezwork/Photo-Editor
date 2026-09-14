import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

// Both Delete Project confirmations used to assemble their own sentence, and
// both promised "The original files stay on your device" for projects whose
// snapshot tiles are the only copy of those pixels. The sentence now has one
// author; a call site that rebuilds it inline would silently reintroduce the
// lie, and jsdom cannot tell the two apart once the text matches.
const SOURCES = [
  ['src/ui/projects/ProjectDetail.tsx', new URL('./ProjectDetail.tsx', import.meta.url)],
  ['src/ui/panels/ProjectPanel.tsx', new URL('../panels/ProjectPanel.tsx', import.meta.url)],
] as const;

describe('Delete Project confirmation copy', () => {
  for (const [label, url] of SOURCES) {
    it(`assembles no delete sentence of its own in ${label}`, () => {
      const source = readFileSync(url, 'utf8');
      expect(source).toContain('projectDeleteConfirmationBody');
      expect(source).not.toContain('The original files stay on your device.');
      expect(source).not.toContain('Delete the project “');
    });
  }
});
