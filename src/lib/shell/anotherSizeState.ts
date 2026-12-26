import type { ComponentType } from 'react';
import { create } from 'zustand';

import type { ExportFormat } from '@/lib/export/exportFormats';
import type { Document } from '@/model/Document';

interface AnotherSizeDialogState {
  readonly asked: boolean;
  readonly open: boolean;
  /** A size to start with, chosen already and with the whole photo in it: what Canvas Size hands over. */
  readonly fitInto: { readonly width: number; readonly height: number } | null;
}

/** Whether Image ▸ Same in Another Size is open. The dialog and all it works with load on first use. */
export const useAnotherSizeDialog = create<AnotherSizeDialogState>(() => ({ asked: false, open: false, fitInto: null }));

export const openAnotherSize = (): void => { useAnotherSizeDialog.setState({ asked: true, open: true, fitInto: null }); };
export const fitPhotoInto = (fitInto: { readonly width: number; readonly height: number }): void => { useAnotherSizeDialog.setState({ asked: true, open: true, fitInto }); };

interface SizeNewsState {
  /** The open sizes of the picture on screen, itself included, in the order of their tabs. None while it has no others. */
  readonly open: readonly { readonly tabId: string; readonly documentId: string; readonly name: string; readonly isOpen: boolean; /** The format Export starts from. */ readonly offered: ExportFormat }[];
  /** The tabs of the sizes a change has not reached, with their names. */
  readonly behind: ReadonlyMap<string, string>;
  /** The size that has the change: null while there is nothing to bring. */
  readonly from: { readonly tabId: string; readonly title: string } | null;
  readonly updating: boolean;
  /** Brings the change to every other open size, in one press. */
  readonly update: (() => void) | null;
  /** Stands at the end of the tabs. */
  readonly UpdateButton: ComponentType<{ activeTabId: string | null }> | null;
  /** Where a size goes at its first save. `projectWith` gives the project a photo lies in. */
  readonly projectFor: ((size: Document, projectWith: (documentId: string) => Promise<string | null>) => Promise<ProjectOfSizes>) | null;
}
export interface ProjectOfSizes {
  /** The one another size lies in. */
  readonly projectId: string | null;
  /** For a project that has to be made: the picture's own name, not that of its square. */
  readonly name: string;
}

/** What the open sizes of one picture have for each other. What finds it out loads once such a picture is open, and brings its pieces along. */
export const useSizeNews = create<SizeNewsState>(() => ({ open: [], behind: new Map(), from: null, updating: false, update: null, UpdateButton: null, projectFor: null }));
export const updateSizes = (): void => { useSizeNews.getState().update?.(); };

/** One thing that was changed in more than one size. */
export interface SizeQuestion {
  readonly key: string;
  readonly name: string;
  /** What it is now, with the sizes that have it so and one of their tabs. No words and no picture: it was taken out there. */
  readonly versions: readonly { readonly tabId: string; readonly sizes: readonly string[]; readonly words: string | null; readonly picture: string | null }[];
}
/** For each question the tab whose version every size gets, or null where each keeps its own. */
export type SizeAnswers = ReadonlyMap<string, string | null>;

interface SizeQuestionsState { readonly asked: readonly SizeQuestion[]; readonly answer: ((answers: SizeAnswers | null) => void) | null }
export const useSizeQuestions = create<SizeQuestionsState>(() => ({ asked: [], answer: null }));
