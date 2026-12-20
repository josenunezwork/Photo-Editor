import { PROJECT_BRIEF_EDITOR_COPY } from './projectBriefEditorCopy';
import { Select } from '@/ui/primitives/Select';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  MAX_LIBRARY_PROJECT_DECISIONS,
  MAX_PROJECT_BRIEF_LINE_CHARS,
  MAX_PROJECT_BRIEF_LINES,
  MAX_PROJECT_BRIEF_OBJECTIVE_CHARS,
  MAX_PROJECT_DECISION_NOTE_CHARS,
} from '@/lib/library/libraryDb';
import type {
  LibraryProject,
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
} from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import {
  inspectLibraryProjectBriefGoalBlockV1,
  type LibraryProjectBriefGoalFailureV1,
} from '@/lib/automation/agent/brief/agentBriefProjectCompiler';

const BRIEF_SAVE_DELAY_MS = 600;
const EMPTY_PROJECT_DECISIONS: readonly LibraryProjectDecisionV1[] = Object.freeze([]);

import { readProjectBriefDraft, retainProjectBriefDraft, discardProjectBriefDraft, type ProjectBriefDraft as ProjectBriefDraftV1 } from './projectBriefDrafts';

type EditorNotice = Readonly<{
  readonly tone: 'error' | 'success' | 'neutral';
  readonly text: string;
}>;

export interface AgentProjectBriefEditorProps {
  readonly consentCopy: string;
  readonly project: Pick<LibraryProject, 'brief' | 'decisions' | 'id' | 'name'>;
  /** Explicit close waits for the current draft's save acknowledgement. */
  readonly close?: Readonly<{
    readonly onClose: () => void;
    readonly label: string;
    readonly className?: string;
  }>;
}

function draftFromBrief(brief: LibraryProjectBriefV1 | undefined): ProjectBriefDraftV1 {
  return {
    objective: brief?.objective ?? '',
    keep: brief?.keep.join('\n') ?? '',
    avoid: brief?.avoid.join('\n') ?? '',
    successChecks: brief?.successChecks.join('\n') ?? '',
  };
}

