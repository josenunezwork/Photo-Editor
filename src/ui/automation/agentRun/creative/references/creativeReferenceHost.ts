import { createCreativeReferenceResourcesV1 } from '@/lib/automation/agent/creative/referenceResources';
import { CREATIVE_REFERENCE_DECODED_BYTES_V1, CREATIVE_REFERENCE_SOURCE_BYTES_V1 } from '@/lib/automation/agent/creative/referenceAdmission';
import { borrowCreativeReferenceTemperatureV1 } from '@/lib/automation/agent/creative/referenceBorrow';
import { parseCreativeMemoryEventV1, parseCreativeProjectExampleV1 } from '@/lib/automation/agent/creative/memoryEvents';
import { projectCreativeMemoryV1 } from '@/lib/automation/agent/creative/memoryProjection';
import { parseCreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/creativeCandidateTemplate';
import type { CreativeCorrectionCompileContextV1, CreativeCorrectionIntentV1, CreativeLocalReferenceV1, CreativeMemoryEventV1, CreativeMemoryProjectionV1, CreativeProjectExampleV1, CreativeReferenceBorrowPortV1, CreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { sha256Blob } from '@/lib/automation/core/digest';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { appendCreativeMemoryEventV1, CREATIVE_EXAMPLE_LIMITS_V1, deleteCreativeExampleV1, loadCreativeExamplesV1, readCreativeExamplePreviewV1, revokeCreativeMemorySettlementV1, saveCreativeExampleV1 } from '@/lib/library/creativeExampleDb';

export const CREATIVE_REFERENCE_HOST_COPY = Object.freeze({
  save: 'Save Current Result as Example',
  borrowTitle: 'Borrow From a Session Version',
  versionLabel: (ordinal: number) => `Version ${ordinal.toString()}`,
  borrowDescription: 'Borrow only temperature from a retained version of this photograph. The proposed change stays in review.',
  borrowAction: (label: string) => `Borrow Temperature from “${label}”`,
  preferenceTitle: 'Save a Compared Preference',
  preferenceDescription: 'Record only the temperature choice you compared. Undo withdraws its evidence.',
  preferenceAction: (label: string) => `Save Preference: ${label}`,
  preferenceProvenance: (exampleId: string, verdict: string) => `Temperature · Example ${exampleId} · ${verdict}`,
  memoryPaused: 'Preference recording is paused. Saved examples remain available.',
  preferenceSaved: 'The compared preference was saved in this project.',
  borrowed: 'The selected version’s temperature was proposed for review.',
  borrowRefused: 'This version no longer belongs to the current review, or its temperature cannot be borrowed.',
  refresh: 'Refresh Examples',
  projectRequired: 'Select a Library project to save or reuse examples.',
  idle: 'Local references are for comparison. Saved examples contain only the displayed preview and its supported treatment.',
  busy: 'Preparing the selected reference…',
  selected: 'Local reference selected for comparison.',
  saved: 'Example saved in this project.',
  loaded: 'Saved examples loaded for review.',
  proposed: 'Saved temperature proposed for review.',
  deleted: 'Example deleted from this project.',
  revoked: 'The undone choice no longer contributes preference evidence.',
  withdrawing: 'Withdrawing the undone preference…',
  withdrawalFailed: 'The preference withdrawal could not be saved. Preference evidence is hidden until withdrawal succeeds.',
  failed: 'This reference is unavailable or the operation could not finish.',
  stale: 'The photograph or project changed. Select the result again.',
});

/** Caller values are canonical metadata, not a second session/task record. */
export interface CreativeReferenceHostOptionsV1 {
  getSaveContext(): Omit<CreativeProjectExampleV1, 'version' | 'id' | 'previewDigest' | 'createdAt'> | null;
  captureCurrentPreview(): Promise<Blob | null>;
  /** Live Assignment provenance for an explicitly saved choice, independent of the example's nullable origin. */
  getPreferenceBinding?(): Pick<CreativeProjectExampleV1, 'projectId' | 'assignmentId'> | null;
  /** Install exact-command Undo observation before the first asynchronous write. */
  onPreferenceRecording?(event: CreativeMemoryEventV1): boolean;
  /** Allows the shell to report a failed captured withdrawal after this panel closes. */
  onWithdrawalFailure?(): void;
  onPropose(treatment: CreativeTypedCandidateV1): boolean | Promise<boolean>;
  getBorrowContext?(): CreativeCorrectionCompileContextV1 | null;
  borrowPort?: CreativeReferenceBorrowPortV1;
  onBorrow?(intent: CreativeCorrectionIntentV1): boolean | Promise<boolean>;
}

/** Actual bounded browser decoding; no image/network request is constructed. */
export async function canonicalCreativeExamplePreviewV1(blob: Blob): Promise<Blob> {
  if (blob.size < 1 || blob.size > CREATIVE_REFERENCE_SOURCE_BYTES_V1) throw new Error('Preview source exceeds capacity.');
  const dimensions = await probeAiExampleEncodedDimensions(blob, blob.type);
  if (dimensions.width * dimensions.height * 4 > CREATIVE_REFERENCE_DECODED_BYTES_V1) throw new Error('Preview decode exceeds capacity.');
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'none' });
  try {
    if (bitmap.width !== dimensions.width || bitmap.height !== dimensions.height) throw new Error('Preview dimensions changed.');
    const scale = Math.min(1, CREATIVE_EXAMPLE_LIMITS_V1.longestEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Preview resampling is unavailable.');
      context.drawImage(bitmap, 0, 0, width, height);
      const pixels = context.getImageData(0, 0, width, height);
      // Canvas resampling is intentional here; the stored asset is a comparison
      // preview, never a straight-alpha project archive or full-resolution proof.
      const png = encodeRgba8Png({ width, height, data: new Uint8Array(pixels.data) });
      if (png.byteLength > CREATIVE_EXAMPLE_LIMITS_V1.imageBytes) throw new Error('Preview encoding exceeds capacity.');
      return new Blob([new Uint8Array(png)], { type: 'image/png' });
    } finally { canvas.width = 0; canvas.height = 0; }
  } finally { bitmap.close(); }
}

