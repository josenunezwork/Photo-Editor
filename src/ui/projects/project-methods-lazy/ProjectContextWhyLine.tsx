import { normalizeHoldReason, type ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { sceneHoldLine } from './projectContextSceneCopy';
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

/**
 * Shadow only: the note must be for this row's own hold reason, and it never claims anything was applied. Shows the
 * earlier-choices line and, when the note carries a measured scene that explains the hold, one scene sentence.
 */
export function ProjectContextWhyLine({ note, holdReason, needsCheck, documentRefId, id, indented }: ProjectContextWhyLineProps) {
  const own = !!note && needsCheck && note.holdReason === normalizeHoldReason(holdReason);
  const line = own ? PROJECT_CONTEXT_WHY_COPY.line(note) : null;
  const scene = own && note.scene ? sceneHoldLine(note.holdReason, note.scene) : null;
  if (!note || (!line && !scene)) return null;
  return (
    <p aria-describedby={line ? id : undefined} className={`text-[12px] text-secondary${indented ? ' pl-[1.375rem]' : ''}`} data-project-method-context-why={documentRefId}>
      {line}
      {line && scene ? ' ' : null}
      {scene ? <span data-project-method-context-scene={documentRefId}>{scene}</span> : null}
      {line ? <span className="sr-only" id={id}>{note.why.sentence}</span> : null}
    </p>
  );
}
