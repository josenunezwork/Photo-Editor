import { PHOTO_TONE_COPY } from './photoToneCopy';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { analysePhotoRegionStatistics } from '@/lib/automation/agent/creativePartner/photoCorrection';
import { parseTonePolicy, planToneCorrection, type ToneReport } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { createAdjustmentLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/** Sample and publish against the exact document that the caller requested. */
export function correctPhotoTone(input: unknown): ToneReport {
  const policy = parseTonePolicy(input);
  if (!policy) throw new Error(PHOTO_TONE_COPY.invalidPolicy);
  const state = useEditorStore.getState();
  const before = state.document;
  if (!before || !state.resourceBridge) throw new Error(PHOTO_TONE_COPY.documentRequired);
  if (before.selection) throw new Error(PHOTO_TONE_COPY.selection);
  const sample = state.resourceBridge.captureCompositeSample(256);
  if (!sample || useEditorStore.getState().document !== before) throw new Error(PHOTO_TONE_COPY.sampleUnavailable);
  const stats = analysePhotoStatistics(sample.data);
  if (!stats) throw new Error(PHOTO_TONE_COPY.invisibleSample);
  const backdropStats = policy.target.backdrop ? analysePhotoRegionStatistics(sample, policy.target.backdrop.region) : null;
  const report = planToneCorrection(stats, policy, backdropStats);
  if (!report.operations.length) return report;
  const effects = report.operations.map((operation) => mapCreativeAssignmentTreatmentV1(operation, crypto.randomUUID()));
  if (effects.some((effect) => effect === null)) throw new Error(PHOTO_TONE_COPY.unmapped);
  const layer = createAdjustmentLayer({ name: PHOTO_TONE_COPY.layer, width: before.width, height: before.height, effects: effects.filter((effect) => effect !== null) });
  const after = { ...before, layers: [...before.layers, layer] };
  const witness = useEditorStore.getState().commitDocumentChange(PHOTO_TONE_COPY.history, before, after);
  if (!witness) throw new Error(PHOTO_TONE_COPY.publicationRefused);
  return report;
}
