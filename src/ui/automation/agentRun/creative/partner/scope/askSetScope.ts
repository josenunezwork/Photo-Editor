/**
 * Which project a set of Ask's belongs to, and when a live set must close: one pure rule, no stores, no React.
 *
 * Callers gather the facts (`AskScopeFacts`) and ask three questions: where the person is (`askPlace`), what a new
 * set binds to (`bindAskSet`), and whether a live set stays (`judgeAskSet`). `askActiveScope` is what Ask says it is
 * about while no set is live.
 *
 * Only the `as-shipped` rules exist. They decide exactly what the code decided with two watchers before they became
 * one (`useAskSetScope`): the controller's scope effect and the runtime's `targetMatches`. A live set closes when
 * either of them would have retired it. The test file keeps both watchers, copied as an oracle, and requires agreement on
 * every combination of facts; it also lists the cells where today's answer is known to be wrong. Changing a cell
 * means adding a rule set beside `as-shipped`, never editing `as-shipped` in place.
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
  | { readonly kind: 'tabs' }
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

/** The project a new set binds to, or null for the tabs. */
function boundProjectFor(facts: AskScopeFacts, request: AskSetRequest): string | null {
  if (request.scope === 'tabs') return null;
  const projectId = request.offerProjectId
    ?? (photoInEditor(facts)
      ? facts.seatedProjectId ?? shownProjectId(facts)
      : facts.seatedProjectId ?? shownProjectId(facts) ?? facts.hubRememberedProjectId);
  return projectId !== null && facts.liveProjectIds.has(projectId) ? projectId : null;
}

export function bindAskSet(facts: AskScopeFacts, request: AskSetRequest, rules: AskScopeRules = 'as-shipped'): AskSetBinding {
  void rules;
  const projectId = boundProjectFor(facts, request);
  if (projectId === null) return { kind: 'tabs' };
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

/** The reason a target resolved from these sources is not the set's project. */
function mismatchReason(seated: string | null, photoProject: string | null, photoShown: boolean, remembered: string | null): AskSetCloseReason {
  if (seated !== null) return 'seated-on-other-project';
  if (photoProject !== null) return 'photo-of-other-project';
  if (photoShown && remembered === null) return 'photo-of-no-project';
  if (remembered !== null) return 'other-project-page';
  return 'nothing-names-project';
}

/** The controller's watcher: the beside fence, then the live project against the set's. Null means keep. */
function controllerCloses(binding: Extract<AskSetBinding, { kind: 'project' }>, facts: AskScopeFacts): AskSetCloseReason | null {
  const photo = facts.shown.kind === 'photo' ? facts.shown : null;
  if (!facts.transient && binding.besideDocumentId !== null && photo !== null && !facts.hubOpen
    && photo.documentId !== binding.besideDocumentId && photo.projectId !== binding.projectId) {
    return photo.projectId === null ? 'photo-of-no-project' : 'photo-of-other-project';
  }
  const linked = facts.transient ? facts.settled?.shown.kind === 'photo' ? facts.settled.shown.projectId : null : photo?.projectId ?? null;
  if (!facts.transient && photo !== null && !facts.hubOpen) {
    if (binding.origin === 'hub') return 'photo-opened-over-hub-set';
    const target = facts.seatedProjectId ?? linked;
    return target === binding.projectId ? null : mismatchReason(facts.seatedProjectId, linked, true, null);
  }
  const target = facts.seatedProjectId ?? linked ?? facts.hubRememberedProjectId;
  return target === binding.projectId ? null : mismatchReason(facts.seatedProjectId, linked, false, facts.hubRememberedProjectId);
}

/** `AskSetRuntime`'s watcher. It never reads the hub, the origin, the beside photo or whether the project exists. */
function runtimeCloses(binding: Extract<AskSetBinding, { kind: 'project' }>, facts: AskScopeFacts): AskSetCloseReason | null {
  const seated = facts.seatedProjectId;
  const remembered = facts.hubRememberedProjectId;
  if (facts.runtimeTransient ?? facts.transient) {
    if (seated !== null && seated !== binding.projectId) return 'seated-on-other-project';
    return remembered !== null && remembered !== binding.projectId ? 'other-project-page' : null;
  }
  const linked = shownProjectId(facts);
  const target = seated ?? linked ?? remembered;
  return target === binding.projectId ? null : mismatchReason(seated, linked, false, remembered);
}

function keepReason(binding: Extract<AskSetBinding, { kind: 'project' }>, facts: AskScopeFacts): AskSetKeepReason {
  if (facts.transient || (facts.runtimeTransient ?? false)) return 'own-work';
  if (facts.hubOpen) return facts.hubPageProjectId === binding.projectId ? 'project-page' : 'nothing-shown';
  return facts.shown.kind === 'photo' ? 'photo-of-project' : 'nothing-shown';
}

/** Whether a live set stays where the facts put the person now. */
export function judgeAskSet(
  binding: AskSetBinding, facts: AskScopeFacts, rules: AskScopeRules = 'as-shipped', reader: AskSetReader = 'live',
): AskSetVerdict {
  void rules;
  if (binding.kind === 'tabs') {
    return facts.seatedProjectId === null ? KEEP_TABS : { action: 'close', reason: 'seated-on-project' };
  }
  if (reader !== 'action' && !facts.liveProjectIds.has(binding.projectId)) return { action: 'close', reason: 'project-gone' };
  const reason = controllerCloses(binding, facts) ?? (reader === 'live' ? runtimeCloses(binding, facts) : null);
  return reason === null ? { action: 'keep', reason: keepReason(binding, facts) } : { action: 'close', reason };
}
