import type { ComponentType } from 'react';

import type { Document } from '@/model/Document';
import type { Guide } from '@/model/Guide';
import type { useEditorStore } from '@/state/editorStore';

export type GuideEditorState = ReturnType<typeof useEditorStore.getState>;

/** Native objects are weak; a departed guide review must not retain a document or its History. */
export interface GuideVisit {
  readonly token: string;
  /** The guide a canvas double-click asked for; the dialog opens on its position. */
  readonly guideId?: string;
  readonly canvas: WeakRef<HTMLElement>;
  readonly opener: WeakRef<HTMLElement>;
  document: WeakRef<Document>;
  history: WeakRef<GuideEditorState['history']>;
  readonly documentId: string;
  readonly epoch: number;
  readonly width: number;
  readonly height: number;
  readonly zenMode: boolean;
  readonly experienceMode: GuideEditorState['experienceMode'];
  revision: number;
  showGuides: boolean;
  retired: boolean;
  presented: boolean;
  busy: boolean;
  publication: ((next: GuideEditorState, previous: GuideEditorState) => boolean) | null;
}

export interface GuideFocusDestination {
  readonly guide: Guide;
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}

export interface GuideWorkspaceProps {
  readonly visit: GuideVisit;
  readonly message: string;
  readonly available: (visit: GuideVisit) => boolean;
  readonly present: (visit: GuideVisit) => boolean;
  readonly retire: () => void;
  readonly reviewCurrent: () => void;
  readonly close: (destination?: GuideFocusDestination) => void;
}

export type GuideWorkspaceComponent = ComponentType<GuideWorkspaceProps>;
