import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const canvas = readFileSync(new URL('../canvas/CanvasView.tsx', import.meta.url), 'utf8');
const hub = readFileSync(new URL('./ProjectHub.tsx', import.meta.url), 'utf8');

describe('Projects first use', () => {
  it('loads the browser through a retryable dynamic boundary with its existing loading grid', () => {
    expect(canvas).not.toMatch(/import\s*\{[^}]*ProjectsSection[^}]*\}\s*from/);
    expect(canvas).toContain("await import('@/ui/hub/ProjectsSection')");
    expect(canvas).toContain('projectsSlot={<Suspense fallback={<ProjectsLoading />}><ProjectsSection /></Suspense>}');
    expect(hub).toContain("hubSection === 'projects' || hubSection === 'review'");
    expect(hub).toContain("hubAdaptiveLandingPending && hydrationStatus !== 'error' ? <ProjectsLoading /> : projectsSlot");
  });
});