export function createCreativeReferenceHostV1(options: CreativeReferenceHostOptionsV1) {
  let generation = 0;
  let disposed = false;
  let projectId: string | null = null;
  let abort = new AbortController();
  let draft: CreativeProjectExampleV1 | null = null;
  let draftKey = '';
  const listeners = new Set<() => void>();
  const withdrawals = new Map<string, { projectId: string; failed: boolean }>();
  const withdrawalPending = (id: string) => [...withdrawals.values()].some((value) => value.projectId === id);
  const withdrawalFailed = (id: string | null) => [...withdrawals.values()].some((value) => value.projectId === id && value.failed);
  let snapshot = Object.freeze({
    local: null as CreativeLocalReferenceV1 | null,
    inspectedExampleId: null as string | null,
    localPreviewUrl: null as string | null,
    examples: Object.freeze([]) as readonly CreativeProjectExampleV1[],
    previewUrls: Object.freeze({}) as Readonly<Record<string, string>>,
    projection: null as CreativeMemoryProjectionV1 | null,
    withdrawalFailed: false as boolean,
    memoryPaused: false as boolean,
    busy: false as boolean,
    status: 'idle' as 'idle' | 'busy' | 'selected' | 'saved' | 'loaded' | 'proposed' | 'deleted' | 'revoked' | 'failed' | 'stale' | 'preferenceSaved' | 'borrowed' | 'borrowRefused' | 'memoryPaused' | 'withdrawing' | 'withdrawalFailed',
  });
  const update = (patch: Partial<typeof snapshot>) => {
    if (disposed) return;
    snapshot = Object.freeze({ ...snapshot, ...patch });
    for (const listener of listeners) listener();
  };
  const clearSavedUrls = () => { for (const url of Object.values(snapshot.previewUrls)) URL.revokeObjectURL(url); };
  const resources = createCreativeReferenceResourcesV1({
    inspect: (blob) => probeAiExampleEncodedDimensions(blob, blob.type),
    digest: sha256Blob,
    decode: async (blob, signal) => {
      if (signal.aborted) throw new Error('Cancelled.');
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'none' });
      return { width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    },
  });
  const removeLocal = () => {
    abort.abort(); abort = new AbortController();
    resources.clear();
    if (snapshot.localPreviewUrl) URL.revokeObjectURL(snapshot.localPreviewUrl);
    update({ local: null, localPreviewUrl: null });
  };
  const current = (epoch: number) => !disposed && epoch === generation;
  const context = () => {
    const value = options.getSaveContext();
    if (!value) return null;
    return parseCreativeProjectExampleV1({ ...value, version: 'creative-project-example-v1', id: 'validation', previewDigest: '0'.repeat(64), createdAt: 0 });
  };
  const contextKey = () => JSON.stringify(context());

  const load = async (nextProject: string | null): Promise<boolean> => {
    if (disposed) return false;
    const changedProject = projectId !== nextProject;
    const epoch = ++generation;
    if (changedProject) { removeLocal(); draft = null; draftKey = ''; }
    projectId = nextProject;
    clearSavedUrls();
    update({ inspectedExampleId: null, examples: Object.freeze([]), previewUrls: Object.freeze({}), projection: null, withdrawalFailed: withdrawalFailed(nextProject), memoryPaused: false, busy: nextProject !== null, status: 'idle' });
    if (nextProject === null) return true;
    const urls: Record<string, string> = {};
    try {
      const result = await loadCreativeExamplesV1(nextProject);
      if (!current(epoch)) return false;
      if (result.code !== 'ready') throw new Error('Examples unavailable.');
      for (const { example } of result.examples) {
        const blob = await readCreativeExamplePreviewV1(nextProject, example.id);
        if (!current(epoch)) return false;
        if (!blob) throw new Error('Example unavailable.');
        urls[example.id] = URL.createObjectURL(blob);
      }
      // A deletion/revocation during Blob reads must not restore its cached influence.
      const latest = await loadCreativeExamplesV1(nextProject);
      if (!current(epoch)) return false;
      if (latest.code !== 'ready' || JSON.stringify(latest.examples) !== JSON.stringify(result.examples)
        || latest.memoryPaused !== result.memoryPaused || JSON.stringify(latest.events) !== JSON.stringify(result.events)) throw new Error('Examples changed.');
      const examples = Object.freeze(result.examples.map((row) => row.example));
      update({ examples, previewUrls: Object.freeze({ ...urls }), projection: withdrawalPending(nextProject) ? null : projectCreativeMemoryV1(nextProject, examples, result.events), withdrawalFailed: withdrawalFailed(nextProject), memoryPaused: result.memoryPaused, status: 'loaded' });
      for (const id of Object.keys(urls)) delete urls[id];
      return true;
    } catch { if (current(epoch)) update({ status: 'failed' }); return false; }
    finally {
      for (const url of Object.values(urls)) URL.revokeObjectURL(url);
      if (current(epoch)) update({ busy: false });
    }
  };

  return Object.freeze({
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load,
    removeLocal,
    async selectLocal(blob: Blob): Promise<boolean> {
      if (disposed || snapshot.busy) return false;
      removeLocal();
      const epoch = generation;
      update({ busy: true, status: 'busy' });
      try {
        const outcome = await resources.select({ referenceId: `reference-${crypto.randomUUID()}`, generation: epoch, blob, signal: abort.signal, isCurrent: () => current(epoch) });
        if (outcome.code !== 'admitted' || !current(epoch)) { if (current(epoch)) update({ status: 'failed' }); return false; }
        update({ local: outcome.reference, localPreviewUrl: URL.createObjectURL(blob), status: 'selected' });
        return true;
      } catch { if (current(epoch)) update({ status: 'failed' }); return false; }
      finally { if (current(epoch)) update({ busy: false }); }
    },
    async saveCurrent(): Promise<boolean> {
      if (disposed || snapshot.busy) return false;
      const savedContext = context();
      if (!savedContext || savedContext.projectId !== projectId) { update({ status: 'stale' }); return false; }
      const key = contextKey();
      const epoch = generation;
      update({ busy: true, status: 'busy' });
      try {
        const captured = await options.captureCurrentPreview();
        if (!captured) throw new Error('No displayed preview.');
        const preview = await canonicalCreativeExamplePreviewV1(captured);
        const previewDigest = await sha256Blob(preview);
        if (!current(epoch) || key !== contextKey()) { if (current(epoch)) update({ status: 'stale' }); return false; }
        if (!draft || draftKey !== key) {
          draft = Object.freeze({ ...savedContext, id: `example-${crypto.randomUUID()}`, previewDigest, createdAt: Date.now() });
          draftKey = key;
        }
        if (draft.previewDigest !== previewDigest) { update({ status: 'stale' }); return false; }
        const result = await saveCreativeExampleV1(draft, preview);
        if (!current(epoch)) return false;
        if (result.code === 'refused') throw new Error('Save refused.');
        const loaded = await load(savedContext.projectId);
        if (loaded && !disposed && projectId === savedContext.projectId) update({ status: 'saved' });
        return loaded;
      } catch { if (current(epoch)) update({ status: 'failed' }); return false; }
      finally { if (current(epoch)) update({ busy: false }); }
    },
    async use(exampleId: string): Promise<boolean> {
      if (disposed || snapshot.busy || !projectId) return false;
      const selectedProject = projectId;
      const key = contextKey();
      if (!context() || context()?.projectId !== selectedProject) return false;
      const epoch = generation;
      update({ busy: true });
      const unavailable = () => {
        if (current(epoch)) {
          clearSavedUrls();
          update({ inspectedExampleId: null, examples: Object.freeze([]), previewUrls: Object.freeze({}), projection: null, status: 'failed' });
        }
        return false;
      };
      try {
        const result = await loadCreativeExamplesV1(selectedProject);
        if (!current(epoch) || key !== contextKey()) return false;
        if (result.code !== 'ready') return unavailable();
        const example = result.examples.find((row) => row.example.id === exampleId)?.example;
        if (!example || !(await readCreativeExamplePreviewV1(selectedProject, exampleId))) return unavailable();
        const treatment = parseCreativeTypedCandidateV1(example.treatment);
        if (!current(epoch) || key !== contextKey()) return false;
        update({ memoryPaused: result.memoryPaused, projection: withdrawalPending(selectedProject) ? null : projectCreativeMemoryV1(selectedProject, result.examples.map((row) => row.example), result.events) });
        if (!treatment || (treatment.templateId !== 'temperature-v1' && treatment.templateId !== 'exposure-temperature-v1')) { update({ status: 'failed' }); return false; }
        // Explicit reuse borrows only the supported temperature property. The
        // caller receives an inert catalog proposal, never a Keep or grant.
        const shown = await options.onPropose(Object.freeze({ templateId: 'temperature-v1', temperaturePermille: treatment.temperaturePermille }));
        if (!shown) { if (current(epoch)) update({ inspectedExampleId: null, status: 'failed' }); return false; }
        if (current(epoch)) update({ inspectedExampleId: exampleId, status: 'proposed' });
        return true;
      } catch { if (current(epoch)) update({ status: 'failed' }); return false; }
      finally { if (current(epoch)) update({ busy: false }); }
    },
    async delete(exampleId: string): Promise<boolean> {
      if (disposed || snapshot.busy || !projectId) return false;
      const selectedProject = projectId;
      const epoch = generation;
      update({ busy: true, projection: null });
      try {
        const result = await deleteCreativeExampleV1(selectedProject, exampleId);
        if (!current(epoch) || result.code === 'refused') return false;
        const loaded = await load(selectedProject);
        if (loaded && !disposed && projectId === selectedProject) update({ status: 'deleted' });
        return loaded;
      } catch { if (current(epoch)) update({ status: 'failed' }); return false; }
      finally { if (current(epoch)) update({ busy: false }); }
    },
    async savePreference(event: CreativeMemoryEventV1): Promise<boolean> {
      const active = options.getPreferenceBinding ? options.getPreferenceBinding() : context();
      if (disposed || snapshot.busy || !active?.assignmentId || active.projectId !== projectId) return false;
      if (snapshot.memoryPaused) { update({ status: 'memoryPaused' }); return false; }
      const parsed = parseCreativeMemoryEventV1(event);
      if (!parsed || parsed.verdict === 'revoked') { update({ status: 'failed' }); return false; }
      try {
        if (options.onPreferenceRecording && !options.onPreferenceRecording(parsed)) { update({ status: 'failed' }); return false; }
      } catch { update({ status: 'failed' }); return false; }
      const epoch = generation;
      update({ busy: true });
      try {
        const result = await appendCreativeMemoryEventV1(active.projectId, active.assignmentId, event);
        if (!current(epoch)) return false;
        if (result.code === 'refused') {
          if (result.reason === 'memory-paused') update({ memoryPaused: true, projection: null, status: 'memoryPaused' });
          else update({ status: 'failed' });
          return false;
        }
        const loaded = await load(active.projectId);
        if (loaded && !disposed && projectId === active.projectId) update({ status: 'preferenceSaved' });
        return loaded;
      } catch { if (current(epoch)) update({ status: 'failed' }); return false; }
      finally { if (current(epoch)) update({ busy: false }); }
    },
    async revoke(settlementId: string, binding?: Pick<CreativeProjectExampleV1, 'projectId' | 'assignmentId'>): Promise<boolean> {
      // A captured command watcher can outlive both the panel and its session.
      // Only its explicit original binding may perform withdrawal after disposal.
      const active = binding ?? (disposed ? null : context());
      if (!active?.assignmentId) return false;
      const key = JSON.stringify([active.projectId, active.assignmentId, settlementId]);
      withdrawals.set(key, { projectId: active.projectId, failed: false });
      const visible = !disposed && active.projectId === projectId;
      const epoch = visible ? ++generation : generation;
      if (visible) update({ projection: null, busy: true, withdrawalFailed: withdrawalFailed(projectId), status: 'withdrawing' });
      const failed = () => {
        withdrawals.set(key, { projectId: active.projectId, failed: true });
        if (!disposed && active.projectId === projectId) update({ projection: null, withdrawalFailed: true, status: 'withdrawalFailed' });
        try { options.onWithdrawalFailure?.(); } catch { /* Notification failure cannot turn withdrawal into success. */ }
        return false;
      };
      try {
        const result = await revokeCreativeMemorySettlementV1(active.projectId, active.assignmentId, settlementId);
        if (result.code === 'refused') return failed();
        withdrawals.delete(key);
        if (!current(epoch) || active.projectId !== projectId) return true;
        const loaded = await load(active.projectId);
        if (loaded && !disposed && projectId === active.projectId) update({ status: 'revoked' });
        return true;
      } catch { return failed(); }
      finally { if (visible && current(epoch)) update({ busy: false }); }
    },
    async borrow(candidateId: string): Promise<boolean> {
      if (disposed || snapshot.busy) return false;
      const borrowing = options.getBorrowContext?.();
      if (!borrowing || !options.borrowPort || !options.onBorrow) { update({ status: 'borrowRefused' }); return false; }
      const result = borrowCreativeReferenceTemperatureV1(candidateId, borrowing, options.borrowPort);
      if (result.code !== 'compiled' || result.request.kind !== 'correction') { update({ status: 'borrowRefused' }); return false; }
      const epoch = generation;
      update({ busy: true });
      try {
        const shown = await options.onBorrow(result.request);
        if (!shown) { if (current(epoch)) update({ status: 'borrowRefused' }); return false; }
        if (current(epoch)) update({ status: 'borrowed' });
        return current(epoch);
      } catch { if (current(epoch)) update({ status: 'borrowRefused' }); return false; }
      finally { if (current(epoch)) update({ busy: false }); }
    },
    dispose() {
      if (disposed) return;
      generation += 1;
      removeLocal(); clearSavedUrls();
      disposed = true; listeners.clear();
    },
  });
}

export type CreativeReferenceHostV1 = ReturnType<typeof createCreativeReferenceHostV1>;
