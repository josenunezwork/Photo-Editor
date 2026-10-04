/** Scalar question identity; saved references and inventory graphs stay in Context. */
export interface AskOpenQuestion {
  readonly projectId: string;
  readonly projectRevision: number;
  readonly recordId: string;
  readonly recordRevision: number;
  readonly digest: string;
  readonly text: string;
}

export type OpenQuestionRefusal = 'changed' | 'busy' | 'form' | 'unavailable' | 'composing';
export interface AskOpenQuestionsView {
  readonly status: 'no-project' | 'loading' | 'unavailable' | 'ready';
  readonly project: Readonly<{ id: string; name: string }> | null;
  readonly questions: readonly AskOpenQuestion[];
  readonly blocked: 'busy' | 'form' | null;
}

export const EMPTY_OPEN_QUESTIONS: AskOpenQuestionsView = Object.freeze({
  status: 'no-project', project: null, questions: Object.freeze([]), blocked: null,
});

export type OpenQuestionNavigationResult =
  | Readonly<{ code: 'refused'; reason: OpenQuestionRefusal }>
  | Readonly<{ code: 'opened'; isCurrent: () => boolean; getTarget: () => HTMLElement | null }>;

export interface AskOpenQuestionsBridge {
  readonly view: AskOpenQuestionsView;
  /** Null routes only the unselected project's existing chooser. */
  readonly open: (question: AskOpenQuestion | null) => OpenQuestionNavigationResult;
}

/** Returning a release function lets a retired projection detach only itself. */
export type ObserveAskOpenQuestions = (bridge: AskOpenQuestionsBridge) => () => void;
