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

// Two projects and four photos: two photos of the set's project, a photo of the other project, and a photo of no project.
const P = 'project-p';
const Q = 'project-q';
type PhotoName = 'd1' | 'd2' | 'q1' | 'u1';
const PHOTO_PROJECT: Readonly<Record<PhotoName, string | null>> = { d1: P, d2: P, q1: Q, u1: null };
const shownOf = (name: PhotoName | null): AskShownPhoto =>
  name === null ? { kind: 'none' } : { kind: 'photo', documentId: name, projectId: PHOTO_PROJECT[name] };

// ---------------------------------------------------------------------------------------------------------------------
// The product of facts: hub, page and remembered project, the photo shown, Ask's seat, Ask's own work holding the
// editor (the controller's lease, or a store lease or isolation), the review's busy tiles, the last settled place,
// and whether the set's project still exists.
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
// The place rule, written out from its sentences rather than from the module, and checked against it on every
// combination of facts.
// ---------------------------------------------------------------------------------------------------------------------

type Verdict = 'keep' | 'close';
/** The hub: closed, on Start or another section, on the set's own project page, or on another project's page. */
type HubSpot = 'closed' | 'section' | 'own-page' | 'other-page';
/** The editor's photo (covered by the hub or not): none, the set's project, no project, or another project. */
type PhotoSpot = 'nothing' | 'own' | 'no-project' | 'other';

/**
 * The place rule as a table of where the person is, written by hand rather than from the module's code. A set stays
 * while the person is in its project and closes when they are plainly somewhere else: another project's page or
 * photo, or a photo of no project, in the editor or waiting behind a hub that is not on a project page.
 */
const PLACE: Readonly<Record<HubSpot, Readonly<Record<PhotoSpot, Verdict>>>> = {
  closed: { nothing: 'keep', own: 'keep', 'no-project': 'close', other: 'close' },
  section: { nothing: 'keep', own: 'keep', 'no-project': 'close', other: 'close' },
  'own-page': { nothing: 'keep', own: 'keep', 'no-project': 'keep', other: 'keep' },
  'other-page': { nothing: 'close', own: 'close', 'no-project': 'close', other: 'close' },
};
/**
 * The same while Ask's own work holds the editor: that work only shows the set's own project, so only another project
 * on screen (its page, or its photo in the editor) is the person's move. A photo of no project may be the work's own.
 */
const DURING_OWN_WORK: Readonly<Record<HubSpot, Readonly<Record<PhotoSpot, Verdict>>>> = {
  closed: { nothing: 'keep', own: 'keep', 'no-project': 'keep', other: 'close' },
  section: { nothing: 'keep', own: 'keep', 'no-project': 'keep', other: 'keep' },
  'own-page': { nothing: 'keep', own: 'keep', 'no-project': 'keep', other: 'keep' },
  'other-page': { nothing: 'close', own: 'close', 'no-project': 'close', other: 'close' },
};

/** A tabs set closes when Ask is seated on another project than at its start; a project set by the tables above. */
function placeRule(w: World, binding: AskSetBinding): Verdict {
  if (binding.kind === 'tabs') return w.seated === null || w.seated === binding.seatedProjectId ? 'keep' : 'close';
  const set = binding.projectId;
  if (set === P && !w.pLive) return 'close';
  const hub: HubSpot = !w.hubOpen ? 'closed' : w.hubPage === null ? 'section' : w.hubPage === set ? 'own-page' : 'other-page';
  const photoProject = w.shown === null ? undefined : PHOTO_PROJECT[w.shown];
  const photo: PhotoSpot = photoProject === undefined ? 'nothing' : photoProject === set ? 'own' : photoProject === null ? 'no-project' : 'other';
  return (w.ownLease || w.storeHold ? DURING_OWN_WORK : PLACE)[hub][photo];
}

/**
 * The binding from what is on screen: the offer's project, else the hub's project page, else the editor's photo,
 * covered by the hub or not (a photo of no project means the tabs), else Ask's seat, else the hub's remembered
 * project. A set started with a photo in the editor is recorded as started beside it, for words only.
 */
function placeBinding(w: World, request: AskSetRequest): AskSetBinding {
  const live = (id: string | null) => (id !== null && (id !== P || w.pLive) ? id : null);
  const photoInEditor = !w.hubOpen && w.shown !== null;
  const onPage = w.hubOpen && w.hubPage !== null;
  const projectId = request.scope === 'tabs' ? null : live(request.offerProjectId
    ?? (onPage ? w.hubPage : w.shown !== null ? PHOTO_PROJECT[w.shown] : w.seated ?? w.remembered));
  if (projectId === null) return { kind: 'tabs', seatedProjectId: w.seated };
  return { kind: 'project', projectId, origin: photoInEditor ? 'beside-photo' : 'hub', via: request.via };
}

