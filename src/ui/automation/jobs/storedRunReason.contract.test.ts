import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { CREATIVE_SERIES_RUNTIME_COPY } from '@/lib/automation/project/jobs/creativeSeriesRuntimeCopy';
import { projectBatchCancellationReportSummary, projectBatchPartialReportSummary, projectBatchReportSummary } from '@/lib/automation/project/jobs/projectBatchReport';
import { PROJECT_METHOD_COPY, PROJECT_METHOD_LEGACY_REASONS } from '@/lib/automation/project/jobs/projectMethodCopy';
import { imageSizeLimitCopy } from '@/lib/platform/imageSizeLimitCopy';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { RECIPE_SUBJECT_CUTOUT_COPY } from '@/ui/canvas/pixelOps/recipeSubjectCutoutCopy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { AS_STORED, IN_PLAIN_WORDS, REPORT_LINES, STORED_TEXT_WITHHELD, storedRunReason, storedRunReportName, storedRunReportText, storedTextForDetails } from './storedRunReason';

const ROOT = resolve(import.meta.dirname, '../../../..');
const JOBS = 'src/lib/automation/project/jobs';

/** Every file whose sentences can end up in a run's outcome, attempt, step, skip reason or event. */
const WRITERS = [
  ...['coordinator', 'projectBatchExecutor', 'projectMethodExecutor', 'database', 'projectBatchPlan', 'projectBatchRetention',
    'projectBatchReport', 'projectLookRolloutPlan', 'projectMethodPlan', 'projectMethodRunCommit', 'projectMethodRunDriver',
    'projectMethodApplyParallel', 'projectMethodStorage', 'projectMethodPhotoPrepare', 'projectMethodPrepareItem',
    'projectMethodSourceReader', 'projectMethodBatchPool', 'projectMethodCandidateCodec', 'adaptiveResolver', 'goalEnvelope',
    'creativeSeriesJobPort', 'creativeSeriesRuntimeCopy'].map(name => `${JOBS}/${name}.ts`),
  'src/lib/automation/recipe/runtime.ts',
  'src/lib/automation/recipe/mintedSteps.ts',
  'src/lib/automation/project/projectBatchActionPolicy.ts',
  'src/automationRuntime/agentProjectLookRolloutController.ts',
  'src/ui/projects/retainProjectBatchResult.ts',
];

