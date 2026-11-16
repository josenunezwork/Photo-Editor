import { expandLightBackgroundMask, type LightBackgroundMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import { parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentGraphV1, CreativeAssignmentRefusedV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { TransientDocumentPreviewPresentation } from '@/lib/shell/transientDocumentPreview';
import { createId } from '@/model/Layer';
import type { CreativePartnerCandidateAdapterDependenciesV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import type { CreativePartnerAuditionV1 } from './creativePartnerCanvasTypes';
import { compileAskLightBackgroundGraphDocumentV1, compileAskStarterGraphDocumentV1 } from './askStarterThumbnails';

type Ports = Pick<CreativePartnerCandidateAdapterDependenciesV1, 'readEnvironment' | 'previewTransientDocument' | 'markDirty'> & Partial<Pick<CreativePartnerCandidateAdapterDependenciesV1, 'previewTransientResources'>>;

/** A viewport-only lease needs no native readback, source binding, frame, or Keep token. */
export function createAskStarterAudition(ports: Ports) {
  const ownerToken = createId('ask-starter-audition');
  let active: CreativePartnerAuditionV1 | null = null;
  const clear = () => { void active?.clear(); active = null; };
  const show = (graph: CreativeAssignmentGraphV1, presentation: TransientDocumentPreviewPresentation, mask?: LightBackgroundMask | null): CreativePartnerAuditionV1 | CreativeAssignmentRefusedV1 => {
    const live = ports.readEnvironment();
    if (!live) return { code: 'refused', reason: 'needs-source' };
    const parsed = parseCreativeAssignmentGraphV1(graph);
    const protectedLook = parsed && mask ? compileAskLightBackgroundGraphDocumentV1(live.document, parsed) : null;
    if (mask && (!protectedLook || !ports.previewTransientResources)) return { code: 'refused', reason: 'unsupported' };
    const preview = protectedLook?.document ?? (parsed ? compileAskStarterGraphDocumentV1(live.document, parsed) : null);
    if (!preview) return { code: 'refused', reason: 'unsupported' };
    let showing = true;
    const result = ports.previewTransientDocument({
      kind: 'show', ownerToken, sourceDocument: live.document, previewDocument: preview,
      affectedEffectNodeIds: preview.layers.flatMap(layer => layer.effects.map(effect => effect.id)),
      presentation: { ...presentation, previewAtViewport: true },
      onCleared: () => { showing = false; },
    });
    if (result.code !== 'shown') return { code: 'refused', reason: result.code === 'occupied' ? 'busy' : 'stale-source' };
    if (protectedLook && mask && ports.previewTransientResources?.({ ownerToken, leaseToken: result.leaseToken,
      resources: [{ kind: 'mask', layerId: protectedLook.maskLayerId, width: preview.width, height: preview.height,
        data: Float32Array.from(expandLightBackgroundMask(mask, preview.width, preview.height, live.document.selection), value => value / 255) }] }).code !== 'installed') {
      ports.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: result.leaseToken });
      return { code: 'refused', reason: 'unsupported' };
    }
    const handle: CreativePartnerAuditionV1 = {
      code: 'auditioning',
      isShowing: () => showing && ports.readEnvironment()?.document === live.document,
      clear: async () => {
        if (!showing) return 'superseded';
        showing = false;
        const cleared = ports.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: result.leaseToken });
        if (active === handle) active = null;
        return cleared.code === 'cleared' ? 'cleared' : 'superseded';
      },
    };
    active = handle;
    ports.markDirty();
    return handle;
  };
  return { show, clear };
}
