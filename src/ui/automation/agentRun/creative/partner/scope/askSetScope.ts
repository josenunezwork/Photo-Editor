/**
 * Which project a set of Ask's belongs to, and when a live set must close: one pure rule, no stores, no React.
 *
 * Callers gather the facts (`AskScopeFacts`) and ask two questions: what a new
 * set binds to (`bindAskSet`), and whether a live set stays (`judgeAskSet`). `askActiveScope` is what Ask says it is
 * about while no set is live.
 *
 * The place rule: a set belongs to one project, or to the open tabs. It binds from what is on screen, never from
 * Ask's remembered scope, and stays while the person is in its project or Ask's own work holds the editor. It closes
 * only for another project's page or photo, a photo of no project, or a deleted project, and never for the facts it
 * was opened under. A photo waiting behind the hub on Start or another section counts as shown, since closing the hub
 * shows it; a project page in the hub decides over it. How it was started does not matter. The test file's state table is the specification, cell by
 * cell; the place rule is also written out there on its own and checked on every combination of facts.
 *
 * `askScopeFacts` gathers the facts from the stores; `useAskSetScope` holds the set's one binding and its one watcher.
 * This module must import nothing: the Ask host will read it, so it may not pull the set chunk onto Ask's opening path.
 */

/** What the editor shows. A photo behind the open hub is still reported; `hubOpen` says it is covered. */
export type AskShownPhoto =
  | { readonly kind: 'none' }
  | { readonly kind: 'photo'; readonly documentId: string; readonly projectId: string | null };

/** Where a settled set (every draft kept, nothing unresolved) finished: on the project page, or beside one open photo. */
export type AskSetSettledPlace =
  | { readonly kind: 'hub' }
  | { readonly kind: 'photo'; readonly documentId: string };

export interface AskScopeFacts {
  readonly hubOpen: boolean;
  /** The hub's project page on screen; null on Start or any other section. */
  readonly hubPageProjectId: string | null;
  /** The hub's remembered project, whatever section shows. Read only to bind a set with nothing on screen. */
  readonly hubRememberedProjectId: string | null;
  readonly shown: AskShownPhoto;
  /** Ask's effective project scope (`readEffectiveAskProjectScopeId`). */
  readonly seatedProjectId: string | null;
  /** The controller's "Ask's own work holds the editor": its own lease depth, any store lease, or isolation. */
  readonly transient: boolean;
  /**
   * The review's busy work (Keep All, a 100% view loading, a busy tile). No rule reads it: busy tiles are not Ask's
   * own work holding the editor. `useAskSetScope` still fills it.
   */
  readonly runtimeTransient?: boolean;
  /** The last place seen while not transient, as `useAskSetScope` records it. No rule reads it. */
  readonly settled: Omit<AskScopeFacts, 'transient' | 'runtimeTransient' | 'settled' | 'setSettledAt' | 'liveProjectIds'> | null;
  /** Where the set became settled (every draft kept and nothing unresolved), or null while drafts or work remain. */
  readonly setSettledAt?: AskSetSettledPlace | null;
  /** Projects that exist and are not deleted. */
  readonly liveProjectIds: ReadonlySet<string>;
}

export type AskSetOrigin = 'hub' | 'beside-photo';
export type AskSetVia = 'typed' | 'offer' | 'scope-change';
export type AskSetBinding =
  | {
    readonly kind: 'tabs';
    /** The project Ask was seated on when the set started. Only a seat on another project closes a tabs set. */
    readonly seatedProjectId: string | null;
  }
  | {
    readonly kind: 'project';
    readonly projectId: string;
    /** Where the set was started, beside a photo in the editor or not. Recorded for words only; no verdict reads it. */
    readonly origin: AskSetOrigin;
    /** Recorded for words only; no verdict reads it. */
    readonly via: AskSetVia;
  };