/** Sentences in those files that no run stores, by why. A new sentence goes in the mapper unless one of these is true of it. */
const NOT_STORED: Readonly<Record<string, readonly string[]>> = {
  'Refused while the run is being queued or claimed, so the caller hears it and no run holds it.': [
    'Automation job coordinator requires an owner id.', 'Automation job coordinator timings must be positive.',
    'Automation job dedupeKey must contain 1–512 characters.', 'Automation job plan is invalid or contains forbidden content.',
    'Automation job plan exceeds * bytes.', 'Automation job id must contain 1–512 characters.',
    'Automation job pinned must be a boolean.', 'A claim requires an owner and positive lease duration.',
    'Control requests require an actor.', 'Instant recovery requires the lock holder\'s owner id.',
    'Automation job not-before time must be a non-negative integer or null.', 'Automation job review decision is invalid.',
    'Automation library review intent is invalid.',
    'The selected project no longer exists.', 'This project changed after review. Review it again before running automation.',
    'The selected project documents changed or are out of order after review. Review them again before running automation.',
    'Project Mission provenance requires a local-companion AI treatment and reviewed look snapshot collection.',
    'Project Mission provenance requires its representative as the sole approved canary.',
    'Project Mission provenance must match the exact reviewed target order.',
    'Project Mission automation plan exceeds the *-byte durable plan limit. Narrow the reviewed target set before queueing it.',
    'Adaptive Batch Treatment requires one reviewed canary, a valid local goal envelope, and its fingerprint.',
    'Project batch invocation keys must be between 1 and * characters.',
    'Approved AI treatment jobs require one correlated provenance record and reviewed snapshot collection.',
    'Standard AI treatments must retain an explicit empty reviewed snapshot collection.',
    'The reviewed Project Mission provenance changed before it could be queued. Review it again before running automation.',
    'The reviewed automation recipe changed before it could be queued. Review it again before running automation.',
    'The reviewed automation look snapshots changed before it could be queued. Review it again before running automation.',
    'Re-grant each original file and review this automation again before queueing it.',
    'Add at least one variant before running a variant queue.',
  ],
  'Interactive Agent Run checkpoints and Series cleanup answer their caller; neither runs in the coordinator.': [
    'Interactive Agent Run checkpoints must use the dedicated non-runnable Jobs API.',
    'Interactive Agent Run Job limit must be an integer from 1 to 1,000.', 'The matching automation job record is corrupt.',
    'Interactive Agent Run pinned must be a boolean.',
    'Interactive Agent Run checkpoint is invalid or contains forbidden content.',
    'Interactive Agent Run Jobs already reached the *-record limit.',
    'Interactive Agent Run resume requires an explicit user action.', 'Expected checkpoint digest is invalid.',
    'Series storage inspection failed.', 'Bounded project and incarnation identities are required.', 'Series cleanup capture failed.',
    'Series cleanup encountered an invalid row identity.', 'Series cleanup exceeds its bounded capture size.',
    'Series cleanup capture is invalid.', 'Series cleanup fence exceeds its bounded storage size.',
    'Series cleanup capacity inspection failed.', 'Series cleanup fence capacity is unknown.',
    'Series cleanup fence capacity is exhausted.', 'Series cleanup cancellation identity is invalid.',
    'Series cleanup cancellation fence changed.', 'Series storage capacity inspection failed.', 'Series storage cleanup failed.',
    'Target results read retired.',
  ],
  'Names, labels and report lines, not reasons.': [
    'Project Batch Report', 'Project Batch Partial Outcome', 'Project Batch Cancellation Report', 'Run Project Batch', 'Record Batch Report',
    'Run Look Rollout', 'Record Rollout Report', 'Reviewed Series Plans', 'Exact reviewed local exposure and temperature plans.',
    'Apply look preset', 'Add text layer', 'Replay Reviewed Agent Effect', 'Replay Reviewed Agent Adjustment',
    'Replay Reviewed Agent Layer Properties', 'Reviewed Agent Effect', 'Reviewed Agent Adjustment',
    'Review finished cutouts in the project.', 'This record cannot confirm local filesystem persistence.',
    'Outputs are not retained; this record cannot confirm local filesystem persistence.',
    'Reported planner (unverified): * · * · * · *', 'Project: * (*)',
    'Processed: *; skipped: *; browser download requests initiated: *.',
    'Partial outcome: * completed target*; skipped: unknown; browser download requests initiated: *.',
    'Failure reason unavailable',
    'Outputs are not retained; this record cannot confirm local filesystem persistence. Review this uncertain attempt before retrying.',
    'Cancelled outcome: * processed; * skipped; * remaining; * uncertain; browser download requests initiated: *.',
    'Cancelled outcome: processed, skipped, remaining, uncertain, and browser download request counts are unavailable *.',
    'Skipped and uncertain reasons are unavailable *.',
  ],
  'Kept in the logo record, and in brackets in a report, where storedRunReportText leaves them out.': [
    'No shared logo was found for a look proved with a logo', 'Learned marks did not match the recorded set digest on resume',
  ],
  'Answered to the page that asked, or caught where it is thrown.': [
    'No earlier choice applies to photos held for *.',
    'Do not know how to serialize a BigInt',
  ],
};
const EXEMPT = new Set(Object.values(NOT_STORED).flat());
const MAPPED = new Set([...AS_STORED, ...IN_PLAIN_WORDS.flatMap(row => row.stored)]);

