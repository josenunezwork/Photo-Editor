import { normalizeHoldReason, type ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { PROJECT_CONTEXT_WHY_COPY } from './projectContextWhyCopy';

interface ProjectContextWhyLineProps {
  note: ContextNoteV1 | undefined;
  /** The hold reason of the row's own failure; a note for any other reason shows nothing. */
  holdReason: string;
  needsCheck: boolean;
  documentRefId: string;
  id: string;
  indented: boolean;
}

/** Shadow only: the note must be for this row's own hold reason, and it never claims anything was applied. */
export function ProjectContextWhyLine({ note, holdReason, needsCheck, documentRefId, id, indented }: ProjectContextWhyLineProps) {
  const line = note && needsCheck && note.holdReason === normalizeHoldReason(holdReason)
    ? PROJECT_CONTEXT_WHY_COPY.line(note) : null;
  if (!note || !line) return null;
  return (
    <p aria-describedby={id} className={`text-[12px] text-secondary${indented ? ' pl-[1.375rem]' : ''}`} data-project-method-context-why={documentRefId}>
      {line}
      <span className="sr-only" id={id}>{note.why.sentence}</span>
    </p>
  );
}