export interface AskSetRequest {
  readonly via: AskSetVia;
  /** The scope the request resolved to. A project or selection request that finds no project binds the tabs. */
  readonly scope: 'tabs' | 'project' | 'selection';
  /** The offer's own project (`only.projectId`); it outranks every fact. */
  readonly offerProjectId?: string;
}

export type AskSetKeepReason = 'project-page' | 'photo-of-project' | 'nothing-shown' | 'own-work' | 'tabs';
export type AskSetCloseReason =
  | 'project-gone'
  | 'photo-of-other-project'
  | 'photo-of-no-project'
  | 'other-project-page'
  /** A tabs set: Ask is seated on a project other than the one it was seated on when the set started. */
  | 'seated-on-project'
  /** A settled set (every draft kept) left its project page or original photo for another single photo in the editor. */
  | 'settled-photo';
export type AskSetVerdict =
  | { readonly action: 'keep'; readonly reason: AskSetKeepReason }
  | { readonly action: 'close'; readonly reason: AskSetCloseReason };

export type AskActiveScope = 'photo' | 'tabs' | 'project' | 'selection';
/**
 * Who asks. `live` and `unshown` (a set still in its first read) get the same answer. `action` is the check at a
 * Keep, a Keep All or the project-look offer, which does not ask whether the project still exists: deleting it
 * already closes the set through the watcher, and the save path guards the write itself.
 */
export type AskSetReader = 'live' | 'unshown' | 'action';

/** An open photo with the hub closed is always `photo`; otherwise a seat or a remembered hub project means a project scope. */
export function askActiveScope(facts: AskScopeFacts, last: 'tabs' | 'project' | 'selection' | null): AskActiveScope {
  if (facts.shown.kind === 'photo' && !facts.hubOpen) return 'photo';
  if (facts.seatedProjectId || facts.hubRememberedProjectId) return last ?? 'project';
  return 'photo';
}

/** A photo in the editor with the hub closed. A photo behind the open hub counts only where no project page shows. */
function photoInEditor(facts: AskScopeFacts): boolean {
  return facts.shown.kind === 'photo' && !facts.hubOpen;
}

function projectPageShown(facts: AskScopeFacts): boolean {
  return facts.hubOpen && facts.hubPageProjectId !== null;
}

/**
 * The project a new set binds to, or null for the tabs. The offer names its own project. A photo in the editor names
 * its project, or none (the tabs), and the hub's project page names its project: Ask's seated scope never outranks
 * what is on screen, or a set about what the person is looking at would bind a project they left. With the hub on
 * Start or another section, the photo behind the hub decides as if shown (a set on another project would close at
 * once, see `judgeAskSet`); with nothing behind it, Ask's seat, else the hub's remembered project.
 */
function boundProjectFor(facts: AskScopeFacts, request: AskSetRequest): string | null {
  if (request.scope === 'tabs') return null;
  const projectId = request.offerProjectId
    ?? (projectPageShown(facts) ? facts.hubPageProjectId
      : facts.shown.kind === 'photo' ? facts.shown.projectId
      : facts.seatedProjectId ?? facts.hubRememberedProjectId);
  return projectId !== null && facts.liveProjectIds.has(projectId) ? projectId : null;
}

export function bindAskSet(facts: AskScopeFacts, request: AskSetRequest): AskSetBinding {
  const projectId = boundProjectFor(facts, request);
  if (projectId === null) return { kind: 'tabs', seatedProjectId: facts.seatedProjectId };
  const origin: AskSetOrigin = photoInEditor(facts) ? 'beside-photo' : 'hub';
  return { kind: 'project', projectId, origin, via: request.via };
}

const KEEP_TABS: AskSetVerdict = { action: 'keep', reason: 'tabs' };

/** A tabs set stays until Ask is seated on a project other than the one it was seated on when the set started. */
function judgeTabs(binding: Extract<AskSetBinding, { kind: 'tabs' }>, facts: AskScopeFacts): AskSetVerdict {
  return facts.seatedProjectId === null || facts.seatedProjectId === binding.seatedProjectId
    ? KEEP_TABS : { action: 'close', reason: 'seated-on-project' };
}

