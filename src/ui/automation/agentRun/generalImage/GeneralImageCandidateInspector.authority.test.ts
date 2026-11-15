import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codeOnly } from '@/test/sourceText';

const read = (name: string) => codeOnly(readFileSync(new URL(name, import.meta.url), 'utf8'));

describe('retained candidate inspection authority', () => {
  it('is reachable from current panel pixels without receiving controller or mutation callbacks', () => {
    const panel = read('./GeneralImageTaskPanel.tsx');
    expect(panel).toContain('<GeneralImageCandidateInspector taskId={view.taskId} intentRevision={view.intentRevision} source={view.source} candidate={followups && detailsOpen ? followups.pixels() ?? selected.pixels : selected.pixels} candidateId={selected.id}');
    for (const file of ['./GeneralImageCandidateInspector.tsx', './GeneralImageInspectorDialog.tsx']) {
      const source = read(file);
      expect(source).not.toMatch(/\b(?:fetch|XMLHttpRequest|captureCurrentPhoto|selectCandidate|publishCandidate|start|pairWorker|createElement|getContext)\s*\(/u);
      expect(source).not.toContain('GeneralImageTaskController');
      expect(source).not.toContain('rgbaBase64');
    }
    expect(read('./GeneralImageInspectorDialog.tsx')).toContain('size="native"');
    expect(read('./GeneralImageInspectorDialog.tsx')).toContain('initialFocusRef={focus}');
  });
});
