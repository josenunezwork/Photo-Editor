import { countNoun, countText } from '@/lib/shell/copyFormat';

/** The project menu's "Run Automation…" label; its own module so the menu does not load the automation code. */
export const PROJECT_RUN_AUTOMATION_MENU_COPY = Object.freeze({
  label: 'Run Automation…',
  /** "No photo", not "nothing": an automation with approved samples saves its method before any export. */
  detail: 'You review the results; no photo is saved until you export',
});

export const PROJECT_RUN_AUTOMATION_COPY = Object.freeze({
  label: PROJECT_RUN_AUTOMATION_MENU_COPY.label,
  title: 'Run Automation',
  description: 'You review the results before anything is kept.',
  empty: 'No automations yet. Press Record in the History panel, edit a photo, then Stop. Steps from Save These Steps… are under Apply Recorded Steps…',
  unreadable: 'Your saved automations couldn’t be read.',
  loading: 'Loading automations…',
  steps: (count: number) => countNoun(count, 'step'),
  /** Beside a listed automation the project run refuses; choosing it says why. */
  cannotRun: 'Can’t run on a project',
  close: 'Close',
  dismiss: 'Close',
  openInEditor: 'Open in Editor',
  /** Why a chosen automation can't run on a whole project, known from its steps before any photo is read. */
  refused: Object.freeze({
    'adds-text': 'Adds text, which needs the editor.',
    'resizes-canvas': 'Changes the canvas size, which needs the editor.',
    'needs-the-editor': 'Has a step that needs the editor.',
    'cannot-repeat': "Has a step that can't repeat on other photos.",
    'nothing-to-do': 'No step changes a photo.',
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
  /**
   * Offered beside photos held only because text is placed on a product the run couldn't find. The choice is this
   * run's: every photo in scope runs with it, and the saved automation keeps its own place.
   */
  wholePhoto: 'Place on the Whole Photo Instead',
  wholePhotoHelp: 'Runs every photo in this run with the text placed on the whole photo. The saved automation doesn’t change.',
  /** The step's line once chosen, and the run's note with the way back. */
  wholePhotoStep: (say: string) => `${say} (on the whole photo, this run only)`,
  wholePhotoOn: 'This run places text on the whole photo, not on the product.',
  wholePhotoOff: 'Place on the Product',
  recipeRun: 'Run on Photos',
  /** Runs the first photo through the same runner and keeps its row, so the rest can follow. */
  recipeTryOne: 'Try on One Photo',
  recipeRunOthers: (left: number) => left === 1 ? 'Run on the Other Photo' : `Run on the Other ${left}`,
  recipeAgain: 'Run Again',
  /** Ends an export. A run going over photos is stopped: the photos it finished stay. */
  recipeCancel: 'Cancel',
  recipeStop: 'Stop',
  /**
   * Both are true because the run and its rows live only in the open window. "No photo", not "nothing": a method and
   * its review list are kept once the person saves them.
   */
  whileRunning: 'Closing this window stops the run.',
  afterRun: 'No photo is saved until you export. Closing this window clears these results.',
  /** After a stop: runs only the photos that have no result yet; the finished ones stay. */
  recipeContinue: (left: number) => `Continue (${left} left)`,
  /** Under More after a stop: clears the results and runs every photo again. */
  recipeStartOver: 'Start Over',
  recipeStopped: (done: number, total: number) => `Stopped after ${countText(done)} of ${countNoun(total, 'photo')}.`,
});

/**
 * Short visible labels for the project run (rec-rundesign). The full sentence each one stands for stays in the page
 * as screen-reader text and as the tooltip, so no count, reason or promise is lost.
 */
export const PROJECT_RUN_SHORT_COPY = Object.freeze({
  ready: (count: number) => `${countText(count)} ready`,
  held: (count: number) => `${count} held`,
  readyTitle: 'Ready',
  heldTitle: 'Held',
  samples: 'Pick up to 3 samples',
  samplesHint: 'Product only',
});

/** The stages of a project run, drawn by the step rail above it. */
export type ProjectRunRailKeyV1 = 'samples' | 'check' | 'review' | 'export';
/** Same states as the Automation sheet's rail (done, needs, ready, optional, blocked). */
export type ProjectRunRailStateV1 = 'done' | 'needs' | 'ready' | 'optional' | 'blocked';
export interface ProjectRunRailStepV1 {
  readonly key: ProjectRunRailKeyV1;
  readonly label: string;
  readonly state: ProjectRunRailStateV1;
  /** The numbers behind the state, for the tooltip and screen readers. */
  readonly detail: string;
}

export const PROJECT_RUN_RAIL_COPY = Object.freeze({
  label: 'Progress',
  samples: 'Samples',
  check: 'Check',
  review: 'Review',
  export: 'Export',
  approved: 'Approved',
  pick: 'Pick and approve samples',
  notRun: 'Not run yet',
  running: 'Running',
  left: (count: number) => `${countText(count)} left`,
  allChecked: 'All checked',
  nothingHeld: 'Nothing held',
  noneReady: 'Nothing ready yet',
});

/**
 * The run's stages, read only from what the screen already holds: whether samples are approved (role methods only;
 * omitted for a recorded automation), the rows checked, how many are left, and whether a run is going. Export is never
 * marked done: the screen does not know whether the copies arrived.
 */
export function projectRunRailV1(input: Readonly<{
  samples?: 'picking' | 'approved';
  checked: number;
  left: number;
  ready: number;
  held: number;
  running: boolean;
}>): readonly ProjectRunRailStepV1[] {
  const C = PROJECT_RUN_RAIL_COPY;
  const waiting = input.samples === 'picking';
  const samples: ProjectRunRailStepV1[] = input.samples === undefined ? []
    : [{ key: 'samples', label: C.samples, state: waiting ? 'ready' : 'done', detail: waiting ? C.pick : C.approved }];
  const check: ProjectRunRailStepV1 = waiting
    ? { key: 'check', label: C.check, state: 'blocked', detail: C.pick }
    : input.running ? { key: 'check', label: C.check, state: 'ready', detail: `${C.running} · ${input.checked} of ${input.checked + input.left}` }
    : input.checked === 0 ? { key: 'check', label: C.check, state: 'ready', detail: C.notRun }
    : input.left > 0 ? { key: 'check', label: C.check, state: 'needs', detail: C.left(input.left) }
    : { key: 'check', label: C.check, state: 'done', detail: C.allChecked };
  const ran = input.checked > 0 && !input.running;
  const review: ProjectRunRailStepV1 = !ran ? { key: 'review', label: C.review, state: 'blocked', detail: C.notRun }
    : input.held > 0 ? { key: 'review', label: C.review, state: 'needs', detail: PROJECT_RUN_SHORT_COPY.held(input.held) }
    : { key: 'review', label: C.review, state: 'done', detail: C.nothingHeld };
  const exp: ProjectRunRailStepV1 = ran && input.ready > 0
    ? { key: 'export', label: C.export, state: 'ready', detail: PROJECT_RUN_SHORT_COPY.ready(input.ready) }
    : { key: 'export', label: C.export, state: 'blocked', detail: C.noneReady };
  return [...samples, check, review, exp];
}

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
  return `${count} saved ${count === 1 ? 'automation' : 'automations'} can't be opened in this version.`;
}
