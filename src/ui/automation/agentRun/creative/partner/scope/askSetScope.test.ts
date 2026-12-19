import { describe, expect, it } from 'vitest';

import {
  askActiveScope,
  askPlace,
  bindAskSet,
  judgeAskSet,
  type AskScopeFacts,
  type AskSetBinding,
  type AskSetCloseReason,
  type AskSetKeepReason,
  type AskSetRequest,
  type AskSetVia,
  type AskShownPhoto,
} from './askSetScope';

// Two projects and four photos: the photo a beside set was started on, another photo of its project, a photo of the
// other project, and a photo of no project.
const P = 'project-p';
const Q = 'project-q';
type PhotoName = 'd1' | 'd2' | 'q1' | 'u1';
const PHOTO_PROJECT: Readonly<Record<PhotoName, string | null>> = { d1: P, d2: P, q1: Q, u1: null };
const link = (documentId: string | null): { readonly projectId: string } | undefined => {
  const projectId = documentId === null ? null : PHOTO_PROJECT[documentId as PhotoName] ?? null;
  return projectId === null ? undefined : { projectId };
};
const shownOf = (name: PhotoName | null): AskShownPhoto =>
  name === null ? { kind: 'none' } : { kind: 'photo', documentId: name, projectId: PHOTO_PROJECT[name] };

// ---------------------------------------------------------------------------------------------------------------------
// The oracle: the shipped decisions, copied from the since-removed `resolveLiveSetProjectId` and `resolveAskScope`, the scope watcher and
// the binding lines of `runPreparation` (useAskSetController), and `targetMatches` (AskSetRuntime). Inputs keep the
// shipped names. Deleted with the last known-wrong row, once a target rule set replaces `as-shipped`.
// ---------------------------------------------------------------------------------------------------------------------

function oracleResolveLiveSetProjectId(input: {
  readonly hubOpen: boolean; readonly hasOpenPhoto: boolean; readonly explicitProjectScopeId: string | null;
  readonly linkedProjectId: string | null; readonly hubProjectId: string | null; readonly startedInProjectScope: boolean;
}): string | null {
  if (input.hasOpenPhoto && !input.hubOpen) {
    if (input.startedInProjectScope) return null;
    return input.explicitProjectScopeId ?? input.linkedProjectId;
  }
  return input.explicitProjectScopeId ?? input.linkedProjectId ?? input.hubProjectId;
}

function oracleResolveAskScope(input: {
  readonly hasOpenPhoto: boolean; readonly hubOpen?: boolean; readonly projectScopeId?: string | null;
  readonly hubProjectId?: string | null; readonly lastProjectScope?: 'tabs' | 'project' | 'selection' | null;
}): 'photo' | 'tabs' | 'project' | 'selection' {
  if (input.hasOpenPhoto && !input.hubOpen) return 'photo';
  if (input.projectScopeId || input.hubProjectId) return input.lastProjectScope ?? 'project';
  return 'photo';
}

interface OracleWorld {
  // Stores, as the hooks observe them.
  readonly observedScopeId: string | null;
  readonly observedDocId: string | null;
  readonly observedHubOpen: boolean;
  readonly observedIsolated: boolean;
  readonly observedHubAskTransient: boolean;
  readonly observedHubProjectId: string | null;
  readonly liveProjectIds: ReadonlySet<string>;
  // The controller's refs.
  readonly transientLeaseDepth: number;
  readonly stableLinkedProjectId: string | null;
  readonly sessionProjectId: string | null;
  readonly sessionStartedInProject: boolean;
  readonly repeatBesideDocId: string | null;
  readonly scopeRef: 'tabs' | 'project' | 'selection';
  // The runtime's view state ("any tile busy, Keep All, a 100% view loading").
  readonly viewBusy: boolean;
}

/** The controller's scope layout effect; the idle branch only relabels, so it never retires. */
function oracleControllerRetires(w: OracleWorld): boolean {
  const intent = 'live';
  const transient = w.transientLeaseDepth > 0 || w.observedIsolated || w.observedHubAskTransient;
  let stableLinked = w.stableLinkedProjectId;
  if (!transient) {
    stableLinked = w.observedDocId ? link(w.observedDocId)?.projectId ?? null : null;
  }
  const boundProjectId = w.sessionProjectId;
  const besideDocId = w.repeatBesideDocId;
  if (boundProjectId !== null && !transient && besideDocId !== null && !w.observedHubOpen && w.observedDocId !== null
    && w.observedDocId !== besideDocId && link(w.observedDocId)?.projectId !== boundProjectId) {
    return true;
  } else if (boundProjectId !== null) {
    const targetId = oracleResolveLiveSetProjectId({
      hubOpen: transient ? true : w.observedHubOpen,
      hasOpenPhoto: !transient && w.observedDocId !== null,
      explicitProjectScopeId: w.observedScopeId,
      linkedProjectId: stableLinked,
      hubProjectId: w.observedHubProjectId,
      startedInProjectScope: w.sessionStartedInProject,
    });
    const exists = w.liveProjectIds.has(boundProjectId);
    if (targetId !== boundProjectId || !exists) return true;
  } else if (w.scopeRef === 'tabs' && intent !== null && w.observedScopeId !== null) {
    return true;
  }
  return false;
}

