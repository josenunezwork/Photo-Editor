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

describe('QR1a behavior-bearing hook dependencies', () => {
  it('applies a pending Agent Run goal draft only when its sequence, lock, or recipient activity changes', () => {
    const workspace = source('../agentRun/AgentRunWorkspace.tsx');
    const effect = sourceRegion(
      workspace,
      'const drafted = consumeAgentWorkspaceGoalDraft();',
      'const startContinuation = () =>',
    );

    // `524c2233` added the hidden-recipient guard, so the effect now also reads the
    // `recipientActive` prop and must re-run when a hidden legacy recipient becomes
    // visible. Those three are every reactive value the effect body reads: the two
    // deliberate exclusions (render-local `updateGoal`, stable `focus` registry) stay
    // justified by the retained `eslint-disable` comment above the list.
    expect(effect).toContain(
      '}, [pendingGoalDraftSeq, goalLocked, recipientActive]);',
    );
  });

  it('resets Agent Output review state once per route task, not per render helper identity', () => {
    const workspace = source('../agentRun/AgentOutputWorkspace.tsx');
    const effect = sourceRegion(
      workspace,
      '// A new route is a new human-review boundary.',
      'const prepare = async () =>',
    );

    expect(effect).toContain('}, [task]);');
  });

  it('recomputes eligible project targets only when the complete project fingerprint changes', () => {
    const workspace = source('../projectMission/FullProjectRequestWorkspace.tsx');

    expect(workspace).toContain(
      'const targets = useMemo(() => eligible(project), [projectFingerprint]);',
    );
  });

  it('runs project-change reconciliation for fingerprint or target changes, not transfer-state changes', () => {
    const workspace = source('../projectMission/FullProjectRequestWorkspace.tsx');
    const effect = sourceRegion(
      workspace,
      'if (previousProjectFingerprint.current !== projectFingerprint) {',
      'const refreshCompanion = useCallback(async () =>',
    );

    expect(effect).toContain('}, [projectFingerprint, selectedIds, targets]);');
  });

  it('remints the lazy segmentation payload once per explicit retry attempt', () => {
    const workspace = source('../agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx');
    const memo = sourceRegion(
      workspace,
      'const LocalSegmentationMaskPanel = useMemo(',
      'const stagedMaskRef = useRef',
    );

    expect(memo).toContain('[segmentationPanelAttempt]);');
  });

  it('aborts and resets target-criteria planning only when its invalidation key changes', () => {
    const planner = source('../projectMission/ProjectTargetCriteriaPlanner.tsx');
    const effect = sourceRegion(
      planner,
      'if (latestInvalidationRef.current === invalidationKey) return;',
      "if (phase === 'review-criteria') reviewRef.current?.focus",
    );

    expect(effect).toContain("if (phaseRef.current === 'requesting') {");
    expect(effect).toContain('}, [invalidationKey]);');
  });

  it('refreshes Agent Run telemetry on journal, run-stage, status, recorder, or turn changes', () => {
    const receiptHook = source('../agentRun/hooks/useAgentRunReceipt.ts');
    const memo = sourceRegion(
      receiptHook,
      'const telemetryLive: AgentRunTelemetryLiveViewV1 | null = useMemo',
      'const budgetMeterVisible =',
    );

    expect(memo).toContain(
      '}, [fullRawJournal, stage, statusCode, telemetryRef, turns]);',
    );
  });

  it('seeds Export dialog defaults only on an open transition', () => {
    const dialog = source('../../dialogs/ExportDialog.tsx');
    const effect = sourceRegion(
      dialog,
      'const opening = open && !wasOpenRef.current;',
      '\n\n  useEffect(() => {\n    if (!open || !sourceCurrent) {',
    );

    expect(effect).toContain('}, [open]);');
  });

  it('seeds Saved Selection form state only when its exact reviewed request changes', () => {
    const dialog = source('../../dialogs/SavedSelectionDialog.tsx');
    const reset = sourceRegion(
      dialog,
      'if (request !== formRequest) {',
      "if (!mode || mode === 'manage' || !request) return null;",
    );

    expect(reset).toContain('setFormRequest(request);');
    expect(reset).toContain("setName('');");
    expect(reset).toContain('setInvert(false);');
    expect(reset).toContain("setCombineMode('replace');");
    expect(reset).toContain('setMessage(null);');
    expect(reset).toContain("setSelectedId(savedSelections[0]?.id ?? '');");
    expect(dialog).toContain('savedSelectionRequestIsCurrent(candidate, state)');
  });

  it('captures a history thumbnail for index and document-id changes, not every document revision', () => {
    const panel = source('../../panels/HistoryPanel.tsx');
    const effect = sourceRegion(
      panel,
      'const currentEntry = entries.find(',
      'useEffect(() => () => {\n    actions?.previewHistorySnapshot(null);',
    );

    expect(effect).toContain(
      '}, [currentIndex, documentId, entries, requestThumbnail, thumbnailCache]);',
    );
    expect(panel).toContain(
      'const entries = useMemo(() => (hasDocument ? historyTimelineEntries(history) : []), [',
    );
    expect(panel).toContain('hasDocument,\n    history,\n  ]);');
    expect(panel).toContain(
      'hasDocument,\n    thumbnailCache,\n  ]);',
    );
  });

  it('loads and resets history bookmarks once per document id, not per history revision', () => {
    const panel = source('../../panels/HistoryPanel.tsx');
    const effect = sourceRegion(
      panel,
      'const loaded = loadHistoryBookmarks(documentId);',
      'if (documentId === null || bookmarkState.documentId !== documentId) {',
    );

    expect(effect).toContain('}, [documentId]);');
  });
});
