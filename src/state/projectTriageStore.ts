import { create } from 'zustand';
import type { PhotoTriageResult } from '@/lib/library/projectPhotoTriage';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { TriageFlagChange } from '@/lib/library/projectTriageFlags';

export interface ProjectTriageView {
  readonly projectId: string;
  readonly createdAt: number;
  readonly token: object;
  readonly phase: 'measuring' | 'ready' | 'error';
  readonly done: number;
  readonly total: number;
  readonly result: PhotoTriageResult | null;
  readonly offer: TriageFlagChange | null;
  /** What Flag these saved. It is undone through the project's undo order, so read it with `projectChangeUndone`. */
  readonly undo: ProjectChange | null;
  readonly message: string | null;
  readonly busy: boolean;
}
export const useProjectTriageStore = create<{ view: ProjectTriageView | null }>(() => ({ view: null }));
