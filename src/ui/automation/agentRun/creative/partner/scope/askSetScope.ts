/**
 * Which project a set of Ask's belongs to, and when a live set must close: one pure rule, no stores, no React.
 *
 * Callers gather the facts (`AskScopeFacts`) and ask three questions: where the person is (`askPlace`), what a new
 * set binds to (`bindAskSet`), and whether a live set stays (`judgeAskSet`). `askActiveScope` is what Ask says it is
 * about while no set is live.
 *
 * The rule is moving, one region of facts at a time, from what the code decided with two watchers (the controller's
 * scope effect and the runtime's `targetMatches`; a set closed when either would retire it) to the place rule: a set
 * belongs to one project, or to the open tabs; it binds from what is on screen and closes only when the person is
 * plainly in another project. One old decision is left: a set started in the hub closes when any photo is shown in
 * the editor. The test file holds the old watchers as an oracle for that region and the place rule, written out
 * separately, for the rest.
 *
 * `askScopeFacts` gathers the facts from the stores; `useAskSetScope` holds the set's one binding and its one watcher.
 * This module must import nothing: the Ask host will read it, so it may not pull the set chunk onto Ask's opening path.
 */

/** What the editor shows. A photo behind the open hub is still reported; `hubOpen` says it is covered. */
export type AskShownPhoto =
  | { readonly kind: 'none' }
  | { readonly kind: 'photo'; readonly documentId: string; readonly projectId: string | null };

export interface AskScopeFacts {
  readonly hubOpen: boolean;
  /** The hub's project page on screen; null on Start or any other section. */
  readonly hubPageProjectId: string | null;
  /** The hub's remembered project, whatever section shows. The `as-shipped` rules read this, not the page. */
  readonly hubRememberedProjectId: string | null;
  readonly shown: AskShownPhoto;
  /** Ask's effective project scope (`readEffectiveAskProjectScopeId`). */
  readonly seatedProjectId: string | null;
  /** The controller's "Ask's own work holds the editor": its own lease depth, any store lease, or isolation. */
  readonly transient: boolean;
  /**
   * `AskSetRuntime`'s separate definition of the same moment: a Keep All, a 100% view loading or a busy tile on the
   * set's view, any store lease, or isolation. Only the `as-shipped` rules read it; absent means equal to `transient`.
   */
  readonly runtimeTransient?: boolean;
  /**
   * The last facts seen while not transient. While transient, the controller reads the shown photo's project from
   * here (its frozen linked project); null means none was recorded.
   */
  readonly settled: Omit<AskScopeFacts, 'transient' | 'runtimeTransient' | 'settled' | 'liveProjectIds'> | null;
  /** Projects that exist and are not deleted. */
  readonly liveProjectIds: ReadonlySet<string>;
}

export type AskPlace =
  | { readonly kind: 'project-page'; readonly projectId: string }
  | { readonly kind: 'photo'; readonly documentId: string; readonly projectId: string | null }
  | { readonly kind: 'nowhere'; readonly seatedProjectId: string | null };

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
    /** `hub`: the controller's "started in project scope". A photo then shown in the editor closes the set. */
    readonly origin: AskSetOrigin;
    /** The photo the set was started beside; a photo of another project or of none shown instead closes it. */
    readonly besideDocumentId: string | null;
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
  | 'seated-on-project'
  | 'photo-opened-over-hub-set'
  /** Ask's seated scope names another project and outranks what is on screen. */
  | 'seated-on-other-project'
  /** No fact names any project: no seat, no photo of a project, no remembered hub project. */
  | 'nothing-names-project';
export type AskSetVerdict =
  | { readonly action: 'keep'; readonly reason: AskSetKeepReason }
  | { readonly action: 'close'; readonly reason: AskSetCloseReason };

export type AskScopeRules = 'as-shipped';
export type AskActiveScope = 'photo' | 'tabs' | 'project' | 'selection';
/**
 * Who asks, under `as-shipped`, where the shipped readers asked different questions. `live`: a set whose review has
 * shown (open, or holding its words), judged by both watchers. `unshown`: a set still in its first read; only the
 * controller's watcher judged it. `action`: the controller's check at a Keep, a Keep All or the project-look offer,
 * which never asked whether the project still exists. A tabs set is judged the same by all three.
 */
export type AskSetReader = 'live' | 'unshown' | 'action';

