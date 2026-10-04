import { describe, expect, it, vi } from 'vitest';
import type { ProjectContextTicketV1 } from '@/lib/library/creativeContinuityDb';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentViewFixtureV1, projectContextMaterialFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { CreativeAssignmentContextInstallationResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { createCreativePartnerContextHostV1 } from './creativePartnerContextHost';

const boundary = vi.hoisted(() => vi.fn());
vi.mock('@/lib/library/creativeContinuityDb', () => ({ withCurrentProjectContextV1: boundary }));
function fixture(acknowledging = true) {
  let view = creativeAssignmentViewFixtureV1();
  // A generic view change is exactly what must never be read as an installation.
  const notify = vi.fn(() => { view = { ...view, viewRevision: view.viewRevision + 1 }; });
  const changed = vi.fn();
  let outcome: CreativeAssignmentContextInstallationResultV1 = { code: 'installed' };
  const installContext = vi.fn(() => { view = { ...view, viewRevision: view.viewRevision + 1 }; return outcome; });
  const assignment = { client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch: vi.fn(() => ({ code: 'accepted' as const })) },
    host: acknowledging ? { notify, installContext, dispose: vi.fn() } : { notify, dispose: vi.fn() } };
  const host = createCreativePartnerContextHostV1({ assignment: () => assignment, changed });
  const ticket = Object.freeze({}) as ProjectContextTicketV1;
  boundary.mockReset();
  boundary.mockImplementation(async (_ticket: unknown, _digest: string, action: () => unknown) => ({ status: 'action-ran', value: action(), storage: 'completed' }));
  return { host, ticket, notify, installContext, changed,
    acknowledge(next: CreativeAssignmentContextInstallationResultV1) { outcome = next; },
    committing() { view = { ...view, publication: 'committing' }; } };
}
async function request(context: Awaited<ReturnType<typeof projectContextMaterialFixtureV1>> | null) {
  const attempt = creativeAssignmentAttemptFixtureV1(), brief = { ...creativeAssignmentBriefFixtureV1(), context: context?.manifest ?? null };
  const graph = { version: 'creative-assignment-graph-v1' as const, sourceDigest: attempt.source.sourceDigest, operations: [], regions: [], protection: null };
  const draft = (await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: 'context-draft', parentBranchId: null, intentRevision: attempt.intentRevision, graph }))!;
  return { attempt, brief, graph, draft, currentDraft: null, scope: { kind: 'whole-photo' as const }, contextMaterial: context?.material ?? null };
}

describe('private project context host ticket binding', () => {
  it('requires accepted installation and refuses replacement while publication owns its boundary', async () => {
    const f = fixture(), context = await projectContextMaterialFixtureV1();
    f.committing();
    expect(f.host.install(context.manifest, f.ticket, [], null, context.material)).toBe(false);
    expect(f.notify).not.toHaveBeenCalled(); expect(f.host.contextIsCurrent(context.manifest)).toBe(false);
  });
  it('binds native publication to the original attempt identity and held saved-record ticket', async () => {
    const f = fixture(), context = await projectContextMaterialFixtureV1(), r = await request(context);
    expect(f.host.install(context.manifest, f.ticket, [], null, context.material)).toBe(true);
    expect(f.host.register(r)).toBe(true);
    expect(f.host.capturePublicationContext({ ...r.attempt }, r.draft)).toBeNull();
    const held = f.host.capturePublicationContext(r.attempt, r.draft)!;
    const action = vi.fn(() => ({ committed: true }));
    await held.withPublication(action);
    expect(boundary).toHaveBeenCalledWith(f.ticket, context.manifest.manifestDigest, expect.any(Function));
    expect(action).toHaveBeenCalledOnce();
    f.host.invalidate(); expect(held.isCurrent()).toBe(false);
    await held.withPublication(action); expect(action).toHaveBeenCalledOnce();
  });
  it('never revives an old no-context native frame after context is installed then removed', async () => {
    const f = fixture(), r = await request(null), context = await projectContextMaterialFixtureV1();
    expect(f.host.register(r)).toBe(true);
    const held = f.host.capturePublicationContext(r.attempt, r.draft)!;
    expect(held.isCurrent()).toBe(true);
    f.host.install(context.manifest, f.ticket, [], null, context.material); f.host.invalidate();
    expect(held.isCurrent()).toBe(false); expect(f.host.capturePublicationContext(r.attempt, r.draft)).toBeNull();
  });
  it('starts provider dispatch inside the exact storage boundary and preserves an action already started before storage failure', async () => {
    const f = fixture(), context = await projectContextMaterialFixtureV1(), send = vi.fn(() => true);
    f.host.install(context.manifest, f.ticket, [], null, context.material);
    boundary.mockImplementation(async (_ticket: unknown, _digest: string, action: () => unknown) => ({ status: 'action-ran', value: action(), storage: 'failed-after-action' }));
    expect(await f.host.contextDispatch(context.manifest.manifestDigest, send)).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    boundary.mockResolvedValue({ status: 'stale', reason: 'stale' });
    expect(await f.host.contextDispatch(context.manifest.manifestDigest, send)).toBe(false);
    expect(send).toHaveBeenCalledOnce();
  });
});

describe('explicit context installation acknowledgment', () => {
  it('binds the private ticket only on an actual installed outcome', async () => {
    const f = fixture(), context = await projectContextMaterialFixtureV1();
    expect(f.host.install(context.manifest, f.ticket, [], null, context.material)).toBe(true);
    expect(f.installContext).toHaveBeenCalledExactlyOnceWith({ type: 'context-installed', manifest: context.manifest, material: context.material });
    expect(f.host.contextIsCurrent(context.manifest)).toBe(true);
    expect(f.changed).toHaveBeenCalledOnce();
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('keeps the original private ticket when the coordinator reports the selection unchanged', async () => {
    const f = fixture(), context = await projectContextMaterialFixtureV1();
    f.acknowledge({ code: 'unchanged' });
    expect(f.host.install(context.manifest, f.ticket, [], null, context.material)).toBe(true);
    expect(f.installContext).toHaveBeenCalledOnce();
    // No new ticket was adopted, so the host still holds exactly what it held before.
    expect(f.host.contextIsCurrent(context.manifest)).toBe(false);
    expect(f.host.contextIsCurrent(null)).toBe(true);
    expect(f.changed).not.toHaveBeenCalled();
  });

  it('refuses every refusal and never infers installation from a view change', async () => {
    for (const reason of ['invalid-input', 'cancelled', 'busy', 'stale-context'] as const) {
      const f = fixture(), context = await projectContextMaterialFixtureV1();
      f.acknowledge({ code: 'refused', reason });
      expect(f.host.install(context.manifest, f.ticket, [], null, context.material)).toBe(false);
      expect(f.host.contextIsCurrent(context.manifest)).toBe(false);
      expect(f.changed).not.toHaveBeenCalled();
    }
  });

  it('refuses on a coordinator that cannot acknowledge, without a fire-and-forget install', async () => {
    const f = fixture(false), context = await projectContextMaterialFixtureV1();
    expect(f.host.install(context.manifest, f.ticket, [], null, context.material)).toBe(false);
    expect(f.host.contextIsCurrent(context.manifest)).toBe(false);
    expect(f.notify).not.toHaveBeenCalled();
    expect(f.changed).not.toHaveBeenCalled();
  });
});
