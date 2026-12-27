import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { Layer } from '@/model/Layer';
import type { CreativeAcceptedRegionSnapshotV1 } from './creativeSessionTypes';
import type { CreativePartnerAcceptedMaskV1, CreativePartnerResourceOwnerV1 } from './creativePartnerNativePorts';
import { buildCreativeRegionMaskResourceV1, creativeMaskReadbackMatchesRegionV1 } from '@/lib/automation/agent/creative/regions/regionalMaskResources';
import { creativeAcceptedRegionIsValidV1 } from '@/lib/automation/agent/creative/regions/reviewedRegion';

/** Metadata adaptation only: no numerical mask conversion, ownership or authority is inferred. */
export function creativePartnerRegionSnapshotV1(mask: CreativePartnerAcceptedMaskV1): CreativeAcceptedRegionSnapshotV1 {
  const r = mask.region;
  return { ...(mask.coversFrame ? { coversFrame: true as const } : {}), approvedAlpha8: mask.alpha8.slice(), resourceGeneration: r.source.resourceGeneration,
    binding: { acceptanceId: r.acceptanceId, referenceCandidateId: r.referenceBranchId, width: r.width, height: r.height,
      maskDigest: r.maskDigest, sourceGridMapping: 'identity-v1', source: { documentId: r.source.documentId,
        revision: r.source.revision, generation: r.source.replacementEpoch, resourceGeneration: r.source.resourceGeneration,
        snapshotId: r.source.sourceDigest } } };
}

/** Host-only identity. A structural copy or an identity from another registry is never admitted. */
export interface CreativePartnerNativeResourceHandleV1 { readonly token: object; }
interface ResourceEntry {
  readonly owner: CreativePartnerResourceOwnerV1;
  readonly absent: () => boolean;
  references: number;
  registrationHeld: boolean;
  installedOnce: boolean;
}

/**
 * Shared native entries outlive individual history commands. Each transition retains its own
 * before/after leases, so eviction of an earlier command cannot retire bytes needed by a later Undo.
 * The caller registers only owners built from the checked compiler's closed resource descriptors.
 * No Document, serialized resource ticket, or provider-selected native identity is accepted here.
 */