/** The place rule for a photo in the editor: a photo of the set's project keeps it; any other photo closes it. */
function judgeShownPhoto(projectId: string, photo: Extract<AskShownPhoto, { kind: 'photo' }>): AskSetVerdict {
  if (photo.projectId === projectId) return { action: 'keep', reason: 'photo-of-project' };
  return { action: 'close', reason: photo.projectId === null ? 'photo-of-no-project' : 'photo-of-other-project' };
}

/**
 * While Ask's own work holds the editor (the controller's own lease, a hub lease or isolation; the review's busy
 * tiles are not a hold), that work only ever shows the set's own project. So only another project named on screen,
 * by its page in the hub or a photo of it in the editor, can be the person's own move, and only that closes the set.
 * A photo of no project does not: the work may show a photo before its project link is written.
 */
function judgeDuringOwnWork(projectId: string, facts: AskScopeFacts): AskSetVerdict {
  if (projectPageShown(facts) && facts.hubPageProjectId !== projectId) return { action: 'close', reason: 'other-project-page' };
  if (photoInEditor(facts) && facts.shown.kind === 'photo' && facts.shown.projectId !== null && facts.shown.projectId !== projectId) {
    return { action: 'close', reason: 'photo-of-other-project' };
  }
  return { action: 'keep', reason: 'own-work' };
}

/**
 * A verdict that closes a project's set only because the person looks at something else: they may come back. Whether
 * the set may wait for that is the caller's to know (`useAskSetScopeWatcher`): not with image engine work in it, which
 * must not go on unseen, and not once everything in it was kept.
 */
export function askSetLeftBehind(verdict: AskSetVerdict): boolean {
  return verdict.action === 'close'
    && (verdict.reason === 'other-project-page' || verdict.reason === 'photo-of-other-project' || verdict.reason === 'photo-of-no-project');
}

/** Whether a live set stays where the facts put the person now. */
export function judgeAskSet(binding: AskSetBinding, facts: AskScopeFacts, reader: AskSetReader = 'live'): AskSetVerdict {
  if (binding.kind === 'tabs') return judgeTabs(binding, facts);
  if (reader !== 'action' && !facts.liveProjectIds.has(binding.projectId)) return { action: 'close', reason: 'project-gone' };
  if (facts.transient) return judgeDuringOwnWork(binding.projectId, facts);
  // How the set was started does not matter: a set started in the hub stays on any photo of its project,
  // unless every draft was already kept and the person left the project page (or original photo) for a single photo.
  if (photoInEditor(facts) && facts.shown.kind === 'photo') {
    const photoVerdict = judgeShownPhoto(binding.projectId, facts.shown);
    if (photoVerdict.action === 'close') return photoVerdict;
    if (facts.setSettledAt && (facts.setSettledAt.kind === 'hub' || facts.setSettledAt.documentId !== facts.shown.documentId)) {
      return { action: 'close', reason: 'settled-photo' };
    }
    return photoVerdict;
  }
  // The hub's project page decides, whatever photo sits behind the hub and whatever Ask's seat says.
  if (projectPageShown(facts)) {
    return facts.hubPageProjectId === binding.projectId
      ? { action: 'keep', reason: 'project-page' } : { action: 'close', reason: 'other-project-page' };
  }
  // The hub on Start or another section over a photo of another project or of none: closing the hub would show that
  // photo and close the set then, after any engine run on it had gone on unseen. It closes now instead.
  if (facts.hubOpen && facts.shown.kind === 'photo' && facts.shown.projectId !== binding.projectId) {
    return { action: 'close', reason: facts.shown.projectId === null ? 'photo-of-no-project' : 'photo-of-other-project' };
  }
  // Nothing in the editor with the hub closed, or the hub on Start or another section over nothing or a photo of the
  // set's project: the person has not gone into another project, whatever the hub remembered or Ask's seat says.
  return { action: 'keep', reason: 'nothing-shown' };
}
