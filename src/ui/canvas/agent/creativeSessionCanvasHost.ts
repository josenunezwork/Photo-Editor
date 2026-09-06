import type {
  CreativeCandidateHostPortV1,
  CreativeDisplayedCandidateHandleV1,
  CreativeKeepFrameReleaseV1,
  CreativeShowCandidateInputV1,
  CreativeSourceHeadHandleV1,
  CreativePreservationProofHandleV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { Document } from '@/model/Document';
import type { TransientDocumentPreviewPresentation } from '@/lib/shell/transientDocumentPreview';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  displayedTransientFrameIsLiveV1,
  type DisplayedTransientFrameV1,
} from './agentDisplayedTransientFrameInspection';

/** Exact, runtime-only identities. A saved source stamp cannot reconstruct these. */
export interface CreativeCanvasEnvironmentV1 {
  readonly document: Document;
  readonly history: object;
  readonly bridge: object;
  readonly renderer: object;
  readonly documentEpoch: number;
  readonly contextGeneration: number;
}

export interface CreativeCanvasHostDependenciesV1 {
  readonly ownerToken: string;
  readonly readEnvironment: () => CreativeCanvasEnvironmentV1 | null;
  readonly captureSourceResources: (document: Document) => object | null;
  readonly sourceResourcesAreCurrent: (witness: object) => boolean;
  readonly resourceAbsent: (layerId: string) => boolean;
  readonly liveFrame: () => DisplayedTransientFrameV1 | null;
  readonly previewTransientDocument: CanvasActions['previewTransientDocument'];
  readonly previewTransientResources: CanvasActions['previewTransientResources'];
  readonly awaitDisplayedTransientFrame: CanvasActions['awaitDisplayedTransientFrame'];
  /** CC2 resolves its minted identity and binds it to this exact candidate. */
  readonly preservationIsCurrent: (input: CreativeShowCandidateInputV1) => boolean;
  readonly presentation: TransientDocumentPreviewPresentation;
  readonly onRecovery: (reason: 'preview-cleanup-unproven') => void;
}

export interface CreativeCanvasHostV1 extends CreativeCandidateHostPortV1 {
  bindPreservationProof(handle: CreativeDisplayedCandidateHandleV1, proof: CreativePreservationProofHandleV1): boolean;
  /** Cancels presentation only; no History or document mutation. */
  clear(): boolean;
  dispose(): void;
  recoveryRequired(): boolean;
}

interface SourceHead {
  readonly environment: CreativeCanvasEnvironmentV1;
  readonly revision: number;
  readonly sourceResources: object;
  readonly model: string;
}

interface CandidateFrame {
  input: CreativeShowCandidateInputV1;
  readonly source: SourceHead;
  readonly leaseToken: string;
  readonly resourceIds: readonly string[];
  readonly version: number;
  readonly model: string;
  frame: DisplayedTransientFrameV1 | null;
  cleanup: boolean | null;
  detachAbort: () => void;
}

interface FrameRelease {
  readonly candidate: CandidateFrame;
  readonly version: number;
  consumed: boolean;
}

/**
 * CC9: adapt the existing single transient slot to opaque source/frame proofs.
 * Show admission is never presentation proof. Clearing a lease is never cleanup
 * proof. No method publishes a Document, consumes editor consent, or calls Undo.
 */
