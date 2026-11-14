import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { parseTonePolicy, planToneCorrection, type ToneReport } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { createAdjustmentLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/** Sample and publish against the exact document that the caller requested. */
export function correctPhotoTone(input: unknown): ToneReport {
  const policy = parseTonePolicy(input);
  if (!policy) throw new Error('Invalid tone policy.');
  const state = useEditorStore.getState();
  const before = state.document;
  if (!before || !state.resourceBridge) throw new Error('A readable document is required.');
  if (before.selection) throw new Error('Clear the selection before correcting the whole photo.');
  const sample = state.resourceBridge.captureCompositeSample(256);
  if (!sample || useEditorStore.getState().document !== before) throw new Error('Photo sample unavailable or document changed.');
  const stats = analysePhotoStatistics(sample.data);
  if (!stats) throw new Error('Photo sample has no visible pixels.');
  let backdropStats = null;
  if (policy.target.backdrop) {
    const { x, y, width, height } = policy.target.backdrop.region;
    const coverage = new Uint8Array(sample.width * sample.height);
    for (let row = 0; row < sample.height; row++) for (let col = 0; col < sample.width; col++) {
      const px = (col + .5) / sample.width, py = (row + .5) / sample.height;
      if (px >= x && px < x + width && py >= y && py < y + height) coverage[row * sample.width + col] = 255;
    }
    backdropStats = analysePhotoStatistics(sample.data, coverage);
  }
  const report = planToneCorrection(stats, policy, backdropStats);
  if (!report.operations.length) return report;
  const effects = report.operations.map((operation) => mapCreativeAssignmentTreatmentV1(operation, crypto.randomUUID()));
  if (effects.some((effect) => effect === null)) throw new Error('A tone operation could not be mapped.');
  const layer = createAdjustmentLayer({ name: 'Photo tone', width: before.width, height: before.height, effects: effects.filter((effect) => effect !== null) });
  const after = { ...before, layers: [...before.layers, layer] };
  const witness = useEditorStore.getState().commitDocumentChange('Correct photo tone', before, after);
  if (!witness) throw new Error('Photo tone publication was refused.');
  return report;
}
