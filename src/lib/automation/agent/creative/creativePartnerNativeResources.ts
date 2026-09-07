import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { Layer } from '@/model/Layer';
import type { CreativeAcceptedRegionSnapshotV1 } from './creativeSessionTypes';
import type { CreativePartnerAcceptedMaskV1, CreativePartnerResourceOwnerV1 } from './creativePartnerNativePorts';
import { createCreativeCorrectionResourceOwnerV1 } from './creativeCorrectionResources';

/** Metadata adaptation only: no numerical mask conversion, ownership or authority is inferred. */
export function creativePartnerRegionSnapshotV1(mask: CreativePartnerAcceptedMaskV1): CreativeAcceptedRegionSnapshotV1 {
  const r = mask.region;
  return { approvedAlpha8: mask.alpha8.slice(), resourceGeneration: r.source.resourceGeneration,
    binding: { acceptanceId: r.acceptanceId, referenceCandidateId: r.referenceBranchId, width: r.width, height: r.height,
      maskDigest: r.maskDigest, sourceGridMapping: 'identity-v1', source: { documentId: r.source.documentId,
        revision: r.source.revision, generation: r.source.replacementEpoch, resourceGeneration: r.source.resourceGeneration,
        snapshotId: r.source.sourceDigest } } };
}

/** W1 allocates one new carrier; later Keeps retain its exact resource witness. */
export function createCreativePartnerRegionResourceOwnerV1(input: Readonly<{
  sourceLayerId: string; layer: Layer; mask: CreativePartnerAcceptedMaskV1; renderer: Compositor; bridge: LayerResourceBridge;
  sourceIsCurrent: () => boolean; bridgeIsCurrent: () => boolean; onRecovery: () => void;
}>): CreativePartnerResourceOwnerV1 | null {
  return createCreativeCorrectionResourceOwnerV1({ sourceLayerId: input.sourceLayerId, correctionLayer: input.layer,
    region: creativePartnerRegionSnapshotV1(input.mask) }, {
    getBridge: () => input.bridgeIsCurrent() ? input.bridge : null,
    sourceResourcesAreCurrent: input.sourceIsCurrent,
    resourceAbsent: id => input.renderer.layerResourceAbsent(id),
    captureCorrectionWitness: (id, width, height) => input.renderer.captureLayerResourceWitness(id, width, height),
    correctionWitnessIsCurrent: witness => input.renderer.layerResourceWitnessMatches(witness as LayerResourceResidencyWitnessV1),
    onRecovery: input.onRecovery,
  });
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
      return Object.freeze({
        retainedMemoryBytes,
        prepare() { if (phase !== 'before' || !move(before, after)) return false; phase = 'after'; return true; },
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