export function createCreativePartnerNativeResourceRegistryV1(onRecovery: () => void) {
  const entries = new WeakMap<object, ResourceEntry>();
  const registeredOwners = new WeakSet<object>();
  let blocked = false;
  const block = () => { blocked = true; try { onRecovery(); } catch { /* Notification cannot release quarantine. */ } };
  const state = (entry: ResourceEntry): 'installed' | 'absent' | 'unknown' => {
    try {
      if (entry.owner.isBlocked()) return 'unknown';
      if (entry.owner.verifyInstalled()) return 'installed';
      return entry.absent() ? 'absent' : 'unknown';
    } catch { return 'unknown'; }
  };
  const drop = (entry: ResourceEntry) => {
    entry.references--;
    if (entry.references === 0) entry.owner.disposeRetainedData();
  };
  return Object.freeze({
    register(owner: CreativePartnerResourceOwnerV1, absent: () => boolean): CreativePartnerNativeResourceHandleV1 | null {
      if (blocked || registeredOwners.has(owner) || !Number.isSafeInteger(owner.retainedMemoryBytes) || owner.retainedMemoryBytes < 0) return null;
      const entry: ResourceEntry = { owner, absent, references: 1, registrationHeld: true, installedOnce: false };
      if (state(entry) !== 'absent') return null;
      const handle = Object.freeze({ token: Object.freeze({}) }); registeredOwners.add(owner); entries.set(handle, entry); return handle;
    },
    isInstalled(handle: CreativePartnerNativeResourceHandleV1) {
      const entry = entries.get(handle); return !!entry && entry.references > 0 && state(entry) === 'installed';
    },
    release(handle: CreativePartnerNativeResourceHandleV1) {
      const entry = entries.get(handle);
      if (entry?.registrationHeld) { entry.registrationHeld = false; drop(entry); }
    },
    transition(beforeHandles: readonly CreativePartnerNativeResourceHandleV1[], afterHandles: readonly CreativePartnerNativeResourceHandleV1[]): CreativePartnerResourceOwnerV1 | null {
      if (blocked || beforeHandles.length > 4 || afterHandles.length > 4
        || new Set(beforeHandles).size !== beforeHandles.length || new Set(afterHandles).size !== afterHandles.length) return null;
      const resolve = (handles: readonly CreativePartnerNativeResourceHandleV1[]) => handles.map(handle => entries.get(handle));
      const suppliedBefore = resolve(beforeHandles); const suppliedAfter = resolve(afterHandles);
      if ([...suppliedBefore, ...suppliedAfter].some(entry => !entry || entry.references <= 0)) return null;
      const before = suppliedBefore as ResourceEntry[]; const after = suppliedAfter as ResourceEntry[];
      const all = [...new Set([...before, ...after])];
      const retainedMemoryBytes = all.reduce((total, entry) => total + entry.owner.retainedMemoryBytes, 0);
      if (!Number.isSafeInteger(retainedMemoryBytes)) return null;
      for (const entry of all) entry.references++;
      let phase: 'before' | 'after' | 'blocked' = 'before';
      let retired = false; let busy = false; let released = false;
      const release = () => { if (!released && !busy && retired) { released = true; for (const entry of all) drop(entry); } };
      const matches = (wanted: readonly ResourceEntry[]) => all.every(entry => state(entry) === (wanted.includes(entry) ? 'installed' : 'absent'));
      const install = (entry: ResourceEntry) => {
        if (entry.installedOnce) entry.owner.redo();
        else if (!entry.owner.prepare()) throw new Error('cp-resource-install-refused');
        if (state(entry) !== 'installed') throw new Error('cp-resource-install-unproven');
        entry.installedOnce = true;
      };
      const restore = (wanted: readonly ResourceEntry[]) => {
        // Compensation first removes allocations that the old cursor does not own, then restores its resources.
        for (const entry of [...all].reverse()) {
          const actual = state(entry);
          if (actual === 'unknown') return false;
          if (actual === 'installed' && !wanted.includes(entry)) entry.owner.undo();
        }
        for (const entry of wanted) if (state(entry) === 'absent') install(entry);
        return matches(wanted);
      };
      const move = (from: readonly ResourceEntry[], to: readonly ResourceEntry[]): boolean => {
        if (retired || busy || blocked || phase === 'blocked' || !matches(from)) return false;
        busy = true;
        try {
          for (const entry of [...from].reverse()) if (!to.includes(entry)) {
            entry.owner.undo();
            if (retired || state(entry) !== 'absent') throw new Error('cp-resource-remove-unproven');
          }
          for (const entry of to) if (!from.includes(entry)) {
            install(entry); if (retired) throw new Error('cp-resource-owner-retired');
          }
          if (!matches(to) || retired) throw new Error('cp-resource-transition-unproven');
          return true;
        } catch {
          let restored = false;
          try { restored = restore(from); } catch { /* Exact compensation is checked, never inferred from a callback result. */ }
          if (!restored) { phase = 'blocked'; block(); }
          return false;
        } finally { busy = false; release(); }
      };
      const moveAsync = async (from: readonly ResourceEntry[], to: readonly ResourceEntry[], signal?: AbortSignal): Promise<boolean> => {
        if (retired || busy || blocked || phase === 'blocked' || signal?.aborted || !matches(from)) return false;
        busy = true;
        try {
          for (const entry of [...from].reverse()) if (!to.includes(entry)) {
            entry.owner.undo();
            if (retired || state(entry) !== 'absent') throw new Error('cp-resource-remove-unproven');
          }
          for (const entry of to) if (!from.includes(entry)) {
            if (entry.installedOnce) entry.owner.redo();
            else if (!(entry.owner.prepareAsync ? await entry.owner.prepareAsync(signal) : entry.owner.prepare())) throw new Error('cp-resource-install-refused');
            if (retired || state(entry) !== 'installed') throw new Error('cp-resource-install-unproven');
            entry.installedOnce = true;
          }
          if (!matches(to) || retired || signal?.aborted) throw new Error('cp-resource-transition-unproven');
          return true;
        } catch {
          let restored = false;
          try { restored = restore(from); } catch { /* Exact compensation is checked, never inferred from a callback result. */ }
          if (!restored) { phase = 'blocked'; block(); }
          return false;
        } finally { busy = false; release(); }
      };
      return Object.freeze({
        retainedMemoryBytes,
        prepare() { if (phase !== 'before' || !move(before, after)) return false; phase = 'after'; return true; },
        ...(all.some(entry => typeof entry.owner.prepareAsync === 'function') ? {
          async prepareAsync(signal?: AbortSignal) {
            if (phase !== 'before' || !(await moveAsync(before, after, signal))) return false;
            phase = 'after'; return true;
          },
        } : {}),
        verifyInstalled: () => !retired && !blocked && phase === 'after' && matches(after),
        rollbackUnpublished() {
          if (retired || blocked || phase === 'blocked') return false;
          if (phase === 'before') return matches(before);
          if (!move(after, before)) return false;
          phase = 'before'; return true;
        },
        undo() {
          if (phase !== 'after' || !move(after, before)) throw new Error('cp-resource-undo-compensated-or-blocked');
          phase = 'before';
        },
        redo() {
          if (phase !== 'before' || !move(before, after)) throw new Error('cp-resource-redo-compensated-or-blocked');
          phase = 'after';
        },
        disposeRetainedData() { retired = true; release(); },
        isBlocked: () => blocked || phase === 'blocked' || all.some(entry => entry.owner.isBlocked()),
      });
    },
    isBlocked: () => blocked,
  });
}