/** The runtime's `targetMatches`, for a live set (`view.open`). */
function oracleRuntimeRetires(w: OracleWorld): boolean {
  const view = { scope: w.scopeRef, projectId: w.sessionProjectId };
  const effectiveScopeId = w.observedScopeId;
  const hubProjectId = w.observedHubProjectId;
  const transientWork = w.viewBusy || w.observedHubAskTransient || w.observedIsolated;
  const linkedProjectId = w.observedDocId ? link(w.observedDocId)?.projectId ?? null : null;
  const liveTargetProjectId = effectiveScopeId ?? linkedProjectId ?? hubProjectId;
  const targetMatches = view.scope === 'tabs'
    ? effectiveScopeId === null
    : view.projectId !== null && (transientWork
      ? (effectiveScopeId === null || effectiveScopeId === view.projectId) && (hubProjectId === null || hubProjectId === view.projectId)
      : liveTargetProjectId === view.projectId);
  return !targetMatches;
}

/** The binding lines of `runPreparation`. The chosen scope is the request's, or the tabs with no project. */
function oracleBind(w: OracleWorld, request: AskSetRequest) {
  const openDoc = w.observedDocId === null ? null : { id: w.observedDocId };
  const editorState = { hubOpen: w.observedHubOpen };
  const projectScopeId = w.observedScopeId;
  const linkedProjectId = openDoc ? link(openDoc.id)?.projectId ?? null : null;
  const only = request.offerProjectId === undefined ? null : { projectId: request.offerProjectId };
  const activeProjectId = only ? only.projectId : oracleResolveLiveSetProjectId({
    hubOpen: editorState.hubOpen,
    hasOpenPhoto: openDoc !== null,
    explicitProjectScopeId: projectScopeId,
    linkedProjectId,
    hubProjectId: w.observedHubProjectId,
    startedInProjectScope: false,
  });
  const project = activeProjectId && w.liveProjectIds.has(activeProjectId) ? { id: activeProjectId } : null;
  const chosenScope = request.scope === 'tabs' || project === null ? 'tabs' : request.scope;
  const startedBesideOpenPhoto = openDoc !== null && !editorState.hubOpen && chosenScope !== 'tabs'
    && (Boolean(only) || (project !== null && linkedProjectId === project.id));
  const startedInProjectScope = chosenScope !== 'tabs'
    && Boolean((projectScopeId && !startedBesideOpenPhoto) || editorState.hubOpen || openDoc === null);
  const besideDocId = startedBesideOpenPhoto ? openDoc.id : null;
  return {
    scope: chosenScope,
    sessionProjectId: chosenScope === 'tabs' ? null : (project?.id ?? null),
    sessionStartedInProject: startedInProjectScope,
    repeatBesideDocId: besideDocId,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The product of facts. The three holds are kept apart because the two watchers combine them differently:
// the controller's own lease depth, a store lease or isolation (both watchers), and the runtime's view state.
// ---------------------------------------------------------------------------------------------------------------------

interface World {
  readonly hubOpen: boolean;
  readonly hubPage: string | null;
  readonly remembered: string | null;
  readonly shown: PhotoName | null;
  readonly seated: string | null;
  readonly ownLease: boolean;
  readonly storeHold: boolean;
  readonly viewBusy: boolean;
  readonly settledLinked: string | null | 'none-recorded';
  readonly pLive: boolean;
}

function factsOf(w: World): AskScopeFacts {
  const transient = w.ownLease || w.storeHold;
  return {
    hubOpen: w.hubOpen,
    hubPageProjectId: w.hubPage,
    hubRememberedProjectId: w.remembered,
    shown: shownOf(w.shown),
    seatedProjectId: w.seated,
    transient,
    runtimeTransient: w.viewBusy || w.storeHold,
    settled: w.settledLinked === 'none-recorded' ? null : {
      hubOpen: false, hubPageProjectId: null, hubRememberedProjectId: w.remembered, seatedProjectId: w.seated,
      shown: w.settledLinked === null ? { kind: 'photo', documentId: 'u1', projectId: null }
        : { kind: 'photo', documentId: w.settledLinked === P ? 'd1' : 'q1', projectId: w.settledLinked },
    },
    liveProjectIds: new Set(w.pLive ? [P, Q] : [Q]),
  };
}

function oracleWorldOf(w: World, binding: AskSetBinding): OracleWorld {
  return {
    observedScopeId: w.seated,
    observedDocId: w.shown,
    observedHubOpen: w.hubOpen,
    observedIsolated: w.storeHold,
    observedHubAskTransient: false,
    observedHubProjectId: w.remembered,
    liveProjectIds: new Set(w.pLive ? [P, Q] : [Q]),
    transientLeaseDepth: w.ownLease ? 1 : 0,
    stableLinkedProjectId: w.settledLinked === 'none-recorded' ? null : w.settledLinked,
    sessionProjectId: binding.kind === 'tabs' ? null : binding.projectId,
    sessionStartedInProject: binding.kind === 'project' && binding.origin === 'hub',
    repeatBesideDocId: binding.kind === 'project' ? binding.besideDocumentId : null,
    scopeRef: binding.kind === 'tabs' ? 'tabs' : 'project',
    viewBusy: w.viewBusy,
  };
}

function* worlds(): Generator<World> {
  const hubs: { hubOpen: boolean; hubPage: string | null; remembered: string | null }[] = [];
  for (const remembered of [null, P, Q]) {
    hubs.push({ hubOpen: false, hubPage: null, remembered }, { hubOpen: true, hubPage: null, remembered });
    if (remembered !== null) hubs.push({ hubOpen: true, hubPage: remembered, remembered });
  }
  const flags = [false, true];
  for (const hub of hubs) for (const shown of [null, 'd1', 'd2', 'q1', 'u1'] as const) for (const seated of [null, P, Q])
    for (const ownLease of flags) for (const storeHold of flags) for (const viewBusy of flags) for (const pLive of flags) {
      const settled: World['settledLinked'][] = ownLease || storeHold ? ['none-recorded', null, P, Q] : ['none-recorded'];
      for (const settledLinked of settled) yield { ...hub, shown, seated, ownLease, storeHold, viewBusy, settledLinked, pLive };
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The place rule, written out from its sentences rather than from the module. Regions the module has moved to it are
// checked against it on every combination of facts; the rest are still checked against the oracle.
// ---------------------------------------------------------------------------------------------------------------------

/** Where a live set is judged: its kind, a project gone, a hold, or where the person is. */
type Region = 'tabs' | 'gone' | 'hold' | 'photo-beside' | 'photo-hub' | 'page' | 'nothing-shown' | 'hub-no-page';
/** Regions the module decides by the place rule. Each row fix adds its region. */
const MOVED: ReadonlySet<Region> = new Set<Region>(['tabs', 'gone', 'hold', 'photo-beside', 'page', 'nothing-shown', 'hub-no-page']);

function regionOf(w: World, binding: AskSetBinding): Region {
  if (binding.kind === 'tabs') return 'tabs';
  if (!(w.pLive || binding.projectId !== P)) return 'gone';
  if (w.ownLease || w.storeHold || w.viewBusy) return 'hold';
  if (!w.hubOpen && w.shown !== null) return binding.origin === 'hub' ? 'photo-hub' : 'photo-beside';
  if (w.hubOpen && w.hubPage !== null) return 'page';
  return w.hubOpen ? 'hub-no-page' : 'nothing-shown';
}

/**
 * A set belongs to one project, or to the open tabs. It stays while the person is in its project: the hub shows that
 * project's page, the editor shows any photo of it, or nothing is shown. It closes for another project's page or
 * photo, a photo of no project, or a deleted project. While Ask's own work holds the editor only a deleted project, or
 * another project's page or photo, closes it. A tabs set closes when Ask is seated on another project.
 */
function placeRule(w: World, binding: AskSetBinding): 'keep' | 'close' {
  if (binding.kind === 'tabs') return w.seated === null || w.seated === binding.seatedProjectId ? 'keep' : 'close';
  if (!(w.pLive || binding.projectId !== P)) return 'close';
  const shownProject = w.shown === null ? null : PHOTO_PROJECT[w.shown];
  if (w.ownLease || w.storeHold) {
    if (w.hubOpen && w.hubPage !== null) return w.hubPage === binding.projectId ? 'keep' : 'close';
    return !w.hubOpen && shownProject !== null && shownProject !== binding.projectId ? 'close' : 'keep';
  }
  if (!w.hubOpen && w.shown !== null) {
    if (binding.origin === 'hub' && !MOVED.has('photo-hub')) return 'close';
    return shownProject === binding.projectId ? 'keep' : 'close';
  }
  if (w.hubOpen && w.hubPage !== null) return w.hubPage === binding.projectId ? 'keep' : 'close';
  return 'keep';
}

/** Where a new set's binding is decided: a photo in the editor, the hub's project page, or neither. */
type BindRegion = 'photo' | 'page' | 'nowhere';
const BIND_MOVED: ReadonlySet<BindRegion> = new Set<BindRegion>(['photo', 'page', 'nowhere']);
const bindRegionOf = (w: World): BindRegion => (!w.hubOpen && w.shown !== null ? 'photo' : w.hubOpen && w.hubPage !== null ? 'page' : 'nowhere');

/**
 * The binding from what is on screen: the offer's project, else the photo in the editor's project (a photo of no
 * project means the tabs), else the hub's project page, else Ask's seat, a photo behind the hub, or the hub's
 * remembered project. A set started beside a photo records it.
 */
function placeBinding(w: World, request: AskSetRequest): AskSetBinding {
  const live = (id: string | null) => (id !== null && (id !== P || w.pLive) ? id : null);
  const shownProject = w.shown === null ? null : PHOTO_PROJECT[w.shown];
  const region = bindRegionOf(w);
  const projectId = request.scope === 'tabs' ? null : live(request.offerProjectId
    ?? (region === 'photo' ? shownProject
      : region === 'page' && BIND_MOVED.has('page') ? w.hubPage : w.seated ?? shownProject ?? w.remembered));
  if (projectId === null) return { kind: 'tabs', seatedProjectId: w.seated };
  const beside = region === 'photo';
  return { kind: 'project', projectId, origin: beside ? 'beside-photo' : 'hub', besideDocumentId: beside ? w.shown : null, via: request.via };
}

const LIVE_BINDINGS: readonly AskSetBinding[] = [
  { kind: 'tabs', seatedProjectId: null },
  { kind: 'project', projectId: P, origin: 'hub', besideDocumentId: null, via: 'typed' },
  { kind: 'project', projectId: P, origin: 'beside-photo', besideDocumentId: 'd1', via: 'offer' },
];

const REQUESTS: readonly AskSetRequest[] = [
  { via: 'typed', scope: 'project' },
  { via: 'typed', scope: 'selection' },
  { via: 'typed', scope: 'tabs' },
  { via: 'scope-change', scope: 'project' },
  { via: 'offer', scope: 'project', offerProjectId: P },
  { via: 'offer', scope: 'selection', offerProjectId: Q },
];

const describeWorld = (w: World) => JSON.stringify(w);

describe('as-shipped rules agree with the shipped watchers on every combination of facts', () => {
  it('closes a live set exactly when either watcher would retire it', () => {
    let cells = 0;
    const disagreements: string[] = [];
    for (const w of worlds()) for (const binding of LIVE_BINDINGS) {
      if (MOVED.has(regionOf(w, binding))) continue;
      cells += 1;
      const oracle = oracleWorldOf(w, binding);
      const expected = oracleControllerRetires(oracle) || oracleRuntimeRetires(oracle);
      const verdict = judgeAskSet(binding, factsOf(w), 'as-shipped');
      if ((verdict.action === 'close') !== expected) disagreements.push(`${binding.kind}/${binding.kind === 'project' ? binding.origin : ''} ${describeWorld(w)}`);
    }
    expect(cells).toBeGreaterThan(0);
    expect(disagreements.slice(0, 5)).toEqual([]);
  });

  it('binds a new set exactly as runPreparation does', () => {
    const disagreements: string[] = [];
    for (const w of worlds()) for (const request of REQUESTS) {
      if (BIND_MOVED.has(bindRegionOf(w))) continue;
      const shipped = oracleBind(oracleWorldOf(w, { kind: 'tabs', seatedProjectId: null }), request);
      const binding = bindAskSet(factsOf(w), request, 'as-shipped');
      const got = binding.kind === 'tabs'
        ? { scope: 'tabs', sessionProjectId: null, sessionStartedInProject: false, repeatBesideDocId: null }
        : { scope: request.scope, sessionProjectId: binding.projectId, sessionStartedInProject: binding.origin === 'hub', repeatBesideDocId: binding.besideDocumentId };
      if (JSON.stringify(got) !== JSON.stringify(shipped)) disagreements.push(`${JSON.stringify(request)} ${describeWorld(w)}`);
    }
    expect(disagreements.slice(0, 5)).toEqual([]);
  });
});

describe('the place rule, in every region already moved to it', () => {
  const TABS_SEATED: AskSetBinding = { kind: 'tabs', seatedProjectId: P };
  it('judges every live set by where the person is', () => {
    const disagreements: string[] = [];
    for (const w of worlds()) for (const binding of [...LIVE_BINDINGS, TABS_SEATED]) {
      if (!MOVED.has(regionOf(w, binding))) continue;
      for (const reader of ['live', 'unshown'] as const) {
        const verdict = judgeAskSet(binding, factsOf(w), 'as-shipped', reader);
        if (verdict.action !== placeRule(w, binding)) disagreements.push(`${reader} ${JSON.stringify(binding)} ${describeWorld(w)} ${verdict.reason}`);
      }
    }
    expect(disagreements.slice(0, 5)).toEqual([]);
  });

  it('binds from what is on screen', () => {
    const disagreements: string[] = [];
    for (const w of worlds()) for (const request of REQUESTS) {
      if (!BIND_MOVED.has(bindRegionOf(w))) continue;
      const binding = bindAskSet(factsOf(w), request);
      if (JSON.stringify(binding) !== JSON.stringify(placeBinding(w, request))) disagreements.push(`${JSON.stringify(request)} ${describeWorld(w)}`);
    }
    expect(disagreements.slice(0, 5)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Properties.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Where binding a set and judging it in the same state may still close it at once: under a hold, where the old
 * watchers read a frozen or a different set of facts than the binding did.
 */
function expectedSelfClose(w: World): string | null {
  return (w.ownLease || w.storeHold || w.viewBusy) && !MOVED.has('hold') ? 'bound-outside-the-hold' : null;
}

/** The offer renders only under a kept photo of its project, shown in the editor; typed requests come from anywhere. */
function requestReachable(w: World, request: AskSetRequest): boolean {
  if (request.offerProjectId === undefined) return true;
  return !w.hubOpen && w.shown !== null && PHOTO_PROJECT[w.shown] === request.offerProjectId;
}

describe('binding and judging in the same state', () => {
  it('keeps the new set, except in the listed known-wrong families', () => {
    const unexpected: string[] = [];
    const families = new Map<string, number>();
    for (const w of worlds()) for (const request of REQUESTS) {
      if (!requestReachable(w, request)) continue;
      const facts = factsOf(w);
      const verdict = judgeAskSet(bindAskSet(facts, request), facts);
      const family = expectedSelfClose(w);
      if (verdict.action === 'close') {
        if (family === null) unexpected.push(`${JSON.stringify(request)} ${describeWorld(w)} ${verdict.reason}`);
        else families.set(family, (families.get(family) ?? 0) + 1);
      } else if (family !== null && family !== 'bound-outside-the-hold') {
        unexpected.push(`kept but listed ${family}: ${JSON.stringify(request)} ${describeWorld(w)}`);
      }
    }
    expect(unexpected.slice(0, 5)).toEqual([]);
    expect([...families.keys()].sort()).toEqual(MOVED.has('hold') ? [] : ['bound-outside-the-hold']);
  });

  it('never closes a new set bound outside a hold in any other state', () => {
    for (const w of worlds()) {
      if (w.ownLease || w.storeHold || w.viewBusy || w.seated !== null || !w.pLive) continue;
      for (const request of REQUESTS) {
        if (!requestReachable(w, request)) continue;
        const facts = factsOf(w);
        expect(judgeAskSet(bindAskSet(facts, request), facts).action, `${JSON.stringify(request)} ${describeWorld(w)}`).toBe('keep');
      }
    }
  });
});

describe('the verdict does not read how a set was asked for', () => {
  it('gives the same verdict for typed, offer and scope-change bindings', () => {
    for (const w of worlds()) for (const binding of LIVE_BINDINGS) {
      if (binding.kind !== 'project') continue;
      const verdicts = (['typed', 'offer', 'scope-change'] as const).map(via => judgeAskSet({ ...binding, via }, factsOf(w)));
      expect(verdicts[1]).toEqual(verdicts[0]);
      expect(verdicts[2]).toEqual(verdicts[0]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The state table: one row per cell the pure rule decides, with today's outcome. A known-wrong row also records the
// intended action, which differs from today's; fixing a cell under a new rule set flips it.
// ---------------------------------------------------------------------------------------------------------------------

type Status = 'ok' | 'untested' | 'known-wrong' | 'undefined' | 'inconsistent' | 'host-unreachable';
type Expect = { readonly action: 'keep'; readonly reason: AskSetKeepReason } | { readonly action: 'close'; readonly reason: AskSetCloseReason };

const BASE: World = {
  hubOpen: false, hubPage: null, remembered: null, shown: null, seated: null,
  ownLease: false, storeHold: false, viewBusy: false, settledLinked: 'none-recorded', pLive: true,
};
const at = (patch: Partial<World>): World => ({ ...BASE, ...patch });
const HUB_SET: AskSetBinding = LIVE_BINDINGS[1]!;
const BESIDE_SET: AskSetBinding = LIVE_BINDINGS[2]!;

interface Row {
  /** `row<N>-<column>`: N is the row of the design's state table, the column is typed, offer, hub or beside. */
  readonly id: string;
  readonly world: World;
  /** A cell that starts a set: the request, the binding it makes, and the verdict in the same state. */
  readonly start?: { readonly request: AskSetRequest; readonly binding: AskSetBinding };
  /** A cell where a live set arrives: the set. */
  readonly live?: AskSetBinding;
  readonly expect: Expect;
  readonly status: Status;
  /** Known-wrong and undefined rows: the action the design's target rules intend. */
  readonly intended?: 'keep' | 'close';
  /** A row the place rule changed: the fix that changed it, and what the set did before. */
  readonly fixed?: { readonly by: 'W1' | 'W2' | 'W3' | 'W6' | 'W7' | 'W8'; readonly before: Expect };
}

const typed: AskSetRequest = { via: 'typed', scope: 'project' };
const besideOn = (documentId: PhotoName, projectId: string, via: AskSetVia): AskSetBinding =>
  ({ kind: 'project', projectId, origin: 'beside-photo', besideDocumentId: documentId, via });
const hubOn = (projectId: string): AskSetBinding => ({ kind: 'project', projectId, origin: 'hub', besideDocumentId: null, via: 'typed' });

const ROW1 = at({ hubOpen: true, hubPage: P, remembered: P, seated: P });
const ROW2 = at({ shown: 'd1' });
const ROW3 = at({ shown: 'd1', seated: P });
const ROW4 = at({ shown: 'u1' });
const ROW5 = at({ shown: 'u1', seated: P });
const ROW6 = at({ shown: 'q1', seated: P });
const ROW7 = at({ shown: 'q1' });
const ROW8 = at({ hubOpen: true, remembered: P, seated: P });
const ROW9 = at({ hubOpen: true, remembered: P });
const ROW11 = at({ hubOpen: true, hubPage: Q, remembered: Q });
const ROW12 = at({ hubOpen: true, hubPage: Q, remembered: Q, shown: 'd1' });
const ROW15 = at({ shown: 'd1', seated: P, remembered: P, storeHold: true, viewBusy: true, settledLinked: P });

const ROWS: readonly Row[] = [
  { id: 'row1-typed', world: ROW1, start: { request: typed, binding: hubOn(P) }, expect: { action: 'keep', reason: 'project-page' }, status: 'ok' },
  { id: 'row1-hub', world: ROW1, live: HUB_SET, expect: { action: 'keep', reason: 'project-page' }, status: 'ok' },
  { id: 'row1-beside', world: { ...ROW1, shown: 'd1' }, live: BESIDE_SET, expect: { action: 'keep', reason: 'project-page' }, status: 'untested' },

  { id: 'row2-typed', world: ROW2, start: { request: typed, binding: besideOn('d1', P, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  { id: 'row2-offer', world: ROW2, start: { request: { via: 'offer', scope: 'project', offerProjectId: P }, binding: besideOn('d1', P, 'offer') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  { id: 'row2-hub', world: ROW2, live: HUB_SET, expect: { action: 'close', reason: 'photo-opened-over-hub-set' }, status: 'inconsistent', intended: 'keep' },
  { id: 'row2-beside', world: at({ shown: 'd2' }), live: BESIDE_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },

  { id: 'row3-typed', world: ROW3, start: { request: typed, binding: besideOn('d1', P, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },
  { id: 'row3-offer', world: ROW3, start: { request: { via: 'offer', scope: 'project', offerProjectId: P }, binding: besideOn('d1', P, 'offer') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'host-unreachable' },
  { id: 'row3-hub', world: ROW3, live: HUB_SET, expect: { action: 'close', reason: 'photo-opened-over-hub-set' }, status: 'inconsistent', intended: 'keep' },
  { id: 'row3-beside', world: at({ shown: 'd2', seated: P }), live: BESIDE_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },

  { id: 'row4-typed', world: ROW4, start: { request: typed, binding: { kind: 'tabs', seatedProjectId: null } }, expect: { action: 'keep', reason: 'tabs' }, status: 'untested' },
  { id: 'row4-hub', world: ROW4, live: HUB_SET, expect: { action: 'close', reason: 'photo-opened-over-hub-set' }, status: 'ok' },
  { id: 'row4-beside', world: ROW4, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-no-project' }, status: 'ok' },

  // A photo of no project on screen: the request is about the open tabs, and Ask's stale seat does not close it.
  { id: 'row5-typed', world: ROW5, start: { request: typed, binding: { kind: 'tabs', seatedProjectId: P } }, expect: { action: 'keep', reason: 'tabs' }, status: 'ok',
    fixed: { by: 'W1', before: { action: 'close', reason: 'photo-opened-over-hub-set' } } },
  { id: 'row5-hub', world: ROW5, live: HUB_SET, expect: { action: 'close', reason: 'photo-opened-over-hub-set' }, status: 'ok' },
  { id: 'row5-beside', world: ROW5, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-no-project' }, status: 'ok' },

  { id: 'row6-typed', world: ROW6, start: { request: typed, binding: besideOn('q1', Q, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok',
    fixed: { by: 'W1', before: { action: 'close', reason: 'photo-opened-over-hub-set' } } },
  { id: 'row6-hub', world: ROW6, live: HUB_SET, expect: { action: 'close', reason: 'photo-opened-over-hub-set' }, status: 'ok' },
  { id: 'row6-beside', world: ROW6, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },

  { id: 'row7-typed', world: ROW7, start: { request: typed, binding: besideOn('q1', Q, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  { id: 'row7-offer', world: ROW7, start: { request: { via: 'offer', scope: 'project', offerProjectId: Q }, binding: besideOn('q1', Q, 'offer') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  { id: 'row7-hub', world: ROW7, live: HUB_SET, expect: { action: 'close', reason: 'photo-opened-over-hub-set' }, status: 'ok' },
  { id: 'row7-beside', world: ROW7, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'untested' },

  { id: 'row8-typed', world: ROW8, start: { request: typed, binding: hubOn(P) }, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  { id: 'row8-hub', world: ROW8, live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  { id: 'row8-beside', world: ROW8, live: BESIDE_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  // The hub on Start or another section is not another project, whatever sits behind it or Ask's seat says.
  { id: 'row8-hub-other-seat', world: { ...ROW8, seated: Q }, live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W8', before: { action: 'close', reason: 'seated-on-other-project' } } },
  { id: 'row8-hub-q-photo-behind', world: at({ hubOpen: true, remembered: P, shown: 'q1' }), live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W8', before: { action: 'close', reason: 'photo-of-other-project' } } },

  { id: 'row9-typed', world: ROW9, start: { request: typed, binding: hubOn(P) }, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'undefined' },
  { id: 'row9-tabs', world: ROW9, live: { kind: 'tabs', seatedProjectId: null }, expect: { action: 'keep', reason: 'tabs' }, status: 'undefined' },

  { id: 'row10-hub-remembered-p', world: at({ remembered: P }), live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  // Closing the photo tab is not going anywhere: the set stays, whatever the hub last remembered.
  { id: 'row10-hub-nothing', world: BASE, live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W3', before: { action: 'close', reason: 'nothing-names-project' } } },
  { id: 'row10-beside-remembered-p', world: at({ remembered: P }), live: BESIDE_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  { id: 'row10-beside-nothing', world: BASE, live: BESIDE_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W3', before: { action: 'close', reason: 'nothing-names-project' } } },
  { id: 'row10-beside-remembered-q', world: at({ remembered: Q }), live: BESIDE_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W3', before: { action: 'close', reason: 'other-project-page' } } },
  { id: 'row10-beside-stale-seat-q', world: at({ seated: Q }), live: BESIDE_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W3', before: { action: 'close', reason: 'seated-on-other-project' } } },

  { id: 'row11-hub', world: ROW11, live: HUB_SET, expect: { action: 'close', reason: 'other-project-page' }, status: 'ok' },
  { id: 'row11-beside', world: ROW11, live: BESIDE_SET, expect: { action: 'close', reason: 'other-project-page' }, status: 'ok' },

  // Another project's page in the hub closes the set, whatever photo sits behind the hub or Ask's seat says.
  { id: 'row12-hub', world: ROW12, live: HUB_SET, expect: { action: 'close', reason: 'other-project-page' }, status: 'ok',
    fixed: { by: 'W2', before: { action: 'keep', reason: 'nothing-shown' } } },
  { id: 'row12-beside', world: ROW12, live: BESIDE_SET, expect: { action: 'close', reason: 'other-project-page' }, status: 'ok',
    fixed: { by: 'W2', before: { action: 'keep', reason: 'nothing-shown' } } },
  { id: 'row12-hub-stale-seat', world: { ...ROW11, seated: P }, live: HUB_SET, expect: { action: 'close', reason: 'other-project-page' }, status: 'ok',
    fixed: { by: 'W2', before: { action: 'keep', reason: 'nothing-shown' } } },
  { id: 'row12-typed-stale-seat', world: { ...ROW11, seated: P }, start: { request: typed, binding: hubOn(Q) }, expect: { action: 'keep', reason: 'project-page' }, status: 'ok' },

  { id: 'row13-hub', world: at({ hubOpen: true, hubPage: P, remembered: P, pLive: false }), live: HUB_SET, expect: { action: 'close', reason: 'project-gone' }, status: 'ok' },
  { id: 'row13-beside', world: at({ shown: 'd1', pLive: false }), live: BESIDE_SET, expect: { action: 'close', reason: 'project-gone' }, status: 'ok' },

  { id: 'row14-hub', world: ROW3, live: HUB_SET, expect: { action: 'close', reason: 'photo-opened-over-hub-set' }, status: 'inconsistent', intended: 'keep' },
  { id: 'row14-beside', world: ROW3, live: BESIDE_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },

  { id: 'row15-hub', world: ROW15, live: HUB_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok' },
  { id: 'row15-beside', world: ROW15, live: BESIDE_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok' },
  // One hold, the controller's: a hub's remembered project no longer closes a set while Ask's own work holds the editor.
  { id: 'row15-hub-remembered-q', world: { ...ROW15, remembered: Q }, live: HUB_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'close', reason: 'other-project-page' } } },
  { id: 'row15-beside-remembered-q', world: { ...ROW15, remembered: Q }, live: BESIDE_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'close', reason: 'other-project-page' } } },
  // A photo of another project shown during Ask's own work is the person's move: the set closes, so its engine sends
  // do not go on to the first project's photos unseen. (The design intended keep; the engine-send limit wins.)
  { id: 'row15-beside-own-lease-q-photo', world: at({ shown: 'q1', ownLease: true, settledLinked: P }), live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },
  { id: 'row15-beside-store-hold-q-photo', world: at({ shown: 'q1', storeHold: true, settledLinked: P }), live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'keep', reason: 'own-work' } } },
  // A photo of no project during the hold may be the work's own photo before its link is written: the set stays.
  { id: 'row15-beside-own-lease-unlinked', world: at({ shown: 'u1', ownLease: true, settledLinked: P }), live: BESIDE_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'close', reason: 'nothing-names-project' } } },
  // The review's busy tiles are not a hold: the controller's place rule applies.
  { id: 'row15-beside-view-busy-q-photo', world: at({ shown: 'q1', viewBusy: true }), live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },

  // Not in the design's table: a tabs request ("all open photos") while Ask is seated on a project.
  { id: 'extra-tabs-under-a-seat', world: ROW3, start: { request: { via: 'typed', scope: 'tabs' }, binding: { kind: 'tabs', seatedProjectId: P } }, expect: { action: 'keep', reason: 'tabs' }, status: 'ok',
    fixed: { by: 'W1', before: { action: 'close', reason: 'seated-on-project' } } },
  { id: 'extra-tabs-reseated', world: { ...ROW3, seated: Q }, live: { kind: 'tabs', seatedProjectId: P }, expect: { action: 'close', reason: 'seated-on-project' }, status: 'ok' },
];

/** Cells of the design's table the pure rule does not decide: the host, the remount or the group run decides them. */
const CELLS_OUTSIDE_THE_RULE: Readonly<Record<string, string>> = {
  'row1-offer': 'the host hides the open photo under a scope, so no offer renders',
  'row4-typed-one-tab': 'the host offers no set for a single tab',
  'row9-visibility': 'the host hides the review with the hub open and no scope',
  'row16': 'what the group card and the board show after a retire',
  'row17': 'a real remount of the runtime restarts its request',
  'row18': 'a hot reload runs the controller teardown at once',
};

describe('the state table, under the as-shipped rules', () => {
  it.each(ROWS)('$id ($status)', row => {
    const facts = factsOf(row.world);
    let binding: AskSetBinding;
    if (row.start) {
      binding = bindAskSet(facts, row.start.request);
      expect(binding).toEqual(row.start.binding);
    } else {
      binding = row.live!;
    }
    expect(judgeAskSet(binding, facts)).toEqual(row.expect);
    if (MOVED.has(regionOf(row.world, binding))) {
      // The place rule says the same for the row; a fixed row changed what the set did.
      expect(placeRule(row.world, binding)).toBe(row.expect.action);
      if (row.fixed) {
        expect(row.fixed.before).not.toEqual(row.expect);
        // What the set did before is what the old watchers did.
        const oracle = oracleWorldOf(row.world, binding);
        expect(oracleControllerRetires(oracle) || oracleRuntimeRetires(oracle)).toBe(row.fixed.before.action === 'close');
      }
    } else {
      // The oracle says the same for the row.
      const oracle = oracleWorldOf(row.world, binding);
      expect(oracleControllerRetires(oracle) || oracleRuntimeRetires(oracle)).toBe(row.expect.action === 'close');
      expect(row.fixed).toBeUndefined();
    }
    if (row.status === 'known-wrong') expect(row.intended).not.toBe(row.expect.action);
  });

  it('names every row of the design table once, here or outside the rule', () => {
    const rowsCovered = new Set([...ROWS.map(row => row.id), ...Object.keys(CELLS_OUTSIDE_THE_RULE)].map(id => /^row(\d+)/.exec(id)?.[1]));
    for (let n = 1; n <= 18; n += 1) expect(rowsCovered.has(String(n)), `row ${n}`).toBe(true);
    expect(new Set(ROWS.map(row => row.id)).size).toBe(ROWS.length);
  });
});

describe('askPlace and askActiveScope', () => {
  it('reads the hub page first, then the photo in the editor, else nowhere', () => {
    expect(askPlace(factsOf(ROW12))).toEqual({ kind: 'project-page', projectId: Q });
    expect(askPlace(factsOf(ROW6))).toEqual({ kind: 'photo', documentId: 'q1', projectId: Q });
    expect(askPlace(factsOf(ROW8))).toEqual({ kind: 'nowhere', seatedProjectId: P });
  });

  it('says what resolveAskScope says in every state', () => {
    for (const w of worlds()) for (const last of [null, 'tabs', 'project', 'selection'] as const) {
      const shipped = oracleResolveAskScope({ hasOpenPhoto: w.shown !== null, hubOpen: w.hubOpen, projectScopeId: w.seated, hubProjectId: w.remembered, lastProjectScope: last });
      expect(askActiveScope(factsOf(w), last), describeWorld(w)).toBe(shipped);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The shipped readers that asked a narrower question than "either watcher".
// ---------------------------------------------------------------------------------------------------------------------

describe('as-shipped readers', () => {
  it('unshown is the controller watcher alone; action is the same without asking whether the project exists', () => {
    let cells = 0;
    const disagreements: string[] = [];
    for (const w of worlds()) for (const binding of LIVE_BINDINGS) {
      if (binding.kind !== 'project') continue;
      if (MOVED.has(regionOf(w, binding))) {
        // The place rule asks one question of every reader; only Keep's own check skips whether the project exists.
        if (regionOf(w, binding) !== 'gone') {
          expect(judgeAskSet(binding, factsOf(w), 'as-shipped', 'action')).toEqual(judgeAskSet(binding, factsOf(w)));
        }
        continue;
      }
      cells += 1;
      const oracle = oracleWorldOf(w, binding);
      const unshown = judgeAskSet(binding, factsOf(w), 'as-shipped', 'unshown').action === 'close';
      const action = judgeAskSet(binding, factsOf(w), 'as-shipped', 'action').action === 'close';
      if (unshown !== oracleControllerRetires(oracle)) disagreements.push(`unshown ${binding.origin} ${describeWorld(w)}`);
      if (action !== oracleControllerRetires({ ...oracle, liveProjectIds: new Set([P, Q]) })) disagreements.push(`action ${binding.origin} ${describeWorld(w)}`);
    }
    expect(cells).toBeGreaterThan(0);
    expect(disagreements.slice(0, 5)).toEqual([]);
  });

  it('a tabs set is judged alike by every reader', () => {
    for (const w of worlds()) {
      const live = judgeAskSet({ kind: 'tabs', seatedProjectId: P }, factsOf(w));
      expect(judgeAskSet({ kind: 'tabs', seatedProjectId: P }, factsOf(w), 'as-shipped', 'unshown')).toEqual(live);
      expect(judgeAskSet({ kind: 'tabs', seatedProjectId: P }, factsOf(w), 'as-shipped', 'action')).toEqual(live);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The named cases the old resolvers' own test pinned (askSetProjectScope.test.ts), now asked of this module.
// ---------------------------------------------------------------------------------------------------------------------

describe('the old resolvers\' named cases', () => {
  it('an open photo in the editor is always photo, whatever project scope came before', () => {
    expect(askActiveScope(factsOf(at({ shown: 'u1' })), null)).toBe('photo');
    for (const last of ['project', 'selection', 'tabs'] as const) {
      expect(askActiveScope(factsOf(at({ shown: 'u1', remembered: P, seated: last === 'project' ? P : null })), last)).toBe('photo');
    }
  });

  it('a project in the hub is a project scope, even with a photo behind the hub; no project means photo', () => {
    expect(askActiveScope(factsOf(at({ shown: 'u1', hubOpen: true, remembered: P })), null)).toBe('project');
    expect(askActiveScope(factsOf(at({ hubOpen: true, seated: P })), 'selection')).toBe('selection');
    expect(askActiveScope(factsOf(at({ hubOpen: true })), null)).toBe('photo');
  });

  it('a set started in the hub closes when a photo shows in the editor, of its project or of none', () => {
    for (const shown of ['u1', 'd1'] as const) {
      expect(judgeAskSet(hubOn(P), factsOf(at({ shown, remembered: P })))).toEqual({ action: 'close', reason: 'photo-opened-over-hub-set' });
    }
  });

  it('a set started beside a photo never falls back to the remembered hub project for a photo of no project', () => {
    expect(judgeAskSet(besideOn('d1', P, 'typed'), factsOf(at({ shown: 'u1', remembered: P })))).toEqual({ action: 'close', reason: 'photo-of-no-project' });
  });

  it('a set started beside a photo stays with its photo\'s project over another remembered hub project', () => {
    expect(judgeAskSet(besideOn('d1', P, 'typed'), factsOf(at({ shown: 'd1', remembered: Q })))).toEqual({ action: 'keep', reason: 'photo-of-project' });
  });

  it('in the hub on another section, a new set binds the seated project over the remembered one, and either stays (W8)', () => {
    const hub = at({ hubOpen: true, seated: Q, remembered: P });
    expect(bindAskSet(factsOf(hub), typed)).toEqual(hubOn(Q));
    expect(judgeAskSet(hubOn(Q), factsOf(hub))).toMatchObject({ action: 'keep' });
    expect(judgeAskSet(hubOn(P), factsOf(hub))).toEqual({ action: 'keep', reason: 'nothing-shown' });
  });
});
