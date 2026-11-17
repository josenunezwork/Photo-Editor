import { create } from 'zustand';
import type { PhotoTriageResult } from '@/lib/library/projectPhotoTriage';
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
  readonly undo: TriageFlagChange | null;
  readonly message: string | null;
  readonly busy: boolean;
}
export const useProjectTriageStore = create<{ view: ProjectTriageView | null }>(() => ({ view: null }));
