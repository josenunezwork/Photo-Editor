/** Eager navigation copy: no automation or provider graph imports. */
export const ASK_ENTRY_COPY = Object.freeze({
  label: 'Ask',
  open: 'Open Ask',
  menu: 'Ask…',
  description: 'Describe a change, then review the draft on your photo',
  working: 'Working on your photo',
  waiting: 'A draft is ready to review',
  backToAsk: 'Back to Ask',
  /** Folds the dock beside Ask back to its rail; the same words as Ask's own header escape. */
  hidePanels: 'Hide Panels',
  historyNew: ', new',
  hubDestination: 'Opens the editor with Ask beside your photo',
  hubEmptyDestination: 'Opens Ask — drop or choose a photo there to start',
  /** On a project page the Ask tip is this one line: a request there covers the project's photos. */
  hubProjectDestination: 'Ask for a change across this project’s photos',
  offer: 'Continue in Ask…',
  draftKeyboardHint: 'Enter to draft in Ask',
  searchTitle: 'Search Commands',
  // Agent-disabled builds (`GIMPSHOP_AGENT_RUNS=0`) have no Ask surface at all —
  // `ProjectHub`, `MenuBar` and `AutomationPanel` all drop their entries — so the
  // palette description must not advertise one. The base sentence ships in every
  // build; `commandSearchDescription` appends the Ask sentence only where the
  // entry actually exists.
  searchDescription: 'Search every command, tool, preset and filter.',
  searchDescriptionAskSuffix: ' Describe a change in Ask.',
  // The placeholder names Ask's hidden next step (a typed request goes to Ask) only where Ask ships.
  searchPlaceholder: 'Search commands…',
  searchPlaceholderAsk: 'Search commands or describe a change…',
  draftTooLong: 'Shorten this request to 2,000 characters before bringing it into Ask.',
  legacyBusy: 'Finish what’s in progress or stop it before opening Ask.',
  draftOccupied: 'Your current Ask draft is still there. Send or clear it before bringing in another request.',
  draftPending: 'Another request is waiting in Ask. Review it before bringing in this request.',
  /** An engine request from Ask beside a project page, when its one photo cannot be opened for the engine. */
  engineChoosePhoto: 'Select the one photo to send to the image engine, then try again.',
  enginePhotoGone: 'That photo is no longer in this project, so nothing was sent to the image engine.',
  engineRunLive: 'Finish or stop the run in progress before opening a photo for the image engine.',
  engineOpenFailed: 'The photo could not be opened, so nothing was sent to the image engine.',
  engineWordsNotCarried: 'The photo is open. Type your request in Ask again to send it to the image engine.',
});

/** The state line under an Ask entry control's name, or `null` at rest. */
export function askEntryStateLine(state: Readonly<{ working: boolean; waiting: boolean }>): string | null {
  return state.working ? ASK_ENTRY_COPY.working : state.waiting ? ASK_ENTRY_COPY.waiting : null;
}

export function askDraftOfferAriaLabel(text: string): string {
  return `Draft “${text}” in Ask; nothing starts until you send the request`;
}

/**
 * The command palette's accessible description. Pass `__AGENT_RUNS__`: the Ask
 * sentence is only true in a build that ships the Ask entry.
 */
export function commandSearchDescription(agentRunsEnabled: boolean): string {
  return agentRunsEnabled
    ? ASK_ENTRY_COPY.searchDescription + ASK_ENTRY_COPY.searchDescriptionAskSuffix
    : ASK_ENTRY_COPY.searchDescription;
}

/** The palette search box's placeholder. Pass `__AGENT_RUNS__`, like `commandSearchDescription`. */
export function commandSearchPlaceholder(agentRunsEnabled: boolean): string {
  return agentRunsEnabled ? ASK_ENTRY_COPY.searchPlaceholderAsk : ASK_ENTRY_COPY.searchPlaceholder;
}

export function commandSearchLauncherCopy(countLabel: string, shortcut: string) {
  return { ariaLabel: `Open Search Commands, ${countLabel}, shortcut ${shortcut}`, compactLabel: 'Commands',
    label: ASK_ENTRY_COPY.searchTitle, tooltip: `Search Commands (${shortcut})` };
}
export function commandSearchCloseCopy(shortcut: string) {
  return { ariaLabel: `Close Search Commands, shortcut ${shortcut}`, tooltip: `Close Search Commands (${shortcut})` };
}
export function commandSearchClearCopy(query: string) {
  return query ? { ariaLabel: `Clear search “${query}”`, tooltip: `Clear search “${query}”` }
    : { ariaLabel: 'Clear search', tooltip: 'Clear search' };
}
