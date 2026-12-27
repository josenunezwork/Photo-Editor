import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectTileProgressState } from './catalogue-flow/useProjectRunTileState';
import { documentFlag, documentRating } from './browserModel';
import { documentSourceBadge, ratingLabel } from './detailModel';
import { PROJECT_GRID_COPY, type ProjectGridHoldReason } from './projectGridCopy';

export interface ProjectTileSpokenState {
  /** The photo's place in the grid, given only while another shown photo has the same name. */
  readonly nameNumber?: number;
  readonly runState?: ProjectTileProgressState;
  readonly lookState?: ProjectPhotoResolvedLookState;
  /** The state word the caption shows in place of the plain one. */
  readonly lookStateWord?: string;
  /** Full refusal sentence when the caption is shortened. */
  readonly lookStateDetail?: string;
  readonly fixKind?: ProjectMethodFixKind;
  readonly holdReason?: ProjectGridHoldReason | null;
  readonly edited?: boolean;
}

const SPOKEN = PROJECT_GRID_COPY.spoken;
const lowerFirst = (word: string) => word.charAt(0).toLowerCase() + word.slice(1);

function stateWords({ runState = 'none', lookState = 'none', lookStateWord, lookStateDetail, fixKind, holdReason }: ProjectTileSpokenState): string | null {
  if (runState !== 'none' && runState !== 'settled') return PROJECT_GRID_COPY.runStates[runState];
  if (lookStateDetail) return lookStateWord ? `${lookStateWord}: ${lookStateDetail}` : lookStateDetail;
  if (lookStateWord) return lookStateWord;
  if (lookState === 'none') return null;
  if (lookState === 'ready') return SPOKEN.ready;
  if (lookState === 'fixed' && (fixKind === 'original' || fixKind === 'left-out')) return PROJECT_GRID_COPY.settledStates[fixKind];
  const word = PROJECT_GRID_COPY.lookStates[lookState];
  return lookState === 'needs-check' && holdReason ? PROJECT_GRID_COPY.heldPrefix(word) + lowerFirst(holdReason.short) : word;
}

/**
 * What a screen reader says for a photo's tile: its name, then everything the tile shows about it ("mug-03, ready,
 * not kept, picked, 3 stars"). The badges and the caption sit outside the focused button, so without this the arrow
 * keys would speak names alone. Selection is left out: the button's own pressed state says it.
 */
export function projectTileSpokenName(photo: LibraryDocumentRef, state: ProjectTileSpokenState = {}): string {
  const flag = documentFlag(photo);
  const facts = [
    state.nameNumber === undefined ? null : `#${state.nameNumber}`,
    stateWords(state),
    flag === 'pick' ? SPOKEN.picked : flag === 'reject' ? SPOKEN.rejected : null,
    documentRating(photo) === null ? null : ratingLabel(photo),
    state.edited ? SPOKEN.edited : null,
    photo.source.kind === 'placeholder' ? documentSourceBadge(photo) : null,
  ].filter((fact): fact is string => fact !== null);
  return [photo.title, ...facts.map(lowerFirst)].join(', ');
}