function fold(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(span => `*${span.literal.text}`).join('');
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return (fold(node.left) ?? '*') + (fold(node.right) ?? '*');
  return null;
}

/** Literals that read as a sentence: a capital or a filled-in part first, then at least three words. */
function sentencesIn(source: string, fileName: string): string[] {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return;
    const text = fold(node);
    if (text !== null) {
      if (/^[A-Z*]\S* \S+ \S/u.test(text) && /[a-z]/u.test(text)) found.add(text.trim());
      if (!ts.isTemplateExpression(node)) return;
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true));
  return [...found];
}

/** The auto-resume prefix is joined to its code when it is stored. */
const isNamed = (text: string) => MAPPED.has(text) || EXEMPT.has(text) || MAPPED.has(`${text} *`);

describe('stored run reasons', () => {
  it.each(WRITERS)('names every sentence %s can store', file => {
    const missing = sentencesIn(readFileSync(resolve(ROOT, file), 'utf8'), file).filter(text => !isNamed(text));
    expect(missing, 'Add each to IN_PLAIN_WORDS (or AS_STORED) in storedRunReason.ts, or to NOT_STORED here with why.').toEqual([]);
  });

  it('would notice a new sentence', () => {
    expect(sentencesIn('throw new Error(`The new ledger ${id} broke.`);', 'x.ts').filter(text => !isNamed(text))).toEqual(['The new ledger * broke.']);
  });

  it('knows the shared copy a run stores by name', () => {
    const keptOutOfRuns = new Set(['fullSizeCheckFailed', 'reportName', 'keep', 'unlock', 'invalidResources', 'retiredResources',
      'pixelsUnverified', 'shadowUnverified', 'background', 'subject', 'shadow', 'logo', 'cloudBackup', 'keepRefused', 'captureRefused',
      'publicationStorage', 'changedDuringKeep', 'uncertainPublication', 'prepareLabel', 'recordLabel', 'redoPending', 'versionSlotsFull']);
    const stored = [
      ...Object.entries(PROJECT_METHOD_COPY).flatMap(([key, value]) => keptOutOfRuns.has(key) || typeof value !== 'string' ? [] : [value]),
      PROJECT_METHOD_COPY.storageLimit(0), PROJECT_METHOD_COPY.storageLimit(4_000_000),
      ...Object.values(PROJECT_METHOD_LEGACY_REASONS),
      ...Object.entries(CREATIVE_SERIES_RUNTIME_COPY).flatMap(([key, value]) => key === 'name' || key === 'description' ? [] : [value]),
      ...Object.entries(RECIPE_SUBJECT_CUTOUT_COPY).flatMap(([key, value]) => key === 'label' ? [] : [value]),
      PROJECT_LINKED_COPY.changed, PROJECT_LINKED_COPY.full, PROJECT_LINKED_COPY.stalePhoto, PROJECT_LINKED_COPY.stalePhotoLocal,
      storageFullMessage(STORAGE_FULL_OPERATION.savePhoto, 10, 5), imageSizeLimitCopy('Result', 9_000, 9_000, 8_192),
    ];
    expect(stored.filter(text => !storedRunReason(text, 'photo').known)).toEqual([]);
  });

  it('lists each stored text once', () => {
    const all = [...AS_STORED, ...IN_PLAIN_WORDS.flatMap(row => row.stored)];
    expect(all.filter((text, index) => all.indexOf(text) !== index)).toEqual([]);
  });

  it('shows anything about sending or cost word for word', () => {
    const guarded = /\bsen[dt]\b|upload|charge|\bcosts?\b|spend|\bpa(?:y|id)\b/iu;
    expect(IN_PLAIN_WORDS.flatMap(row => row.stored).filter(text => guarded.test(text))).toEqual([]);
    for (const text of AS_STORED) {
      const stored = text.replaceAll('*', 'x');
      for (const subject of ['photo', 'uncertain-photo', 'run', 'note'] as const) expect(storedRunReason(stored, subject)).toEqual({ known: true, stored, text: stored });
    }
  });

  it('does not call a run nearly finished when it may have been failing or pausing', () => {
    expect(storedRunReason('Cancelled before automation completion was committed.', 'note').text).toBe('This run was canceled.');
  });

  it('says a canceled run was canceled, and never that its photos were left alone', () => {
    const rows = IN_PLAIN_WORDS.filter(row => row.stored.some(text => /cancel/iu.test(text)));
    expect(rows.flatMap(row => row.stored)).toHaveLength(26);
    expect(AS_STORED.filter(text => /cancel/iu.test(text))).toEqual([]);
    for (const text of rows.flatMap(row => row.stored)) {
      const stored = text.replaceAll('*', 'x');
      for (const subject of ['photo', 'uncertain-photo', 'run', 'note'] as const) {
        const shown = storedRunReason(stored, subject);
        expect(shown).toMatchObject({ known: true, stored });
        expect(shown.text).toMatch(/\bcancel(?:ed|ing)\b/iu);
        expect(shown.text).not.toMatch(/cancell|not changed|No photos were changed|Run it again/iu);
      }
      expect(storedRunReason(stored, 'run').text).toContain('Some photos may already be done.');
      expect(storedRunReason(stored, 'photo').text).toContain('This photo may or may not be finished.');
    }
  });

  it('writes the plain words without internal ones', () => {
    const internal = /\b(?:jobs?|lease|ledger|targets?|executor|checkpoint|coordinator|canary|rollout|snapshot|digest|envelope|durable|provenance|receipt|worker|recipe|batch|database|IndexedDB|materiali\w+|runtime|method|transaction|postcondition)\b/iu;
    for (const row of IN_PLAIN_WORDS) for (const subject of ['photo', 'uncertain-photo', 'run', 'note'] as const) {
      const shown = storedRunReason(row.stored[0]!.replaceAll('*', '3'), subject);
      expect(shown.known).toBe(true);
      expect(shown.text).not.toMatch(internal);
      expect(shown.text).not.toContain('*');
    }
  });
});

