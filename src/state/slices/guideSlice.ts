import { newGuideLines, type GuideLine } from '@/lib/shell/guideLayout';
import { normalizeGuide, normalizeGuidePosition } from '@/lib/shell/guides';
import { bumpRevision, type Document } from '@/model/Document';
import type { Guide, GuideOrientation } from '@/model/Guide';
import { createId } from '@/model/Layer';

export interface GuideSliceState {
  document: Document | null;
}

export interface GuideSlice {
  addGuide: (orientation: GuideOrientation, position: number) => string | null;
  /** Adds every line that has no guide yet, as one History step. Returns how many were added. */
  addGuides: (lines: readonly GuideLine[]) => number;
  moveGuide: (guideId: string, position: number) => void;
  deleteGuide: (guideId: string) => void;
  clearGuides: () => void;
}

export interface GuideSlicePorts<State extends GuideSliceState> {
  get: () => State;
  /**
   * The store's history-commit core, narrowed to the label + pure document map
   * shape the guide actions use (selectionSlices' applySelection precedent).
   */
  commitDocumentChange(label: string, buildNext: (document: Document) => Document): void;
}

export function createGuideSlice<State extends GuideSliceState>(ports: GuideSlicePorts<State>): GuideSlice {
  const { get, commitDocumentChange } = ports;

  return {
    addGuide: (orientation, position) => {
      const document = get().document;

      if (!document) {
        return null;
      }

      const normalizedPosition = normalizeGuidePosition(orientation, position, document);

      if (normalizedPosition === null) {
        return null;
      }

      const existing = document.guides.find((guide) => (
        guide.orientation === orientation && Math.abs(guide.position - normalizedPosition) < 1e-6
      ));

      if (existing) {
        return existing.id;
      }

      const guide: Guide = {
        id: createId('guide'),
        orientation,
        position: normalizedPosition,
      };
      commitDocumentChange('Add ' + orientation + ' guide', (current) => bumpRevision({
        ...current,
        guides: [...current.guides, guide],
      }));

      return guide.id;
    },
    addGuides: (lines) => {
      const document = get().document;
      if (!document) return 0;
      const added = newGuideLines(lines, document.guides)
        .map((line) => normalizeGuide({ ...line, id: createId('guide') }, document))
        .filter((guide): guide is Guide => guide !== null);
      if (added.length === 0) return 0;
      commitDocumentChange('Add guide layout', (current) => bumpRevision({ ...current, guides: [...current.guides, ...added] }));
      return added.length;
    },
    moveGuide: (guideId, position) => {
      commitDocumentChange('Move guide', (document) => {
        const guide = document.guides.find((candidate) => candidate.id === guideId);

        if (!guide) {
          return document;
        }

        const normalizedPosition = normalizeGuidePosition(guide.orientation, position, document);

        if (normalizedPosition === null || Math.abs(guide.position - normalizedPosition) < 1e-6) {
          return document;
        }

        return bumpRevision({
          ...document,
          guides: document.guides.map((candidate) => (
            candidate.id === guideId ? { ...candidate, position: normalizedPosition } : candidate
          )),
        });
      });
    },
    deleteGuide: (guideId) => {
      commitDocumentChange('Delete guide', (document) => {
        const guides = document.guides.filter((guide) => guide.id !== guideId);

        return guides.length === document.guides.length
          ? document
          : bumpRevision({ ...document, guides });
      });
    },
    clearGuides: () => {
      commitDocumentChange('Clear guides', (document) => (
        document.guides.length === 0 ? document : bumpRevision({ ...document, guides: [] })
      ));
    },
  };
}