interface CreativePartnerMaskOwnerInputV1 {
  readonly layer: Layer; readonly mask: CreativePartnerAcceptedMaskV1; readonly renderer: Compositor; readonly bridge: LayerResourceBridge;
  readonly sourceIsCurrent: () => boolean; readonly bridgeIsCurrent: () => boolean; readonly onRecovery: () => void;
  readonly retainAcrossPaging?: boolean;
}

/** One fresh masked backdrop adjustment; canonical mask bytes are the only retained pixel data. */
export function createCreativePartnerAdjustmentMaskResourceOwnerV1(input: CreativePartnerMaskOwnerInputV1): CreativePartnerResourceOwnerV1 | null {
  return createMaskResourceOwner(input, null);
}

/** Opaque native reference restoration, independent of the immutable original and live anchor. */
export function createCreativePartnerFrozenReferenceResourceOwnerV1(input: CreativePartnerMaskOwnerInputV1 & Readonly<{
  reference: RawTextureSnapshot;
  /** `transfer`: the caller freshly captured `reference`, gives it up and never reads or writes it again, so it is kept without a copy (a 6000x4000 float snapshot is 366 MB). Absent: the owner copies it. */
  referenceOwnership?: 'transfer';
}>): CreativePartnerResourceOwnerV1 | null {
  return createMaskResourceOwner(input, input.reference, input.referenceOwnership === 'transfer');
}

