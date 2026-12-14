import { countNoun } from '@/lib/shell/copyFormat';

/** The project menu's "Run Automation…" label; its own module so the menu does not load the automation code. */
export const PROJECT_RUN_AUTOMATION_MENU_COPY = Object.freeze({
  label: 'Run Automation…',
  detail: 'Run steps you recorded on this project or selection',
});

export const PROJECT_RUN_AUTOMATION_COPY = Object.freeze({
  ...PROJECT_RUN_AUTOMATION_MENU_COPY,
  title: 'Run Automation',
  description: 'Choose a saved automation. You review the results before anything is kept.',
  empty: 'No saved automations yet. Record some steps from the History panel and save them.',
  unreadable: "Your saved automations couldn't be read.",
  close: 'Cancel',
  dismiss: 'Close',
  openInEditor: 'Open in editor',
  /** Why a chosen automation can't run on a whole project, known from its steps before any photo is read. */
  refused: Object.freeze({
    'adds-text': 'This automation adds text, which needs the editor.',
    'resizes-canvas': 'This automation changes the canvas size, which needs the editor.',
    'needs-the-editor': 'This automation has a step that needs the editor.',
    'cannot-repeat': "This automation has a step that can't be repeated on other photos.",
    'nothing-to-do': 'This automation has no steps that change a photo.',
  } satisfies Record<ProjectRunAutomationBlockerV1, string>),
  /** The project run of a recorded automation (ProjectRoleMethods). */
  recipeScope: (count: number) => `Runs on ${countNoun(count, 'photo')} in this project. Nothing is saved until you export.`,
  /** The same, when photos were selected in the project before Run Automation…. */
  recipeScopeSelected: (count: number) => `Runs on ${countNoun(count, 'selected photo')}. Nothing is saved until you export.`,
  recipeNoPhotos: 'This project has no photos to run on.',
  /** One line per hold reason; the photos it held are listed under it. */
  heldGroup: (sentence: string, count: number) => `${sentence} · ${countNoun(count, 'photo')}`,
  /** The recorded needs-the-app sentence, worded to match the button beside it. */
  heldNeedsEditor: 'This step needs the editor',
  recipeRun: 'Run on Photos',
  recipeCancel: 'Cancel',
  /** After a stop: runs only the photos that have no result yet; the finished ones stay. */
  recipeContinue: (left: number) => `Continue (${left} left)`,
  /** Under More after a stop: clears the results and runs every photo again. */
  recipeStartOver: 'Start over',
  recipeStopped: (done: number, total: number) => `Stopped after ${done} of ${countNoun(total, 'photo')}.`,
});

/** Which batch path a saved automation goes to, and the name role methods match remembered edits by. */
export interface ProjectRunAutomationRouteV1 {
  readonly route: 'role-method' | 'recipe-batch';
  readonly repeatGoal: string;
  /** The chosen automation; names are not unique. */
  readonly automationId: string;
}

export type ProjectRunAutomationBlockerV1 = 'adds-text' | 'resizes-canvas' | 'needs-the-editor' | 'cannot-repeat' | 'nothing-to-do';

/** The quiet line for stored rows this version skips (kept in storage, never shown as choices). */
export function projectRunAutomationUnreadableRowsCopy(count: number): string {
  return `${count} saved automation${count === 1 ? '' : 's'} can't be opened in this version.`;
}
