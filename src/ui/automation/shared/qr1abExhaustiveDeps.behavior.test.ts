import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

function sourceRegion(
  text: string,
  startMarker: string,
  endMarker: string,
): string {
  const start = text.indexOf(startMarker);
  if (start === -1) throw new Error(`Missing start marker: ${startMarker}`);
  const end = text.indexOf(endMarker, start + startMarker.length);
  if (end === -1) throw new Error(`Missing end marker: ${endMarker}`);
  return text.slice(start, end);
}

describe('QR1a-b behavior-bearing hook dependencies', () => {
  it('hands recovery focus off once without retriggering on feedback-object identity', () => {
    const dialog = source('../jobs/AutomationJobsDialog.tsx');
    const effect = sourceRegion(
      dialog,
      'useEffect(() => {\n    const currentStore = useAutomationJobsStore.getState();',
      'useEffect(() => {\n    const visibleFeedback = automationJobsVisibleRefreshFeedback(',
    );

    expect(effect).toContain('setFocusAfterHealthRecovery(false);');
    expect(effect).toContain('window.requestAnimationFrame(() => {');
    expect(effect).toContain('const latestStore = useAutomationJobsStore.getState();');
    expect(dialog).toMatch(
      /targetToken === null && visit !== null[\s\S]*?ordinaryRefreshOwner\.feedback = feedback;\n      latestHealthRefreshFeedbackRef\.current = feedback;\n      setHealthRefreshFeedback\(feedback\);\n      if \(feedback\.kind === 'status'\) setFocusAfterHealthRecovery\(true\);/u,
    );
    expect(effect).toContain(
      `}, [
    focusAfterHealthRecovery,
    focusAttention,
    health.issues.length,
    loading,
    sections,
    visibleHealthRefreshFeedback?.kind,
  ]);`,
    );
  });

  it('reseeds recipe variables only when the selected recipe id changes', () => {
    const workspace = source('../projectMission/ProjectAutomationWorkspace.tsx');
    const effect = sourceRegion(
      workspace,
      'useEffect(() => {\n    if (!selectedRecipe) {',
      'useEffect(() => {\n    if (stage === \'queued\')',
    );

    expect(effect).toContain(
      'setVariables(projectAutomationDefaultVariables(selectedRecipe));',
    );
    expect(effect).toContain('}, [selectedRecipe?.id]);');
    expect(workspace).toContain(
      'setVariables((current) => ({ ...current, [id]: value }));',
    );
  });

  it('rebuilds the project witness only from its complete semantic fingerprint', () => {
    const workspace = source('../projectMission/ProjectMissionWorkspace.tsx');
    const memo = sourceRegion(
      workspace,
      'const projectWitness = useMemo(',
      'const criteriaPlannerInvalidationKey = useMemo(',
    );

    expect(memo).toContain(
      '() => projectMissionPlannerProjectWitness(project)',
    );
    expect(memo).toContain(
      '[project.documents, project.id, project.updatedAt]',
    );
    expect(workspace).toContain('projectWitness,\n        titleDraft,');
    expect(workspace).toContain(
      'invalidationKey={criteriaPlannerInvalidationKey}',
    );
  });

  it('remints the lazy mission workspace once per explicit retry attempt', () => {
    const boundary = source('../projectMission/ProjectMissionWorkspaceBoundary.tsx');
    const memo = sourceRegion(
      boundary,
      'const Workspace = useMemo(',
      'return <ProjectMissionLoadBoundary',
    );

    expect(memo).toContain(
      "default: (await import('./ProjectMissionWorkspace')).ProjectMissionWorkspace,",
    );
    expect(memo).toContain('void attempt;');
    expect(memo).toContain('}, [attempt]);');
    expect(boundary).toContain(
      'onRetry={() => setAttempt((value) => value + 1)} retryKey={attempt}',
    );
  });
});
