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

  // The card and the project page ask the same question the same way: one set of rows, one danger tone.
  const SHARED_ROWS = [
    ['src/ui/projects/ProjectDetail.tsx', new URL('./ProjectDetail.tsx', import.meta.url)],
    ['src/ui/projects/ProjectCard.tsx', new URL('./ProjectCard.tsx', import.meta.url)],
  ] as const;
  for (const [label, url] of SHARED_ROWS) {
    it(`passes the shared rows, icon and danger tone in ${label}`, () => {
      const source = readFileSync(url, 'utf8');
      expect(source).toContain('facts={PROJECT_DELETE_FACTS(');
      expect(source).not.toMatch(/const DELETE_FACTS\b/);
      expect(source).toContain('title={PROJECT_LIFECYCLE_COPY.deleteTitle} tone="danger"');
      expect(source).not.toContain('title="Delete Project"');
    });
  }
});