function logicalLines(value: string): readonly string[] {
  return value
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function briefFieldsFromDraft(
  draft: ProjectBriefDraftV1,
): Omit<LibraryProjectBriefV1, 'updatedAt'> {
  return {
    objective: draft.objective.trim(),
    keep: logicalLines(draft.keep),
    avoid: logicalLines(draft.avoid),
    successChecks: logicalLines(draft.successChecks),
  };
}

function briefFromDraft(
  draft: ProjectBriefDraftV1,
  updatedAt: number,
): LibraryProjectBriefV1 {
  return { ...briefFieldsFromDraft(draft), updatedAt };
}

function draftHasContent(draft: ProjectBriefDraftV1): boolean {
  return draft.objective.trim().length > 0
    || logicalLines(draft.keep).length > 0
    || logicalLines(draft.avoid).length > 0
    || logicalLines(draft.successChecks).length > 0;
}

function storageError(draft: ProjectBriefDraftV1): string | null {
  if (draft.objective.trim().length > MAX_PROJECT_BRIEF_OBJECTIVE_CHARS) {
    return `Shorten Goal to ${MAX_PROJECT_BRIEF_OBJECTIVE_CHARS.toString()} characters.`;
  }
  const lists = [logicalLines(draft.keep), logicalLines(draft.avoid), logicalLines(draft.successChecks)];
  if (lists.some((lines) => lines.length > MAX_PROJECT_BRIEF_LINES)) {
    return `Keep each list to ${MAX_PROJECT_BRIEF_LINES.toString()} lines.`;
  }
  if (lists.some((lines) => lines.some((line) => line.length > MAX_PROJECT_BRIEF_LINE_CHARS))) {
    return `Shorten every list line to ${MAX_PROJECT_BRIEF_LINE_CHARS.toString()} characters.`;
  }
  return null;
}

function compilerFailureCopy(code: LibraryProjectBriefGoalFailureV1): string {
  if (code === 'empty') {
    return 'Add a goal, a line of instructions, or a kept decision before using these with Ask.';
  }
  if (code === 'block-too-long') {
    return 'Shorten these instructions so they stay within 1,000 characters.';
  }
  if (code === 'settled') {
    return 'A kept decision cannot be included. Record a newer kept decision using plain wording.';
  }
  if (code === 'project-name') {
    return 'Rename the project with plain local text before using instructions with Ask.';
  }
  return 'Use plain local description text without links, file paths, identifiers, credentials, or authority terms.';
}

function decisionCanEnterGoal(note: string): boolean {
  const inspection = inspectLibraryProjectBriefGoalBlockV1(
    'Project',
    { objective: '', keep: [], avoid: [], successChecks: [], updatedAt: 0 },
    [{ id: 'decision-preview', at: 0, verdict: 'kept', note }],
  );
  return inspection.ok;
}

/**
 * Project-owned, local editor for standing context and settled decisions.
 * Its capital-A path is load-bearing: Vite routes it to Agent on-demand.
 */
export function AgentProjectBriefEditor({
  consentCopy,
  project,
  close,
}: AgentProjectBriefEditorProps) {
  const { brief, id: projectId, name: projectName } = project;
  const decisions = project.decisions ?? EMPTY_PROJECT_DECISIONS;
  const setProjectBrief = useLibraryStore((state) => state.setProjectBrief);
  const clearProjectBrief = useLibraryStore((state) => state.clearProjectBrief);
  const appendProjectDecision = useLibraryStore((state) => state.appendProjectDecision);

  const [draft, setDraft] = useState<ProjectBriefDraftV1>(() => readProjectBriefDraft(projectId) ?? draftFromBrief(brief));
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionVerdict, setDecisionVerdict] = useState<LibraryProjectDecisionV1['verdict']>('kept');
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [closePending, setClosePending] = useState(false);
  const [notice, setNotice] = useState<EditorNotice | null>(null);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);

  const mounted = useRef(true);
  const draftRevision = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const closeCallbackRef = useRef(close?.onClose);
  closeCallbackRef.current = close?.onClose;
  const closeRequest = useRef<Readonly<{
    readonly projectId: string;
    readonly revision: number;
    readonly onClose: () => void;
  }> | null>(null);
  const saveTimer = useRef<number | null>(null);
  const saveInFlight = useRef<Promise<boolean> | null>(null);
  const pendingSave = useRef<Readonly<{
    readonly draft: ProjectBriefDraftV1;
    readonly projectId: string;
    readonly revision: number;
  }> | null>(null);

  const cancelScheduledSave = useCallback(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pendingSave.current = null;
  }, []);

  const flushBrief = useCallback((): Promise<boolean> => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = pendingSave.current;
    pendingSave.current = null;
    if (!pending) return saveInFlight.current ?? Promise.resolve(true);

    const prior = saveInFlight.current;
    const operation = (async () => {
      if (prior) await prior;
      try {
        if (draftHasContent(pending.draft)) {
          await setProjectBrief(pending.projectId, briefFieldsFromDraft(pending.draft));
        } else {
          await clearProjectBrief(pending.projectId);
        }
        discardProjectBriefDraft(pending.projectId, pending.draft);
        if (mounted.current && pending.revision === draftRevision.current) {
          setPersistenceError(null);
        }
        return true;
      } catch {
        if (pendingSave.current === null && pending.revision === draftRevision.current) {
          pendingSave.current = pending;
        }
        if (mounted.current && pending.revision === draftRevision.current) {
          setPersistenceError('These instructions could not be saved on this device.');
        }
        return false;
      }
    })();
    const tracked = operation.finally(() => {
      if (saveInFlight.current === tracked) {
        saveInFlight.current = null;
      }
    });
    saveInFlight.current = tracked;
    return tracked;
  }, [clearProjectBrief, setProjectBrief]);

  useEffect(() => {
    mounted.current = true;
    setClosePending(false);
    return () => {
      mounted.current = false;
      closeRequest.current = null;
      void flushBrief();
    };
  }, [flushBrief]);

  const evaluation = useMemo(() => {
    const nextBrief = briefFromDraft(draft, brief?.updatedAt ?? 0);
    return {
      nextBrief,
      storageError: storageError(draft),
      inspection: inspectLibraryProjectBriefGoalBlockV1(projectName, nextBrief, decisions),
    };
  }, [brief?.updatedAt, decisions, draft, projectName]);

  const editDraft = (next: ProjectBriefDraftV1) => {
    const revision = draftRevision.current + 1;
    draftRevision.current = revision;
    draftRef.current = next;
    retainProjectBriefDraft(projectId, next);
    setDraft(next);
    setNotice(null);
    setPersistenceError(null);
    cancelScheduledSave();

    const nextStorageError = storageError(next);
    const nextBrief = briefFromDraft(next, brief?.updatedAt ?? 0);
    const nextInspection = inspectLibraryProjectBriefGoalBlockV1(
      projectName,
      nextBrief,
      decisions,
    );
    if (nextStorageError !== null) return;
    if (draftHasContent(next) && !nextInspection.ok) return;

    pendingSave.current = { draft: next, projectId, revision };
    saveTimer.current = window.setTimeout(() => {
      void flushBrief();
    }, BRIEF_SAVE_DELAY_MS);
  };

  const invalidCopy = evaluation.storageError
    ?? (evaluation.inspection.ok ? null : compilerFailureCopy(evaluation.inspection.code));
  const clearBrief = async () => {
    if (closeRequest.current || clearBusy) return;
    const preClearRevision = draftRevision.current;
    const capturedDraft = draftRef.current;
    const capturedProjectId = projectId;
    const capturedClose = close?.onClose;
    setClearBusy(true);
    const clearRevision = preClearRevision + 1;
    draftRevision.current = clearRevision;
    cancelScheduledSave();
    try {
      await saveInFlight.current;
      await clearProjectBrief(projectId);
      discardProjectBriefDraft(projectId);
      const clearedDraft = draftFromBrief(undefined);
      draftRef.current = clearedDraft;
      setDraft(clearedDraft);
      setPersistenceError(null);
      setNotice({
        tone: 'neutral',
        text: 'Instructions cleared. Saved decisions remain on this device.',
      });
    } catch {
      if (
        capturedClose &&
        closeCallbackRef.current === capturedClose &&
        mounted.current &&
        projectIdRef.current === capturedProjectId &&
        draftRevision.current === clearRevision &&
        draftRef.current === capturedDraft &&
        pendingSave.current === null
      ) {
        if (preClearRevision === 0) {
          draftRevision.current = 0;
        } else if (
          storageError(capturedDraft) === null &&
          (!draftHasContent(capturedDraft) || inspectLibraryProjectBriefGoalBlockV1(
            projectName,
            briefFromDraft(capturedDraft, brief?.updatedAt ?? 0),
            decisions,
          ).ok)
        ) {
          pendingSave.current = {
            draft: capturedDraft,
            projectId: capturedProjectId,
            revision: clearRevision,
          };
        }
      }
      setPersistenceError('These instructions could not be cleared on this device.');
    } finally {
      setClearBusy(false);
    }
  };

  const recordDecision = async () => {
    if (closeRequest.current) return;
    const note = decisionNote.trim();
    if (!note || decisionBusy) return;
    if (decisionVerdict === 'kept' && !decisionCanEnterGoal(note)) {
      setNotice({
        tone: 'error',
        text: 'Rephrase a kept decision as the result you want, using plain local text.',
      });
      return;
    }
    setDecisionBusy(true);
    try {
      await appendProjectDecision(projectId, { note, verdict: decisionVerdict });
      setDecisionNote('');
      setNotice({ tone: 'success', text: 'Decision recorded on this device.' });
    } catch {
      setNotice({ tone: 'error', text: 'The decision could not be recorded on this device.' });
    } finally {
      setDecisionBusy(false);
    }
  };

  const draftBusy = clearBusy;
  const editedDraftUnsaveable = draftRevision.current > 0 && (
    evaluation.storageError !== null ||
    (draftHasContent(draft) && !evaluation.inspection.ok)
  );

  const closeBrief = async () => {
    const onClose = close?.onClose;
    if (
      !onClose ||
      !mounted.current ||
      closeRequest.current ||
      projectIdRef.current !== projectId ||
      closeCallbackRef.current !== onClose ||
      draftBusy ||
      decisionBusy
    )
      return;
    const revision = draftRevision.current;
    const currentDraft = draftRef.current;
    if (revision > 0) {
      if (storageError(currentDraft) !== null) return;
      if (draftHasContent(currentDraft) && !inspectLibraryProjectBriefGoalBlockV1(
        projectName,
        briefFromDraft(currentDraft, brief?.updatedAt ?? 0),
        decisions,
      ).ok) return;
    }
    const request = { projectId, revision, onClose };
    closeRequest.current = request;
    setClosePending(true);
    try {
      const saved = await flushBrief();
      if (
        saved !== true ||
        closeRequest.current !== request ||
        !mounted.current ||
        projectIdRef.current !== request.projectId ||
        draftRevision.current !== request.revision ||
        closeCallbackRef.current !== request.onClose
      ) return;
      request.onClose();
    } finally {
      if (closeRequest.current === request) {
        closeRequest.current = null;
        if (mounted.current) setClosePending(false);
      }
    }
  };

  const listField = (
    key: 'keep' | 'avoid' | 'successChecks',
    label: string,
    hint: string,
  ) => {
    const lines = logicalLines(draft[key]);
    return (
      <label className="block min-w-0 text-[11px] text-secondary">
        <span className="flex items-center justify-between gap-2">
          <span className="font-medium text-primary">{label}</span>
          <span className="numeric text-[10px] text-muted">
            {lines.length.toString()} / {MAX_PROJECT_BRIEF_LINES.toString()}
          </span>
        </span>
        <textarea
          aria-label={`Instructions for Ask ${label.toLocaleLowerCase('en-US')}`}
          className="focus-ring mt-1 min-h-[78px] w-full resize-y rounded border border-border bg-input px-2 py-1.5 text-[12px] leading-5 text-primary placeholder:text-muted"
          data-project-brief-field={key}
          disabled={draftBusy}
          onBlur={() => void flushBrief()}
          onChange={(event) => editDraft({ ...draft, [key]: event.currentTarget.value })}
          placeholder="One item per line"
          value={draft[key]}
        />
        <span className="mt-1 block text-[10px] leading-4 text-muted">{hint}</span>
      </label>
    );
  };

  return (
    <div className="border-t border-border p-3" data-project-brief-editor="true" id="project-brief-editor">
      <p className="text-[11px] leading-4 text-primary">
        Ask follows these for every photo in this project.
      </p>
      <p className="mt-1 text-[11px] leading-4 text-secondary" id="project-brief-consent-copy">
        {consentCopy}
      </p>

      <label className="mt-3 block text-[11px] text-secondary">
        <span className="flex items-center justify-between gap-2">
          <span className="font-medium text-primary">Goal</span>
          <span className="numeric text-[10px] text-muted">
            {draft.objective.trim().length.toString()} / {MAX_PROJECT_BRIEF_OBJECTIVE_CHARS.toString()}
          </span>
        </span>
        <textarea
          aria-label="Instructions for Ask goal"
          className="focus-ring mt-1 min-h-[64px] w-full resize-y rounded border border-border bg-input px-2 py-1.5 text-[12px] leading-5 text-primary placeholder:text-muted"
          data-project-brief-field="objective"
          disabled={draftBusy}
          onBlur={() => void flushBrief()}
          onChange={(event) => editDraft({ ...draft, objective: event.currentTarget.value })}
          placeholder="Describe the result this project should achieve"
          value={draft.objective}
        />
      </label>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {listField('keep', 'Keep', 'Details Ask should preserve')}
        {listField('avoid', 'Avoid', PROJECT_BRIEF_EDITOR_COPY.constraintsHelp)}
        {listField('successChecks', 'Final Checks', 'Visible checks for the finished work')}
      </div>

      {invalidCopy && (draftHasContent(draft) || decisions.some((decision) => decision.verdict === 'kept')) ? (
        <p
          className="mt-3 rounded border border-danger bg-danger-surface px-2.5 py-2 text-[11px] leading-4 text-primary"
          data-project-brief-validation="error"
          role="alert"
        >
          {PROJECT_BRIEF_EDITOR_COPY.unsaved(invalidCopy)}
        </p>
      ) : null}
      {persistenceError ? (
        <p
          className="mt-3 rounded border border-danger bg-danger-surface px-2.5 py-2 text-[11px] leading-4 text-primary"
          role="alert"
        >
          {persistenceError}
        </p>
      ) : null}
      {notice ? (
        <p
          className={
            'mt-3 rounded border px-2.5 py-2 text-[11px] leading-4 text-primary ' +
            (notice.tone === 'error'
              ? 'border-danger bg-danger-surface'
              : notice.tone === 'success'
                ? 'border-success-border bg-success-surface'
                : 'border-border bg-panel')
          }
          data-project-brief-notice={notice.tone}
          role={notice.tone === 'error' ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          aria-disabled={draftBusy || closePending || undefined}
          className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
          data-project-brief-clear="true"
          onClick={() => void clearBrief()}
          type="button"
        >
          {clearBusy ? 'Clearing…' : 'Clear Instructions'}
        </button>
      </div>

      <section className="mt-4 border-t border-border pt-3" data-project-brief-decisions="true">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h4 className="text-[11px] font-semibold text-primary">Saved Decisions</h4>
            <p className="mt-0.5 text-[10px] leading-4 text-muted">
              Newest kept notes can join the goal; nothing here re-ranks a proposal.
            </p>
          </div>
          <span className="numeric text-[10px] text-muted">
            {decisions.length.toString()} / {MAX_LIBRARY_PROJECT_DECISIONS.toString()}
          </span>
        </div>

        {decisions.length > 0 ? (
          <ol className="mt-2 space-y-1.5">
            {[...decisions].reverse().map((decision) => (
              <li
                className={
                  'rounded border border-border border-l-2 bg-panel px-2.5 py-2 ' +
                  (decision.verdict === 'kept' ? 'border-l-success' : 'border-l-control')
                }
                data-project-brief-decision={decision.verdict}
                key={decision.id}
              >
                <span className="flex items-center gap-1.5 text-[10px] font-medium text-primary">
                  <span
                    aria-hidden="true"
                    className={
                      'h-1.5 w-1.5 rounded-full ' +
                      (decision.verdict === 'kept' ? 'bg-success' : 'bg-control')
                    }
                  />
                  {decision.verdict === 'kept' ? 'Kept' : 'Undone'}
                </span>
                <p className="mt-1 break-words text-[11px] leading-4 text-secondary">{decision.note}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 rounded border border-border bg-panel px-2.5 py-2 text-[11px] text-muted">
            No decisions recorded yet.
          </p>
        )}

        <div className="mt-3 grid gap-2 sm:grid-cols-[8rem_minmax(0,1fr)_auto] sm:items-end">
          <label className="text-[11px] text-secondary">
            <span className="font-medium text-primary">Outcome</span>
            <Select
              className="mt-1 min-h-7 w-full [@media(pointer:coarse)]:min-h-11"
              label="Project decision verdict"
              disabled={decisionBusy || closePending}
              onChange={(next) => {
                if (!closeRequest.current)
                  setDecisionVerdict(next as LibraryProjectDecisionV1['verdict']);
              }}
              options={[{ value: 'kept', label: 'Kept' }, { value: 'undone', label: 'Undone' }]}
              value={decisionVerdict}
            />
          </label>
          <label className="text-[11px] text-secondary">
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium text-primary">Decision</span>
              <span className="numeric text-[10px] text-muted">
                {decisionNote.length.toString()} / {MAX_PROJECT_DECISION_NOTE_CHARS.toString()}
              </span>
            </span>
            <input
              aria-label="Project decision note"
              className="focus-ring mt-1 h-7 w-full rounded border border-border bg-input px-2 text-[12px] text-primary placeholder:text-muted [@media(pointer:coarse)]:h-11"
              disabled={decisionBusy || closePending}
              maxLength={MAX_PROJECT_DECISION_NOTE_CHARS}
              onChange={(event) => {
                if (!closeRequest.current) setDecisionNote(event.currentTarget.value);
              }}
              placeholder="Warm grade at twelve"
              value={decisionNote}
            />
          </label>
          <button
            aria-disabled={!decisionNote.trim() || decisionBusy || closePending}
            className={
              'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11 ' +
              (!decisionNote.trim() || decisionBusy || closePending ? 'cursor-not-allowed opacity-50' : '')
            }
            data-project-decision-record="true"
            onClick={() => void recordDecision()}
            type="button"
          >
            {decisionBusy ? 'Recording…' : 'Record Decision'}
          </button>
        </div>
      </section>
      {close ? (
        <div className="mt-3">
          <button
            aria-busy={closePending}
            aria-disabled={closePending || draftBusy || decisionBusy || editedDraftUnsaveable}
            className={`${close.className ?? 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11'} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
            onClick={() => void closeBrief()}
            type="button"
          >
            {close.label}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default AgentProjectBriefEditor;
