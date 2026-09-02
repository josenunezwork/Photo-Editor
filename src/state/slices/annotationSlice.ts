import { normalizeAnnotationPoint } from '@/lib/shell/annotations';
import { bumpRevision, type Document } from '@/model/Document';
import type { Annotation } from '@/model/Annotation';
import { createId } from '@/model/Layer';
import type { HistoryState } from '@/state/history';

export interface AnnotationSliceState {
  document: Document | null;
  /** Optional for the small pure-slice harness; present in the editor store. */
  history?: HistoryState;
}

export interface AnnotationSlice {
  addAnnotation: (x: number, y: number, text?: string) => string | null;
  moveAnnotation: (annotationId: string, x: number, y: number) => void;
  updateAnnotationText: (annotationId: string, text: string) => void;
  deleteAnnotation: (annotationId: string) => void;
}

export interface AnnotationCommitOptions {
  /** Consecutive keystrokes or drag frames replace one undo entry. */
  coalesceKey?: string;
  /** The document restored when the replacement entry is undone. */
  undoDocument?: Document;
}

export interface AnnotationSlicePorts<State extends AnnotationSliceState> {
  get: () => State;
  /** Narrow history port matching the guide slice's model-only command path. */
  commitDocumentChange: (
    label: string,
    buildNext: (document: Document) => Document,
    options?: AnnotationCommitOptions,
  ) => void;
  now?: () => number;
}

export function createAnnotationSlice<State extends AnnotationSliceState>(ports: AnnotationSlicePorts<State>): AnnotationSlice {
  const { get, commitDocumentChange, now = () => Date.now() } = ports;
  // `history.ts` deliberately keeps resource-backed coalescing generic. Notes
  // are model-only, so this slice can retain the first document in a continuous
  // text/drag gesture and give the replacement entry a single sensible undo.
  const undoDocumentByCoalesceKey = new Map<string, Document>();

  const coalescedOptions = (key: string, document: Document): AnnotationCommitOptions => {
    const undoStack = get().history?.undoStack;
    const previousKey = undoStack?.[undoStack.length - 1]?.coalesceKey;

    if (previousKey !== key) {
      undoDocumentByCoalesceKey.delete(key);
    }

    const undoDocument = undoDocumentByCoalesceKey.get(key) ?? document;
    undoDocumentByCoalesceKey.set(key, undoDocument);
    return { coalesceKey: key, undoDocument };
  };

  const endCoalescingGesture = () => undoDocumentByCoalesceKey.clear();

  return {
    addAnnotation: (x, y, text = '') => {
      endCoalescingGesture();
      const document = get().document;
      const point = document ? normalizeAnnotationPoint(x, y, document) : null;
      const createdAt = now();

      if (!document || !point || !Number.isFinite(createdAt)) {
        return null;
      }

      const annotation: Annotation = {
        id: createId('annotation'),
        x: point.x,
        y: point.y,
        text,
        createdAt,
      };
      commitDocumentChange('Add annotation', (current) => bumpRevision({
        ...current,
        annotations: [...current.annotations, annotation],
      }));
      return annotation.id;
    },
    moveAnnotation: (annotationId, x, y) => {
      const current = get().document;
      const key = 'annotation-move:' + annotationId;

      if (!current) {
        return;
      }

      commitDocumentChange('Move annotation', (document) => {
        const annotation = document.annotations.find((candidate) => candidate.id === annotationId);
        const point = annotation ? normalizeAnnotationPoint(x, y, document) : null;

        if (!annotation || !point || (annotation.x === point.x && annotation.y === point.y)) {
          return document;
        }

        return bumpRevision({
          ...document,
          annotations: document.annotations.map((candidate) => (
            candidate.id === annotationId ? { ...candidate, ...point } : candidate
          )),
        });
      }, coalescedOptions(key, current));
    },
    updateAnnotationText: (annotationId, text) => {
      const current = get().document;
      const key = 'annotation-text:' + annotationId;

      if (!current) {
        return;
      }

      commitDocumentChange('Edit annotation', (document) => {
        const annotation = document.annotations.find((candidate) => candidate.id === annotationId);

        if (!annotation || annotation.text === text) {
          return document;
        }

        return bumpRevision({
          ...document,
          annotations: document.annotations.map((candidate) => (
            candidate.id === annotationId ? { ...candidate, text } : candidate
          )),
        });
      }, coalescedOptions(key, current));
    },
    deleteAnnotation: (annotationId) => {
      endCoalescingGesture();
      commitDocumentChange('Delete annotation', (document) => {
        const annotations = document.annotations.filter((annotation) => annotation.id !== annotationId);
        return annotations.length === document.annotations.length
          ? document
          : bumpRevision({ ...document, annotations });
      });
    },
  };
}