const LIVE_BINDINGS: readonly AskSetBinding[] = [
  { kind: 'tabs', seatedProjectId: null },
  { kind: 'tabs', seatedProjectId: P },
  { kind: 'project', projectId: P, origin: 'hub', via: 'typed' },
  { kind: 'project', projectId: P, origin: 'beside-photo', via: 'offer' },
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

describe('the place rule, on every combination of facts', () => {
  it('judges every live set by where the person is, whoever asks', () => {
    const disagreements: string[] = [];
    for (const w of worlds()) for (const binding of LIVE_BINDINGS) {
      const expected = placeRule(w, binding);
      for (const reader of ['live', 'unshown'] as const) {
        const verdict = judgeAskSet(binding, factsOf(w), reader);
        if (verdict.action !== expected) disagreements.push(`${reader} ${JSON.stringify(binding)} ${describeWorld(w)} ${verdict.reason}`);
      }
      // Keep's own check does not ask whether the project still exists; the watcher closes a set whose project goes.
      const projectGone = binding.kind === 'project' && binding.projectId === P && !w.pLive;
      const action = judgeAskSet(binding, factsOf(w), 'action');
      if (!projectGone && action.action !== expected) disagreements.push(`action ${JSON.stringify(binding)} ${describeWorld(w)} ${action.reason}`);
    }
    expect(disagreements.slice(0, 5)).toEqual([]);
  });

  it('binds from what is on screen', () => {
    const disagreements: string[] = [];
    for (const w of worlds()) for (const request of REQUESTS) {
      const binding = bindAskSet(factsOf(w), request);
      if (JSON.stringify(binding) !== JSON.stringify(placeBinding(w, request))) disagreements.push(`${JSON.stringify(request)} ${describeWorld(w)}`);
    }
    expect(disagreements.slice(0, 5)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Properties.
// ---------------------------------------------------------------------------------------------------------------------

/** The offer renders only under a kept photo of its project, shown in the editor; typed requests come from anywhere. */
function requestReachable(w: World, request: AskSetRequest): boolean {
  if (request.offerProjectId === undefined) return true;
  return !w.hubOpen && w.shown !== null && PHOTO_PROJECT[w.shown] === request.offerProjectId;
}

describe('a set is never closed by the facts it was opened under', () => {
  it('keeps every new set judged in the state that bound it', () => {
    const closed: string[] = [];
    for (const w of worlds()) for (const request of REQUESTS) {
      if (!requestReachable(w, request)) continue;
      const facts = factsOf(w);
      const verdict = judgeAskSet(bindAskSet(facts, request), facts);
      if (verdict.action === 'close') closed.push(`${JSON.stringify(request)} ${describeWorld(w)} ${verdict.reason}`);
    }
    expect(closed.slice(0, 5)).toEqual([]);
  });
});

describe('the verdict does not read how a set was started', () => {
  it('gives the same verdict whether the set was typed, offered or rescoped, in the hub or beside a photo', () => {
    for (const w of worlds()) {
      const first = judgeAskSet(HUB_SET, factsOf(w));
      for (const origin of ['hub', 'beside-photo'] as const) for (const via of ['typed', 'offer', 'scope-change'] as const) {
        expect(judgeAskSet({ kind: 'project', projectId: P, origin, via }, factsOf(w))).toEqual(first);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The state table: the specification, one row per cell of the scope design's table and the cells its fixes added.
// A cell the place rule changed names the fix and what the set did before.
// ---------------------------------------------------------------------------------------------------------------------

/** `untested`: no test outside this table pins the cell; `undefined`: no stated intent; `host-unreachable`: no path reaches it. */
type Status = 'ok' | 'untested' | 'undefined' | 'host-unreachable';
type Expect = { readonly action: 'keep'; readonly reason: AskSetKeepReason } | { readonly action: 'close'; readonly reason: AskSetCloseReason };

const BASE: World = {
  hubOpen: false, hubPage: null, remembered: null, shown: null, seated: null,
  ownLease: false, storeHold: false, viewBusy: false, settledLinked: 'none-recorded', pLive: true,
};
const at = (patch: Partial<World>): World => ({ ...BASE, ...patch });
const HUB_SET: AskSetBinding = LIVE_BINDINGS[2]!;
const BESIDE_SET: AskSetBinding = LIVE_BINDINGS[3]!;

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
  /** A cell the place rule changed: the fix (the scope design's W number) and what the set did before it. */
  readonly fixed?: { readonly by: 'W1' | 'W2' | 'W3' | 'W6' | 'W7' | 'W8' | 'tabs'; readonly before: { readonly action: 'keep' | 'close'; readonly reason: string } };
}

const typed: AskSetRequest = { via: 'typed', scope: 'project' };
const besideOn = (projectId: string, via: AskSetVia): AskSetBinding => ({ kind: 'project', projectId, origin: 'beside-photo', via });
const hubOn = (projectId: string): AskSetBinding => ({ kind: 'project', projectId, origin: 'hub', via: 'typed' });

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
  // The set's own project page decides, whatever photo waits behind the hub; the review is drawn there (a set is live).
  { id: 'row1-hub-q-photo-behind', world: at({ hubOpen: true, hubPage: P, remembered: P, shown: 'q1' }), live: HUB_SET, expect: { action: 'keep', reason: 'project-page' }, status: 'ok',
    fixed: { by: 'W2', before: { action: 'close', reason: 'photo-of-other-project' } } },
  { id: 'row1-hub-unlinked-behind', world: at({ hubOpen: true, hubPage: P, remembered: P, shown: 'u1' }), live: HUB_SET, expect: { action: 'keep', reason: 'project-page' }, status: 'ok' },

  { id: 'row2-typed', world: ROW2, start: { request: typed, binding: besideOn(P, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  { id: 'row2-offer', world: ROW2, start: { request: { via: 'offer', scope: 'project', offerProjectId: P }, binding: besideOn(P, 'offer') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  // How a set was started does not matter: a set started in the hub stays on a photo of its project.
  { id: 'row2-hub', world: ROW2, live: HUB_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok',
    fixed: { by: 'W7', before: { action: 'close', reason: 'photo-opened-over-hub-set' } } },
  { id: 'row2-beside', world: at({ shown: 'd2' }), live: BESIDE_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },

  { id: 'row3-typed', world: ROW3, start: { request: typed, binding: besideOn(P, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },
  { id: 'row3-offer', world: ROW3, start: { request: { via: 'offer', scope: 'project', offerProjectId: P }, binding: besideOn(P, 'offer') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'host-unreachable' },
  { id: 'row3-hub', world: ROW3, live: HUB_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok',
    fixed: { by: 'W7', before: { action: 'close', reason: 'photo-opened-over-hub-set' } } },
  { id: 'row3-beside', world: at({ shown: 'd2', seated: P }), live: BESIDE_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },

  { id: 'row4-typed', world: ROW4, start: { request: typed, binding: { kind: 'tabs', seatedProjectId: null } }, expect: { action: 'keep', reason: 'tabs' }, status: 'untested' },
  { id: 'row4-hub', world: ROW4, live: HUB_SET, expect: { action: 'close', reason: 'photo-of-no-project' }, status: 'ok' },
  { id: 'row4-beside', world: ROW4, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-no-project' }, status: 'ok' },

  // A photo of no project on screen: the request is about the open tabs, and Ask's stale seat does not close it.
  { id: 'row5-typed', world: ROW5, start: { request: typed, binding: { kind: 'tabs', seatedProjectId: P } }, expect: { action: 'keep', reason: 'tabs' }, status: 'ok',
    fixed: { by: 'W1', before: { action: 'close', reason: 'photo-opened-over-hub-set' } } },
  { id: 'row5-hub', world: ROW5, live: HUB_SET, expect: { action: 'close', reason: 'photo-of-no-project' }, status: 'ok' },
  { id: 'row5-beside', world: ROW5, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-no-project' }, status: 'ok' },

  { id: 'row6-typed', world: ROW6, start: { request: typed, binding: besideOn(Q, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok',
    fixed: { by: 'W1', before: { action: 'close', reason: 'photo-opened-over-hub-set' } } },
  { id: 'row6-hub', world: ROW6, live: HUB_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },
  { id: 'row6-beside', world: ROW6, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },

  { id: 'row7-typed', world: ROW7, start: { request: typed, binding: besideOn(Q, 'typed') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  { id: 'row7-offer', world: ROW7, start: { request: { via: 'offer', scope: 'project', offerProjectId: Q }, binding: besideOn(Q, 'offer') }, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'untested' },
  { id: 'row7-hub', world: ROW7, live: HUB_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },
  { id: 'row7-beside', world: ROW7, live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'untested' },

  { id: 'row8-typed', world: ROW8, start: { request: typed, binding: hubOn(P) }, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  { id: 'row8-hub', world: ROW8, live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  { id: 'row8-beside', world: ROW8, live: BESIDE_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  // The hub on Start or another section is not another project, whatever Ask's seat or the hub's memory says.
  { id: 'row8-hub-other-seat', world: { ...ROW8, seated: Q }, live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W8', before: { action: 'close', reason: 'seated-on-other-project' } } },
  { id: 'row8-hub-remembered-q', world: at({ hubOpen: true, remembered: Q }), live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W8', before: { action: 'close', reason: 'other-project-page' } } },
  { id: 'row8-hub-remembered-none', world: at({ hubOpen: true }), live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok',
    fixed: { by: 'W8', before: { action: 'close', reason: 'nothing-names-project' } } },
  { id: 'row8-hub-p-photo-behind', world: at({ hubOpen: true, remembered: P, shown: 'd1' }), live: HUB_SET, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },
  // But a photo of another project or of none behind it closes the set at once: closing the hub would show that photo
  // and close the set then, after its engine sends had gone on. (As before W8 for another project's photo; new for none.)
  { id: 'row8-hub-q-photo-behind', world: at({ hubOpen: true, remembered: P, shown: 'q1' }), live: HUB_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },
  { id: 'row8-hub-unlinked-behind', world: at({ hubOpen: true, remembered: P, shown: 'u1' }), live: HUB_SET, expect: { action: 'close', reason: 'photo-of-no-project' }, status: 'ok',
    fixed: { by: 'W8', before: { action: 'keep', reason: 'nothing-shown' } } },
  // A set started there is about the photo behind the hub, so it binds that photo's project and stays (it bound Ask's
  // seat, P, before; that set would now close at once).
  { id: 'row8-typed-q-photo-behind', world: at({ hubOpen: true, remembered: P, seated: P, shown: 'q1' }), start: { request: typed, binding: hubOn(Q) }, expect: { action: 'keep', reason: 'nothing-shown' }, status: 'ok' },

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
  // Deleting the project closes the set even while Ask's own work holds the editor.
  { id: 'row13-beside-during-hold', world: { ...ROW15, pLive: false }, live: BESIDE_SET, expect: { action: 'close', reason: 'project-gone' }, status: 'ok' },

  { id: 'row14-hub', world: ROW3, live: HUB_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok',
    fixed: { by: 'W7', before: { action: 'close', reason: 'photo-opened-over-hub-set' } } },
  { id: 'row14-beside', world: ROW3, live: BESIDE_SET, expect: { action: 'keep', reason: 'photo-of-project' }, status: 'ok' },

  { id: 'row15-hub', world: ROW15, live: HUB_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok' },
  { id: 'row15-beside', world: ROW15, live: BESIDE_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok' },
  // One hold, the controller's: a hub's remembered project no longer closes a set while Ask's own work holds the editor.
  { id: 'row15-hub-remembered-q', world: { ...ROW15, remembered: Q }, live: HUB_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'close', reason: 'other-project-page' } } },
  { id: 'row15-beside-remembered-q', world: { ...ROW15, remembered: Q }, live: BESIDE_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'close', reason: 'other-project-page' } } },
  // A photo of another project shown during Ask's own work is the person's move: the set closes, so its engine sends
  // do not go on to the first project's photos unseen. (The scope design wanted keep here; the engine-send limit wins.)
  { id: 'row15-beside-own-lease-q-photo', world: at({ shown: 'q1', ownLease: true, settledLinked: P }), live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },
  { id: 'row15-beside-store-hold-q-photo', world: at({ shown: 'q1', storeHold: true, settledLinked: P }), live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'keep', reason: 'own-work' } } },
  // A photo of no project during the hold may be the work's own photo before its link is written: the set stays.
  { id: 'row15-beside-own-lease-unlinked', world: at({ shown: 'u1', ownLease: true, settledLinked: P }), live: BESIDE_SET, expect: { action: 'keep', reason: 'own-work' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'close', reason: 'nothing-names-project' } } },
  // Another project's page reached during the hold is the person's move too.
  { id: 'row15-hub-own-lease-q-page', world: at({ hubOpen: true, hubPage: Q, remembered: Q, seated: P, ownLease: true }), live: HUB_SET, expect: { action: 'close', reason: 'other-project-page' }, status: 'ok',
    fixed: { by: 'W6', before: { action: 'keep', reason: 'own-work' } } },
  // The review's busy tiles are not a hold: the controller's place rule applies.
  { id: 'row15-beside-view-busy-q-photo', world: at({ shown: 'q1', viewBusy: true }), live: BESIDE_SET, expect: { action: 'close', reason: 'photo-of-other-project' }, status: 'ok' },

  // Not in the design's table: a tabs request ("all open photos") while Ask is seated on a project.
  { id: 'extra-tabs-under-a-seat', world: ROW3, start: { request: { via: 'typed', scope: 'tabs' }, binding: { kind: 'tabs', seatedProjectId: P } }, expect: { action: 'keep', reason: 'tabs' }, status: 'ok',
    fixed: { by: 'W1', before: { action: 'close', reason: 'seated-on-project' } } },
  { id: 'extra-tabs-reseated', world: { ...ROW3, seated: Q }, live: { kind: 'tabs', seatedProjectId: P }, expect: { action: 'close', reason: 'seated-on-project' }, status: 'ok' },
  // A tabs set started under P's seat is about the open tabs: a Q photo, Q's page or P's deletion leaves it, while the
  // seat stays on P.
  { id: 'extra-tabs-seated-q-photo', world: { ...ROW6 }, live: { kind: 'tabs', seatedProjectId: P }, expect: { action: 'keep', reason: 'tabs' }, status: 'ok',
    fixed: { by: 'tabs', before: { action: 'close', reason: 'seated-on-project' } } },
  { id: 'extra-tabs-seated-q-page', world: { ...ROW11, seated: P }, live: { kind: 'tabs', seatedProjectId: P }, expect: { action: 'keep', reason: 'tabs' }, status: 'ok',
    fixed: { by: 'tabs', before: { action: 'close', reason: 'seated-on-project' } } },
  { id: 'extra-tabs-seated-p-gone', world: { ...ROW5, pLive: false }, live: { kind: 'tabs', seatedProjectId: P }, expect: { action: 'keep', reason: 'tabs' }, status: 'ok',
    fixed: { by: 'tabs', before: { action: 'close', reason: 'seated-on-project' } } },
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

describe('the state table', () => {
  it.each(ROWS)('$id ($status)', row => {
    const facts = factsOf(row.world);
    let binding: AskSetBinding;
    if (row.start) {
      binding = bindAskSet(facts, row.start.request);
      expect(binding).toEqual(row.start.binding);
      expect(binding).toEqual(placeBinding(row.world, row.start.request));
    } else {
      binding = row.live!;
    }
    expect(judgeAskSet(binding, facts)).toEqual(row.expect);
    expect(placeRule(row.world, binding)).toBe(row.expect.action);
    if (row.fixed) expect(row.fixed.before).not.toEqual(row.expect);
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

  it('with no set live, Ask is about the photo in the editor; else about a project if any is seated or remembered', () => {
    for (const w of worlds()) for (const last of [null, 'tabs', 'project', 'selection'] as const) {
      const expected = w.shown !== null && !w.hubOpen ? 'photo' : w.seated !== null || w.remembered !== null ? last ?? 'project' : 'photo';
      expect(askActiveScope(factsOf(w), last), describeWorld(w)).toBe(expected);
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

  it('a set started in the hub closes when a photo of no project shows in the editor, and stays on a photo of its project (W7)', () => {
    expect(judgeAskSet(hubOn(P), factsOf(at({ shown: 'u1', remembered: P })))).toEqual({ action: 'close', reason: 'photo-of-no-project' });
    expect(judgeAskSet(hubOn(P), factsOf(at({ shown: 'd1', remembered: P })))).toEqual({ action: 'keep', reason: 'photo-of-project' });
  });

  it('a set started beside a photo never falls back to the remembered hub project for a photo of no project', () => {
    expect(judgeAskSet(besideOn(P, 'typed'), factsOf(at({ shown: 'u1', remembered: P })))).toEqual({ action: 'close', reason: 'photo-of-no-project' });
  });

  it('a set started beside a photo stays with its photo\'s project over another remembered hub project', () => {
    expect(judgeAskSet(besideOn(P, 'typed'), factsOf(at({ shown: 'd1', remembered: Q })))).toEqual({ action: 'keep', reason: 'photo-of-project' });
  });

  it('in the hub on another section, a new set binds the seated project over the remembered one, and either stays (W8)', () => {
    const hub = at({ hubOpen: true, seated: Q, remembered: P });
    expect(bindAskSet(factsOf(hub), typed)).toEqual(hubOn(Q));
    expect(judgeAskSet(hubOn(Q), factsOf(hub))).toMatchObject({ action: 'keep' });
    expect(judgeAskSet(hubOn(P), factsOf(hub))).toEqual({ action: 'keep', reason: 'nothing-shown' });
  });
});