export function createCreativeSessionCanvasHostV1(
  ports: CreativeCanvasHostDependenciesV1,
): CreativeCanvasHostV1 {
  const heads = new WeakMap<object, SourceHead>();
  const frames = new WeakMap<object, CandidateFrame>();
  const releases = new WeakMap<object, FrameRelease>();
  let active: CandidateFrame | null = null;
  let version = 0;
  let disposed = false;
  let recovery = false;

  const read = (): CreativeCanvasEnvironmentV1 | null => {
    try { return ports.readEnvironment(); } catch { return null; }
  };
  const recover = (): void => {
    recovery = true;
    try { ports.onRecovery('preview-cleanup-unproven'); } catch { /* Observer cannot reopen a failed proof. */ }
  };
  const sameRuntime = (source: SourceHead): boolean => {
    const live = read();
    return live !== null
      && live.bridge === source.environment.bridge
      && live.renderer === source.environment.renderer
      && live.contextGeneration === source.environment.contextGeneration;
  };
  const sourceCurrent = (source: SourceHead): boolean => {
    const live = read();
    if (disposed || recovery || !live || !sameRuntime(source)
      || live.document !== source.environment.document
      || live.document.revision !== source.revision
      || live.history !== source.environment.history
      || live.documentEpoch !== source.environment.documentEpoch) return false;
    try { return JSON.stringify(live.document) === source.model && ports.sourceResourcesAreCurrent(source.sourceResources); } catch { return false; }
  };
  const cleanResources = (candidate: CandidateFrame): boolean => {
    try {
      return sameRuntime(candidate.source)
        && candidate.resourceIds.every((id) => ports.resourceAbsent(id));
    } catch { return false; }
  };
  const preservationCurrent = (candidate: CandidateFrame): boolean => {
    try { return candidate.input.preservationProof !== null && ports.preservationIsCurrent(candidate.input); } catch { return false; }
  };
  const clearCandidate = (candidate: CandidateFrame): boolean => {
    // A later preview may legitimately reuse these now-released IDs. Never
    // re-adjudicate retired ownership from a late awaiting continuation.
    if (candidate.cleanup !== null) return candidate.cleanup;
    if (active === candidate) active = null;
    candidate.detachAbort();
    candidate.frame = null;
    try {
      ports.previewTransientDocument({ kind: 'clear', ownerToken: ports.ownerToken, leaseToken: candidate.leaseToken });
    } catch { /* The independent absence proof below adjudicates cleanup. */ }
    const clean = cleanResources(candidate);
    candidate.cleanup = clean;
    if (!clean) recover();
    return clean;
  };
  const clear = (): boolean => {
    version += 1;
    return active ? clearCandidate(active) : !recovery;
  };
  const matching = (
    candidate: CandidateFrame | undefined,
    head: CreativeSourceHeadHandleV1,
    candidateId: string,
    intentSequence: number,
  ): candidate is CandidateFrame => candidate !== undefined
    && heads.get(head.token) === candidate.source
    && candidate.input.head === head
    && candidate.input.candidateId === candidateId
    && candidate.input.intentSequence === intentSequence;
  const displayedCurrent: CreativeCandidateHostPortV1['displayedCandidateIsCurrent'] = (handle, head, id, sequence) => {
    const candidate = frames.get(handle.token);
    if (!matching(candidate, head, id, sequence) || active !== candidate
      || candidate.version !== version || candidate.input.signal.aborted
      || !sourceCurrent(candidate.source)) return false;
    try { return JSON.stringify(candidate.input.previewDocument) === candidate.model
      && displayedTransientFrameIsLiveV1(candidate.frame, ports.liveFrame()); } catch { return false; }
  };

  return {
    captureSourceHead(expectedDocument) {
      const environment = read();
      if (disposed || recovery || !environment || environment.document !== expectedDocument) return null;
      try {
        const witness = ports.captureSourceResources(expectedDocument);
        if (!witness) return null;
        const source = { environment: Object.freeze({ ...environment }), revision: expectedDocument.revision,
          sourceResources: witness, model: JSON.stringify(expectedDocument) };
        if (!sourceCurrent(source)) return null;
        const handle: CreativeSourceHeadHandleV1 = Object.freeze({ kind: 'creative-source-head-v1', token: Object.freeze({}) });
        heads.set(handle.token, source);
        return handle;
      } catch { return null; }
    },
    sourceHeadIsCurrent(head) {
      const source = heads.get(head.token);
      return source !== undefined && sourceCurrent(source);
    },
    async showCandidate(request) {
      // Own correlation and resource bytes before any callback/await. A caller
      // editing its request object cannot rename an already displayed candidate.
      const input: CreativeShowCandidateInputV1 = Object.freeze({
        ...request,
        affectedEffectNodeIds: Object.freeze([...request.affectedEffectNodeIds]),
        resources: Object.freeze(request.resources.map((entry) => Object.freeze(entry.kind === 'mask'
          ? { ...entry, data: entry.data.slice() } : { ...entry }))),
      });
      const source = heads.get(input.head.token);
      if (!source || !sourceCurrent(source) || input.signal.aborted
        || !Number.isSafeInteger(input.intentSequence) || input.intentSequence < 0
        || input.candidateId.length === 0) return null;
      if (!clear() || !sourceCurrent(source)) return null;
      const requestedVersion = version;
      const resourceIds = [...new Set(input.resources.map((entry) => entry.layerId))];
      // Refuse occupied GPU IDs before the preview plane can allocate anything.
      try {
        if (resourceIds.some((id) => !ports.resourceAbsent(id))) return null;
      } catch { return null; }
      let candidate: CandidateFrame | null = null;
      try {
        const shown = ports.previewTransientDocument({
          kind: 'show', ownerToken: ports.ownerToken,
          sourceDocument: source.environment.document,
          previewDocument: input.previewDocument,
          affectedEffectNodeIds: input.affectedEffectNodeIds,
          presentation: ports.presentation,
          onCleared: () => {
            if (!candidate || active !== candidate) return;
            active = null;
            candidate.frame = null;
            candidate.detachAbort();
            version += 1;
            candidate.cleanup = cleanResources(candidate);
            if (!candidate.cleanup) recover();
          },
        });
        if (shown.code !== 'shown') return null;
        candidate = { input, source, leaseToken: shown.leaseToken, resourceIds,
          version: requestedVersion, model: JSON.stringify(input.previewDocument), frame: null, cleanup: null, detachAbort: () => undefined };
        active = candidate;
        // Deliberately no await between model admission and resource installation.
        if (input.resources.length > 0) {
          const installed = ports.previewTransientResources({ ownerToken: ports.ownerToken,
            leaseToken: shown.leaseToken, resources: input.resources });
          if (installed.code !== 'installed') { clearCandidate(candidate); return null; }
        }
        const pending = candidate;
        const abort = (): void => { if (active === pending) { version += 1; clearCandidate(pending); } };
        input.signal.addEventListener('abort', abort, { once: true });
        candidate.detachAbort = () => input.signal.removeEventListener('abort', abort);
        if (input.signal.aborted || !sourceCurrent(source) || version !== requestedVersion) {
          clearCandidate(candidate); return null;
        }
        const displayed = await ports.awaitDisplayedTransientFrame(ports.ownerToken, shown.leaseToken);
        if (active !== candidate || version !== requestedVersion || input.signal.aborted
          || !sourceCurrent(source) || !displayed
          || displayed.ownerToken !== ports.ownerToken || displayed.leaseToken !== shown.leaseToken
          || displayed.documentId !== source.environment.document.id || displayed.sourceRevision !== source.revision
          || !displayedTransientFrameIsLiveV1(displayed, ports.liveFrame())) {
          clearCandidate(candidate); return null;
        }
        candidate.frame = displayed;
        const handle: CreativeDisplayedCandidateHandleV1 = Object.freeze({ kind: 'creative-displayed-candidate-v1', token: Object.freeze({}) });
        frames.set(handle.token, candidate);
        return handle;
      } catch {
        if (candidate) clearCandidate(candidate);
        return null;
      }
    },
    displayedCandidateIsCurrent: displayedCurrent,
    displayedCandidateMatchesDocument(handle, document) {
      const candidate = frames.get(handle.token);
      return candidate !== undefined && candidate.input.previewDocument === document
        && displayedCurrent(handle, candidate.input.head, candidate.input.candidateId, candidate.input.intentSequence);
    },
    bindPreservationProof(handle, proof) {
      const candidate = frames.get(handle.token);
      if (!candidate || !displayedCurrent(handle, candidate.input.head, candidate.input.candidateId, candidate.input.intentSequence)) return false;
      const input = Object.freeze({ ...candidate.input, preservationProof: proof });
      try { if (!ports.preservationIsCurrent(input)) return false; } catch { return false; }
      candidate.input = input;
      return true;
    },
    releaseForKeep(handle, head, id, sequence) {
      if (!displayedCurrent(handle, head, id, sequence)) return null;
      const candidate = frames.get(handle.token)!;
      if (!preservationCurrent(candidate)) return null;
      version += 1;
      if (!clearCandidate(candidate) || !sourceCurrent(candidate.source)) return null;
      const release: CreativeKeepFrameReleaseV1 = Object.freeze({ kind: 'creative-keep-frame-release-v1', token: Object.freeze({}) });
      releases.set(release.token, { candidate, version, consumed: false });
      return release;
    },
    consumeKeepRelease(handle, head, id, sequence) {
      const release = releases.get(handle.token);
      if (!release || release.consumed) return false;
      // Attempt consumes, including a mismatching attempt. Failure never refunds.
      release.consumed = true;
      return release.version === version && active === null
        && matching(release.candidate, head, id, sequence)
        && !release.candidate.input.signal.aborted
        && sourceCurrent(release.candidate.source)
        && preservationCurrent(release.candidate)
        && cleanResources(release.candidate);
    },
    clear,
    dispose() { clear(); disposed = true; },
    recoveryRequired: () => recovery,
  };
}
