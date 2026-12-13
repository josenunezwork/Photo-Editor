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
  roleMethod: 'Opens Make These Consistent',
  recipeBatchRefused: "This automation can't run on a whole project yet.",
  openInEditor: 'Open in editor',
  close: 'Cancel',
  dismiss: 'Close',
});

/** Which batch path a saved automation goes to, and the name role methods match remembered edits by. */
export interface ProjectRunAutomationRouteV1 {
  readonly route: 'role-method' | 'recipe-batch';
  readonly repeatGoal: string;
}

/** The quiet line for stored rows this version skips (kept in storage, never shown as choices). */
export function projectRunAutomationUnreadableRowsCopy(count: number): string {
  return `${count} saved automation${count === 1 ? '' : 's'} can't be opened in this version.`;
}