function createMaskResourceOwner(input: CreativePartnerMaskOwnerInputV1, referenceInput: RawTextureSnapshot | null, referenceTransferred = false): CreativePartnerResourceOwnerV1 | null {
  const snapshot = creativePartnerRegionSnapshotV1(input.mask);
  const { width, height } = snapshot.binding;
  const supplied = input.layer;
  const maximumPixels = input.mask.localPreview ? Number.MAX_SAFE_INTEGER : undefined;
  if (!creativeAcceptedRegionIsValidV1(snapshot, maximumPixels) || !supplied.id
    || (referenceInput === null ? input.mask.region.polarity !== 'edit-inside' || supplied.type !== 'adjustment' || supplied.adjustmentScope !== 'backdrop'
      : supplied.type !== 'raster' || supplied.effects.length !== 0 || !creativeSourcePixelsAreOpaqueV1(referenceInput)
        || referenceInput.width !== width || referenceInput.height !== height
        || referenceInput.storage !== (input.renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8'))
    || supplied.opacity !== 1 || supplied.blendMode !== 'normal' || supplied.parentId !== null || !supplied.hasMask || !supplied.maskEnabled || !supplied.maskLinked
    || supplied.sourceSize.w !== width || supplied.sourceSize.h !== height || supplied.size.w !== width || supplied.size.h !== height) return null;
  const layer = structuredClone(supplied);
  const { bridge, renderer, sourceIsCurrent, bridgeIsCurrent, onRecovery } = input;
  let reference = referenceInput ? (referenceTransferred ? referenceInput : structuredClone(referenceInput)) : null;
  const id = layer.id; const retainedMemoryBytes = snapshot.approvedAlpha8.byteLength + (reference?.data.byteLength ?? 0);
  const binding = snapshot.binding; const resourceGeneration = snapshot.resourceGeneration;
  let bytes: Uint8Array | null = snapshot.approvedAlpha8;
  let installedProof: (() => boolean) | null = null;
  let retired = false; let ownsAllocation = false;
  let phase: 'absent' | 'installed' | 'blocked' = 'absent';
  const safe = (read: () => boolean) => { try { return read(); } catch { return false; } };
  const sourceCurrent = () => !retired && bridgeIsCurrent() && sourceIsCurrent();
  const absent = () => safe(() => renderer.layerResourceAbsent(id) && (!input.retainAcrossPaging || !renderer.resources.isLayerResourcePaged(id)));
  const block = () => { phase = 'blocked'; try { onRecovery(); } catch { /* Quarantine is already sticky. */ } };
  const proveInstallation = () => {
    if (input.retainAcrossPaging) installedProof = renderer.captureLayerHistoryResourceProof(id, width, height);
    else {
      const witness: LayerResourceResidencyWitnessV1 | null = renderer.captureLayerResourceWitness(id, width, height);
      installedProof = witness && (() => renderer.layerResourceWitnessMatches(witness));
    }
    if (!safe(() => sourceCurrent() && installedProof?.() === true)) throw new Error('cp-mask-witness-unavailable');
  };
  /** Rotate, flip and crop rebuild the mask, and their Undo puts the same bytes back in a new texture: the bytes decide then. */
  const rebuiltUnchanged = () => {
    if (!input.retainAcrossPaging || !bytes || !bridge.readMaskPixels || absent()) return false;
    if (reference) {
      const source = renderer.captureLayerResourceSnapshot(id, retainedMemoryBytes + width * height * 16)?.source;
      const wanted = reference.data;
      if (!source || source.storage !== reference.storage || source.data.length !== wanted.length
        || !source.data.every((value, index) => value === wanted[index])) return false;
    }
    const expected = { ...snapshot, binding, resourceGeneration, approvedAlpha8: bytes };
    if (!creativeMaskReadbackMatchesRegionV1(expected, bridge.readMaskPixels(layer), maximumPixels)) return false;
    proveInstallation();
    return true;
  };
  const verifyInstalled = () => phase === 'installed' && safe(() => sourceCurrent() && (installedProof?.() === true || rebuiltUnchanged()));
  const clean = () => {
    if (!ownsAllocation) return absent();
    try { bridge.disposeLayer(id); } catch { /* The entire dummy source and mask must be absent. */ }
    if (!absent()) return false;
    installedProof = null; ownsAllocation = false; return true;
  };
  const install = () => {
    if (!bytes || !safe(sourceCurrent) || !absent()) throw new Error('cp-mask-resource-unavailable');
    ownsAllocation = true; // createMask may allocate its dummy source before throwing.
    if (reference) renderer.restoreLayerResourceSnapshotChecked({ id, source: reference, mask: null }, retainedMemoryBytes);
    bridge.createMask(layer, 0);
    if (!safe(sourceCurrent)) throw new Error('cp-mask-source-changed');
    const currentMask = { ...snapshot, binding, resourceGeneration, approvedAlpha8: bytes };
    const upload = buildCreativeRegionMaskResourceV1(currentMask, id, maximumPixels);
    if (!upload) throw new Error('cp-mask-upload-unavailable');
    bridge.uploadMask(id, width, height, upload.data);
    // The card compares every pixel itself where it can: reading a large mask back stood the window still for up to half a second.
    const matches = bridge.layerMaskMatchesAlpha8?.(id, width, height, bytes)
      ?? (!!bridge.readMaskPixels && creativeMaskReadbackMatchesRegionV1(currentMask, bridge.readMaskPixels(layer), maximumPixels));
    if (!matches || !safe(sourceCurrent)) throw new Error('cp-mask-readback-mismatch');
    proveInstallation();
    phase = 'installed';
  };
  /** The very mask the Undo took away; it was proved before that, and nothing has had its id since. */
  const takeBack = () => {
    if (!renderer.resources?.takeBack?.(id)) return false;
    ownsAllocation = true;
    renderer.bumpLayerSourceRevision(id);
    proveInstallation();
    phase = 'installed';
    return true;
  };
  const rollback = () => {
    if (!clean() || !safe(() => bridgeIsCurrent() && sourceIsCurrent())) { block(); return false; }
    phase = 'absent'; return true;
  };
  return Object.freeze({
    retainedMemoryBytes,
    prepare() {
      if (retired || phase !== 'absent' || ownsAllocation || !safe(sourceCurrent) || !absent()) return false;
      try { install(); return true; } catch { rollback(); return false; }
    },
    ...(reference === null && typeof bridge.installLayerMaskCheckedAsync === 'function' ? {
      async prepareAsync(signal?: AbortSignal) {
        if (retired || phase !== 'absent' || ownsAllocation || signal?.aborted || !safe(sourceCurrent) || !absent()) return false;
        ownsAllocation = true;
        try {
          const ok = await bridge.installLayerMaskCheckedAsync!(layer, width, height, bytes!, { signal });
          if (!ok || retired || signal?.aborted || !safe(sourceCurrent)) throw new Error('cp-mask-async-install-failed');
          proveInstallation();
          phase = 'installed';
          return true;
        } catch { rollback(); return false; }
      },
    } : {}),
    verifyInstalled,
    rollbackUnpublished: () => !retired && phase !== 'blocked' && rollback(),
    undo() {
      if (!verifyInstalled()) { block(); throw new Error('cp-mask-undo-unavailable'); }
      let disposalFailed = false;
      // A mask stays on the graphics card for its Redo: building and comparing a large one again stood the window still.
      const setsAside = reference === null && typeof renderer.resources?.takeBack === 'function';
      try { if (setsAside) renderer.disposeLayerResource(id, true); else bridge.disposeLayer(id); } catch { disposalFailed = true; }
      if (!disposalFailed && absent() && safe(sourceCurrent)) { ownsAllocation = false; installedProof = null; phase = 'absent'; return; }
      // Failed native Undo restores the exact after resource before History may retain its cursor.
      if (clean() && safe(sourceCurrent)) { try { install(); } catch { block(); } } else block();
      throw new Error('cp-mask-undo-compensated-or-blocked');
    },
    redo() {
      if (retired || phase !== 'absent' || !absent() || !safe(sourceCurrent)) { block(); throw new Error('cp-mask-redo-unavailable'); }
      try { if (!takeBack()) install(); } catch { rollback(); throw new Error('cp-mask-redo-compensated-or-blocked'); }
    },
    disposeRetainedData() { retired = true; bytes = null; reference = null; renderer.resources?.letGoOfSetAside?.(id); },
    isBlocked: () => phase === 'blocked',
  });
}