/** Where the person is looking: the hub's project page, else the photo the editor shows, else nowhere. */
export function askPlace(facts: AskScopeFacts): AskPlace {
  if (facts.hubOpen && facts.hubPageProjectId !== null) return { kind: 'project-page', projectId: facts.hubPageProjectId };
  if (!facts.hubOpen && facts.shown.kind === 'photo') {
    return { kind: 'photo', documentId: facts.shown.documentId, projectId: facts.shown.projectId };
  }
  return { kind: 'nowhere', seatedProjectId: facts.seatedProjectId };
}

/** An open photo with the hub closed is always `photo`; otherwise a seat or a remembered hub project means a project scope. */
export function askActiveScope(facts: AskScopeFacts, last: 'tabs' | 'project' | 'selection' | null): AskActiveScope {
  if (facts.shown.kind === 'photo' && !facts.hubOpen) return 'photo';
  if (facts.seatedProjectId || facts.hubRememberedProjectId) return last ?? 'project';
  return 'photo';
}

function shownProjectId(facts: AskScopeFacts): string | null {
  return facts.shown.kind === 'photo' ? facts.shown.projectId : null;
}

/** A photo in the editor with the hub closed: the one state where the set's origin and its beside photo matter. */
function photoInEditor(facts: AskScopeFacts): boolean {
  return facts.shown.kind === 'photo' && !facts.hubOpen;
}

function projectPageShown(facts: AskScopeFacts): boolean {
  return facts.hubOpen && facts.hubPageProjectId !== null;
}

/**
 * The project a new set binds to, or null for the tabs. The offer names its own project. A photo in the editor names
 * its project, or none (the tabs), and the hub's project page names its project: Ask's seated scope never outranks
 * what is on screen, or a set about what the person is looking at would bind a project they left.
 */
function boundProjectFor(facts: AskScopeFacts, request: AskSetRequest): string | null {
  if (request.scope === 'tabs') return null;
  const projectId = request.offerProjectId
    ?? (photoInEditor(facts) ? shownProjectId(facts)
      : projectPageShown(facts) ? facts.hubPageProjectId
      : facts.seatedProjectId ?? shownProjectId(facts) ?? facts.hubRememberedProjectId);
  return projectId !== null && facts.liveProjectIds.has(projectId) ? projectId : null;
}

export function bindAskSet(facts: AskScopeFacts, request: AskSetRequest, rules: AskScopeRules = 'as-shipped'): AskSetBinding {
  void rules;
  const projectId = boundProjectFor(facts, request);
  if (projectId === null) return { kind: 'tabs', seatedProjectId: facts.seatedProjectId };
  // An offer is always beside the photo it sits under; a typed request is beside a photo of the project it binds.
  // Such a set is never a hub set, even under a stale seat: counted as one, the photo on screen closed it as it showed.
  const beside = photoInEditor(facts) && (request.offerProjectId !== undefined || shownProjectId(facts) === projectId);
  const origin: AskSetOrigin = (facts.seatedProjectId !== null && !beside) || facts.hubOpen || facts.shown.kind === 'none'
    ? 'hub' : 'beside-photo';
  return {
    kind: 'project',
    projectId,
    origin,
    besideDocumentId: beside && facts.shown.kind === 'photo' ? facts.shown.documentId : null,
    via: request.via,
  };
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

/** Whether a live set stays where the facts put the person now. */
export function judgeAskSet(
  binding: AskSetBinding, facts: AskScopeFacts, rules: AskScopeRules = 'as-shipped', reader: AskSetReader = 'live',
): AskSetVerdict {
  void rules;
  if (binding.kind === 'tabs') return judgeTabs(binding, facts);
  if (reader !== 'action' && !facts.liveProjectIds.has(binding.projectId)) return { action: 'close', reason: 'project-gone' };
  if (facts.transient) return judgeDuringOwnWork(binding.projectId, facts);
  if (photoInEditor(facts) && facts.shown.kind === 'photo') {
    if (binding.origin === 'hub') return { action: 'close', reason: 'photo-opened-over-hub-set' };
    return judgeShownPhoto(binding.projectId, facts.shown);
  }
  // The hub's project page decides, whatever photo sits behind the hub and whatever Ask's seat says.
  if (projectPageShown(facts)) {
    return facts.hubPageProjectId === binding.projectId
      ? { action: 'keep', reason: 'project-page' } : { action: 'close', reason: 'other-project-page' };
  }
  // Nothing in the editor with the hub closed, or the hub on Start or another section: the person has not gone into
  // another project, whatever the hub last remembered, a photo behind the hub, or Ask's seat says.
  return { action: 'keep', reason: 'nothing-shown' };
}