describe('storedRunReason', () => {
  it('says what happened, what is known about the photos, and one thing to do', () => {
    expect(storedRunReason('The automation job lease was lost.', 'run').text)
      .toBe('This tab lost its hold on the run, so the run stopped. Some photos may already be done. Open the project to check.');
    expect(storedRunReason('Could not open "cup.png".', 'photo').text)
      .toBe('“cup.png” could not be opened. This photo was not changed. Open the project to check.');
    expect(storedRunReason('This project changed after the automation run was queued.', 'run').text)
      .toBe('The project changed while this run was waiting. No photos were changed this time. Run it again.');
  });

  it('claims nothing about a photo the run may have been working on', () => {
    for (const text of ['Lease expired; target completion is uncertain.', 'The automation job lease was lost.', 'Never seen before.']) {
      const shown = storedRunReason(text, 'photo').text;
      expect(shown).toContain('may or may not be finished');
      expect(shown).not.toContain('not changed');
    }
  });

  it('never says an uncertain photo was left unchanged, whatever text the throw carried', () => {
    for (const row of IN_PLAIN_WORDS) for (const text of row.stored) {
      const shown = storedRunReason(text.replaceAll('*', '3'), 'uncertain-photo').text;
      expect(shown).toContain('This photo may or may not be finished. Open the project to check.');
      expect(shown).not.toMatch(/not changed|Run it again|dropped/u);
    }
    expect(storedRunReportText('Uncertain reasons: Canvas actions are …'))
      .toBe('Uncertain reasons: The editor was not ready. This photo may or may not be finished. Open the project to check.');
  });

  it('does not name a cut reason that a text with a filled-in part could also start', () => {
    expect(storedRunReportText('Skipped reasons: Could not re…')).toBe('Skipped reasons: Something stopped this photo. It may or may not be finished. Open the project to check.');
  });

  it('leaves the raw logo exception out of a report line', () => {
    expect(storedRunReportText('2 photos prepared. Logos could not be checked for this run. (EPIPE (32))'))
      .toBe('2 photos prepared. Logos could not be checked for this run.');
  });

  it('withholds saved text that names a folder on this computer, and shows any other text exactly', () => {
    for (const text of ['ENOENT /Users/alice/shoes/a.png', 'open "/home/ana/a.png"', 'file:///x/a.js', 'C:\\Users\\ana\\a.png', '~/shop/a.png', '/Volumes/Shop/a.png'])
      expect(storedTextForDetails(text)).toBe(STORED_TEXT_WITHHELD);
    for (const text of ['EPIPE 32', 'Failed to fetch https://example.com/model.onnx', 'Project: Cups (p1)\nCompleted: 2026-12-22T10:00:00.000Z', 'at 1/2 and/or 3:4'])
      expect(storedTextForDetails(text)).toBe(text);
  });

  it('keeps the saved text of a reason it does not know', () => {
    const reason = storedRunReason('TypeError: x is undefined', 'run');
    expect(reason).toMatchObject({ known: false, stored: 'TypeError: x is undefined' });
    expect(reason.text).not.toContain('TypeError');
  });

  it('keeps the cancel sentence ahead of the general one it would also match', () => {
    expect(storedRunReason('The automation job could not cancel the batch.', 'run').text).toBe('Canceling this run could not be saved on this device. Some photos may already be done. Open the project to check.');
    expect(storedRunReason('The automation job could not finish a target.', 'run').text).toContain('could not save its progress');
  });

  const reports = {
    canceled: projectBatchCancellationReportSummary({ projectName: 'Cups (blue)', projectId: 'p1', recipeName: 'Web Export', processed: 2, skipped: 1,
      exports: 2, remaining: 3, uncertain: 1, skippedReasons: ['Project source was unavailable.'], uncertainReasons: [], cancelledAt: 0 }),
    settled: projectBatchCancellationReportSummary({ projectName: 'Cups', projectId: 'p1', recipeName: 'Web Export', processed: 1, skipped: 0,
      exports: 0, remaining: 1, uncertain: 0, skippedReasons: [], uncertainReasons: [], cancelledAt: 0 }),
    completed: projectBatchReportSummary({ projectName: 'Cups', projectId: 'p1', recipeName: 'Web Export', processed: 1, skipped: 2, exports: 0,
      skippedReasons: [], completedAt: 0 }),
    failed: projectBatchPartialReportSummary({ projectName: 'Cups', projectId: 'p1', recipeName: 'Web Export', processed: 1, exports: 1,
      error: 'The project no longer exists.', completedAt: 0 }),
  };

  it('says how a canceled run ended without claiming more than the record', () => {
    const lines = storedRunReportText(reports.canceled).split('\n');
    expect(lines).toHaveLength(reports.canceled.split('\n').length);
    expect(lines[0]).toBe('Project: Cups (blue)');
    expect(lines[2]).toBe('When this run was canceled: 2 processed, 1 skipped, 3 left, 1 that may or may not be finished. Downloads requested: 2.');
    expect(lines[4]).toBe('Exported files are not kept here, and this report cannot confirm that they were saved on this computer.');
    expect(storedRunReportText(reports.settled)).toContain('When this run was canceled: 1 processed, 0 skipped, 1 left. Downloads requested: 0.');
  });

  it('says that counts are missing, and why only when the record does', () => {
    const line = (cause: string) => storedRunReportText(`Cancelled outcome: processed, skipped, remaining, uncertain, and browser download request counts are unavailable ${cause}.`);
    expect(line('because the checkpoint ledger is corrupt')).toBe('This run was canceled. Its photo and download counts are not available because its saved record is damaged.');
    expect(line('for this legacy record')).toBe('This run was canceled. Its photo and download counts are not available because it was saved by an earlier version of the editor.');
    expect(line('for another cause')).toContain('unavailable for another cause.');
  });

  it.each(Object.entries(reports))('shows a %s report with no internal words or raw times', (_name, stored) => {
    const shown = storedRunReportText(stored);
    expect(shown).not.toMatch(/cancell|outcome|initiated|target|ledger|filesystem|retained|batch|uncertain\b|\(p1\)|T00:00/iu);
    // A skipped photo's reason may say its photo was not changed; the lines around it may not.
    expect(shown.replace(/^Skipped reasons: .*$/mu, '')).not.toMatch(/not changed|unchanged/iu);
  });

  it('has a line for each count, notice and time the writers store', () => {
    for (const { stored } of REPORT_LINES) {
      const line = stored.replaceAll('#', '1').replace(/^(Cancelled|Completed): \*$/u, '$1: 2026-12-22T10:00:00.000Z')
        .replace('unavailable *', 'unavailable for this legacy record').replaceAll('*', '1');
      expect(storedRunReportText(line)).not.toBe(line);
    }
    const seen = [...Object.values(reports)].flatMap(report => report.split('\n'));
    for (const line of seen.filter(text => !/^(Recipe|Skipped reasons|Failed): /u.test(text))) expect(storedRunReportText(line)).not.toBe(line);
  });

  it.each([
    'Cancelled outcome: 2 processed; 1 skipped; 3 remaining; 1 uncertain; 4 failed; browser download requests initiated: 2.',
    'Cancelled outcome: 2 processed; 5 paused; 1 skipped; 3 remaining; 1 uncertain; browser download requests initiated: 2.',
    'Cancelled outcome: some processed; 1 skipped; 3 remaining; 1 uncertain; browser download requests initiated: 2.',
    'Cancelled outcome: 2 processed; 1 skipped; 3 remaining; ; browser download requests initiated: 2.',
    'Cancelled outcome: ٢ processed; ١ skipped; ٣ remaining; ٠ uncertain; browser download requests initiated: ٢.',
    'Cancelled outcome: 1,234 processed; 0 skipped; 0 remaining; 0 uncertain; browser download requests initiated: 0.',
    'Partial outcome: 2 completed targets and 1 unfinished; skipped: unknown; browser download requests initiated: 2.',
    'Processed: 1; skipped: 2; held: 4; browser download requests initiated: 0.',
    'Skipped and uncertain reasons are unavailable for another cause.',
    'Completed: time unavailable', 'Completed: 3', 'Completed: 2026-12-22', 'Completed: 5 of 10', 'Cancelled: by the person',
    'Cancelled: 2026-13-45T10:00:00.000Z', 'A line from a later version: 4 # * (x)', '',
  ])('shows a line it does not know exactly as saved: %s', line => {
    expect(storedRunReportText(line)).toBe(line);
    expect(storedRunReportText(`Recipe: Web\n${line}\nEnd`)).toBe(`Recipe: Web\n${line}\nEnd`);
  });

  it('shows the moment a report was stored in this device\'s time zone', () => {
    const zone = process.env.TZ;
    try {
      process.env.TZ = 'America/Los_Angeles';
      expect(storedRunReportText('Completed: 2026-12-22T02:30:00.000Z')).toMatch(/^Ended: .*21.*6:30/u);
      process.env.TZ = 'Asia/Tokyo';
      expect(storedRunReportText('Completed: 2026-12-22T02:30:00.000Z')).toMatch(/^Ended: .*22.*11:30/u);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  it('names reports in plain words and leaves any other name as stored', () => {
    expect(storedRunReportName('Project Batch Cancellation Report')).toBe('Canceled run report');
    expect(storedRunReportName('constructor')).toBe('constructor');
  });
});
