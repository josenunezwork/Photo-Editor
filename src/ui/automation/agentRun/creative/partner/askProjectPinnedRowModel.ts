import { ASK_PROJECT_COPY } from './host/askProjectCopy';

/** The look line's separator, as `plainLookSummary` joins it (`catalogueLookProposalCopy.summary`). */
const LOOK_SEPARATOR = ' · ';
/** Background, shape and framing: the look in three words; anything past them stays on the project page. */
const LOOK_PARTS = 3;

export interface AskProjectPinnedRowInput {
  /** The project the open photo is linked to, or null when the photo belongs to no project. */
  readonly photoProjectId: string | null;
  readonly project: Readonly<{ id: string; name: string }> | null;
  /** The project's look as `plainLookSummary` words it ("White · Square · Roomy framing"), or null before a look. */
  readonly look: string | null;
  /** Photos held for the person in the latest run. */
  readonly needYou: number;
}

export interface AskProjectPinnedRowModel {
  readonly projectId: string;
  readonly name: string;
  /** Project name, look words, then what is left, in reading order. */
  readonly parts: readonly string[];
  readonly label: string;
  /** The button's accessible name: where the click goes. */
  readonly action: string;
}

/**
 * The one row that keeps the project in view above a project photo's own turns. Null for a photo with no project,
 * or when the open photo's project is not the project at hand (the row would point somewhere the photo is not).
 */
export function askProjectPinnedRow({ photoProjectId, project, look, needYou }: AskProjectPinnedRowInput): AskProjectPinnedRowModel | null {
  if (photoProjectId === null || project === null || project.id !== photoProjectId) return null;
  const name = project.name;
  const lookParts = (look ?? '').split(LOOK_SEPARATOR).map(part => part.trim()).filter(Boolean).slice(0, LOOK_PARTS);
  const held = Number.isFinite(needYou) ? Math.max(0, Math.floor(needYou)) : 0;
  const parts = [name, ...lookParts, ...(held > 0 ? [ASK_PROJECT_COPY.needYou(held)] : [])];
  return { projectId: project.id, name, parts, label: parts.join(LOOK_SEPARATOR), action: ASK_PROJECT_COPY.backToProject(name) };
}
