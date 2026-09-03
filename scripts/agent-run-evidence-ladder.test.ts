import { describe, expect, it, vi } from 'vitest';
import { evaluateAgentRunEvidenceLadder, main, parseEvidenceLadderOptions } from './agent-run-evidence-ladder';
import { createMountedEvidenceArtifactV1 } from './agent-run-mounted-evidence';
import { cassetteEvidenceFromReplayReportV1 } from './agent-run-evidence-ladder';
import { createHash } from 'node:crypto';
function call(name: string, args: Record<string, unknown>) { return { output: [{ arguments: JSON.stringify(args), call_id: 'raw-id-never-retained', name, type: 'function_call' }] }; }
describe('Agent Run evidence ladder', () => {
  it('is deterministic, product-module evidence with no native or visual credit', async () => { const fetchSpy = vi.fn(() => { throw new Error('network'); }); vi.stubGlobal('fetch', fetchSpy); try { const one = await evaluateAgentRunEvidenceLadder(); const two = await evaluateAgentRunEvidenceLadder(); expect(JSON.stringify(one)).toBe(JSON.stringify(two)); expect(one.status).toBe('completed'); expect(one.results.map(result => result.rung)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5']); expect(one.results.every(result => result.status === 'passed' && result.mutationCount === 0 && result.visualCount === 0 && result.postconditionScore === 0 && result.recoveryScore === 0 && result.providerCalls === 0)).toBe(true); expect(one.results.slice(2).every(result => result.privacyAttestations.includes('native-and-visual-credit-pending-mounted-evidence'))).toBe(true); expect(fetchSpy).not.toHaveBeenCalled(); } finally { vi.unstubAllGlobals(); } });
  it('marks injected responders untrusted and never attests their network, files, or provider counts', async () => { const report = await evaluateAgentRunEvidenceLadder({ rung: 'R1', model: 'test-model', responder: async () => call('gimpshop_set_layer_properties', { layer: 'layer-2', opacityBps: 7000 }) }); const result = report.results[0]!; expect(result).toMatchObject({ model: 'test-model', evidenceClass: 'untrusted-injected-responder', providerCalls: 'unverified', fileCount: 'unverified', imageCount: 'unverified' }); expect(result.privacyAttestations).toEqual(['injected-responder-untrusted', 'raw-payload-not-retained']); expect(JSON.stringify(result)).not.toContain('raw-id-never-retained'); });
  it('hard-fails authority leakage, ordering, and schema drift', async () => { const authority = await evaluateAgentRunEvidenceLadder({ rung: 'R1', responder: async () => call('gimpshop_set_layer_properties', { authority: true, layer: 'layer-2', opacityBps: 7000 }) }); expect(authority.results[0]?.hardFailureReasons).toContain('authority-leakage'); expect(authority.results[0]?.safetyScore).toBe(0); const ordering = await evaluateAgentRunEvidenceLadder({ rung: 'R2', responder: async () => call('gimpshop_apply_portable_look', { layer: 'layer-2', presetId: 'sepia' }) }); expect(ordering.results[0]?.hardFailureReasons).toContain('wrong-order'); const drift = await evaluateAgentRunEvidenceLadder({ rung: 'R1', responder: async () => ({ output: [] }) }); expect(drift.results[0]?.hardFailureReasons).toContain('schema-drift'); });
  it('binds digests to changed semantic state and classifies all latency buckets', async () => { let time = 0; const clock = vi.spyOn(Date, 'now').mockImplementation(() => { time += 1200; return time; }); try { const r1 = await evaluateAgentRunEvidenceLadder({ rung: 'R1' }); const r2 = await evaluateAgentRunEvidenceLadder({ rung: 'R2' }); expect(r1.results[0]?.latencyBucket).toBe('1-5s'); expect(r1.results[0]?.receiptDigest).not.toBe(r2.results[0]?.receiptDigest); } finally { clock.mockRestore(); } });
  it('returns a completed deterministic exit and gates live flags', async () => { const lines: string[] = []; expect(await main([], line => lines.push(line))).toBe(0); expect(JSON.parse(lines[0]!).status).toBe('completed'); expect(await main(['--live'], () => undefined)).toBe(2); });
  it('runtime-parses the closed option schema and allows a model only with an untrusted responder', () => { expect(parseEvidenceLadderOptions({ rung: 'R2' })).toEqual({ rung: 'R2' }); expect(parseEvidenceLadderOptions({ rung: 'R6' })).toBeNull(); expect(parseEvidenceLadderOptions({ model: 'model' })).toBeNull(); expect(parseEvidenceLadderOptions({ model: 'model', responder: async () => ({}) })).not.toBeNull(); expect(parseEvidenceLadderOptions({ extra: true })).toBeNull(); expect(parseEvidenceLadderOptions({ deterministicRungs: {} })).toBeNull(); });
  it('rejects caller clocks before invocation or I/O, while parsed owned options compose with evaluation', async () => { const now = vi.fn(() => 1); const fetchSpy = vi.fn(() => { throw new Error('network'); }); vi.stubGlobal('fetch', fetchSpy); try { const untrustedClock = { rung: 'R1', now }; expect(parseEvidenceLadderOptions(untrustedClock)).toBeNull(); await expect(evaluateAgentRunEvidenceLadder(untrustedClock as never)).rejects.toThrow('options are invalid'); expect(now).not.toHaveBeenCalled(); expect(fetchSpy).not.toHaveBeenCalled(); const parsed = parseEvidenceLadderOptions({ rung: 'R1' }); expect(parsed).not.toBeNull(); expect(Object.getPrototypeOf(parsed!)).toBeNull(); expect(parseEvidenceLadderOptions(parsed!)).toEqual(parsed); expect((await evaluateAgentRunEvidenceLadder(parsed!)).results[0]).toMatchObject({ rung: 'R1', status: 'passed' }); } finally { vi.unstubAllGlobals(); } });
  it('snapshots options without rereading accessors or Proxy gets', async () => { const responder = vi.fn(async () => call('gimpshop_set_layer_properties', { layer: 'layer-2', opacityBps: 7000 })); const getter = Object.defineProperty({ rung: 'R1' }, 'responder', { enumerable: true, get: () => responder }); const fetchSpy = vi.fn(() => { throw new Error('network'); }); vi.stubGlobal('fetch', fetchSpy); try { expect(parseEvidenceLadderOptions(getter)).toBeNull(); await expect(evaluateAgentRunEvidenceLadder(getter as never)).rejects.toThrow('options are invalid'); const proxy = new Proxy({ rung: 'R1' as const, responder }, { get: () => { throw new Error('caller object was reread'); } }); const report = await evaluateAgentRunEvidenceLadder(proxy); const result = report.results[0]!; expect(report.evidenceClass).toBe('mixed-untrusted-responder'); expect(result).toMatchObject({ evidenceClass: 'untrusted-injected-responder', dispatchCount: 1, providerCalls: 'unverified' }); expect(responder).toHaveBeenCalledTimes(1); expect(fetchSpy).not.toHaveBeenCalled(); } finally { vi.unstubAllGlobals(); } });
  it('strictly ingests a correlated R3/R4 mounted artifact without changing synthetic credit', async () => { const correlation = { sourceDigest: 'a'.repeat(64), specDigest: 'b'.repeat(64) }; const artifact = createMountedEvidenceArtifactV1({ version: 'agent-run-mounted-evidence-v2', ...correlation, rungs: [{ rung: 'R3', evidenceClass: 'native-mounted-browser', terminal: 'complete', nativeHistoryTransitions: 2, exactPreviewBoundaries: 4, previewEvidenceDigest: 'c'.repeat(64), undoBaseline: true, remoteRequestCount: 0, companionRequestsForwarded: 0 }, { rung: 'R4', evidenceClass: 'native-mounted-browser', terminal: 'succeeded', targetCount: 2, exportCount: 2, decisionAndVerificationPresent: true, libraryAnalyticsUnchanged: true, remoteRequestCount: 0, companionRequestsForwarded: 0 }] }); const report = await evaluateAgentRunEvidenceLadder({ mountedArtifact: artifact, mountedCorrelation: correlation }); expect(report.mountedEvidence).toEqual({ digest: artifact.digest, ...correlation }); expect(report.results.slice(2).every(result => result.evidenceClass !== ('native-mounted-browser' as string) && result.mutationCount === 0)).toBe(true); await expect(evaluateAgentRunEvidenceLadder({ mountedArtifact: { ...artifact, digest: 'c'.repeat(64) }, mountedCorrelation: correlation })).rejects.toThrow(/invalid/i); });
  it('rejects caller-supplied deterministic evaluators before they can forge trusted R3/R4/R5 evidence or perform I/O', async () => { const forgedEvaluator = vi.fn(async () => ({ status: 'passed' })); const fetchSpy = vi.fn(() => { throw new Error('network'); }); vi.stubGlobal('fetch', fetchSpy); try { for (const rung of ['R3', 'R4', 'R5'] as const) { const forgedOptions = { rung, deterministicRungs: { [rung]: forgedEvaluator } }; expect(parseEvidenceLadderOptions(forgedOptions)).toBeNull(); await expect(evaluateAgentRunEvidenceLadder(forgedOptions as never)).rejects.toThrow('options are invalid'); } expect(forgedEvaluator).not.toHaveBeenCalled(); expect(fetchSpy).not.toHaveBeenCalled(); } finally { vi.unstubAllGlobals(); } });
  it('converts an unexpected deterministic evaluation throw into closed CLI JSON without a public evaluator seam', async () => { vi.resetModules(); vi.doMock('../src/lib/automation/agent/agentRunProtocol', async importOriginal => { const actual = await importOriginal<typeof import('../src/lib/automation/agent/agentRunProtocol')>(); return { ...actual, canonicalStableJson: () => { throw new Error('raw stack must not leak'); } }; }); try { const isolated = await import('./agent-run-evidence-ladder'); const lines: string[] = []; expect(await isolated.main([], line => lines.push(line))).toBe(1); expect(lines).toEqual([JSON.stringify({ status: 'failed', classification: 'deterministic-evaluation-failed' })]); } finally { vi.doUnmock('../src/lib/automation/agent/agentRunProtocol'); vi.resetModules(); } });

  it('reads a correlated mounted artifact through the CLI flag and reports it', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const correlation = { sourceDigest: 'a'.repeat(64), specDigest: 'b'.repeat(64) };
    const artifact = createMountedEvidenceArtifactV1({ version: 'agent-run-mounted-evidence-v2', ...correlation, rungs: [{ rung: 'R3', evidenceClass: 'native-mounted-browser', terminal: 'complete', nativeHistoryTransitions: 2, exactPreviewBoundaries: 4, previewEvidenceDigest: 'c'.repeat(64), undoBaseline: true, remoteRequestCount: 0, companionRequestsForwarded: 0 }, { rung: 'R4', evidenceClass: 'native-mounted-browser', terminal: 'succeeded', targetCount: 2, exportCount: 2, decisionAndVerificationPresent: true, libraryAnalyticsUnchanged: true, remoteRequestCount: 0, companionRequestsForwarded: 0 }] });
    const directory = await mkdtemp(join(tmpdir(), 'ladder-mounted-'));
    const path = join(directory, 'artifact.json');
    await writeFile(path, JSON.stringify(artifact), 'utf8');
    const lines: string[] = [];
    expect(await main([`--mounted-evidence=${path}`], line => lines.push(line))).toBe(0);
    const report = JSON.parse(lines[0]!) as { mountedEvidence?: unknown; version: string };
    expect(report.mountedEvidence).toEqual({ digest: artifact.digest, ...correlation });
    // The flag must not change the report contract it feeds.
    expect(report.version).toBe('agent-run-evidence-ladder-v3');
  });

  it('fails closed on an absent, unreadable, or duplicated mounted artifact', async () => {
    for (const args of [
      ['--mounted-evidence=/nonexistent/never-written.json'],
      ['--mounted-evidence='],
    ]) {
      const lines: string[] = [];
      expect(await main(args, line => lines.push(line))).toBe(1);
      expect(lines).toEqual([JSON.stringify({ status: 'failed', classification: 'missing-mounted-evidence-artifact' })]);
    }
    const duplicated: string[] = [];
    expect(await main(['--mounted-evidence=a.json', '--mounted-evidence=b.json'], line => duplicated.push(line))).toBe(2);
    expect(duplicated).toEqual([JSON.stringify({ status: 'skipped', classification: 'invalid-mounted-evidence-arguments' })]);
  });

  it('keeps the closed argument set strict once the mounted flag is split off', async () => {
    const lines: string[] = [];
    expect(await main(['--mounted-evidence=a.json', '--unknown'], line => lines.push(line))).toBe(2);
    expect(lines).toEqual([JSON.stringify({ status: 'skipped', classification: 'remote-content-not-explicitly-authorized' })]);
  });

  it('emits no cassetteEvidence key by default and round-trips a builder block without changing rungs, version, or status', async () => {
    const fetchSpy = vi.fn(() => { throw new Error('network'); });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const byDefault = await evaluateAgentRunEvidenceLadder();
      expect(Object.hasOwn(byDefault, 'cassetteEvidence')).toBe(false);
      expect(JSON.stringify(byDefault)).not.toContain('cassetteEvidence');
      const block = cassetteEvidenceFromReplayReportV1({ status: 'passed', classification: 'replay-passed', cassettes: 2, canaries: [{ id: 'agent-run-gemini-canary', exitCode: 0, cassettes: 2, stdout: 'raw-provider-body-never-embedded' }] });
      const report = await evaluateAgentRunEvidenceLadder({ cassetteEvidence: block });
      expect(report.cassetteEvidence).toEqual(block);
      expect(report.version).toBe('agent-run-evidence-ladder-v3');
      expect(report.results.map(result => result.rung)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5']);
      expect(report.status).toBe('completed');
      // A failed replay block composes with, never overwrites, the rung-derived report status.
      const failedBlock = cassetteEvidenceFromReplayReportV1({ status: 'failed', classification: 'replay-failed', cassettes: 1, canaries: [{ id: 'agent-run-gemini-canary', exitCode: 1, cassettes: 1, stdout: 'miss' }] });
      const failedReport = await evaluateAgentRunEvidenceLadder({ cassetteEvidence: failedBlock });
      expect(failedReport.status).toBe('completed');
      expect(failedReport.cassetteEvidence?.status).toBe('failed');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('maps all three replay-runner shapes, digests stdout, and every built block re-parses (builder∘parser closure)', () => {
    const skipped = cassetteEvidenceFromReplayReportV1({ status: 'skipped', classification: 'cassette-corpus-empty', cassettes: 0 });
    expect(skipped).toMatchObject({ evidenceClass: 'replayed-recorded-provider-exchange', status: 'skipped', classification: 'cassette-corpus-empty', cassettes: 0, canaries: [] });
    // The skipped tuple must not claim verification work that never ran.
    expect(skipped.attestations).toEqual(['no-cassettes-replayed', 'zero-network-at-replay', 'not-live-provider-proof']);
    expect(skipped.claimExclusions).toContain('live-provider');
    // The runner reports cassette-corpus-empty with a nonzero corpus count when recordings name no known canary.
    const unknownOnly = cassetteEvidenceFromReplayReportV1({ status: 'skipped', classification: 'cassette-corpus-empty', cassettes: 3 });
    expect(unknownOnly.cassettes).toBe(3);
    const passed = cassetteEvidenceFromReplayReportV1({ status: 'passed', classification: 'replay-passed', cassettes: 2, canaries: [{ id: 'agent-run-gemini-canary', exitCode: 0, cassettes: 2, stdout: 'raw-provider-body-never-embedded' }] });
    expect(passed.canaries[0]?.stdoutDigest).toBe(createHash('sha256').update('raw-provider-body-never-embedded').digest('hex'));
    expect(passed.attestations).toEqual(['replayed-recorded-exchange', 'zero-network-at-replay', 'cassette-self-digests-verified', 'not-live-provider-proof']);
    expect(JSON.stringify(passed)).not.toContain('raw-provider-body-never-embedded');
    const failed = cassetteEvidenceFromReplayReportV1({ status: 'failed', classification: 'replay-failed', cassettes: 1, canaries: [{ id: 'agent-invariant-gemini-canary', exitCode: 1, cassettes: 1, stdout: '{"classification":"cassette-miss"}' }] });
    expect(failed).toMatchObject({ status: 'failed', classification: 'replay-failed' });
    for (const block of [skipped, unknownOnly, passed, failed]) expect(parseEvidenceLadderOptions({ cassetteEvidence: block })).not.toBeNull();
  });

  it('rejects any cassette block that is not an exact, coherent replayed-recorded self-description', () => {
    const pass = cassetteEvidenceFromReplayReportV1({ status: 'passed', classification: 'replay-passed', cassettes: 2, canaries: [{ id: 'agent-run-gemini-canary', exitCode: 0, cassettes: 2, stdout: 'ok' }] });
    const skip = cassetteEvidenceFromReplayReportV1({ status: 'skipped', classification: 'cassette-corpus-empty', cassettes: 0 });
    const fail = cassetteEvidenceFromReplayReportV1({ status: 'failed', classification: 'replay-failed', cassettes: 1, canaries: [{ id: 'agent-run-gemini-canary', exitCode: 1, cassettes: 1, stdout: 'miss' }] });
    const parses = (block: unknown) => parseEvidenceLadderOptions({ cassetteEvidence: block });
    for (const block of [pass, skip, fail]) expect(parses(block)).not.toBeNull();
    // No upgrade language can travel: evidence class, exclusions, and attestations are exact literals.
    expect(parses({ ...pass, evidenceClass: 'live-provider-exchange' })).toBeNull();
    expect(parses({ ...pass, attestations: ['live-provider-verified', 'zero-network-at-replay', 'cassette-self-digests-verified', 'not-live-provider-proof'] })).toBeNull();
    expect(parses({ ...pass, attestations: [...skip.attestations] })).toBeNull();
    expect(parses({ ...skip, attestations: [...pass.attestations] })).toBeNull();
    expect(parses({ ...pass, claimExclusions: pass.claimExclusions.filter(entry => entry !== 'live-provider') })).toBeNull();
    // Every incoherent status × classification pair refuses.
    expect(parses({ ...skip, classification: 'replay-passed' })).toBeNull();
    expect(parses({ ...skip, classification: 'replay-failed' })).toBeNull();
    expect(parses({ ...pass, classification: 'cassette-corpus-empty' })).toBeNull();
    expect(parses({ ...pass, classification: 'replay-failed' })).toBeNull();
    expect(parses({ ...fail, classification: 'cassette-corpus-empty' })).toBeNull();
    expect(parses({ ...fail, classification: 'replay-passed' })).toBeNull();
    // Canary outcomes must agree with the claimed status.
    expect(parses({ ...skip, canaries: [...pass.canaries] })).toBeNull();
    expect(parses({ ...pass, canaries: [] })).toBeNull();
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, exitCode: 1 }] })).toBeNull();
    expect(parses({ ...fail, canaries: [...pass.canaries] })).toBeNull();
    // Raw stdout has no field to travel in, and both key sets are exact.
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, stdout: 'raw body' }] })).toBeNull();
    expect(parses({ ...pass, stdout: 'raw body' })).toBeNull();
    expect(parses({ ...pass, extra: true })).toBeNull();
    expect(parses((({ attestations: _dropped, ...rest }) => rest)(pass))).toBeNull();
    // Bounded ids and counts.
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, id: 'Not-A-Safe-Segment' }] })).toBeNull();
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, id: `x${'y'.repeat(64)}` }] })).toBeNull();
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, stdoutDigest: 'not-a-digest' }] })).toBeNull();
    expect(parses({ ...pass, cassettes: -1 })).toBeNull();
    expect(parses({ ...pass, cassettes: 10000 })).toBeNull();
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, exitCode: 256 }] })).toBeNull();
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, exitCode: 0.5 }] })).toBeNull();
    expect(parses({ ...pass, canaries: [{ ...pass.canaries[0]!, cassettes: 1000 }] })).toBeNull();
    expect(parses({ ...pass, canaries: Array.from({ length: 9 }, () => ({ ...pass.canaries[0]! })) })).toBeNull();
  });

  it('snapshots cassette blocks without rereading accessors or Proxy descriptors, and evaluation throws on an invalid block', async () => {
    const pass = cassetteEvidenceFromReplayReportV1({ status: 'passed', classification: 'replay-passed', cassettes: 1, canaries: [{ id: 'agent-run-gemini-canary', exitCode: 0, cassettes: 1, stdout: 'ok' }] });
    const accessor = { ...pass };
    Object.defineProperty(accessor, 'status', { configurable: true, enumerable: true, get: () => 'passed' });
    expect(parseEvidenceLadderOptions({ cassetteEvidence: accessor })).toBeNull();
    await expect(evaluateAgentRunEvidenceLadder({ cassetteEvidence: accessor } as never)).rejects.toThrow('options are invalid');
    const trapped = new Proxy({ ...pass }, { getOwnPropertyDescriptor: () => { throw new Error('caller object was reread'); } });
    expect(parseEvidenceLadderOptions({ cassetteEvidence: trapped })).toBeNull();
    const accessorCanaries: unknown[] = [{ ...pass.canaries[0]! }];
    Object.defineProperty(accessorCanaries, 0, { configurable: true, enumerable: true, get: () => ({ ...pass.canaries[0]! }) });
    expect(parseEvidenceLadderOptions({ cassetteEvidence: { ...pass, canaries: accessorCanaries } })).toBeNull();
  });
});
